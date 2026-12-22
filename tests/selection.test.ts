import { test, expect, beforeEach, afterEach } from "vitest";
import { db, pool } from "../server/db/client.js";
import { seed } from "../server/catalogue/seed.js";
import { account, user } from "./helpers.js";
import {
  addToCart,
  updateCart,
  viewCart,
  add,
  update,
} from "../server/cart/service.js";
import { previewOrder } from "../server/checkout/service.js";
import {
  cleanupOperations,
  registerOperation,
  resolveOrFence,
  hasProof,
} from "../server/cart/operations.js";
import { termsMatch, guardedLimits } from "../server/cart/selection.js";
import { compare } from "../server/catalogue/eta.js";
import { edit } from "../server/identity/service.js";
import type { PoolClient } from "pg";
import type { ExpectedSelection } from "../server/cart/selection.js";
beforeEach(async () => {
  await seed();
});
afterEach(async () => {
  await seed();
});

function quote(): ExpectedSelection {
  return {
    offer_id: crypto.randomUUID(),
    expires_at: new Date(Date.now() + 300000).toISOString(),
    restaurant_id: "R079",
    restaurant_name: "Spice Kitchen 79",
    dish_id: "D1955",
    dish_name: "Rasmalai",
    quantity: 1,
    unit_price: 148,
    lines: [{ dish_id: "D1955", quantity: 1, unit_price: 148 }],
    basket_total: 148,
    basket_minutes: 44,
    location_basis: "city_reference",
    pending_constraints: { budget: { amount: 300, operator: "lt" } },
  };
}
function command(q = quote()) {
  return { dish_id: q.dish_id, expected_cart: null, expected_selection: q };
}
async function waiting(c: PoolClient, blocker?: number) {
  for (let n = 0; n < 120; n++) {
    const q = await c.query(
      "select pid from pg_locks where not granted and coalesce($1::int,pg_backend_pid())=any(pg_blocking_pids(pid))",
      [blocker ?? null],
    );
    if (q.rowCount) return Number(q.rows[0].pid);
    await c.query("select pg_sleep(0.01)");
  }
  throw Error("No observed lock contention");
}
test("guarded price race", async () => {
  const p = await user(),
    conn = await pool.connect();
  try {
    await conn.query("begin");
    await conn.query("update dishes set price=160 where id='D1955'");
    const write = addToCart(p, command());
    const assertion = expect(write).rejects.toMatchObject({
      code: "QUOTE_CHANGED",
    });
    assertion.catch(() => {});
    await waiting(conn);
    await conn.query("commit");
    await assertion;
    expect(await viewCart(p)).toBeNull();
  } finally {
    conn.release(true);
  }
});
test("declined replacement preserves the old review and a guarded switch commits limits once", async () => {
  const { p, agent } = await account();
  const before = await addToCart(p, { dish_id: "D0001" });
  const v = await previewOrder(p);
  const change = {
    cart_id: before.cart_id,
    expected_revision: before.revision,
    change: { kind: "switch_restaurant" as const, dish_id: "D1955" },
    expected_selection: quote(),
  };
  await expect(
    updateCart(p, {
      ...change,
      expected_selection: { ...quote(), basket_total: 147 },
    }),
  ).rejects.toMatchObject({ code: "QUOTE_CHANGED" });
  const stable = await viewCart(p);
  expect(stable).toMatchObject({
    items: before.items,
    revision: before.revision,
    constraints: before.constraints,
  });
  const review = await agent
    .get("/api/approval/" + v.confirmation_id)
    .expect(200);
  expect(review.body.cart).toEqual(v.cart);
  const switched = await updateCart(p, change);
  expect(switched).toMatchObject({
    revision: before.revision + 1,
    total: 148,
    constraints: { budget: { amount: 300, operator: "lt" } },
  });
});
test("guards reject changed basis, terms, lower price, omitted version and eligibility changes", async () => {
  const p = await user();
  for (const change of [
    { location_basis: "address" as const },
    { dish_name: "other" },
    { quantity: 2 },
    { basket_minutes: 43 },
    { restaurant_name: "other" },
  ]) {
    await expect(
      addToCart(p, command({ ...quote(), ...change })),
    ).rejects.toMatchObject({ code: "QUOTE_CHANGED" });
  }
  await expect(
    addToCart(p, { dish_id: "D1955", expected_selection: quote() }),
  ).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
  await pool.query("update dishes set price=147 where id='D1955'");
  await expect(addToCart(p, command())).rejects.toMatchObject({
    code: "QUOTE_CHANGED",
  });
  await edit(p.owner, { allergens: ["dairy"] });
  await expect(addToCart(p, command())).rejects.toMatchObject({
    code: "ALLERGEN_CONFLICT",
  });
  expect(await viewCart(p)).toBeNull();
});
test("deadline is checked after waiting on the catalogue", async () => {
  const p = await user(),
    c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("select id from dishes where id='D1955' for update");
    const end = Date.now() + 700;
    const result = addToCart(
      p,
      command({ ...quote(), expires_at: new Date(end).toISOString() }),
    ).catch((e) => e);
    await waiting(c);
    expect(Date.now()).toBeLessThan(end);
    await c.query("select pg_sleep_until(to_timestamp($1/1000.0))", [end + 1]);
    await c.query("commit");
    expect(await result).toMatchObject({ code: "QUOTE_CHANGED" });
    expect(await viewCart(p)).toBeNull();
  } finally {
    c.release(true);
  }
});
test("owner-exclusive receipt survives external edits, expires and never reopens", async () => {
  const p = await user(),
    other = await user();
  const cart = await addToCart(p, { dish_id: "D0001", request_id: "public" });
  const change = {
    kind: "set_quantity" as const,
    line_id: cart.items[0].line_id,
    quantity: 2,
  };
  const key = crypto.randomUUID();
  const cmd = update.parse({
    operation_id: key,
    cart_id: cart.cart_id,
    expected_revision: cart.revision,
    change,
  });
  await db.transaction((tx) =>
    registerOperation(tx, p.owner, "update_cart", cmd),
  );
  expect((await updateCart(p, cmd))?.items[0].quantity).toBe(2);
  await addToCart(p, { dish_id: "D0001" });
  const lookup = (owner: string) =>
    db.transaction((tx) => resolveOrFence(tx, owner, key));
  expect(await lookup(other.owner)).toEqual({ status: "unresolved" });
  expect(await lookup(p.owner)).toMatchObject({
    status: "committed",
    result: { quantity: 2, changed: true },
  });
  expect((await viewCart(p))?.items[0].quantity).toBe(3);
  await expect(updateCart(p, cmd)).rejects.toMatchObject({
    code: "REQUEST_ID_CONFLICT",
  });
  await pool.query(
    "update cart_operations set decided=floor(extract(epoch from clock_timestamp())*1000)-86400000 where owner=$1",
    [p.owner],
  );
  expect(await lookup(p.owner)).toEqual({ status: "closed" });
  await pool.query(
    "update receipts set expires=clock_timestamp() where owner=$1 and key='public'",
    [p.owner],
  );
  await cleanupOperations();
  const {
    rows: [row],
  } = await pool.query(
    "select command,result from cart_operations where owner=$1",
    [p.owner],
  );
  expect(row).toEqual({ command: null, result: null });
  expect(
    (
      await pool.query(
        "select 1 from receipts where owner=$1 and key='public'",
        [p.owner],
      )
    ).rowCount,
  ).toBe(1);
  await expect(
    db.transaction((tx) => registerOperation(tx, p.owner, "update_cart", cmd)),
  ).rejects.toMatchObject({ code: "REQUEST_ID_CONFLICT" });
  expect((await viewCart(p))?.items[0].quantity).toBe(3);
});
test("registration is mandatory, binds command, supports fencing and address reversal", async () => {
  const { p } = await account(),
    key = crypto.randomUUID();
  const cmd = add.parse({ ...command(), operation_id: key });
  await expect(addToCart(p, cmd)).rejects.toMatchObject({
    code: "REQUEST_ID_CONFLICT",
  });
  await db.transaction((tx) =>
    registerOperation(tx, p.owner, "add_to_cart", cmd, {
      destinationRevision: "0",
      prompt: "selection",
      offer: cmd.expected_selection!.offer_id,
      spice: 0,
    }),
  );
  await expect(addToCart(p, { ...cmd, quantity: 2 })).rejects.toMatchObject({
    code: "REQUEST_ID_CONFLICT",
  });
  await edit(p.owner, { address: "B" });
  await edit(p.owner, { address: "Lake View" });
  await expect(addToCart(p, cmd)).rejects.toMatchObject({
    code: "QUOTE_CHANGED",
  });
  expect(
    await db.transaction((tx) => resolveOrFence(tx, p.owner, key)),
  ).toEqual({ status: "closed" });
  await expect(addToCart(p, cmd)).rejects.toMatchObject({
    code: "REQUEST_ID_CONFLICT",
  });
  expect(await viewCart(p)).toBeNull();
});

const target = {
  dish_id: "D1955",
  name: "Rasmalai",
  restaurant_id: "R079",
  restaurant: "Spice Kitchen 79",
  spice: 0,
};
const witness = { destinationRevision: "0", prompt: crypto.randomUUID() };
const changes = [
  "address",
  "price",
  "original spice",
  "selected spice",
] as const;
test.each(changes)(
  "locked %s serializes before and after selection",
  async (field) => {
    for (const editFirst of [true, false]) {
      await seed();
      const p = await user();
      const swap = field.endsWith("spice");
      const before = swap ? await addToCart(p, { dish_id: "D0618" }) : null;
      const id = crypto.randomUUID();
      const expected = quote();
      if (before)
        Object.assign(expected, {
          dish_id: "D0602",
          dish_name: "Paneer Butter Masala",
          restaurant_id: "R025",
          restaurant_name: "Dosa Co 25",
          unit_price: 272,
          basket_total: 272,
          basket_minutes: 32,
          lines: [{ dish_id: "D0602", quantity: 1, unit_price: 272 }],
        });
      const binding = {
        ...witness,
        offer: expected.offer_id,
        ...(before
          ? {
              spice: 1,
              milderThan: { dish_id: "D0618", spice: 4 },
            }
          : target),
      };
      const input = before
        ? update.parse({
            operation_id: id,
            cart_id: before.cart_id,
            expected_revision: before.revision,
            change: {
              kind: "swap_item",
              dish_id: "D0602",
              line_id: before.items[0].line_id,
            },
            expected_selection: expected,
          })
        : add.parse({ ...command(expected), operation_id: id });
      await db.transaction((tx) =>
        registerOperation(
          tx,
          p.owner,
          before ? "update_cart" : "add_to_cart",
          input,
          binding,
        ),
      );
      const write = () =>
        "change" in input ? updateCart(p, input) : addToCart(p, input);
      const revise = (c: Pick<PoolClient, "query">) =>
        field === "address"
          ? c.query(
              "update accounts set profile=jsonb_set(profile,'{address}',to_jsonb('Changed'::text)) where owner=$1",
              [p.owner],
            )
          : c.query(
              field === "price"
                ? "update dishes set price=160 where id='D1955'"
                : field === "original spice"
                  ? "update dishes set spice_level=1 where id='D0618'"
                  : "update dishes set spice_level=4 where id='D0602'",
            );
      const gate = await pool.connect();
      try {
        await gate.query("begin");
        if (editFirst) await revise(gate);
        else await gate.query("lock table drafts in share mode");
        const action = write().catch((e) => e);
        const writer = await waiting(gate);
        const later = editFirst ? undefined : revise(pool);
        if (later) await waiting(gate, writer);
        await gate.query("commit");
        const result = await action;
        await later;
        const history = await db.transaction((tx) =>
          resolveOrFence(tx, p.owner, id),
        );
        if (editFirst) {
          expect(result).toMatchObject({ code: "QUOTE_CHANGED" });
          const current = await viewCart(p);
          expect(current?.revision).toBe(before?.revision);
          expect(current?.items).toEqual(before?.items);
          expect(history.status).toBe("closed");
        } else {
          expect(result).toMatchObject({
            total: expected.basket_total,
            revision: (before?.revision ?? 0) + 1,
          });
          expect(history.status).toBe("committed");
        }
      } finally {
        gate.release(true);
      }
    }
  },
  15000,
);

test("immediate selection binds its target, fails on rename or missing row, and stores only an add pointer", async () => {
  const p = await user();
  for (const mode of ["rename", "missing", "ok"]) {
    const id = crypto.randomUUID();
    const cmd = add.parse({
      operation_id: id,
      expected_cart: null,
      dish_id: mode === "missing" ? "D9999" : target.dish_id,
      request_id: id,
    });
    await db.transaction((tx) =>
      registerOperation(tx, p.owner, "add_to_cart", cmd, {
        ...witness,
        ...target,
        dish_id: cmd.dish_id,
      }),
    );
    if (mode === "rename") {
      await pool.query("update dishes set name='Different' where id='D1955'");
      await expect(addToCart(p, cmd)).rejects.toMatchObject({
        code: "QUOTE_CHANGED",
      });
      await seed();
    } else if (mode === "missing") {
      await expect(addToCart(p, cmd)).rejects.toMatchObject({
        code: "DISH_NOT_FOUND",
      });
    } else {
      expect((await addToCart(p, cmd)).total).toBe(148);
      const receipt = await pool.query(
        "select command from receipts where owner=$1 and key=$2",
        [p.owner, id],
      );
      expect(receipt.rows).toEqual([{ command: { operation_id: id } }]);
      await pool.query(
        "update cart_operations set decided=decided-86400000 where owner=$1 and id=$2",
        [p.owner, id],
      );
      await pool.query(
        "update receipts set expires=clock_timestamp() where owner=$1 and key=$2",
        [p.owner, id],
      );
      await cleanupOperations();
      expect(
        (
          await pool.query(
            "select command,binding,result,status from cart_operations where owner=$1 and id=$2",
            [p.owner, id],
          )
        ).rows,
      ).toEqual([
        { command: null, binding: null, result: null, status: "committed" },
      ]);
      expect(
        (
          await pool.query("select 1 from receipts where owner=$1 and key=$2", [
            p.owner,
            id,
          ])
        ).rowCount,
      ).toBe(0);
      await expect(addToCart(p, cmd)).rejects.toMatchObject({
        code: "REQUEST_ID_CONFLICT",
      });
      expect((await viewCart(p))?.total).toBe(148);
      continue;
    }
    expect(await viewCart(p)).toBeNull();
    expect(
      await db.transaction((tx) => resolveOrFence(tx, p.owner, id)),
    ).toEqual({ status: "closed" });
  }
});

test("basket ETA tolerates 20 to 21 under 40, accepts faster delivery and rejects offsetting prices", async () => {
  for (const mode of ["offset", "faster", "same"]) {
    const p = await user();
    await pool.query(
      "update dishes set price=272,prep_minutes=case id when 'D0602' then 28 else 8 end where id in ('D0602','D0618')",
    );
    const before = await addToCart(p, { dish_id: "D0602" });
    expect(before.eta?.minutes).toBe(40);
    const q = {
      ...quote(),
      restaurant_id: "R025",
      restaurant_name: "Dosa Co 25",
      dish_name: "Kadai Paneer (Regular)",
      dish_id: "D0618",
      unit_price: 272,
      basket_total: 544,
      basket_minutes: 40,
      pending_constraints: {},
      lines: ["D0618", "D0602"].map((dish_id) => ({
        dish_id,
        unit_price: 272,
        quantity: 1,
      })),
    };
    await pool.query("update dishes set prep_minutes=9 where id='D0618'");
    if (mode === "offset")
      await pool.query(
        "update dishes set price=case id when 'D0602' then 271 else 273 end where id in ('D0602','D0618')",
      );
    if (mode === "faster")
      await pool.query("update dishes set prep_minutes=27 where id='D0602'");
    const cmd = {
      ...command(q),
      expected_cart: { cart_id: before.cart_id, revision: before.revision },
    };
    if (mode === "offset") {
      await expect(addToCart(p, cmd)).rejects.toMatchObject({
        code: "QUOTE_CHANGED",
      });
      expect((await viewCart(p))?.revision).toBe(before.revision);
    } else {
      expect((await addToCart(p, cmd)).eta?.minutes).toBe(
        mode === "same" ? 40 : 39,
      );
      await expect(addToCart(p, cmd)).rejects.toMatchObject({
        code: "STALE_CART",
      });
      expect((await viewCart(p))?.revision).toBe(before.revision + 1);
    }
  }
});

test("every immediate command needs a trusted selection, even without a displayed offer", async () => {
  const p = await user(),
    cmd = add.parse({
      operation_id: crypto.randomUUID(),
      expected_cart: null,
      dish_id: "D1955",
    });
  await expect(
    db.transaction((tx) =>
      registerOperation(tx, p.owner, "add_to_cart", cmd, witness),
    ),
  ).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
});
test("guard-only keyed adds keep public replay but do not retain expired selection details", async () => {
  const p = await user();
  const input = { ...command(), request_id: "guarded-public" };
  const first = await addToCart(p, input);
  expect((await addToCart(p, input)).revision).toBe(first.revision);
  await pool.query(
    "update receipts set expires=clock_timestamp() where owner=$1",
    [p.owner],
  );
  await cleanupOperations();
  expect(
    (
      await pool.query(
        "select 1 from receipts where owner=$1 and command ? 'expected_selection'",
        [p.owner],
      )
    ).rowCount,
  ).toBe(0);
});
test("no-op, closed draft, rollback and a foreign fence all preserve exactly one outcome", async () => {
  const p = await user(),
    other = await user();
  const first = await addToCart(p, {
    dish_id: "D1955",
    initial_constraints: { budget: { amount: 200, operator: "lte" } },
  });
  for (const units of [2, 1, 0]) {
    const id = crypto.randomUUID();
    const cmd = update.parse({
      cart_id: first.cart_id,
      expected_revision: first.revision,
      operation_id: id,
      change: units
        ? {
            kind: "set_quantity",
            line_id: first.items[0].line_id,
            quantity: units,
          }
        : { kind: "clear_cart" },
    });
    const register = () =>
      db.transaction((tx) =>
        registerOperation(tx, p.owner, "update_cart", cmd),
      );
    const history = (owner: string) =>
      db.transaction((tx) => resolveOrFence(tx, owner, id));
    await register();
    await expect(register()).rejects.toMatchObject({
      code: "REQUEST_ID_CONFLICT",
    });
    expect(await history(other.owner)).toEqual({ status: "unresolved" });
    if (units === 2) {
      await expect(updateCart(p, cmd)).rejects.toMatchObject({
        code: "BUDGET_EXCEEDED",
      });
      expect(
        (
          await pool.query(
            "select status,result from cart_operations where owner=$1 and id=$2",
            [p.owner, id],
          )
        ).rows,
      ).toEqual([{ status: "pending", result: null }]);
      expect(await history(p.owner)).toEqual({ status: "closed" });
    } else {
      await updateCart(p, cmd);
      const version = { id: first.cart_id, revision: first.revision };
      expect(await history(p.owner)).toMatchObject({
        status: "committed",
        result: {
          before: version,
          after: units ? version : null,
          changed: !units,
          effect: cmd.change.kind,
        },
      });
    }
    await expect(updateCart(p, cmd)).rejects.toMatchObject({
      code: "REQUEST_ID_CONFLICT",
    });
    const cart = await viewCart(p);
    if (units) expect(cart?.revision).toBe(first.revision);
    else expect(cart).toBeNull();
  }
});

test("P3 compares 1,024 switch decisions and 864 whole-basket terms against the finite specification", async () => {
  const sample = await addToCart(await user(), { dish_id: "D1955" });
  const offer = quote();
  const decision = Date.parse(offer.expires_at) - 1;
  expect(termsMatch(offer, sample, decision + 1)).toBe(false);
  function matches(
    display: number,
    price: number,
    quantity: number,
    minutes: number,
    actual: number,
    basis: boolean,
    lines: boolean,
    eligible: boolean,
  ) {
    const shown = {
      ...offer,
      unit_price: display,
      quantity,
      basket_total: display * quantity,
      basket_minutes: minutes,
      lines: [{ dish_id: "D1955", quantity, unit_price: display }],
    };
    const cart = {
      ...sample,
      items: [
        {
          ...sample.items[0],
          dish_id: lines ? "D1955" : "D9999",
          unit_price: price,
          quantity,
          line_total: price * quantity,
        },
      ],
      total: price * quantity,
      checkout_eligible: eligible,
      eta: {
        ...sample.eta!,
        minutes: actual,
        location_basis: basis
          ? ("city_reference" as const)
          : ("address" as const),
      },
    };
    return termsMatch(shown, cart, decision);
  }
  let switches = 0,
    changed = 0,
    baskets = 0;
  for (const amount of [250, 500])
    for (const display of [148, 160])
      for (const price of [148, 160])
        for (const quantity of [1, 2])
          for (let bits = 0; bits < 64; bits++) {
            const [version, owner, choice, accept, eligible, basis] = [
              1, 2, 4, 8, 16, 32,
            ].map((bit) => !!(bits & bit));
            const limit = guardedLimits(
              { budget: { operator: "lt", amount } },
              offer,
            ).budget!;
            const affordable = compare(
              price * quantity,
              limit.amount,
              limit.operator,
            );
            const passes = matches(
              display,
              price,
              quantity,
              44,
              44,
              basis,
              true,
              eligible && affordable,
            );
            const before = { revision: 7, total: 400 };
            const after =
              version && owner && choice && accept && passes
                ? { revision: 8, total: price * quantity }
                : before;
            const allowed =
              bits === 63 &&
              display === price &&
              price * quantity < amount &&
              price * quantity < 300;
            expect(after.revision).toBe(allowed ? 8 : 7);
            if (!accept) expect(after).toBe(before);
            switches++;
            if (after !== before) changed++;
          }
  for (const kept of [0, 20, 40])
    for (const shown of [20, 40])
      for (const actual of [19, 20, 21, 39, 40, 41])
        for (const price of [147, 148, 160])
          for (let bits = 0; bits < 8; bits++) {
            const quoted = Math.max(kept, shown);
            expect(
              matches(
                148,
                price,
                1,
                quoted,
                Math.max(kept, actual),
                !!(bits & 1),
                !!(bits & 2),
                !!(bits & 4),
              ),
            ).toBe(bits === 7 && price === 148 && actual <= quoted);
            baskets++;
          }
  expect({ switches, changed, baskets }).toEqual({
    switches: 1024,
    changed: 5,
    baskets: 864,
  });
});

test("P4a covers 72 histories including proof cutoff and late delivery", async () => {
  const other = await user();
  let histories = 0;
  for (const committed of [false, true])
    for (const external of ["unchanged", "edited", "closed"])
      for (const age of [86399999, 86400000, 86400001])
        for (const owner of [false, true])
          for (const fence of [false, true]) {
            const p = await user();
            const cart = await addToCart(p, { dish_id: "D1955" });
            const key = crypto.randomUUID();
            const cmd = update.parse({
              operation_id: key,
              cart_id: cart.cart_id,
              expected_revision: cart.revision,
              change: {
                kind: "set_quantity",
                line_id: cart.items[0].line_id,
                quantity: 2,
              },
            });
            await db.transaction((tx) =>
              registerOperation(tx, p.owner, "update_cart", cmd),
            );
            const write = () => updateCart(p, cmd);
            if (committed) await write();
            if (external !== "unchanged")
              await updateCart(p, {
                cart_id: cart.cart_id,
                expected_revision: committed ? 2 : 1,
                change:
                  external === "edited"
                    ? {
                        kind: "set_quantity",
                        line_id: cart.items[0].line_id,
                        quantity: 3,
                      }
                    : { kind: "clear_cart" },
              });
            // Check the millisecond boundary exactly on the predicate. Leave fresh rows
            // fresh in PostgreSQL so test scheduling cannot consume their final millisecond.
            expect(hasProof(age)).toBe(age === 86399999);
            if (committed && age >= 86400000)
              await pool.query(
                "update cart_operations set decided=decided-$1::bigint where owner=$2 and id=$3",
                [age, p.owner, key],
              );
            if (committed || fence) {
              const seen = await db.transaction((tx) =>
                resolveOrFence(tx, owner ? p.owner : other.owner, key),
              );
              if (owner && committed && age < 86400000)
                expect(seen).toMatchObject({
                  status: "committed",
                  result: { quantity: 2 },
                });
              else
                expect(seen).toEqual({
                  status: owner ? "closed" : "unresolved",
                });
            }
            const late =
              !committed && !(owner && fence) && external === "unchanged";
            const attempts = await Promise.allSettled([write(), write()]);
            expect(
              attempts.filter((a) => a.status === "fulfilled"),
            ).toHaveLength(late ? 1 : 0);
            const current = await viewCart(p);
            expect(current?.items[0]?.quantity).toBe(
              external === "closed"
                ? undefined
                : external === "edited"
                  ? 3
                  : committed || late
                    ? 2
                    : 1,
            );
            histories++;
          }
  expect(histories).toBe(72);
}, 30000);
