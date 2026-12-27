import { test, expect, beforeAll } from "vitest";
import { account, user } from "./helpers.js";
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

test.each([2000, 2000.01])(
  "G2 ₹%s exact approval and concurrent retries preserve one winning confirmation",
  async (total) => {
    const { agent, p } = await account();
    try {
      await pool.query("update dishes set price=$1 where id='D0001'", [total]);
      const cart = await addToCart(p, { dish_id: "D0001" });
      const preview = await previewOrder(p);
      const id = preview.confirmation_id;
      const other = (await previewOrder(p)).confirmation_id;
      const high = total > 2000;
      expect(preview.requires_additional_approval).toBe(high);
      const approve = () =>
        agent
          .post("/api/approval/" + id)
          .set("Origin", "http://127.0.0.1:3000")
          .send({ approve: true });
      if (high) {
        await expect(placeOrder(p, id)).rejects.toMatchObject({
          code: "APPROVAL_REQUIRED",
        });
        await Promise.all([approve().expect(200), approve().expect(200)]);
        await expect(placeOrder(p, other)).rejects.toMatchObject({
          code: "APPROVAL_REQUIRED",
        });
      } else {
        await approve().expect(400, { error: "INVALID_ARGUMENT" });
      }
      const attempts = await Promise.allSettled([
        placeOrder(p, id),
        placeOrder(p, id),
      ]);
      const winner = attempts.find((r) => r.status === "fulfilled");
      if (!winner) throw Error("No placement succeeded");
      const order = winner.value;
      expect(
        attempts.find((r) => r.status === "rejected")?.reason,
      ).toMatchObject({
        code: "ALREADY_PLACED",
        details: { order_id: order.order_id },
      });
      await pool.query("update previews set expires=0 where owner=$1", [
        p.owner,
      ]);
      await expect(placeOrder(p, id)).rejects.toMatchObject({
        code: "ALREADY_PLACED",
        details: { order_id: order.order_id },
      });
      await expect(placeOrder(p, other)).rejects.toMatchObject({
        code: "DRAFT_ALREADY_FINALIZED",
      });
      await expect(placeOrder(await user(), id)).rejects.toMatchObject({
        code: "CONFIRMATION_INVALID",
      });
      const saved = (
        await pool.query(
          "select id,draft,confirmation,snapshot from orders where owner=$1",
          [p.owner],
        )
      ).rows;
      expect(saved).toEqual([
        {
          id: order.order_id,
          draft: cart.cart_id,
          confirmation: id,
          snapshot: order,
        },
      ]);
      expect(order).toMatchObject({
        total,
        items: preview.cart.items,
        status: "PLACED",
      });
      const approvals = (
        await pool.query("select * from approvals where owner=$1", [p.owner])
      ).rows;
      expect(approvals).toHaveLength(high ? 1 : 0);
      if (high) {
        expect(approvals[0]).toMatchObject({
          preview: id,
          draft: cart.cart_id,
          revision: cart.revision,
          total: "200001",
          provenance: "page",
        });
        expect(Number(approvals[0].approved)).toBeLessThanOrEqual(
          Date.parse(order.placed_at),
        );
      }
    } finally {
      await seed();
    }
  },
);
