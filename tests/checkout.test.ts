import { test, expect, beforeEach, vi } from "vitest";
import * as database from "../server/db/client.js";
import { account, user } from "./helpers.js";
import { pool } from "../server/db/client.js";
import { seed } from "../server/catalogue/seed.js";
import { addToCart, viewCart, updateCart } from "../server/cart/service.js";
import { previewOrder, placeOrder } from "../server/checkout/service.js";
import { edit } from "../server/identity/service.js";
import request from "supertest";
import { app } from "../server/app.js";
beforeEach(async () => {
  await seed();
});
const count = async (owner: string) =>
  (
    await pool.query("select count(*)::int n from orders where owner=$1", [
      owner,
    ])
  ).rows[0].n;
test("competing previews, scoped recovery after expiry and delayed add receipt", async () => {
  const p = await user(),
    cmd = { dish_id: "D0001", request_id: "r" };
  await addToCart(p, cmd);
  const ids = await Promise.all(
    [1, 2].map(async () => (await previewOrder(p)).confirmation_id),
  );
  const results = await Promise.allSettled(ids.map((id) => placeOrder(p, id)));
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const i = results.findIndex((r) => r.status === "fulfilled");
  const winner = results[i];
  if (winner.status !== "fulfilled") throw Error();
  await pool.query("update previews set expires=0 where owner=$1", [p.owner]);
  await expect(placeOrder(p, ids[i])).rejects.toMatchObject({
    code: "ALREADY_PLACED",
    details: { order_id: winner.value.order_id },
  });
  await expect(placeOrder(p, ids[1 - i])).rejects.toMatchObject({
    code: "DRAFT_ALREADY_FINALIZED",
    details: undefined,
  });
  await expect(placeOrder(await user(), ids[i])).rejects.toMatchObject({
    code: "CONFIRMATION_INVALID",
  });
  expect(await count(p.owner)).toBe(1);
  expect(await viewCart(p)).toBeNull();
  await addToCart(p, { dish_id: "D0005" });
  await expect(addToCart(p, cmd)).rejects.toMatchObject({ code: "STALE_CART" });
});
test("worse duration requires review, excessive duration blocks, closure and profile rechecked", async () => {
  const p = await user();
  await pool.query("update dishes set prep_minutes=16 where id='D0618'");
  const c = await addToCart(p, {
    dish_id: "D0618",
    initial_constraints: { delivery: { kind: "max_duration", minutes: 30 } },
  });
  const v = await previewOrder(p);
  expect(v.cart.eta?.minutes).toBe(28);
  for (const [time, code] of [
    [17, "QUOTE_CHANGED"],
    [21, "ETA_EXCEEDED"],
  ] as const) {
    await pool.query("update dishes set prep_minutes=$1 where id='D0618'", [
      time,
    ]);
    await expect(placeOrder(p, v.confirmation_id)).rejects.toMatchObject({
      code,
    });
  }
  await pool.query("update restaurants set is_open=false where id='R025'");
  await expect(placeOrder(p, v.confirmation_id)).rejects.toMatchObject({
    code: "RESTAURANT_CLOSED",
  });
  await seed();
  await edit(p.owner, { allergens: ["dairy"] });
  await expect(placeOrder(p, v.confirmation_id)).rejects.toMatchObject({
    code: "ALLERGEN_CONFLICT",
  });
  await updateCart(p, {
    cart_id: c.cart_id,
    expected_revision: 1,
    change: { kind: "remove_item", line_id: c.items[0].line_id },
  });
  await expect(placeOrder(p, v.confirmation_id)).rejects.toMatchObject({
    code: "STALE_CART",
  });
  expect(await count(p.owner)).toBe(0);
});
test("price changes under lock at unchanged total and expiry during wait", async () => {
  const p = await user();
  await addToCart(p, { dish_id: "D0001" });
  await addToCart(p, { dish_id: "D0003" });
  const v = await previewOrder(p);
  const conn = await pool.connect();
  try {
    await conn.query("begin");
    await conn.query(
      "update dishes set price=case id when 'D0001' then 342 else 344 end where id in ('D0001','D0003')",
    );
    const first = placeOrder(p, v.confirmation_id);
    await conn.query("select pg_sleep(0.1)");
    await conn.query("commit");
    await expect(first).rejects.toMatchObject({ code: "QUOTE_CHANGED" });
    const next = await previewOrder(p);
    await conn.query(
      "update previews set expires=floor(extract(epoch from clock_timestamp())*1000)+350 where id=$1",
      [next.confirmation_id],
    );
    await conn.query("begin");
    await conn.query("select * from dishes where id='D0001' for update");
    const second = placeOrder(p, next.confirmation_id);
    await conn.query("select pg_sleep(0.45)");
    await conn.query("commit");
    await expect(second).rejects.toMatchObject({
      code: "CONFIRMATION_EXPIRED",
    });
    expect(await count(p.owner)).toBe(0);
  } finally {
    await conn.query("rollback");
    conn.release();
  }
});
test("decision before expiry may commit after it", async () => {
  const p = await user();
  await addToCart(p, { dish_id: "D0001" });
  const v = await previewOrder(p);
  const conn = await pool.connect();
  try {
    await conn.query("begin");
    await conn.query("lock table orders in share mode");
    const exp = (
      await pool.query(
        "update previews set expires=floor(extract(epoch from clock_timestamp())*1000)+700 where id=$1 returning expires",
        [v.confirmation_id],
      )
    ).rows[0].expires;
    const placed = placeOrder(p, v.confirmation_id);
    await conn.query("select pg_sleep(0.8)");
    await conn.query("commit");
    expect(Date.parse((await placed).placed_at)).toBeLessThan(Number(exp));
    expect(await count(p.owner)).toBe(1);
  } finally {
    await conn.query("rollback");
    conn.release();
  }
});
test("exact threshold, protected snapshot and explicit independent approval bound to draft", async () => {
  const { p, agent, token } = await account(),
    other = await account();
  await pool.query("update dishes set price=2000 where id='D0001'");
  await addToCart(p, { dish_id: "D0001" });
  await placeOrder(p, (await previewOrder(p)).confirmation_id);
  await pool.query("update dishes set price=2000.01 where id='D0001'");
  await addToCart(p, { dish_id: "D0001" });
  const v = await previewOrder(p);
  const path = "/api/approval/" + v.confirmation_id;
  expect(JSON.stringify(v)).not.toContain("Lake View");
  expect((await agent.get(path).expect(200)).body.address).toBe("Lake View");
  await request(app)
    .post(path)
    .set("Authorization", "Bearer " + token)
    .set("Origin", "http://127.0.0.1:3000")
    .send({ approve: true })
    .expect(401);
  const approve = (a: typeof agent) =>
    a.post(path).set("Origin", "http://127.0.0.1:3000").send({ approve: true });
  await approve(other.agent).expect(404);
  await agent.post(path).send({ approve: true }).expect(403);
  await expect(placeOrder(p, v.confirmation_id)).rejects.toMatchObject({
    code: "APPROVAL_REQUIRED",
  });
  expect(await count(p.owner)).toBe(1);
  await approve(agent).expect(200);
  await approve(agent).expect(200);
  await edit(p.owner, { address: "Another address" });
  expect((await agent.get(path)).body.address).toBe("Lake View");
  await expect(placeOrder(p, v.confirmation_id)).rejects.toMatchObject({
    code: "QUOTE_CHANGED",
  });
  await addToCart(p, { dish_id: "D0001" });
  await expect(placeOrder(p, v.confirmation_id)).rejects.toMatchObject({
    code: "STALE_CART",
  });
  const fresh = await previewOrder(p);
  await expect(placeOrder(p, fresh.confirmation_id)).rejects.toMatchObject({
    code: "APPROVAL_REQUIRED",
  });
  await agent
    .post("/api/approval/" + fresh.confirmation_id)
    .set("Origin", "http://127.0.0.1:3000")
    .send({ approve: true })
    .expect(200);
  expect((await placeOrder(p, fresh.confirmation_id)).total).toBe(4000.02);
  expect(await count(p.owner)).toBe(2);
});
test.each(["profile", "closure", "draft"])(
  "placement waiting behind a committed %s change cannot use an earlier quote",
  async (kind) => {
    const p = await user();
    const c = await addToCart(p, { dish_id: "D0618" });
    const v = await previewOrder(p);
    const conn = await pool.connect();
    try {
      await conn.query("begin");
      if (kind === "profile")
        await conn.query(
          `update accounts set profile=jsonb_set(profile,'{allergens}','["dairy"]') where owner=$1`,
          [p.owner],
        );
      if (kind === "closure")
        await conn.query(
          "update restaurants set is_open=false where id='R025'",
        );
      if (kind === "draft")
        await conn.query(
          "update drafts set limits=$1,revision=revision+1 where owner=$2 and id=$3",
          [{ budget: { amount: 150, operator: "lt" } }, p.owner, c.cart_id],
        );
      const result = placeOrder(p, v.confirmation_id);
      let blocked = false;
      for (let i = 0; i < 60 && !blocked; i++) {
        const status = await conn.query(
          "select exists(select 1 from pg_locks where not granted and pg_backend_pid()=any(pg_blocking_pids(pid))) as blocked",
        );
        blocked = status.rows[0].blocked;
        if (!blocked) await conn.query("select pg_sleep(0.01)");
      }
      await conn.query("commit");
      await expect(result).rejects.toMatchObject({
        code:
          kind === "draft"
            ? "STALE_CART"
            : kind === "profile"
              ? "ALLERGEN_CONFLICT"
              : "RESTAURANT_CLOSED",
      });
      expect(blocked).toBe(true);
      expect(await count(p.owner)).toBe(0);
    } finally {
      conn.release(true);
    }
  },
);

test.each([0, 1])("G2 locked arrival at 19:15 plus %i ms", async (offset) => {
  const p = await user();
  const deadline = Date.parse("2026-12-24T19:15:00+05:30");
  let now = deadline - 29 * 60000;
  const timer = vi.spyOn(database, "clock").mockImplementation(async () => now);
  const conn = await pool.connect();
  try {
    await pool.query("update dishes set prep_minutes=16 where id='D0618'");
    const delivery = {
      kind: "arrive_by" as const,
      operator: "lte" as const,
      at: new Date(deadline).toISOString(),
    };
    const c = await addToCart(p, {
      dish_id: "D0618",
      initial_constraints: { delivery },
    });
    const v = await previewOrder(p);
    expect(v.cart.eta?.minutes).toBe(28);
    await conn.query("begin");
    await conn.query("select id from previews where id=$1 for update", [
      v.confirmation_id,
    ]);
    const pending = placeOrder(p, v.confirmation_id);
    let blocked = false;
    for (let i = 0; i < 100 && !blocked; i++) {
      blocked = (
        await conn.query(
          "select exists(select 1 from pg_locks where not granted and pg_backend_pid()=any(pg_blocking_pids(pid))) as blocked",
        )
      ).rows[0].blocked;
      if (!blocked) await conn.query("select pg_sleep(0.01)");
    }
    now += 60000 + offset;
    await conn.query("commit");
    if (!offset) {
      const placed = await pending;
      expect(placed.eta?.estimated_arrival_at).toBe(delivery.at);
      expect(Date.parse(placed.placed_at)).toBe(now);
    } else {
      await expect(pending).rejects.toMatchObject({ code: "ETA_EXCEEDED" });
      await expect(previewOrder(p)).rejects.toMatchObject({
        code: "ETA_EXCEEDED",
      });
      expect(await count(p.owner)).toBe(0);
      expect((await viewCart(p))?.revision).toBe(c.revision);
      await updateCart(p, {
        cart_id: c.cart_id,
        expected_revision: c.revision,
        change: {
          kind: "set_constraints",
          constraints: {
            delivery: {
              ...delivery,
              at: new Date(deadline + 60000).toISOString(),
            },
          },
        },
      });
      await expect(placeOrder(p, v.confirmation_id)).rejects.toMatchObject({
        code: "STALE_CART",
      });
      const fresh = await previewOrder(p);
      const placed = await placeOrder(p, fresh.confirmation_id);
      expect(placed.eta?.estimated_arrival_at).toBe(
        new Date(deadline + 1).toISOString(),
      );
    }
    expect(blocked).toBe(true);
    expect(await count(p.owner)).toBe(1);
  } finally {
    conn.release(true);
    timer.mockRestore();
    await seed();
  }
});

test.each(["address", "slower", "faster", "price", "expired"])(
  "G2 fixed decision rechecks %s against the displayed basket",
  async (change) => {
    const p = await user();
    let now = Date.parse("2026-12-24T18:30:00+05:30");
    const timer = vi
      .spyOn(database, "clock")
      .mockImplementation(async () => now);
    try {
      await pool.query("update dishes set prep_minutes=16 where id='D0618'");
      await addToCart(p, {
        dish_id: "D0618",
        initial_constraints: {
          delivery: { kind: "max_duration", minutes: 30 },
        },
      });
      const v = await previewOrder(p);
      expect(v.cart.eta?.minutes).toBe(28);
      if (change === "address")
        await edit(p.owner, { address: "New delivery address" });
      if (change === "price")
        await pool.query("update dishes set price=price+0.01 where id='D0618'");
      if (change === "slower" || change === "faster")
        await pool.query("update dishes set prep_minutes=$1 where id='D0618'", [
          change === "slower" ? 17 : 15,
        ]);
      if (change === "expired") now = Date.parse(v.expires_at);
      const current = await viewCart(p);
      expect(current?.checkout_eligible).toBe(true);
      if (change === "slower") expect(current?.eta?.minutes).toBe(29);
      let id = v.confirmation_id;
      if (change !== "faster") {
        await expect(placeOrder(p, id)).rejects.toMatchObject({
          code: change === "expired" ? "CONFIRMATION_EXPIRED" : "QUOTE_CHANGED",
        });
        expect(await count(p.owner)).toBe(0);
        id = (await previewOrder(p)).confirmation_id;
        expect(id).not.toBe(v.confirmation_id);
      }
      const order = await placeOrder(p, id);
      expect(order.eta?.minutes).toBe(
        change === "faster" ? 27 : current?.eta?.minutes,
      );
      expect(order.total).toBe(change === "price" ? 272.01 : 272);
      const stored = (
        await pool.query(
          "select confirmation,snapshot,destination from orders where owner=$1",
          [p.owner],
        )
      ).rows;
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({ confirmation: id, snapshot: order });
      if (change === "address")
        expect(stored[0].destination.address).toBe("New delivery address");
    } finally {
      timer.mockRestore();
      await seed();
    }
  },
);
