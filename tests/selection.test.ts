import { test, expect, beforeEach, afterEach } from "vitest";
import { db, pool } from "../server/db/client.js";
import { claimRevision, dispatchEdit } from "../server/genie/turns.js";
import { consentFor } from "../server/genie/consent.js";
import type { Call } from "../server/genie/client.js";
import { seed } from "../server/catalogue/seed.js";
import { account, user } from "./helpers.js";
import {
  addToCart,
  updateCart,
  viewCart,
  add,
  update,
} from "../server/cart/service.js";
import { previewOrder, placeOrder } from "../server/checkout/service.js";
import { references } from "../server/catalogue/eta.js";
import type { RevisionTerms } from "../server/genie/consent.js";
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

test("T1 ordinary pending constraints cannot raise a cap or inject revision authority", async () => {
  const before = { budget: { operator: "lte" as const, amount: 200 } };
  const proposed = {
    ...quote(),
    pending_constraints: { budget: { amount: 230, operator: "lte" as const } },
  };
  expect(guardedLimits(before, proposed)).toEqual(before);
  for (const key of [
    "binding",
    "revision",
    "revision_digest",
    "approved",
    "consent",
  ]) {
    expect(add.safeParse({ ...command(proposed), [key]: true }).success).toBe(
      false,
    );
    expect(add.safeParse(command({ ...proposed, [key]: true })).success).toBe(
      false,
    );
  }
  const p = await user();
  await expect(
    addToCart(p, { ...command(proposed), operation_id: crypto.randomUUID() }),
  ).rejects.toMatchObject({ code: "REQUEST_ID_CONFLICT" });
  expect(await viewCart(p)).toBeNull();
});
test.each([
  "unconsumed",
  "changed quantity",
  "wrong owner",
  "wrong destination",
  "missing switch",
])(
  "T1 registration rejects %s without creating a pending edit",
  async (variant) => {
    const p = await user();
    const q = quote();
    delete q.pending_constraints;
    const event_id = crypto.randomUUID(),
      prompt_id = crypto.randomUUID();
    const cross = variant === "missing switch";
    const cart = {
      cart_id: crypto.randomUUID(),
      revision: 1,
      restaurant_id: cross ? "R025" : q.restaurant_id,
    };
    const terms = {
      cart,
      quote: q,
      destinationRevision: "0",
      before: { budget: { operator: "lt" as const, amount: 140 } },
      changes: { budget: { operator: "lte" as const, amount: 148 } },
    };
    const binding = {
      prompt: prompt_id,
      offer: q.offer_id,
      dish_id: q.dish_id,
      name: q.dish_name,
      restaurant_id: q.restaurant_id,
      restaurant: q.restaurant_name,
      spice: 0,
      destinationRevision: variant === "wrong destination" ? "1" : "0",
      revision: { event_id, prompt_id, terms, request: crypto.randomUUID() },
    };
    const operation_id = crypto.randomUUID();
    const cmd = cross
      ? update.parse({
          cart_id: cart.cart_id,
          expected_revision: 1,
          operation_id,
          expected_selection: q,
          change: { kind: "switch_restaurant", dish_id: q.dish_id },
        })
      : add.parse({
          operation_id,
          expected_cart: { cart_id: cart.cart_id, revision: 1 },
          expected_selection: q,
          dish_id: q.dish_id,
          quantity: variant === "changed quantity" ? 2 : 1,
          request_id: event_id,
        });
    const owner = variant === "wrong owner" ? (await user()).owner : p.owner;
    await expect(
      db.transaction((tx) =>
        registerOperation(
          tx,
          owner,
          cross ? "update_cart" : "add_to_cart",
          cmd,
          binding,
        ),
      ),
    ).rejects.toMatchObject({
      code: ["wrong owner", "unconsumed"].includes(variant)
        ? "STALE_CART"
        : "INVALID_ARGUMENT",
    });
    expect(
      (
        await pool.query(
          "select 1 from cart_operations where owner=$1 and id=$2",
          [owner, operation_id],
        )
      ).rowCount,
    ).toBe(0);
  },
);

async function proposal(cross = false) {
  const p = await user();
  const before = { budget: { amount: 200, operator: "lte" as const } };
  const cart = await addToCart(p, {
    dish_id: "D1955",
    initial_constraints: before,
  });
  const q = quote();
  delete q.pending_constraints;
  if (cross)
    Object.assign(q, {
      dish_id: "D0001",
      dish_name: "Mysore Masala Dosa",
      restaurant_id: "R001",
      restaurant_name: "Chaat Hub 1",
      unit_price: 343,
    });
  q.lines = [
    { dish_id: q.dish_id, unit_price: q.unit_price, quantity: cross ? 1 : 2 },
  ];
  q.basket_total = cross ? 343 : 296;
  q.basket_minutes = 60;
  return claimed(p, cart, q, before, {
    budget: { amount: q.basket_total, operator: "lte" },
  });
}

async function claimed(
  p: Awaited<ReturnType<typeof user>>,
  cart: Awaited<ReturnType<typeof addToCart>>,
  q: ExpectedSelection,
  before: RevisionTerms["before"],
  changes: RevisionTerms["changes"],
  remaining = 299900,
) {
  const owner = p.owner;
  const acknowledged = Date.now() + remaining - 300000,
    expires = acknowledged + 300000;
  q.expires_at = new Date(expires).toISOString();
  const version = { cart_id: cart.cart_id, revision: cart.revision };
  const terms = {
    before,
    changes,
    quote: q,
    cart: { ...version, restaurant_id: "R079" },
    destinationRevision: "0",
  };
  const pending = {
    owner,
    kind: "revision" as const,
    request: crypto.randomUUID(),
    id: crypto.randomUUID(),
    issued: acknowledged - 100,
    acknowledged,
    expires,
    terms,
  };
  const request = {
    origin: pending.request,
    event: pending.request,
    subject: { dish: q.dish_name },
    units: 1,
    limits: before,
    preferences: {},
    concerns: [],
  };
  const save = (pending: unknown) =>
    pool.query(
      "insert into conversations(owner,state) values($1,$2) on conflict(owner) do update set state=excluded.state",
      [owner, { pending, request }],
    );
  await save(pending);
  const event = {
    event_id: crypto.randomUUID(),
    prompt_id: pending.id,
    text: "yes",
  };
  const revision = await claimRevision(owner, event);
  const binding = {
    revision,
    prompt: pending.id,
    offer: q.offer_id,
    dish_id: q.dish_id,
    name: q.dish_name,
    restaurant_id: q.restaurant_id,
    restaurant: q.restaurant_name,
    spice: q.restaurant_id === "R001" ? 4 : 0,
    destinationRevision: "0",
  };
  const args = {
    expected_selection: q,
    expected_cart: version,
    dish_id: q.dish_id,
    quantity: 1,
    request_id: event.event_id,
  };
  const register = (
    operation_id = crypto.randomUUID(),
    changes = {},
    b = binding,
  ) =>
    db.transaction((tx) =>
      registerOperation(
        tx,
        owner,
        "add_to_cart",
        add.parse({ ...args, operation_id, ...changes }),
        b,
      ),
    );
  return { p, owner, cart, pending, save, event, binding, args, register };
}

test("T1 concurrent registrations spend one answer once even after fencing", async () => {
  const { owner, register, p, binding, cart } = await proposal();
  const race = await Promise.allSettled([register(), register()]);
  expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(race.find((r) => r.status === "rejected")?.reason).toMatchObject({
    code: "REQUEST_ID_CONFLICT",
  });
  const rows = (
    await pool.query(
      "select id,status,command,binding from cart_operations where owner=$1",
      [owner],
    )
  ).rows;
  expect(rows).toHaveLength(1);
  const [row] = rows;
  expect(row.binding).toEqual(binding);
  expect(row.status).toBe("pending");
  expect(row.command.cmd.expected_selection).toEqual(
    binding.revision.terms.quote,
  );
  expect(
    (
      await pool.query(
        "select operations,phase from genie_events where owner=$1",
        [owner],
      )
    ).rows,
  ).toEqual([{ operations: [row.id], phase: "editing" }]);
  await expect(register(row.id)).rejects.toMatchObject({
    code: "REQUEST_ID_CONFLICT",
  });
  await db.transaction((tx) => resolveOrFence(tx, owner, row.id));
  await expect(addToCart(p, row.command.cmd)).rejects.toMatchObject({
    code: "REQUEST_ID_CONFLICT",
  });
  await expect(register()).rejects.toMatchObject({
    code: "REQUEST_ID_CONFLICT",
  });
  expect(await viewCart(p)).toMatchObject({
    revision: cart.revision,
    total: 148,
  });
});

test("T1 real consent cannot be widened, replayed, redirected or dispatched under changed text", async () => {
  const { owner, p, binding, args, event, pending, save, register } =
    await proposal();
  for (const change of [
    { quantity: 2 },
    { expected_cart: null },
    { request_id: crypto.randomUUID() },
    {
      expected_selection: {
        ...args.expected_selection,
        pending_constraints: pending.terms.changes,
      },
    },
  ]) {
    await expect(register(undefined, change)).rejects.toMatchObject({
      code: "INVALID_ARGUMENT",
    });
  }
  const edited = structuredClone(binding);
  edited.revision.terms.changes.budget!.amount = 400;
  await expect(register(undefined, {}, edited)).rejects.toMatchObject({
    code: "REQUEST_ID_CONFLICT",
  });
  const never: Call = async () => {
    throw Error("must not dispatch");
  };
  await expect(
    dispatchEdit(
      owner,
      { ...event, text: "no" },
      {},
      never,
      "add_to_cart",
      args,
      binding,
    ),
  ).rejects.toMatchObject({ code: "REQUEST_ID_CONFLICT" });
  const { revision, ...legacy } = binding;
  await expect(
    dispatchEdit(owner, event, {}, never, "add_to_cart", args, legacy),
  ).rejects.toMatchObject({ code: "REQUEST_ID_CONFLICT" });
  await edit(owner, { address: "New address" });
  await expect(register()).rejects.toMatchObject({ code: "QUOTE_CHANGED" });
  await save(pending);
  for (const id of [event.event_id, crypto.randomUUID()])
    await expect(
      claimRevision(owner, { ...event, event_id: id }),
    ).rejects.toMatchObject({ code: "REQUEST_ID_CONFLICT" });
  expect(
    (
      await pool.query("select operations from genie_events where owner=$1", [
        owner,
      ])
    ).rows,
  ).toEqual([{ operations: [] }]);
  expect(
    (await pool.query("select id from cart_operations where owner=$1", [owner]))
      .rowCount,
  ).toBe(0);
  expect((await viewCart(p))?.total).toBe(148);
});

test("T1 restaurant switch requires two matching answers and sends neither on the wire", async () => {
  const { owner, p, event, pending, binding, save } = await proposal(true);
  const prior = consentFor({ ...event, owner }, pending, Date.now());
  const child = {
    ...pending,
    id: crypto.randomUUID(),
    kind: "revision_switch",
    prior,
  };
  const next = { ...event, event_id: crypto.randomUUID(), prompt_id: child.id };
  const args = {
    cart_id: pending.terms.cart.cart_id,
    expected_revision: pending.terms.cart.revision,
    change: { kind: "switch_restaurant", dish_id: "D0001", quantity: 1 },
    expected_selection: pending.terms.quote,
  };
  const sent: unknown[] = [];
  const call: Call = async (method, cmd) => {
    sent.push({ method, cmd });
    throw Error("transport stopped");
  };
  const dispatch = () =>
    dispatchEdit(owner, next, {}, call, "update_cart", args, binding);
  await expect(dispatch()).rejects.toMatchObject({
    code: "REQUEST_ID_CONFLICT",
  });
  await save({ ...child, prior: { ...prior, event_id: crypto.randomUUID() } });
  await expect(claimRevision(owner, next)).rejects.toMatchObject({
    code: "REQUEST_ID_CONFLICT",
  });
  await save(child);
  binding.revision = await claimRevision(owner, next);
  binding.prompt = child.id;
  await expect(dispatch()).rejects.toThrow("transport stopped");
  await expect(dispatch()).rejects.toMatchObject({
    code: "REQUEST_ID_CONFLICT",
  });
  const rows = (
    await pool.query("select operations from genie_events where owner=$1", [
      owner,
    ])
  ).rows;
  const id = rows[0].operations[0];
  expect(rows).toEqual([{ operations: [id] }, { operations: [id] }]);
  expect(sent).toEqual([
    { method: "update_cart", cmd: { ...args, operation_id: id } },
  ]);
  expect(await viewCart(p)).toMatchObject({
    restaurant_id: "R079",
    total: 148,
  });
});

test("T1 an intervening allergy hold invalidates a claimed answer", async () => {
  const { owner, register } = await proposal();
  await pool.query(
    "update conversations set state=state || $2::jsonb where owner=$1",
    [owner, { unresolved: "allergy" }],
  );
  await expect(register()).rejects.toMatchObject({ code: "STALE_OFFER" });
});
test("T1 policy failure rolls back spending and stale cart cannot reuse approval", async () => {
  const { owner, p, register, cart } = await proposal();
  await edit(owner, { allergens: ["dairy"] });
  await expect(register()).rejects.toMatchObject({ code: "ALLERGEN_CONFLICT" });
  expect(
    (
      await pool.query("select operations from genie_events where owner=$1", [
        owner,
      ])
    ).rows,
  ).toEqual([{ operations: [] }]);
  await edit(owner, { allergens: [] });
  await updateCart(p, {
    cart_id: cart.cart_id,
    expected_revision: cart.revision,
    change: {
      kind: "set_constraints",
      constraints: { budget: { amount: 195, operator: "lte" } },
    },
  });
  await expect(register()).rejects.toMatchObject({ code: "STALE_CART" });
});

test("T1 proof stays with its original owner and request even with valid cart terms", async () => {
  const first = await proposal(),
    other = await proposal();
  const replay = structuredClone(first.binding);
  replay.revision.terms.cart.cart_id = other.cart.cart_id;
  await expect(
    db.transaction((tx) =>
      registerOperation(
        tx,
        other.owner,
        "add_to_cart",
        add.parse({
          ...first.args,
          expected_cart: other.args.expected_cart,
          operation_id: crypto.randomUUID(),
        }),
        replay,
      ),
    ),
  ).rejects.toMatchObject({ code: "REQUEST_ID_CONFLICT" });
  await pool.query(
    "update conversations set state=jsonb_set(state,'{request,origin}',to_jsonb($2::text)) where owner=$1",
    [first.owner, crypto.randomUUID()],
  );
  await expect(first.register()).rejects.toMatchObject({
    code: "REQUEST_ID_CONFLICT",
  });
  await other.register();
});

type Scenario = "both" | "budget" | "time" | "operator" | "time operator";
async function registered(mode: Scenario = "both", remaining = 299900) {
  const { lat, lng } = references.Bengaluru;
  await pool.query("update restaurants set lat=$1,lng=$2 where id='R079'", [
    lat,
    lng,
  ]);
  await pool.query(
    "update dishes set price=40,prep_minutes=10 where id='D1951'",
  );
  await pool.query(
    "update dishes set price=180,prep_minutes=19 where id='D1955'",
  );
  const budget = { operator: "lte" as const, amount: 220 },
    delivery = {
      kind: "max_duration" as const,
      operator: "lte" as const,
      minutes: 20,
    };
  const before: RevisionTerms["before"] = {
    budget:
      mode === "operator"
        ? { ...budget, operator: "lt" }
        : mode === "time" || mode === "time operator"
          ? budget
          : { ...budget, amount: 200 },
    delivery:
      mode === "budget" || mode === "operator"
        ? delivery
        : {
            ...delivery,
            operator: "lt",
            minutes: mode === "time operator" ? 19 : 15,
          },
  };
  const changes: RevisionTerms["changes"] = {};
  if (mode === "both" || mode === "budget" || mode === "operator")
    changes.budget = budget;
  if (mode === "both" || mode === "time" || mode === "time operator")
    changes.delivery = {
      ...delivery,
      minutes: mode === "time operator" ? 19 : 20,
    };
  const p = await user(),
    cart = await addToCart(p, {
      dish_id: "D1951",
      initial_constraints: {
        ...before,
        diet: "veg",
        exclude_allergens: ["peanut"],
      },
    });
  const preview = await previewOrder(p);
  const q = quote();
  delete q.pending_constraints;
  q.unit_price = 180;
  q.basket_total = 220;
  q.basket_minutes = 19;
  q.lines = [
    { dish_id: "D1951", quantity: 1, unit_price: 40 },
    { dish_id: "D1955", quantity: 1, unit_price: 180 },
  ];
  const f = await claimed(p, cart, q, before, changes, remaining);
  const operation_id = crypto.randomUUID();
  await f.register(operation_id);
  const cmd = { ...f.args, operation_id };
  return {
    ...f,
    preview,
    cmd,
    execute: () => addToCart(p, cmd),
    expected: { ...cart.constraints, ...changes },
  };
}
async function snapshot(owner: string) {
  return (
    await pool.query(
      `select
 (select to_jsonb(d) from drafts d where owner=$1 and active) draft,
 (select jsonb_agg(v) from previews v where owner=$1) previews,
 (select count(*)::int from orders where owner=$1) orders,
 (select count(*)::int from receipts where owner=$1) receipts,
 (select status from cart_operations where owner=$1) status`,
      [owner],
    )
  ).rows[0];
}
test.each<Scenario>(["both", "budget", "time", "operator", "time operator"])(
  "T2 %s revision commits exact basket once and invalidates old preview",
  async (mode) => {
    const { p, owner, cart, execute, expected, preview, cmd } =
      await registered(mode);
    const result = await execute();
    expect(result).toMatchObject({
      revision: cart.revision + 1,
      total: 220,
      constraints: expected,
      eta: { minutes: 19 },
      items: [cart.items[0], { dish_id: "D1955", quantity: 1 }],
    });
    expect(await snapshot(owner)).toMatchObject({
      orders: 0,
      receipts: 1,
      status: "committed",
    });
    expect(
      (
        await pool.query(
          "select command from receipts where owner=$1 and key=$2",
          [owner, cmd.request_id],
        )
      ).rows,
    ).toEqual([{ command: { operation_id: cmd.operation_id } }]);
    await expect(execute()).rejects.toMatchObject({
      code: "REQUEST_ID_CONFLICT",
    });
    await expect(placeOrder(p, preview.confirmation_id)).rejects.toMatchObject({
      code: "STALE_CART",
    });
    expect(
      await db.transaction((tx) => resolveOrFence(tx, owner, cmd.operation_id)),
    ).toMatchObject({
      status: "committed",
      result: { before: { revision: 1 }, after: { revision: 2 }, total: 220 },
    });
  },
);
test("T2 late receipt failure rolls back draft and operation and leaves preview usable", async () => {
  const { p, owner, execute, preview } = await registered();
  const old = await snapshot(owner);
  await pool.query(
    `alter table receipts add constraint t2_fail_receipt check(owner <> '${owner}'::uuid) not valid`,
  );
  try {
    await expect(execute()).rejects.toMatchObject({
      cause: { constraint: "t2_fail_receipt" },
    });
  } finally {
    await pool.query("alter table receipts drop constraint t2_fail_receipt");
  }
  expect(await snapshot(owner)).toEqual(old);
  await placeOrder(p, preview.confirmation_id);
  expect(await snapshot(owner)).toMatchObject({ orders: 1, receipts: 0 });
});
test("T2 simultaneous exact deliveries produce one receipt", async () => {
  const { owner, execute } = await registered();
  const race = await Promise.allSettled([execute(), execute()]);
  expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(race.find((r) => r.status === "rejected")?.reason).toMatchObject({
    code: "REQUEST_ID_CONFLICT",
  });
  expect(await snapshot(owner)).toMatchObject({
    draft: { revision: 2 },
    orders: 0,
    receipts: 1,
    status: "committed",
  });
});

test.each([true, false])(
  "T2 external tightening wins first = %s with no lost update",
  async (externalFirst) => {
    const { p, owner, cart, execute, expected } = await registered();
    const tighten = () =>
      updateCart(p, {
        cart_id: cart.cart_id,
        expected_revision: cart.revision,
        change: {
          kind: "set_constraints",
          constraints: { budget: { amount: 100, operator: "lte" } },
        },
      });
    const gate = await pool.connect();
    try {
      await gate.query("begin");
      await gate.query("select id from drafts where owner=$1 for update", [
        owner,
      ]);
      const first = (externalFirst ? tighten() : execute()).catch((e) => e);
      const writer = await waiting(gate);
      const second = (externalFirst ? execute() : tighten()).catch((e) => e);
      await waiting(gate, writer);
      await gate.query("commit");
      expect(await first).toMatchObject({ revision: 2 });
      expect(await second).toMatchObject({ code: "STALE_CART" });
      expect(await snapshot(owner)).toMatchObject({
        draft: {
          revision: 2,
          limits: externalFirst
            ? { ...cart.constraints, budget: { amount: 100, operator: "lte" } }
            : expected,
        },
        orders: 0,
        receipts: externalFirst ? 0 : 1,
        status: externalFirst ? "pending" : "committed",
      });
      expect((await viewCart(p))?.total).toBe(externalFirst ? 40 : 220);
    } finally {
      await gate.query("rollback");
      gate.release();
    }
  },
);
test.each([
  ["price", "QUOTE_CHANGED"],
  ["slower", "QUOTE_CHANGED"],
  ["closed", "RESTAURANT_CLOSED"],
  ["new allergen", "ALLERGEN_CONFLICT"],
  ["diet", "DIET_CONFLICT"],
  ["address", "QUOTE_CHANGED"],
  ["hold", "STALE_OFFER"],
  ["old budget", "STALE_CART"],
  ["old deadline", "STALE_CART"],
  ["changed proof", "REQUEST_ID_CONFLICT"],
  ["wrong event link", "REQUEST_ID_CONFLICT"],
])(
  "T2 rechecks %s at execution without partial changes",
  async (change, code) => {
    const { owner, execute } = await registered();
    switch (change) {
      case "price":
        await pool.query("update dishes set price=179 where id='D1955'");
        break;
      case "slower":
        await pool.query("update dishes set prep_minutes=20 where id='D1955'");
        break;
      case "closed":
        await pool.query(
          "update restaurants set is_open=false where id='R079'",
        );
        break;
      case "new allergen":
        await edit(owner, { allergens: ["dairy"] });
        break;
      case "diet":
        await pool.query(
          "update dishes set veg_type='nonveg' where id='D1955'",
        );
        break;
      case "address":
        await edit(owner, { address: "Moved" });
        break;
      case "hold":
        await pool.query(
          "update conversations set state=state || $2::jsonb where owner=$1",
          [owner, { unresolved: "allergy" }],
        );
        break;
      case "old budget":
        await pool.query(
          "update drafts set limits=jsonb_set(limits,'{budget,amount}','190') where owner=$1",
          [owner],
        );
        break;
      case "old deadline":
        await pool.query(
          "update drafts set limits=jsonb_set(limits,'{delivery,minutes}','14') where owner=$1",
          [owner],
        );
        break;
      case "changed proof":
        await pool.query(
          "update cart_operations set binding=jsonb_set(binding,'{revision,terms,changes,budget,amount}','500') where owner=$1",
          [owner],
        );
        break;
      case "wrong event link":
        await pool.query(
          "update genie_events set operations='{}' where owner=$1",
          [owner],
        );
        break;
    }
    const before = await snapshot(owner);
    await expect(execute()).rejects.toMatchObject({ code });
    expect(await snapshot(owner)).toEqual(before);
  },
);
test("T2 expiry while waiting on kitchen lock prevents commit", async () => {
  const { owner, execute, cmd } = await registered("both", 4000);
  const old = await snapshot(owner);
  const gate = await pool.connect();
  try {
    await gate.query("begin");
    await gate.query("select id from dishes where id='D1955' for update");
    const action = execute().catch((e) => e);
    await waiting(gate);
    const delay = Date.parse(cmd.expected_selection.expires_at) - Date.now();
    expect(delay).toBeGreaterThan(0);
    await gate.query("select pg_sleep($1)", [(delay + 50) / 1000]);
    await gate.query("commit");
    expect(await action).toMatchObject({ code: "QUOTE_CHANGED" });
    expect(await snapshot(owner)).toEqual(old);
  } finally {
    await gate.query("rollback");
    gate.release();
  }
}, 15000);
test("T2 switch consumes two approvals once, replaces lines and revises the same draft", async () => {
  const { p, owner, event, pending, save, binding, cart } =
    await proposal(true);
  const child = {
    ...pending,
    id: crypto.randomUUID(),
    kind: "revision_switch",
    prior: consentFor({ ...event, owner }, pending, Date.now()),
  };
  await save(child);
  binding.revision = await claimRevision(owner, {
    ...event,
    event_id: crypto.randomUUID(),
    prompt_id: child.id,
  });
  binding.prompt = child.id;
  const cmd = update.parse({
    cart_id: cart.cart_id,
    expected_revision: cart.revision,
    operation_id: crypto.randomUUID(),
    change: { kind: "switch_restaurant", dish_id: "D0001", quantity: 1 },
    expected_selection: pending.terms.quote,
  });
  await db.transaction((tx) =>
    registerOperation(tx, owner, "update_cart", cmd, binding),
  );
  const preview = await previewOrder(p);
  await expect(
    updateCart(p, {
      ...cmd,
      change: { kind: "switch_restaurant", dish_id: "D0001", quantity: 2 },
    }),
  ).rejects.toMatchObject({ code: "REQUEST_ID_CONFLICT" });
  expect((await viewCart(p))?.total).toBe(148);
  expect(await updateCart(p, cmd)).toMatchObject({
    cart_id: cart.cart_id,
    revision: 2,
    total: 343,
    restaurant_id: "R001",
    items: [{ dish_id: "D0001", quantity: 1 }],
    constraints: { budget: { amount: 343, operator: "lte" } },
  });
  await expect(updateCart(p, cmd)).rejects.toMatchObject({
    code: "REQUEST_ID_CONFLICT",
  });
  await expect(placeOrder(p, preview.confirmation_id)).rejects.toMatchObject({
    code: "STALE_CART",
  });
  expect(
    await db.transaction((tx) => resolveOrFence(tx, owner, cmd.operation_id!)),
  ).toMatchObject({
    status: "committed",
    result: { effect: "switch_restaurant", total: 343 },
  });
});

test.each([false, true])(
  "T4 expired revision cleanup keeps spent keys, committed = %s",
  async (committed) => {
    const { owner, cmd, execute, register } = await registered();
    if (committed) await execute();
    const lookup = () =>
      db.transaction((tx) => resolveOrFence(tx, owner, cmd.operation_id));
    if (committed)
      expect(await lookup()).toMatchObject({
        status: "committed",
        result: { total: 220 },
      });
    expect([86399999, 86400000, 86400001].map(hasProof)).toEqual([
      true,
      false,
      false,
    ]);
    await pool.query(
      "update cart_operations set registered=registered-86400000,decided=decided-86400000 where owner=$1",
      [owner],
    );
    await pool.query(
      "update receipts set expires=expires-interval '24 hours' where owner=$1",
      [owner],
    );
    if (committed) expect(await lookup()).toEqual({ status: "closed" });
    await expect(execute()).rejects.toMatchObject({
      code: "REQUEST_ID_CONFLICT",
    });
    await cleanupOperations();
    await cleanupOperations();
    expect(
      (
        await pool.query(
          "select id,status,command,binding,result from cart_operations where owner=$1",
          [owner],
        )
      ).rows,
    ).toEqual([
      {
        id: cmd.operation_id,
        status: committed ? "committed" : "fenced",
        command: null,
        binding: null,
        result: null,
      },
    ]);
    expect((await snapshot(owner)).receipts).toBe(0);
    expect(await lookup()).toEqual({ status: "closed" });
    await expect(register()).rejects.toMatchObject({
      code: committed ? "STALE_CART" : "REQUEST_ID_CONFLICT",
    });
    await expect(execute()).rejects.toMatchObject({
      code: "REQUEST_ID_CONFLICT",
    });
    expect((await snapshot(owner)).draft.revision).toBe(committed ? 2 : 1);
  },
);

test.each([true, false])(
  "T4 recovery and approved writer serialize under real locks, fence first = %s",
  async (fenceFirst) => {
    const { owner, cmd, execute } = await registered();
    const resolve = () =>
      db.transaction((tx) => resolveOrFence(tx, owner, cmd.operation_id));
    const gate = await pool.connect();
    try {
      await gate.query("begin");
      await gate.query(
        "select id from cart_operations where owner=$1 and id=$2 for update",
        [owner, cmd.operation_id],
      );
      const write = () => execute().catch((e) => e);
      const first = fenceFirst ? resolve() : write();
      const waiter = await waiting(gate);
      const second = fenceFirst ? write() : resolve();
      await waiting(gate, waiter);
      await gate.query("commit");
      const [proof, edit] = await Promise.all(
        fenceFirst ? [first, second] : [second, first],
      );
      expect(proof.status).toBe(fenceFirst ? "closed" : "committed");
      expect(edit).toMatchObject(
        fenceFirst
          ? { code: "REQUEST_ID_CONFLICT" }
          : { revision: 2, total: 220 },
      );
      expect(await resolve()).toEqual(proof);
      expect(await snapshot(owner)).toMatchObject({
        orders: 0,
        receipts: fenceFirst ? 0 : 1,
        draft: { revision: fenceFirst ? 1 : 2 },
      });
    } finally {
      await gate.query("rollback");
      gate.release();
    }
  },
);

test("DR4 refreshed offer selection checks the new delivery bound under lock", async () => {
  const p = await user();
  const q = quote();
  q.pending_constraints = {
    ...q.pending_constraints,
    delivery: { kind: "max_duration", minutes: 43, operator: "lte" },
  };
  await expect(addToCart(p, command(q))).rejects.toMatchObject({
    code: "ETA_EXCEEDED",
  });
  expect(await viewCart(p)).toBeNull();
});
