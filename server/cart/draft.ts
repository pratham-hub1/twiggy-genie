import { sql } from "drizzle-orm";
import type { Tx } from "../db/client.js";
import type { Limits } from "../catalogue/service.js";
export type Line = { line_id: string; dish_id: string; quantity: number };
export type Draft = {
  id: string;
  owner: string;
  revision: number;
  lines: Line[];
  limits: Limits;
};
export async function active(
  tx: Tx,
  owner: string,
): Promise<Draft | undefined> {
  return (
    await tx.execute<Draft>(
      sql`select id,owner,revision,lines,limits from drafts where owner=${owner} and active for update`,
    )
  ).rows[0];
}
