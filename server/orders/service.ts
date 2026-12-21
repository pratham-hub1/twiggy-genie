import { sql } from "drizzle-orm";
import { clock, db } from "../db/client.js";
import { reconcile, type Order } from "./lifecycle.js";
import type { Principal } from "../identity/service.js";
import { fail } from "../values.js";
async function advance(owner: string, id: string, cancel: boolean) {
  return db.transaction(async (tx) => {
    const [row] = (
      await tx.execute<{
        snapshot: Order;
        status: Order["status"];
        updated: string;
        schedule: number[];
      }>(
        sql`select snapshot,status,updated,schedule from orders where owner=${owner} and id=${id} for update`,
      )
    ).rows;
    if (!row) fail("ORDER_NOT_FOUND");
    const o = reconcile(
      { ...row.snapshot, status: row.status, status_updated_at: row.updated },
      row.schedule,
      await clock(tx),
      cancel,
    );
    if (row.status !== o.status)
      await tx.execute(
        sql`update orders set status=${o.status},updated=${o.status_updated_at} where id=${id}`,
      );
    return o;
  });
}
export function trackOrder(p: Principal, id: string) {
  return advance(p.owner, id, false);
}
export async function cancelOrder(p: Principal, id: string) {
  const o = await advance(p.owner, id, true);
  // Reconciliation must commit even when the cancellation is denied.
  if (o.status !== "CANCELLED")
    fail("CANCELLATION_UNAVAILABLE", { status: o.status });
  return o;
}
export async function tick() {
  const rows = await db.execute<{ id: string; owner: string }>(
    sql`select id,owner from orders where status not in ('DELIVERED','CANCELLED')`,
  );
  for (const row of rows.rows) await advance(row.owner, row.id, false);
}
