import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { guardedLimits } from "../cart/selection.js";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { clock, db, type Tx } from "../db/client.js";
import { lockProfile, destinationRevision } from "../identity/service.js";
import { active } from "../cart/draft.js";
import { add, update } from "../cart/service.js";
import {
  registerOperation,
  resolveOrFence,
  revisionDigest,
} from "../cart/operations.js";
import type { SelectionBinding, RevisionBinding } from "../cart/selection.js";
import type { Call } from "./client.js";
import { Problem } from "../values.js";
import { safety } from "../catalogue/service.js";
import { restoreRequest, type RequestState } from "./request-state.js";
import {
  classifyReply,
  consentFor,
  isLive,
  type Pending,
  type RevisionOffer,
  type LivePrompt,
} from "./consent.js";

export const turn = z.strictObject({
  event_id: z.uuid(),
  text: z.string().trim().min(1).max(1200),
  prompt_id: z.uuid().optional(),
});
export type Turn = z.output<typeof turn>;
export type TurnState = {
  request?: RequestState;
  unresolved?: string;
  reviewConcerns?: string[];
  missingAllergens?: string[];
  pending?: LivePrompt;
  revisionOffer?: RevisionOffer;
  placing?: string;
};

// Old conversations store safety holds independently. Never create a
// request from raw history or restore permissions from an old request.
export function restoreConversation<T extends TurnState>(state: T) {
  if (state.request !== undefined) {
    const request = restoreRequest(state.request);
    if (request) state.request = request;
    else {
      delete state.request;
      state.unresolved ??= "restriction";
    }
  }
  const held = [
    ...(state.reviewConcerns ?? []),
    ...(state.request?.concerns ?? []),
  ];
  if (held.includes("allergy") || state.missingAllergens?.length)
    state.unresolved = "allergy";
  else state.unresolved ??= held[0];
  if (!actionReady(state) || (state.pending && !isLive(state.pending)))
    delete state.pending;
  return state;
}

export function actionReady(state: TurnState) {
  return (
    !state.unresolved &&
    !state.reviewConcerns?.length &&
    !state.missingAllergens?.length &&
    !state.request?.concerns.length &&
    !state.request?.provisional
  );
}

// Profile holds are transient. Never copy profile data into the request
// or let request abandonment override an unverified profile exclusion.
export async function profileHold(tx: Tx, owner: string) {
  return safety(await lockProfile(tx, owner), []).includes(
    "ALLERGEN_UNVERIFIED",
  );
}

// Display-only comparisons lack selection evidence. Reject the whole list
// rather than filtering entries and silently changing the user's numbering.
const selectionList = z
  .array(
    z.object({
      reference: z.string().min(1),
      dish_id: z.string().min(1),
      restaurant_id: z.string().min(1),
      quantity: z.int().positive(),
      lines: z.array(z.unknown()).min(1),
      changes: z.never().optional(),
    }),
  )
  .min(1);
export function selectable(p: LivePrompt) {
  return (
    (p.kind === "choice" || (p.kind === "switch" && p.options?.length === 1)) &&
    selectionList.safeParse(p.options).success
  );
}

// Only a previously acknowledged list from this owner's conversation can
// supply context. The original prompt has already been consumed by claimTurn.
export function displayedChoices(
  p: LivePrompt | undefined,
  version: string,
  destination: string,
  now: number,
) {
  if (
    p?.kind !== "choice" ||
    !p.offer_id ||
    !p.terms ||
    !p.limits ||
    !selectable(p) ||
    p.options.length > 3 ||
    p.version !== version ||
    p.destinationRevision !== destination ||
    !p.issued ||
    !p.expires ||
    !displayExpiry(p.issued, p.expires, now) ||
    p.options.some(
      (o) =>
        !Number.isFinite(o.basket_total) ||
        o.basket_total <= 0 ||
        !Number.isFinite(o.minutes),
    )
  )
    return;
  return p;
}

function fingerprint(owner: string, event: Turn) {
  return createHash("sha256")
    .update(
      JSON.stringify([owner, event.event_id, event.prompt_id, event.text]),
    )
    .digest("hex");
}
export async function checkVersion(owner: string, version?: string) {
  if (version === "2") return;
  if (
    (
      await db.execute(
        sql`select 1 from conversations where owner=${owner} and requires_v2`,
      )
    ).rowCount
  )
    throw new Problem("CHAT_REFRESH_REQUIRED", undefined, 409);
}

// The owner queue serializes chat and display. Commit consumption before any remote wait.
// Keep the original prompt only in the caller's in-memory snapshot for this single attempt.
export async function claimTurn(
  owner: string,
  event: Turn,
  recoveryOnly = false,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [row] = (
      await tx.execute<{ state: TurnState }>(
        sql`select state from conversations where owner=${owner} for update`,
      )
    ).rows;
    const pending = row && restoreConversation(row.state).pending;
    const reply = classifyReply(event, pending);
    const consume =
      !recoveryOnly &&
      pending &&
      reply.kind !== "stale" &&
      reply.kind !== "range";
    // This records the reply, never proof of a successful action. An
    // ordinary message supersedes a prompt without answering it.
    const kind = consume && reply.kind !== "message" ? reply.kind : null;
    const inserted =
      await tx.execute(sql`insert into genie_events(owner,event_id,fingerprint,consumed_prompt,reply_kind,phase)
      values(${owner},${event.event_id},${fingerprint(owner, event)},${consume ? pending.id : null},${kind},${recoveryOnly ? "done" : "claimed"})
      on conflict do nothing`);
    if (!inserted.rowCount) return false;
    const question = row?.state.revisionOffer?.question;
    if (
      question &&
      !recoveryOnly &&
      (!event.prompt_id || event.prompt_id === question.id)
    )
      await tx.execute(
        sql`update conversations set state=state-'revisionOffer' where owner=${owner}`,
      );
    if (consume)
      await tx.execute(
        sql`update conversations set state=state-'pending' where owner=${owner}`,
      );
    return true;
  });
}

// Read the actual server question under lock. A
// caller cannot supply proposed terms or promote an ordinary consumed ID.
export async function claimRevision(
  owner: string,
  input: Turn,
): Promise<RevisionBinding> {
  const event = turn.parse(input);
  return db.transaction(async (tx) => {
    if (await profileHold(tx, owner)) throw new Problem("ALLERGEN_UNVERIFIED");
    const [row] = (
      await tx.execute<{
        state: Omit<TurnState, "pending"> & { pending?: Pending };
      }>(sql`select state from conversations where owner=${owner} for update`)
    ).rows;
    const { pending, revisionOffer, ...rest } = row?.state ?? {};
    if (revisionOffer && (!revisionOffer.displayed || pending))
      throw new Problem("STALE_OFFER");
    const state = restoreConversation(rest);
    const answer = consentFor(
      { ...event, owner },
      revisionOffer?.question ?? pending,
      await clock(tx),
    );
    if (
      !actionReady(state) ||
      state.placing ||
      (answer.kind !== "revision" && answer.kind !== "switch") ||
      state.request?.origin !== answer.request
    )
      throw new Problem("STALE_OFFER");
    const { request, terms } = answer;
    const draft = await active(tx, owner);
    if (
      !draft ||
      draft.id !== terms.cart.cart_id ||
      draft.revision !== terms.cart.revision
    )
      throw new Problem("STALE_CART");
    // Unpersisted tighter restrictions must be resolved before a revision.
    if (
      !isDeepStrictEqual(
        draft.limits,
        guardedLimits(draft.limits, {
          ...terms.quote,
          pending_constraints: state.request.limits,
        }),
      )
    )
      throw new Problem("STALE_OFFER");
    const first = answer.kind === "switch" ? answer.prior : answer;
    const proof: RevisionBinding = {
      request,
      terms,
      event_id: first.event_id,
      prompt_id: first.prompt_id,
    };
    if (answer.kind === "switch") {
      const prior =
        await tx.execute(sql`select 1 from genie_events where owner=${owner}
        and event_id=${first.event_id} and consumed_prompt=${first.prompt_id}
        and reply_kind='revision' and phase='done' and cardinality(operations)=0
        and revision_digest=${revisionDigest(proof, rest)} for update`);
      if (!prior.rowCount) throw new Problem("REQUEST_ID_CONFLICT");
      proof.switch = { event_id: answer.event_id, prompt_id: answer.prompt_id };
    }
    const needsSwitch =
      !proof.switch && terms.cart.restaurant_id !== terms.quote.restaurant_id;
    const inserted =
      await tx.execute(sql`insert into genie_events(owner,event_id,fingerprint,consumed_prompt,reply_kind,revision_digest,phase)
      values(${owner},${event.event_id},${fingerprint(owner, event)},${answer.prompt_id},${proof.switch ? "revision_switch" : "revision"},${revisionDigest(proof, rest)},${needsSwitch ? "done" : "claimed"})
      on conflict do nothing`);
    if (!inserted.rowCount) throw new Problem("REQUEST_ID_CONFLICT");
    await tx.execute(
      sql`update conversations set state=state-'pending'-'revisionOffer' where owner=${owner}`,
    );
    return proof;
  });
}

async function persist(tx: Tx, owner: string, state: TurnState) {
  await tx.execute(sql`insert into conversations(owner,state) values(${owner},${JSON.stringify(state)})
    on conflict(owner) do update set state=excluded.state,updated=now()`);
}
export async function saveTurn(
  owner: string,
  eventId: string,
  state: TurnState,
  display?: { user: string; text: string; trace: string[]; order?: unknown },
) {
  await db.transaction(async (tx) => {
    if (
      state.pending &&
      "offer_id" in state.pending &&
      state.pending.offer_id &&
      state.pending.issued === undefined
    ) {
      state.pending.issued = await clock(tx);
    }
    await persist(tx, owner, state);
    if (display) {
      const pending = state.pending;
      const entry = {
        ...display,
        question: state.revisionOffer?.question.id ?? pending?.id ?? state.request?.diner?.id,
        summary: pending && "options" in pending
          ? pending.options.map(o =>
              (o.alternative ? "Alternative · " : "") +
              o.quantity + " × " + o.name + " · " + o.restaurant + " · ₹" + o.total)
          : undefined,
      };
      await tx.execute(sql`update conversations set transcript =
        (case when jsonb_array_length(transcript) >= 30 then transcript - 0 else transcript end)
        || jsonb_build_array(${JSON.stringify(entry)}::jsonb)
        where owner=${owner}`);
    }
    // Save the first answer and its exact preview in the same transaction
    // that makes the second question visible. Never backfill on a replay.
    if (
      state.pending?.kind === "extra" &&
      state.pending.firstEvent === eventId
    ) {
      const recorded =
        await tx.execute(sql`update genie_events set phase='done',confirmation=${state.pending.preview.confirmation_id}
        where owner=${owner} and event_id=${eventId} and phase='claimed' and reply_kind='confirm'`);
      if (!recorded.rowCount) throw new Problem("REQUEST_ID_CONFLICT");
    } else
      await tx.execute(
        sql`update genie_events set phase='done' where owner=${owner} and event_id=${eventId}`,
      );
  });
}

export function displayExpiry(
  issued: number,
  expires: number | undefined,
  now: number,
) {
  if (now < issued) return;
  if (expires !== undefined) return now < expires ? expires : undefined;
  if (now - issued < 30000) return now + 300000;
}
export async function acknowledge(
  owner: string,
  offer: string,
  prompt: string,
  revisions = false,
) {
  return db.transaction(async (tx) => {
    if (await profileHold(tx, owner))
      throw new Problem("STALE_OFFER", undefined, 409);
    const [row] = (
      await tx.execute<{ state: TurnState }>(
        sql`select state from conversations where owner=${owner} for update`,
      )
    ).rows;
    const state = row && restoreConversation(row.state);
    const staged = state?.revisionOffer;
    if (staged) {
      const q = staged.question;
      const draft = await active(tx, owner);
      if (
        !revisions ||
        !draft ||
        draft.id !== q.terms.cart.cart_id ||
        draft.revision !== q.terms.cart.revision ||
        (await destinationRevision(owner, tx)) !==
          q.terms.destinationRevision ||
        !actionReady(state) ||
        state.pending ||
        q.owner !== owner ||
        q.request !== state.request?.origin ||
        q.id !== prompt ||
        q.terms.quote.offer_id !== offer
      )
        throw new Problem("STALE_OFFER", undefined, 409);
      const now = await clock(tx);
      const expires = displayExpiry(
        q.issued,
        staged.displayed || q.kind === "revision_switch"
          ? q.expires
          : undefined,
        now,
      );
      if (expires === undefined)
        throw new Problem("STALE_OFFER", undefined, 409);
      if (!staged.displayed) {
        if (q.kind === "revision") {
          q.acknowledged = now;
          q.expires = expires;
          q.terms.quote.expires_at = new Date(expires).toISOString();
        }
        staged.displayed = true;
        await persist(tx, owner, state);
      }
      return { expires_at: new Date(expires).toISOString() };
    }
    const p = state?.pending;
    if (
      !p ||
      !("offer_id" in p) ||
      p.offer_id !== offer ||
      p.id !== prompt ||
      p.issued === undefined ||
      !selectable(p)
    )
      throw new Problem("STALE_OFFER", undefined, 409);
    const expires = displayExpiry(p.issued, p.expires, await clock(tx));
    if (expires === undefined) throw new Problem("STALE_OFFER", undefined, 409);
    if (p.expires === undefined) {
      p.expires = expires;
      await persist(tx, owner, row.state);
    }
    return { expires_at: new Date(expires).toISOString() };
  });
}

export async function markOrder(
  owner: string,
  event: Turn,
  state: TurnState,
  phase: "approving" | "placing" | "cancelling",
  key: string,
  firstEvent?: string,
) {
  if (phase !== "cancelling" && !actionReady(state))
    throw new Problem("STALE_OFFER");
  await db.transaction(async (tx) => {
    if (phase !== "cancelling" && (await profileHold(tx, owner)))
      throw new Problem("ALLERGEN_UNVERIFIED");
    if (phase === "approving") {
      if (
        !z.uuid().safeParse(firstEvent).success ||
        !event.prompt_id ||
        !(
          await tx.execute(sql`select 1 from genie_events first_reply
        join genie_events second_reply using(owner)
        where first_reply.owner=${owner} and first_reply.event_id=${firstEvent}
          and first_reply.phase='done' and first_reply.reply_kind='confirm'
          and first_reply.confirmation=${key}
          and second_reply.event_id=${event.event_id} and second_reply.reply_kind='extra'
          and second_reply.consumed_prompt=${event.prompt_id}`)
        ).rowCount
      )
        throw new Problem("CONFIRMATION_INVALID");
    }
    const result = await tx.execute(sql`update genie_events set phase=${phase},
      confirmation=${phase === "cancelling" ? null : key},cancellation=${phase === "cancelling" ? key : null}
      where owner=${owner} and event_id=${event.event_id} and phase in ('claimed','approving')`);
    if (!result.rowCount) throw new Problem("REQUEST_ID_CONFLICT");
    await persist(tx, owner, state);
  });
}

export async function dispatchEdit(
  owner: string,
  event: Turn,
  state: TurnState,
  call: Call,
  method: "add_to_cart" | "update_cart",
  args: Record<string, unknown>,
  binding?: SelectionBinding,
) {
  if (!actionReady(state)) throw new Problem("STALE_OFFER");
  if (binding?.revision) {
    binding = structuredClone(binding);
    event = turn.parse(event);
  }
  const operation_id = randomUUID();
  const cmd = (method === "add_to_cart" ? add : update).parse({
    ...args,
    operation_id,
  });
  await db.transaction(async (tx) => {
    if (await profileHold(tx, owner)) throw new Problem("ALLERGEN_UNVERIFIED");
    if (binding?.revision) {
      const ref = binding.revision.switch ?? binding.revision;
      if (
        event.event_id !== ref.event_id ||
        event.prompt_id !== ref.prompt_id ||
        !(
          await tx.execute(sql`select 1 from genie_events where owner=${owner}
          and event_id=${event.event_id} and fingerprint=${fingerprint(owner, event)}
          and consumed_prompt=${ref.prompt_id} and phase='claimed'
          and revision_digest is not null for update`)
        ).rowCount
      )
        throw new Problem("REQUEST_ID_CONFLICT");
    }
    await registerOperation(tx, owner, method, cmd, binding);
    if (!binding?.revision) {
      const r =
        await tx.execute(sql`update genie_events set phase='editing',operations=array_append(operations,${operation_id}::uuid)
      where owner=${owner} and event_id=${event.event_id} and revision_digest is null and phase in ('claimed','editing')`);
      if (!r.rowCount) throw new Problem("REQUEST_ID_CONFLICT");
      await persist(tx, owner, state);
    }
  });
  return call(method, cmd);
}

type Receipt = {
  event_id: string;
  fingerprint: string | null;
  phase: string;
  operation: string | null;
  confirmation: string | null;
  cancellation: string | null;
};
export async function receipt(owner: string, event?: Turn) {
  const filter = event
    ? sql`event_id=${event.event_id}`
    : sql`phase in ('editing','approving','placing','cancelling')`;
  const [row] = (
    await db.execute<Receipt>(sql`select event_id,fingerprint,phase,operations[cardinality(operations)]::text as operation,
     confirmation,cancellation from genie_events where owner=${owner} and ${filter}`)
  ).rows;
  if (row && (!event || row.fingerprint === fingerprint(owner, event)))
    return row;
}

export async function resolveEdit(owner: string, key: string) {
  return db.transaction((tx) => resolveOrFence(tx, owner, key));
}

// Same lock order as placement. Only permanent invalidation proves a late request cannot win.
// A transient price or eligibility change could revert while the preview is still valid.
export async function placementState(owner: string, key: string) {
  return db.transaction(async (tx) => {
    await lockProfile(tx, owner);
    const draft = await active(tx, owner);
    const [preview] = (
      await tx.execute<{
        draft: string;
        revision: number;
        expires: string;
      }>(sql`select draft,revision,expires from previews
       where owner=${owner} and id=${key} for update`)
    ).rows;
    const [order] = (
      await tx.execute<{ id: string }>(
        sql`select id from orders where owner=${owner} and confirmation=${key}`,
      )
    ).rows;
    if (order) return { kind: "won" as const, id: order.id };
    if (
      preview &&
      (!draft ||
        preview.draft !== draft.id ||
        preview.revision !== draft.revision ||
        (await clock(tx)) >= Number(preview.expires))
    )
      return { kind: "closed" as const };
    return { kind: "unknown" as const };
  });
}
