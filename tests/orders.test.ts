import { test, expect, beforeAll } from "vitest";
import { user } from "./helpers.js";
import { pool } from "../server/db/client.js";
import { seed } from "../server/catalogue/seed.js";
import { addToCart } from "../server/cart/service.js";
import { previewOrder, placeOrder } from "../server/checkout/service.js";
import { trackOrder, cancelOrder, tick } from "../server/orders/service.js";
import { reconcile } from "../server/orders/lifecycle.js";
beforeAll(async () => {
  await seed();
});
test("pinned schedule at the preparation cutoff and irreversible cancellation", async () => {
  const p = await user(),
    q = await user();
  await addToCart(p, { dish_id: "D0001" });
  const o = await placeOrder(p, (await previewOrder(p)).confirmation_id);
  const start = Date.parse(o.placed_at);
  const schedule = [0, 10000, 30000, 55000, 85000];
  const cancelled = reconcile(o, schedule, start + 29999, true);
  expect(cancelled.status).toBe("CANCELLED");
  expect(reconcile(cancelled, schedule, start + 90000, false)).toEqual(
    cancelled,
  );
  expect(reconcile(o, schedule, start + 30000, true)).toMatchObject({
    status: "PREPARING",
    cancellable: false,
    status_updated_at: new Date(start + 30000).toISOString(),
  });
  await expect(trackOrder(q, o.order_id)).rejects.toMatchObject({
    code: "ORDER_NOT_FOUND",
  });
  await expect(cancelOrder(q, o.order_id)).rejects.toMatchObject({
    code: "ORDER_NOT_FOUND",
  });
  await pool.query("update orders set schedule=$1 where id=$2", [
    [0, 1, 2, 500000, 600000],
    o.order_id,
  ]);
  await expect(cancelOrder(p, o.order_id)).rejects.toMatchObject({
    code: "CANCELLATION_UNAVAILABLE",
    details: { status: "PREPARING" },
  });
  expect((await trackOrder(p, o.order_id)).status).toBe("PREPARING");
  await pool.query("update orders set schedule=$1 where id=$2", [
    [0, 1, 2, 3, 4],
    o.order_id,
  ]);
  await tick();
  expect((await trackOrder(p, o.order_id)).status).toBe("DELIVERED");
});
test("tracking and retrying terminal cancellations never re-enable cancel", async () => {
  const p = await user();
  await addToCart(p, { dish_id: "D0001" });
  const order = await placeOrder(p, (await previewOrder(p)).confirmation_id);
  const initial = await cancelOrder(p, order.order_id);
  expect(initial.cancellable).toBe(false);
  expect(await trackOrder(p, order.order_id)).toEqual(initial);
  expect(await cancelOrder(p, order.order_id)).toEqual(initial);
});
