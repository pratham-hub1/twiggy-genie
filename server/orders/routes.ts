import { Router } from "express";
import { sql } from "drizzle-orm";
import { db } from "../db/client.js";
import { web } from "../identity/routes.js";
import { authenticateWebSession } from "../identity/service.js";
import { reconcile, type Order } from "./lifecycle.js";

// Use the same pinned simulator clock as track_order. Reading an order
// list must never load another user's snapshot or the checkout destination.
async function recent(owner: string) {
  const { rows } = await db.execute<{
    snapshot: Order;
    status: Order["status"];
    updated: string;
    schedule: number[];
    now_ms: string;
  }>(sql`select snapshot, status, updated, schedule,
    floor(extract(epoch from statement_timestamp()) * 1000)::bigint as now_ms
    from orders where owner=${owner}
    order by snapshot->>'placed_at' desc, id desc limit 30`);
  return rows.map((r) =>
    reconcile(
      { ...r.snapshot, status: r.status, status_updated_at: r.updated },
      r.schedule,
      Number(r.now_ms),
      false,
    ),
  );
}

export const orders = Router();
orders.get("/", async (req, res) => {
  res.json({ orders: await recent((await web(req)).owner) });
});

orders.get("/live", async (req, res) => {
  const { owner } = await web(req);
  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-store, no-transform",
    "X-Accel-Buffering": "no",
  });
  const end = Date.now() + 90_000;
  let last = "";
  while (!res.destroyed && Date.now() < end) {
    const rows = await recent(owner);
    const data = JSON.stringify(rows);
    if (res.destroyed) return;
    if (data !== last) {
      res.write("data: " + data + "\n\n");
      last = data;
    } else res.write(": heartbeat\n\n");
    if (!rows.some((o) => !["CANCELLED", "DELIVERED"].includes(o.status)))
      break;
    await new Promise((resolve) => setTimeout(resolve, 2000));
    if (res.destroyed) return;
    if ((await authenticateWebSession(req.cookies.session))?.owner !== owner) {
      res.write("event: signed-out\ndata: {}\n\n");
      break;
    }
  }
  res.end();
});
