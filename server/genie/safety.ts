import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { tags } from "../catalogue/seed.js";
import { active, type Concern, type Draft } from "../cart/draft.js";
import { loadKitchen } from "../cart/policy.js";
import { db, type Tx } from "../db/client.js";
import { lockProfile, type WebPrincipal } from "../identity/service.js";
import { Problem } from "../values.js";
import type { Limits } from "../catalogue/service.js";
import type { TurnState } from "./turns.js";

type ChatState = TurnState & {
  limits: Limits;
  heldLimits?: Limits;
  history: string[];
  countPrompt?: unknown;
};
type Change = {
  exclude?: string[];
  pending?: "unknown" | "diner";
  dinerTag?: string;
  confirmDiner?: string;
};

async function write(tx: Tx, d: Draft, concerns: Concern[]) {
  await tx.execute(
    sql`update drafts set safety=${JSON.stringify(concerns)},revision=revision+1 where owner=${d.owner} and id=${d.id} and active`,
  );
  await tx.execute(
    sql`update conversations set state=state-'pending'-'revisionOffer'-'countPrompt' where owner=${d.owner}`,
  );
}

// Called only for admitted Genie evidence. No public operation can set or clear these entries.
export async function protect(p: WebPrincipal, cartId: string, change: Change) {
  return db.transaction(async (tx) => {
    await lockProfile(tx, p.owner);
    const d = await active(tx, p.owner);
    if (!d || d.id !== cartId) {
      const placed = (
        await tx.execute(
          sql`select 1 from orders where owner=${p.owner} and draft=${cartId}`,
        )
      ).rowCount;
      throw new Problem(placed ? "DRAFT_ALREADY_FINALIZED" : "STALE_CART");
    }
    const before = d.safety ?? [];
    const next = before.filter(
      (c) => !(c.kind === "diner" && c.tag === change.confirmDiner),
    );
    for (const tag of tags) {
      if (
        change.exclude?.includes(tag) &&
        !next.some((c) => c.kind === "exclude" && c.tag === tag)
      )
        next.push({ id: randomUUID(), kind: "exclude", tag });
      if (
        change.pending === "diner" &&
        tag === change.dinerTag &&
        !next.some((c) => c.kind === "diner" && c.tag === tag)
      )
        next.push({ id: randomUUID(), kind: "diner", tag });
    }
    if (change.pending === "unknown")
      next.push({ id: randomUUID(), kind: "unknown" });
    if (next.length === before.length && next.every((c, i) => c === before[i]))
      return false;
    await write(tx, d, next);
    return true;
  });
}

export const correction = z.strictObject({
  revision: z.int().positive(),
  concern: z.uuid(),
  decision: z.enum(["mistake", "separate", "exclude"]),
});

function reconcile(
  state: ChatState,
  c: Concern,
  remaining: Concern[],
  exclude: boolean,
) {
  delete state.pending;
  delete state.revisionOffer;
  delete state.countPrompt;
  state.history = [];
  if (c.kind === "exclude") {
    for (const limits of [
      state.limits,
      state.heldLimits,
      state.request?.limits,
    ]) {
      if (!limits?.exclude_allergens) continue;
      limits.exclude_allergens = limits.exclude_allergens.filter(
        (t) => t !== c.tag,
      );
      if (!limits.exclude_allergens.length) delete limits.exclude_allergens;
    }
    if (state.request?.exclusionSources)
      state.request.exclusionSources = state.request.exclusionSources.filter(
        (s) => s.tag !== c.tag,
      );
  } else {
    if (c.kind === "diner" && state.request?.diner?.tag === c.tag)
      delete state.request.diner;
    if (exclude && c.kind === "diner")
      state.limits.exclude_allergens = [
        ...new Set([...(state.limits.exclude_allergens ?? []), c.tag]),
      ];
    if (!remaining.some((x) => x.kind !== "exclude")) {
      if (state.unresolved === "allergy") delete state.unresolved;
      delete state.missingAllergens;
      if (state.reviewConcerns)
        state.reviewConcerns = state.reviewConcerns.filter(
          (x) => x !== "allergy",
        );
      if (state.request) {
        state.request.concerns = state.request.concerns.filter(
          (x) => x !== "allergy",
        );
        delete state.request.warning;
      }
    }
  }
}

// The link identifies a draft only. The session, current revision and individual
// concern are all required. The caller serializes with this owner's chat turns.
export async function safetyReview(
  p: WebPrincipal,
  id: string,
  answer?: z.infer<typeof correction>,
) {
  return db.transaction(async (tx) => {
    await lockProfile(tx, p.owner);
    const d = await active(tx, p.owner);
    if (!d || d.id !== id) throw new Problem("CART_NOT_FOUND", undefined, 404);
    const concerns = d.safety ?? [];
    if (!answer) {
      if (!concerns.length)
        throw new Problem("NO_ACTIVE_REVIEW", undefined, 404);
      const kitchen = await loadKitchen(tx, d);
      return {
        revision: d.revision,
        concerns: concerns.map((c) => ({
          ...c,
          lines: d.lines
            .map((l) => kitchen.dish(l.dish_id))
            .filter(
              (item) => c.kind === "unknown" || item.allergens.includes(c.tag),
            )
            .map((item) => item.name),
        })),
      };
    }
    const c = concerns.find((x) => x.id === answer.concern);
    if (!c || d.revision !== answer.revision)
      throw new Problem("STALE_CART", undefined, 409);
    if (answer.decision !== "mistake" && c.kind !== "diner")
      throw new Problem("INVALID_ARGUMENT");
    const next = concerns.filter((x) => x.id !== c.id);
    if (
      c.kind === "diner" &&
      answer.decision === "exclude" &&
      !next.some((x) => x.kind === "exclude" && x.tag === c.tag)
    )
      next.push({ id: randomUUID(), kind: "exclude", tag: c.tag });
    const [row] = (
      await tx.execute<{ state: ChatState }>(
        sql`select state from conversations where owner=${p.owner} for update`,
      )
    ).rows;
    if (row) {
      reconcile(row.state, c, next, answer.decision === "exclude");
      await tx.execute(
        sql`update conversations set state=${JSON.stringify(row.state)},updated=now() where owner=${p.owner}`,
      );
    }
    await write(tx, d, next);
    return { ok: true };
  });
}
