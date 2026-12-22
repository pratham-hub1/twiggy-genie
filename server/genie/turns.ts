import { createHash, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { clock, db, type Tx } from "../db/client.js";
import { lockProfile } from "../identity/service.js";
import { active } from "../cart/draft.js";
import { add, update } from "../cart/service.js";
import { registerOperation, resolveOrFence } from "../cart/operations.js";
import type { SelectionBinding } from "../cart/selection.js";
import type { Call } from "./client.js";
import { Problem } from "../values.js";

export const turn = z.strictObject({
  event_id: z.uuid(),
  text: z.string().trim().min(1).max(1200),
  prompt_id: z.uuid().optional(),
});
export type Turn = z.output<typeof turn>;
export type TurnState = {
  pending?: {
    id: string;
    kind: string;
    offer_id?: string;
    issued?: number;
    expires?: number;
    options?: unknown[];
  };
  placing?: string;
};

export function replyTo(text: string) {
  const t = text.trim().toLowerCase();
  const match = t.match(/^(?:choose|option|pick)\s+(\d+)$/);
  if (match) return { kind: "choice" as const, index: Number(match[1]) - 1 };
  if (/^(yes|yes please|confirm|place it)[.!]?$/.test(t))
    return { kind: "yes" as const };
  if (/^(no|no thanks)[.!]?$/.test(t)) return { kind: "no" as const };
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
    const pending = row?.state.pending;
    const reply = replyTo(event.text);
    const consume =
      !recoveryOnly &&
      pending &&
      (!reply ||
        (pending.id === event.prompt_id &&
          (reply.kind === "no" ||
            (pending.kind === "choice"
              ? reply.kind === "choice" && !!pending.options?.[reply.index]
              : reply.kind === "yes"))));
    const inserted =
      await tx.execute(sql`insert into genie_events(owner,event_id,fingerprint,consumed_prompt,phase)
      values(${owner},${event.event_id},${fingerprint(owner, event)},${consume ? pending.id : null},${recoveryOnly ? "done" : "claimed"})
      on conflict do nothing`);
    if (!inserted.rowCount) return false;
    if (consume)
      await tx.execute(
        sql`update conversations set state=state-'pending' where owner=${owner}`,
      );
    return true;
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
) {
  await db.transaction(async (tx) => {
    if (state.pending?.offer_id && state.pending.issued === undefined) {
      state.pending.issued = await clock(tx);
    }
    await persist(tx, owner, state);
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
) {
  return db.transaction(async (tx) => {
    const [row] = (
      await tx.execute<{ state: TurnState }>(
        sql`select state from conversations where owner=${owner} for update`,
      )
    ).rows;
    const p = row?.state.pending;
    if (
      !p ||
      p.offer_id !== offer ||
      p.id !== prompt ||
      p.issued === undefined ||
      !["choice", "switch"].includes(p.kind)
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
) {
  await db.transaction(async (tx) => {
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
  const operation_id = randomUUID();
  const cmd = (method === "add_to_cart" ? add : update).parse({
    ...args,
    operation_id,
  });
  await db.transaction(async (tx) => {
    await registerOperation(tx, owner, method, cmd, binding);
    const r =
      await tx.execute(sql`update genie_events set phase='editing',operations=array_append(operations,${operation_id}::uuid)
      where owner=${owner} and event_id=${event.event_id} and phase in ('claimed','editing')`);
    if (!r.rowCount) throw new Problem("REQUEST_ID_CONFLICT");
    await persist(tx, owner, state);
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
