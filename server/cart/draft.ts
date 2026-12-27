import { sql } from "drizzle-orm";
import type { Tx } from "../db/client.js";
import type { Limits } from "../catalogue/service.js";
import { z } from "zod";
import { tags } from "../catalogue/seed.js";
import { origin } from "../values.js";
const concern = z.discriminatedUnion("kind", [
  z.strictObject({
    id: z.uuid(),
    kind: z.literal("exclude"),
    tag: z.enum(tags),
  }),
  z.strictObject({ id: z.uuid(), kind: z.literal("diner"), tag: z.enum(tags) }),
  z.strictObject({ id: z.uuid(), kind: z.literal("unknown") }),
]);
export type Concern = z.infer<typeof concern>;
export type Line = { line_id: string; dish_id: string; quantity: number };
export type Draft = {
  id: string;
  owner: string;
  revision: number;
  lines: Line[];
  limits: Limits;
  safety?: Concern[];
};
export function reviewUrl(d: Draft) {
  return d.safety?.length ? new URL("/safety/" + d.id, origin).href : undefined;
}
export function held(d: Draft) {
  return d.safety?.some((c) => c.kind !== "exclude");
}
export function effectiveLimits(d?: Draft): Limits {
  if (!d) return {};
  const protectedTags = d.safety?.flatMap((c) =>
    c.kind === "exclude" ? [c.tag] : [],
  );
  if (!protectedTags?.length) return d.limits;
  return {
    ...d.limits,
    exclude_allergens: [
      ...new Set([...(d.limits.exclude_allergens ?? []), ...protectedTags]),
    ],
  };
}
export async function active(
  tx: Tx,
  owner: string,
): Promise<Draft | undefined> {
  const draft = (
    await tx.execute<Draft>(
      sql`select id,owner,revision,lines,limits,safety from drafts where owner=${owner} and active for update`,
    )
  ).rows[0];
  if (draft) draft.safety = z.array(concern).parse(draft.safety);
  return draft;
}
