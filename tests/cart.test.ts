import { test, beforeAll, expect } from "vitest";
import { user } from "./helpers.js";
import { seed } from "../server/catalogue/seed.js";
import { pool } from "../server/db/client.js";
import { addToCart, updateCart, viewCart } from "../server/cart/service.js";
import { searchRestaurants } from "../server/catalogue/service.js";
import { edit } from "../server/identity/service.js";
import { app } from "../server/app.js";
import request from "supertest";
beforeAll(async () => {
  await seed();
  await pool.query(
    "update dishes set price=case when id='D0005' then 160 else 200 end where id in ('D0005','D0006')",
  );
});
const cap = (amount: number) => ({
  budget: { operator: "lt" as const, amount },
});
const ref = (c: { cart_id: string; revision: number }) => ({
  cart_id: c.cart_id,
  expected_revision: c.revision,
});
test.each([
  ["lt", 368.01, true],
  ["lt", 368, false],
  ["lte", 368, true],
  ["lte", 367.99, false],
  ["lt", 300, false],
] as const)(
  "DR2 full basket of two ₹184 portions with %s %s",
  async (operator, amount, allowed) => {
    const p = await user();
    const budget = { amount, operator };
    const cart = await addToCart(p, {
      dish_id: "D1205",
      initial_constraints: { budget },
    });
    expect(cart.total).toBe(184);
    const edit = updateCart(p, {
      ...ref(cart),
      change: {
        kind: "set_quantity",
        line_id: cart.items[0].line_id,
        quantity: 2,
      },
    });
    if (allowed) await expect(edit).resolves.toMatchObject({ total: 368 });
    else await expect(edit).rejects.toMatchObject({ code: "BUDGET_EXCEEDED" });
    expect(await viewCart(p)).toMatchObject({
      revision: allowed ? 2 : 1,
      total: allowed ? 368 : 184,
      constraints: { budget },
    });
  },
);
test("full total validation and request replay never touch successor", async () => {
  const p = await user(),
    cmd = {
      dish_id: "D0005",
      expected_cart: null,
      initial_constraints: cap(300),
      request_id: "abc",
    };
  const [c, retry] = await Promise.all([addToCart(p, cmd), addToCart(p, cmd)]);
  expect(c.total).toBe(160);
  expect(retry.revision).toBe(1);
  await expect(addToCart(p, { ...cmd, quantity: 2 })).rejects.toMatchObject({
    code: "REQUEST_ID_CONFLICT",
  });
  await expect(
    updateCart(p, {
      ...ref(c),
      change: {
        kind: "set_quantity",
        line_id: c.items[0].line_id,
        quantity: 2,
      },
    }),
  ).rejects.toMatchObject({ code: "BUDGET_EXCEEDED", details: { total: 320 } });
  expect(await viewCart(p)).toMatchObject({ revision: 1, total: 160 });
  expect(
    (
      await searchRestaurants(p, { query: "Mysore Masala Dosa" })
    ).restaurants.some((r) => r.restaurant_id === "R001"),
  ).toBe(false);
  await updateCart(p, { ...ref(c), change: { kind: "clear_cart" } });
  const next = await addToCart(p, { dish_id: "D0001" });
  await expect(addToCart(p, cmd)).rejects.toMatchObject({ code: "STALE_CART" });
  await expect(
    addToCart(p, {
      dish_id: "D0001",
      expected_cart: { cart_id: c.cart_id, revision: c.revision },
    }),
  ).rejects.toMatchObject({ code: "STALE_CART" });
  expect(await viewCart(p)).toMatchObject({
    cart_id: next.cart_id,
    total: 343,
    revision: 1,
  });
  await request(app)
    .post("/api/eval/token")
    .send({ text: "x".repeat(65536) })
    .expect(413);
});
test("tighten, partial repair, last removal and clear", async () => {
  const p = await user();
  let c = await addToCart(p, { dish_id: "D0006", quantity: 3 });
  expect(c.total).toBe(600);
  c = (await updateCart(p, {
    ...ref(c),
    change: { kind: "set_constraints", constraints: cap(250) },
  }))!;
  const line_id = c.items[0].line_id;
  for (const quantity of [2, 1]) {
    c = (await updateCart(p, {
      ...ref(c),
      change: { kind: "set_quantity", line_id, quantity },
    }))!;
    expect(c).toMatchObject({
      total: quantity * 200,
      checkout_eligible: quantity === 1,
    });
  }
  c = (await updateCart(p, {
    ...ref(c),
    change: { kind: "remove_item", line_id },
  }))!;
  expect(c).toMatchObject({
    restaurant_id: null,
    items: [],
    constraints: cap(250),
  });
  expect(
    await updateCart(p, { ...ref(c), change: { kind: "clear_cart" } }),
  ).toBeNull();
  expect(await viewCart(p)).toBeNull();
});
test("duplicate names, foreign line, invalid swap, guarded switch and stale edits", async () => {
  const p = await user(),
    other = await user();
  const first = await addToCart(p, {
    dish_id: "D0003",
    initial_constraints: cap(800),
  });
  const c = await addToCart(p, { dish_id: "D0004" });
  expect(c.items).toHaveLength(2);
  const foreign = await addToCart(other, { dish_id: "D0003" });
  await expect(
    updateCart(p, {
      ...ref(c),
      change: { kind: "remove_item", line_id: foreign.items[0].line_id },
    }),
  ).rejects.toMatchObject({ code: "CART_LINE_NOT_FOUND" });
  await expect(
    updateCart(p, {
      ...ref(c),
      change: {
        kind: "swap_item",
        line_id: c.items[0].line_id,
        dish_id: "D0002",
      },
    }),
  ).rejects.toMatchObject({ code: "DIET_CONFLICT" });
  await expect(addToCart(p, { dish_id: "D0618" })).rejects.toMatchObject({
    code: "RESTAURANT_SWITCH_REQUIRED",
  });
  const change = { kind: "switch_restaurant" as const, dish_id: "D0618" };
  await expect(updateCart(p, { ...ref(first), change })).rejects.toMatchObject({
    code: "STALE_CART",
  });
  await expect(
    updateCart(p, { ...ref(c), change: { ...change, quantity: 3 } }),
  ).rejects.toMatchObject({ code: "BUDGET_EXCEEDED" });
  expect(await viewCart(p)).toMatchObject({ revision: 2, items: c.items });
  expect(await updateCart(p, { ...ref(c), change })).toMatchObject({
    revision: 3,
    restaurant_id: "R025",
    constraints: cap(800),
    total: 272,
  });
});
test("profile and request intersect, unknown restrictions fail closed, repair remains possible", async () => {
  for (const [allergen, code] of [
    ["peanut", "ALLERGEN_CONFLICT"],
    [" Peanuts ", "ALLERGEN_CONFLICT"],
    ["nuts", "ALLERGEN_UNVERIFIED"],
  ]) {
    const p = await user({ allergens: [allergen] });
    await expect(addToCart(p, { dish_id: "D0010" })).rejects.toMatchObject({
      code,
    });
    expect(await viewCart(p)).toBeNull();
  }
  const p = await user();
  await expect(
    addToCart(p, { dish_id: "D0002", initial_constraints: { diet: "nonveg" } }),
  ).rejects.toMatchObject({ code: "DIET_CONFLICT" });
  await expect(
    addToCart(p, {
      dish_id: "D0003",
      initial_constraints: { exclude_allergens: ["Tree nuts"] },
    }),
  ).rejects.toMatchObject({ code: "ALLERGEN_CONFLICT" });
  const c = await addToCart(p, { dish_id: "D0618", quantity: 2 });
  await edit(p.owner, { allergens: ["dairy"] });
  const change = {
    kind: "set_quantity" as const,
    line_id: c.items[0].line_id,
    quantity: 3,
  };
  await expect(updateCart(p, { ...ref(c), change })).rejects.toMatchObject({
    code: "ALLERGEN_CONFLICT",
  });
  expect(await viewCart(p)).toMatchObject({
    revision: 1,
    items: c.items,
    checkout_eligible: false,
  });
  expect(
    await updateCart(p, { ...ref(c), change: { ...change, quantity: 1 } }),
  ).toMatchObject({ revision: 2, total: 272 });
});

test("T2 standalone tightening blocks checkout but still permits quantity repair", async () => {
  const p = await user();
  const cart = await addToCart(p, { dish_id: "D0005", quantity: 2 });
  const blocked = await updateCart(p, {
    ...ref(cart),
    change: { kind: "set_constraints", constraints: cap(200) },
  });
  expect(blocked).toMatchObject({
    total: 320,
    checkout_eligible: false,
    blockers: ["BUDGET_EXCEEDED"],
  });
  const repaired = await updateCart(p, {
    ...ref(blocked!),
    change: {
      kind: "set_quantity",
      line_id: cart.items[0].line_id,
      quantity: 1,
    },
  });
  expect(repaired).toMatchObject({
    total: 160,
    checkout_eligible: true,
    constraints: cap(200),
  });
});
