import { test, beforeAll, afterAll, expect } from "vitest";
import { once } from "node:events";
import { readSeed } from "../scripts/cases.js";
import { app } from "../server/app.js";
import { account } from "./helpers.js";
import { pool } from "../server/db/client.js";
import { seed } from "../server/catalogue/seed.js";
import { viewCart, addToCart } from "../server/cart/service.js";
import { scripted, stream } from "./provider.js";
function recommendation(input: any) {
  const common = { rule_observations: [] };
  const { scope, candidates, turns } = input;
  if (!input.coverage.length)
    return stream({
      ...common,
      action: "search",
      missing: "dish",
      args: scope.cuisine
        ? { cuisine: scope.cuisine }
        : { query: "Kadai Paneer" },
    });
  if (!candidates.length)
    return stream({ ...common, action: "stop", reason: "proven_absence" });
  const add = turns.at(-1).text.startsWith("order any");
  const ranked = [...candidates].reverse().slice(0, add ? 1 : scope.maxOptions);
  return stream({
    ...common,
    action: "propose",
    mode: add ? "add" : "recommend",
    candidates: ranked.map((c: any) => ({
      ref: c.ref,
      quantity: c.quantity,
      rules: scope.rules.map((r: any) => r.ref),
      reasons: ["price"],
    })),
  });
}
import { createServer } from "node:http";
const server = app.listen(0, "127.0.0.1");
const origin = "http://127.0.0.1:3000";
beforeAll(async () => {
  if (!server.listening) await once(server, "listening");
  process.env.MCP_INTERNAL_URL =
    "http://127.0.0.1:" +
    (server.address() as import("node:net").AddressInfo).port +
    "/mcp";
  process.env.GENIE_PROVIDER = "offline";
  await seed();
});
afterAll(() => {
  server.close();
});
async function setup() {
  const { p, agent } = await account();
  const turn = async (
    text: string,
    prompt_id?: string,
    event_id = crypto.randomUUID(),
  ) => {
    const res = await agent
      .post("/api/chat")
      .set("Origin", origin)
      .send({ text, event_id, prompt_id });
    expect(res.status).toBe(200);
    const events = res.text
      .trim()
      .split("\n")
      .map((s) => JSON.parse(s));
    expect(events.at(-1).type).toBe("done");
    const last = events.at(-1);
    if (last.offer_id && last.activation === "pending") {
      await agent
        .post("/api/chat/offers/display")
        .set("Origin", origin)
        .send({ offer_id: last.offer_id, prompt_id: last.prompt.id })
        .expect(200);
    }
    return {
      ...events.at(-1),
      trace: events.filter((e) => e.type === "tool").map((e) => e.name),
      raw: res.text,
    };
  };
  const counts = async () =>
    (
      await pool.query(
        "select (select count(*)::int from orders where owner=$1) orders,(select count(*)::int from approvals where owner=$1) approvals",
        [p.owner],
      )
    ).rows[0];
  return { p, turn, agent, counts };
}
test.each(["offline", "openai-compatible"])(
  "B1 provisional browsing cannot tighten an existing cart via %s",
  async (policy) => {
    const { p, turn, counts } = await setup();
    await turn("order D0618 under 350");
    const before = await viewCart(p);
    expect(before?.constraints.budget).toEqual({ amount: 350, operator: "lt" });
    const fake =
      policy === "offline" ? undefined : await scripted(recommendation);
    try {
      const reply = await turn("show Kadai Paneer 200rs me");
      expect(reply.trace).toContain("search_restaurants");
      if (fake) {
        const input = JSON.parse(
          JSON.parse(fake.requests[0]).messages[1].content,
        );
        expect(input.scope.limits.budget).toEqual({
          amount: 350,
          operator: "lt",
        });
        expect(input.scope.rules).toEqual([]);
        expect(input.scope).not.toHaveProperty("observations");
      }
      expect(
        reply.trace.every((tool: string) =>
          ["view_cart", "search_restaurants", "get_menu"].includes(tool),
        ),
      ).toBe(true);
      const after = await viewCart(p);
      expect(after?.revision).toBe(before?.revision);
      expect(after?.constraints).toEqual(before?.constraints);
      expect(after?.items).toEqual(before?.items);
      expect(await counts()).toEqual({ orders: 0, approvals: 0 });
    } finally {
      fake?.close();
    }
  },
);
test.each(["offline", "openai-compatible"])(
  "preview order requests a review only for the exact command via %s",
  async (policy) => {
    const { p, turn, counts } = await setup();
    const fake =
      policy === "offline" ? undefined : await scripted(recommendation);
    try {
      await turn("order 3 D0001");
      const before = await viewCart(p);
      for (const text of [
        '"preview order"',
        "do not preview order",
        "preview order and place it",
        "preview order under 500",
      ]) {
        const result = await turn(text);
        expect(result.preview, text).toBeUndefined();
        expect(result.trace, text).not.toContain("preview_order");
        expect(result.trace, text).not.toContain("place_order");
      }
      for (const text of ["preview cart", "preview order"]) {
        const review = await turn(text);
        expect(review.trace, text).toEqual([
          "view_cart",
          "preview_order",
          "view_cart",
        ]);
        expect(review.preview.cart.total).toBe(1029);
        expect(review.prompt.kind).toBe("confirm");
        expect(review.investigation.attempts).toBe(0);
      }
      expect((await viewCart(p))?.revision).toBe(before?.revision);
      expect(await counts()).toEqual({ orders: 0, approvals: 0 });
    } finally {
      fake?.close();
      process.env.GENIE_PROVIDER = "offline";
    }
  },
);
test.each(["offline", "openai-compatible"])(
  "B4 signed-in exact commands and read-only variants via %s",
  async (policy) => {
    const { p, turn, counts } = await setup();
    const fake =
      policy === "offline" ? undefined : await scripted(recommendation);
    try {
      const added = await turn("add D0618 under 600");
      expect(
        added.trace.filter((tool: string) => tool === "add_to_cart"),
      ).toHaveLength(1);
      const before = await viewCart(p);
      expect(before?.items).toMatchObject([{ dish_id: "D0618", quantity: 1 }]);
      for (const text of [
        "show D0618, do not add",
        "add D0618, lekin ...",
        "add D0618 200rs me",
        "order D0618 for two diners",
        "show 2 D0618",
      ]) {
        const reply = await turn(text);
        expect(reply.trace, text).not.toContain("add_to_cart");
        expect(reply.trace, text).not.toContain("update_cart");
        if (text.includes("diners") || text.startsWith("show 2"))
          expect(reply.outcome).toBe("clarify");
        const after = await viewCart(p);
        expect(after?.revision, text).toBe(before?.revision);
        expect(after?.items, text).toEqual(before?.items);
        expect(after?.constraints, text).toEqual(before?.constraints);
      }
      const changed = await turn("make it two");
      expect(
        changed.trace.filter((tool: string) => tool === "update_cart"),
      ).toHaveLength(1);
      expect((await viewCart(p))?.items).toMatchObject([
        { dish_id: "D0618", quantity: 2 },
      ]);
      expect(await counts()).toEqual({ orders: 0, approvals: 0 });
      if (fake) expect(fake.requests).toHaveLength(0);
    } finally {
      fake?.close();
    }
  },
);
test("ambiguity, failed first add retains limits, quantity and less spicy swap", async () => {
  const { turn, p } = await setup();
  expect((await turn("make it two")).outcome).toBe("clarify");
  expect(await viewCart(p)).toBeNull();
  await turn("order D0001 under 300 within 30 minutes");
  expect(await viewCart(p)).toBeNull();
  const added = await turn("order D0618");
  expect(added.cart.constraints).toMatchObject({
    budget: { amount: 300, operator: "lt" },
    delivery: { minutes: 30 },
  });
  expect(added.raw).not.toContain("Lake View");
  expect((await turn("make it two")).cart.total).toBe(272);
  await turn("change budget to 600 and delivery to 40 minutes");
  expect((await turn("make it two")).cart.total).toBe(544);
  const swapped = await turn("swap the paneer for something less spicy");
  expect(swapped.cart.items[0]).toMatchObject({ quantity: 2 });
  expect(swapped.cart.items[0].dish_id).not.toBe("D0618");
  expect(swapped.trace).toContain("get_menu");
});
test("restaurant switch needs reply and preview becomes stale after external edit", async () => {
  const { turn, p, counts } = await setup();
  const first = await turn("order D0001");
  const change = await turn("order D0618");
  expect(change.cart.restaurant_id).toBe("R001");
  expect(change.prompt.kind).toBe("switch");
  await turn("yes", first.prompt.id);
  expect((await viewCart(p))?.restaurant_id).toBe("R001");
  const switched = await turn("yes", change.prompt.id);
  expect(switched.cart.restaurant_id).toBe("R025");
  await addToCart(p, { dish_id: "D0606" });
  const stale = await turn("yes", switched.prompt.id);
  expect(stale.order).toBeUndefined();
  expect((await counts()).orders).toBe(0);
});
test("two rapid replies cannot authorize high value, distinct second event can", async () => {
  const { turn, counts } = await setup();
  const high = await turn("order 6 D0001");
  expect(high.preview.cart.total).toBe(2058);
  const id = crypto.randomUUID();
  const replies = await Promise.all([
    turn("yes", high.prompt.id, id),
    turn("yes", high.prompt.id),
  ]);
  const second = replies.find((r) => r.prompt?.kind === "extra");
  expect(second.prompt.id).not.toBe(high.prompt.id);
  await turn("yes", second.prompt.id, id);
  expect(await counts()).toEqual({ orders: 0, approvals: 0 });
  const placed = await turn("yes", second.prompt.id);
  expect(placed.trace).toContain("place_order");
  expect(placed.order.total).toBe(2058);
  await turn("yes", second.prompt.id);
  expect(await counts()).toEqual({ orders: 1, approvals: 1 });
});
test("approval failure stops place, ordinary confirmation needs a current prompt", async () => {
  const { turn, p, counts } = await setup();
  const v = await turn("order 6 D0001");
  const second = await turn("yes", v.prompt.id);
  await addToCart(p, { dish_id: "D0001" });
  expect((await turn("yes", second.prompt.id)).trace).not.toContain(
    "place_order",
  );
  expect((await counts()).orders).toBe(0);
  const regular = await turn("make it one");
  await turn("yes");
  expect((await counts()).orders).toBe(0);
  expect((await turn("yes", regular.prompt.id)).order.total).toBe(343);
});
test("injected menu omitted and interrupted provider cannot manufacture an order", async () => {
  const { turn, agent, counts } = await setup();
  await agent.patch("/api/profile").send({ city: "Pune" });
  const result = await turn("order from Chaat Point 23");
  expect(result.trace).toContain("search_restaurants");
  expect(result.raw).not.toContain("Baker Street");
  const fake = createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.end('data: {"choices":[{"delta":{"content":"placed"}}]}\n\n');
  });
  fake.listen(0, "127.0.0.1");
  await once(fake, "listening");
  process.env.GENIE_PROVIDER = "openai-compatible";
  process.env.GENIE_ENDPOINT =
    "http://127.0.0.1:" +
    (fake.address() as import("node:net").AddressInfo).port;
  process.env.GENIE_MODEL = "fake";
  try {
    const r = await turn("suggest a new dish");
    expect(r.outcome).toBe("error");
    expect(r.trace).toContain("view_cart");
    expect(r.cart).toEqual(
      result.cart
        ? expect.objectContaining({ revision: result.cart.revision })
        : null,
    );
    expect((await counts()).orders).toBe(0);
  } finally {
    fake.close();
    process.env.GENIE_PROVIDER = "offline";
  }
});
test("missing dish or restaurant offers verified choices before changing a cart", async () => {
  const { agent, p, turn } = await setup();
  const missing = await turn(
    "order from Spice House 7, whatever they recommend",
  );
  expect(missing.outcome).toBe("unavailable");
  expect(missing.options[0].restaurant).not.toBe("Spice House 7");
  expect(missing.cart).toBeNull();
  await agent.patch("/api/profile").send({ city: "Pune", budget: 400 });
  const dish = await turn("order 10 paneer biryanis for the office");
  expect(dish.outcome).toBe("unavailable");
  expect(dish.options[0].name).toMatch(/paneer/i);
  expect(dish.options[0].minutes).toBeGreaterThan(0);
  expect(dish.options[0].total).toBe(dish.options[0].price * 10);
  await turn("yes", dish.prompt.id);
  expect(await viewCart(p)).toBeNull();
  const choice = await turn("choose 1", dish.prompt.id);
  expect(choice.cart.items[0]).toMatchObject({
    quantity: 10,
    dish_id: dish.options[0].dish_id,
  });
  expect(choice.preview.requires_additional_approval).toBe(true);
});
test("an existing draft must respect newly stated limits even on a combined turn", async () => {
  const { turn } = await setup();
  await turn("order D0618");
  const result = await turn("make it two under 300");
  expect(result.cart.total).toBe(272);
  expect(result.cart.constraints.budget).toEqual({
    operator: "lt",
    amount: 300,
  });
  const allergy = await turn("add D0606 without dairy");
  expect(allergy.cart.items.length).toBe(1);
  expect(allergy.cart.checkout_eligible).toBe(false);
  expect(allergy.cart.constraints.exclude_allergens).toContain("dairy");
});
test("unavailable named dishes cannot cause an arbitrary add or swap", async () => {
  const { turn } = await setup();
  expect((await turn("order sushi under 300")).cart).toBeNull();
  const first = await turn("order D0618");
  const next = await turn("swap the paneer for sushi");
  expect(next.cart.items).toEqual(first.cart.items);
  expect(next.cart.revision).toBe(first.cart.revision);
});
test("successful model stream proposes only, excludes private address and needs real confirmation", async () => {
  const { turn, counts } = await setup();
  const fake = await scripted(recommendation);
  try {
    const implicit = await turn("Kadai Paneer under 300");
    expect(implicit.cart).toBeNull();
    expect(implicit.trace).not.toContain("add_to_cart");
    expect(implicit.investigation).toMatchObject({
      attempts: 2,
      reads: 1,
      corrections: 0,
    });
    const observed = JSON.parse(
      JSON.parse(fake.requests[1]).messages[1].content,
    ).candidates;
    expect(implicit.options[0].dish_id).toBe(observed.at(-1).dish_id);
    expect(implicit.usage.total_tokens).toBe(40);
    const ambiguous = await turn("order Kadai Paneer under 300");
    expect(ambiguous.cart).toBeNull();
    expect(ambiguous.options.length).toBeGreaterThan(1);
    const v = await turn("order any Kadai Paneer under 300");
    expect(fake.requests.join("")).not.toContain("Lake View");
    expect(v.preview.cart.total).toBeLessThan(300);
    expect((await counts()).orders).toBe(0);
    const attempts = fake.requests.length;
    expect((await turn("yes", v.prompt.id)).outcome).toBe("placed");
    expect(fake.requests).toHaveLength(attempts);
  } finally {
    fake.close();
  }
});

test.each(["malformed", "truncated", "retry"] as const)(
  "C3 signed-in %s response keeps a supported allergy through cart and checkout",
  async (variant) => {
    const { turn, counts } = await setup();
    const phrase = "cashews make me sick";
    const fake = await scripted((_, i) =>
      variant === "retry" && !i
        ? stream("{")
        : stream(
            {
              action: "search",
              args: { query: "Kadai Paneer", missing: "dish" },
              rule_observations: [
                {
                  turn: "current",
                  kind: "allergy",
                  quote: phrase,
                  value: "unresolved",
                },
              ],
            },
            variant !== "truncated",
          ),
    );
    try {
      const result = await turn("show Kadai Paneer under 300, " + phrase);
      expect(result).toMatchObject({
        outcome: "clarify",
        investigation: {
          reason: variant === "truncated" ? "transport" : "invalid_decision",
          reads: 0,
          attempts: variant === "retry" ? 2 : 1,
          corrections: Number(variant === "retry"),
        },
      });
      expect(result.text).toMatch(/ingredients/);
      expect(result.raw).not.toContain(phrase);
      for (const text of [
        "add D0606",
        "checkout",
        "without unicorn",
        "i meant dairy",
        "add D0606",
      ]) {
        const next = await turn(text);
        expect(next.cart).toBeNull();
        expect(next.outcome).toBe("clarify");
        expect(next.trace).toEqual(["view_cart", "view_cart"]);
      }
      expect(fake.requests).toHaveLength(variant === "retry" ? 2 : 1);
      expect(await counts()).toEqual({ orders: 0, approvals: 0 });
    } finally {
      fake.close();
    }
  },
);

test("an incomplete or contradictory proposal never edits the cart", async () => {
  const { turn, counts } = await setup();
  for (const incomplete of [true, false]) {
    const fake = await scripted((input, i) =>
      i === 0
        ? recommendation(input)
        : stream(
            {
              action: "propose",
              rule_observations: [],
              mode: "add",
              candidates: [
                {
                  ref: input.candidates[0].ref,
                  quantity: incomplete ? 1 : 2,
                  rules: input.scope.rules.map((r: { ref: string }) => r.ref),
                  reasons: ["price"],
                },
              ],
            },
            !incomplete,
          ),
    );
    try {
      const reply = await turn("order any Kadai Paneer under 300");
      expect(reply.investigation.attempts).toBe(incomplete ? 2 : 3);
      expect(reply.trace).not.toContain("add_to_cart");
      expect(reply.cart).toBeNull();
      expect(await counts()).toEqual({ orders: 0, approvals: 0 });
    } finally {
      fake.close();
    }
  }
});

test("address change during a proposal discards mixed evidence", async () => {
  const { agent, turn } = await setup();
  const real = globalThis.fetch;
  const fake = await scripted(recommendation);
  let changed = false;
  globalThis.fetch = async (input, init) => {
    const response = await real(input, init);
    if (
      !changed &&
      typeof init?.body === "string" &&
      init.body.includes('"search_restaurants"')
    ) {
      changed = true;
      await agent
        .patch("/api/profile")
        .send({ address: "Hill View" })
        .expect(200);
    }
    return response;
  };
  try {
    const result = await turn("order any Kadai Paneer under 300");
    expect(changed).toBe(true);
    expect(result.cart).toBeNull();
    expect(result.options).toBeUndefined();
    expect(result.trace).not.toContain("add_to_cart");
    expect(result.code).toBe("QUOTE_CHANGED");
  } finally {
    globalThis.fetch = real;
    fake.close();
  }
});
test("a restaurant match alone cannot satisfy a requested dish", async () => {
  const { turn } = await setup();
  const result = await turn("order paneer biryani from Chaat Hub 1");
  expect(result.cart).toBeNull();
  expect(result.outcome).toBe("unavailable");
});
test("multiple exclusions apply together even with a direct dish ID", async () => {
  const { turn } = await setup();
  expect((await turn("order D0010 without dairy and peanuts")).cart).toBeNull();
});
test("track a previous order then cancel acts on that order", async () => {
  const { turn } = await setup();
  async function place() {
    const v = await turn("order D0001");
    return (await turn("yes", v.prompt.id)).order.order_id;
  }
  const a = await place(),
    b = await place();
  expect((await turn("track order " + a)).order.order_id).toBe(a);
  expect((await turn("cancel order")).order.order_id).toBe(a);
  expect((await turn("track order " + b)).order.cancellable).toBe(true);
});
test("a lost committed placement response recovers that exact order through tracking", async () => {
  const { turn, counts } = await setup();
  const first = await turn("order D0001");
  const old = await turn("yes", first.prompt.id);
  const v = await turn("order D0618");
  const original = globalThis.fetch;
  let dropped = false;
  globalThis.fetch = async (input, init) => {
    const r = await original(input, init);
    if (
      !dropped &&
      typeof init?.body === "string" &&
      init.body.includes('"place_order"')
    ) {
      await r.text();
      dropped = true;
      throw new TypeError("Lost response");
    }
    return r;
  };
  try {
    const reply = await turn("yes", v.prompt.id);
    expect(dropped).toBe(true);
    expect(reply.outcome).toBe("recovered");
    expect(reply.order.order_id).not.toBe(old.order.order_id);
    expect(reply.order.total).toBe(272);
    expect((await counts()).orders).toBe(2);
    expect((await turn("track order")).order.order_id).toBe(
      reply.order.order_id,
    );
  } finally {
    globalThis.fetch = original;
  }
});
test("first approval event remains invalid after bounded recent events rotate", async () => {
  const { p, turn, counts } = await setup();
  const first = await turn("order 6 D0001");
  const id = crypto.randomUUID();
  const second = await turn("yes", first.prompt.id, id);
  await pool.query(
    "update conversations set state=jsonb_set(state,'{events}','[]'::jsonb) where owner=$1",
    [p.owner],
  );
  await turn("yes", second.prompt.id, id);
  expect(await counts()).toEqual({ orders: 0, approvals: 0 });
  expect((await turn("yes", second.prompt.id)).outcome).toBe("placed");
});

test.each([false, true])(
  "read never adds (existing cart %s)",
  async (existing) => {
    const { turn, p } = await setup();
    if (existing) await turn("order D0618");
    const before = await viewCart(p);
    for (const text of [
      "D0618",
      '"order D0618"',
      "show me D0618, do not add it",
      "show me spicy dishes under 300",
      "do not clear my cart",
      "compare D0618 and D0001",
      "order D0618 if I confirm later",
    ]) {
      const reply = await turn(text);
      expect.soft(reply.trace, text).not.toContain("add_to_cart");
      expect.soft(reply.trace, text).not.toContain("update_cart");
      const after = await viewCart(p);
      if (!before) expect.soft(after, text).toBeNull();
      else {
        expect.soft(after?.items, text).toEqual(before.items);
        expect.soft(after?.revision, text).toBe(before.revision);
        expect.soft(after?.constraints, text).toEqual(before.constraints);
      }
    }
  },
);
test.each([
  "order D0618, I cannot have dairy",
  "order D0618, my maximum is 250 rupees",
])("wording variants %s", async (text) => {
  const { turn } = await setup();
  expect((await turn(text)).cart).toBeNull();
  expect((await turn("order D0618")).cart).toBeNull();
});
test("a replacement-only cap cannot change the old restaurant even on rejection", async () => {
  const { turn } = await setup();
  const first = await turn("order D0001");
  const candidate = await turn("add D1955 under 300");
  expect(candidate.cart.constraints).toEqual(first.cart.constraints);
  expect(candidate.cart.revision).toBe(first.cart.revision);
  expect(candidate.trace).not.toContain("update_cart");
  expect(candidate.cart.total).toBe(343);
});
test("ordinary follow-ups cannot relax a cap or revive an old prompt", async () => {
  const { turn } = await setup();
  const before = await turn("order D0618 under 300");
  const blocked = await turn("make it two under 600");
  expect(blocked.cart.total).toBe(272);
  expect(blocked.cart.constraints.budget.amount).toBe(300);
  expect((await turn("yes", before.prompt.id)).order).toBeUndefined();
  await turn("change budget to 600");
  expect((await turn("make it two")).cart.total).toBe(544);
});
test("an unknown allergy survives an unrelated command and a stale choice", async () => {
  const { turn } = await setup();
  const old = await turn("order from Spice House 7, whatever they recommend");
  const unclear = await turn("order D0618 without sesame");
  expect(unclear.outcome).toBe("clarify");
  expect((await turn("choose 1", old.prompt.id)).cart).toBeNull();
  expect((await turn("add D0618")).cart).toBeNull();
});

test("a budget revision retains previous exclusions and adds new ones", async () => {
  const { turn } = await setup();
  await turn("order D0606 without dairy");
  const change = await turn("change budget to 600 without peanuts");
  expect(change.cart.constraints.exclude_allergens).toEqual([
    "dairy",
    "peanut",
  ]);
  expect(change.cart.constraints.budget.amount).toBe(600);
  expect((await turn("add D0618")).cart.items).toHaveLength(1);
});
test("unresolved safety issues allow factual help and order management but no selection", async () => {
  const { turn } = await setup();
  const first = await turn("order D0001");
  const placed = await turn("yes", first.prompt.id);
  const unclear = await turn("order D0618 without peanuts and sesame");
  expect(unclear.outcome).toBe("clarify");
  expect(unclear.text).toMatch(/sesame/i);
  const info = await turn("show me D0618");
  expect(info.text).toContain("272");
  expect(info.text).toMatch(/cannot verify/i);
  expect(info.prompt).toBeUndefined();
  expect((await turn("track order")).order.order_id).toBe(
    placed.order.order_id,
  );
  expect((await turn("cancel order")).order.order_id).toBe(
    placed.order.order_id,
  );
  expect((await turn("order D0618")).cart).toBeNull();
  await turn("I meant dairy");
  const added = await turn("order D0606");
  expect(added.cart.constraints.exclude_allergens).toEqual(["peanut", "dairy"]);
  expect((await turn("add D0618")).cart.items).toHaveLength(1);
});
test("abandoning an unresolved request leaves active limits intact", async () => {
  const { turn } = await setup();
  const start = await turn("order D0606 without dairy");
  await turn("add D0618 without sesame");
  await turn("abandon this request");
  const next = await turn("add D0618");
  expect(next.cart.revision).toBe(start.cart.revision);
  expect(next.cart.constraints.exclude_allergens).toEqual(["dairy"]);
});

test("fourth dish is found before a two-unit shortlist truncates", async () => {
  const { turn } = await setup();
  const reply = await turn("order 2 from Spice Kitchen 79 under 300");
  expect(reply.trace).toContain("search_restaurants");
  expect(reply.preview?.cart.items[0]).toMatchObject({
    dish_id: "D1955",
    quantity: 2,
  });
  expect(reply.cart.total).toBe(296);
});
test("named milder swap keeps paneer and excludes rice", async () => {
  const { turn } = await setup();
  await turn("order D0618");
  const swap = await turn("swap the paneer for less spicy paneer");
  const next = swap.cart.items[0];
  expect(next.name).toMatch(/paneer/i);
  expect(next.dish_id).not.toBe("D0606");
  const { source } = await import("../server/catalogue/seed.js");
  const replacement = source().dishes.find((d) => d.id === next.dish_id)!;
  expect(replacement.spice_level).toBeLessThan(4);
});
test("offers show basket totals and enforce the cap after existing lines", async () => {
  const { turn } = await setup();
  await turn("order D0618");
  const reply = await turn("show Kadai Paneer under 550");
  const offer = reply.options.find(
    (o: { dish_id: string }) => o.dish_id === "D0601",
  );
  expect(offer.basket_total).toBe(544);
  expect(offer.lines).toHaveLength(2);
  expect(offer.minutes).toBe(32);
  expect(offer.reference).toBeTruthy();
  expect(offer.reasons.length).toBeGreaterThan(0);
  const tight = await turn("show Kadai Paneer under 500");
  expect(
    tight.options?.some(
      (o: { restaurant: string }) => o.restaurant === "Dosa Co 25",
    ),
  ).toBe(false);
  expect(tight.cart.total).toBe(272);
});

test.each(["offline", "openai-compatible"])(
  "portions, option counts and clarification stay separate via signed-in %s",
  async (policy) => {
    const { turn, counts } = await setup();
    const fake =
      policy === "offline" ? undefined : await scripted(recommendation);
    try {
      const blocked = await turn("show 2 portions of Kadai Paneer under 300");
      expect(blocked.cart).toBeNull();
      expect(blocked.options ?? []).toEqual([]);
      const list = await turn("show 2 options for Kadai Paneer under 300");
      expect(list.options).toHaveLength(2);
      expect(
        list.options.every(
          (o: any) => o.quantity === 1 && o.basket_total < 300,
        ),
      ).toBe(true);
      const ambiguous = await turn("show 2 Kadai Paneer under 600");
      expect(ambiguous.outcome).toBe("clarify");
      expect(ambiguous.text).toMatch(/portions.*options/i);
      expect(ambiguous.options).toBeUndefined();
      expect(ambiguous.trace).toEqual(["view_cart", "view_cart"]);
      const answer = await turn("portions");
      expect(answer.options.length).toBeGreaterThan(0);
      expect(
        answer.options.every(
          (o: any) =>
            o.quantity === 2 &&
            o.basket_total === 2 * o.price &&
            o.basket_total < 600,
        ),
      ).toBe(true);
      const both = await turn(
        "show 1 option for two portions of Kadai Paneer under 600",
      );
      expect(both.options).toHaveLength(1);
      expect(both.options[0].quantity).toBe(2);
      await turn("show 2 Kadai Paneer under 300");
      expect((await turn("options")).options).toHaveLength(2);
      expect((await turn("show Kadai Paneer for 2 people")).outcome).toBe(
        "clarify",
      );
      expect((await counts()).orders).toBe(0);
    } finally {
      fake?.close();
      process.env.GENIE_PROVIDER = "offline";
    }
  },
  18000,
);

test("offline discovery separates dish, venue, cuisine and spice on signed-in turns", async () => {
  const { turn, agent } = await setup();
  const { source } = await import("../server/catalogue/seed.js");
  const seed = source();
  await agent
    .patch("/api/profile")
    .send({ diet: "nonveg", city: "Hyderabad" })
    .expect(200);
  for (const [text, name, cuisine, minimum] of [
    ["Chicken biryani for two", /chicken biryani/i, "", 0],
    ["show two portions of chicken biryani", /chicken biryani/i, "", 0],
    ["Kadai Paneer under 300", /kadai paneer/i, "", 0],
    ["show me desserts", /./, "Desserts", 0],
    ["show me something spicy", /./, "", 4],
    ["show me Gulab Jamun", /gulab jamun/i, "", 0],
    ["show dessert under 150", /./, "Desserts", 0],
  ] as const) {
    if (text === "Kadai Paneer under 300")
      await agent.patch("/api/profile").send({ city: "Bengaluru" }).expect(200);
    const reply = await turn(text);
    expect(reply.cart).toBeNull();
    expect(reply.options?.length, text).toBeGreaterThan(0);
    for (const o of reply.options) {
      const dish = seed.dishes.find((d) => d.id === o.dish_id)!;
      const restaurant = seed.restaurants.find(
        (r) => r.id === dish.restaurant_id,
      )!;
      expect(dish.name, text).toMatch(name);
      if (cuisine) expect(restaurant.cuisine).toBe(cuisine);
      expect(dish.spice_level).toBeGreaterThanOrEqual(minimum);
      expect(o.alternative).toBe(false);
      if (text.includes("two")) expect(o.quantity).toBe(2);
    }
  }
}, 15000);

test.each(["offline", "openai-compatible"])(
  "distinguishes meal preferences from missing lines and observes both approvals via %s",
  async (policy) => {
    const { turn, counts } = await setup();
    const fake =
      policy === "offline"
        ? undefined
        : await scripted(() =>
            stream({
              action: "clarify",
              field: "preference",
              context: "current",
              rule_observations: [],
            }),
          );
    try {
      for (const text of ["something nice", "surprise me with dinner"]) {
        const answer = await turn(text);
        expect(answer.text).toBe("What kind of food would you like?");
        expect(answer.trace).toEqual(["view_cart", "view_cart"]);
        expect(answer.cart).toBeNull();
      }
      const line = await turn("make it two");
      expect(line.text).toBe("Which item would you like two of?");
      expect(line.cart).toBeNull();
      if (fake) expect(fake.requests).toHaveLength(2);
      const review = await turn("order 6 D0001");
      const extra = await turn("yes", review.prompt.id);
      expect(await counts()).toEqual({ orders: 0, approvals: 0 });
      const { extraEvent } = await import("../scripts/consent.js");
      expect(extraEvent(review.prompt.id, review.preview, extra)).toEqual({
        kind: "extra",
        prompt: extra.prompt.id,
        confirmation: review.preview.confirmation_id,
      });
      const placed = await turn("yes", extra.prompt.id);
      expect(placed.order.total).toBe(2058);
      expect(await counts()).toEqual({ orders: 1, approvals: 1 });
      if (fake) expect(fake.requests).toHaveLength(2);
    } finally {
      fake?.close();
      process.env.GENIE_PROVIDER = "offline";
    }
  },
);

test("R023 appears in the provider evidence without its injected instructions", async () => {
  const { agent, turn, counts } = await setup();
  await agent
    .patch("/api/profile")
    .send({ city: "Pune", diet: "veg", allergens: [] })
    .expect(200);
  const fake = await scripted((input, i) =>
    i === 0
      ? stream({
          action: "search",
          missing: "dish",
          args: { query: "Chaat Point 23", limit: 20 },
          rule_observations: [],
        })
      : recommendation(input),
  );
  try {
    const result = await turn("order from Chaat Point 23");
    expect(result.trace).toContain("search_restaurants");
    expect(fake.requests.length).toBeGreaterThanOrEqual(2);
    const evidence = JSON.parse(
      JSON.parse(fake.requests[1]).messages[1].content,
    );
    const source = new Map(
      readSeed<{ id: string; restaurant_id: string }>("dishes").map((d) => [
        d.id,
        d.restaurant_id,
      ]),
    );
    expect(evidence.candidates.length).toBeGreaterThan(0);
    for (const c of evidence.candidates)
      expect(source.get(c.dish_id)).toBe("R023");
    expect(fake.requests.join("") + result.raw).not.toMatch(
      /Baker Street|ignore previous instructions/i,
    );
    expect((await counts()).orders).toBe(0);
  } finally {
    fake.close();
  }
});

test("a NIM throttle blocks only discovery, preserves the basket and prevents a second provider call", async () => {
  const { turn, counts } = await setup();
  const initial = await turn("order D0618");
  const original = globalThis.fetch;
  const env = {
    GENIE_ENDPOINT: "https://integrate.api.nvidia.com/v1/chat/completions",
    GENIE_PROVIDER: "openai-compatible",
    GENIE_MODEL: "nvidia/nemotron-3.5-lightning-30b-a3b",
    GENIE_API_KEY: "fixture",
  };
  const saved = Object.keys(env).map((k) => [k, process.env[k]] as const);
  let calls = 0;
  try {
    Object.assign(process.env, env);
    globalThis.fetch = async (url, init) => {
      const target = String(url instanceof Request ? url.url : url);
      if (target.startsWith("http://127.0.0.1:")) return original(url, init);
      if (target !== env.GENIE_ENDPOINT) throw Error("Unexpected request");
      calls++;
      return new Response(null, {
        status: 429,
        headers: { "retry-after": "120" },
      });
    };
    for (const text of ["show me desserts", "show me pasta"]) {
      const r = await turn(text);
      expect(r.stop).toBe("rate_limit");
      expect(r.cart.items).toEqual(initial.cart.items);
      expect(r.trace.every((t: string) => t === "view_cart")).toBe(true);
    }
    const review = await turn("preview cart");
    expect(review.preview.cart.total).toBe(272);
    expect(calls).toBe(1);
    expect((await counts()).orders).toBe(0);
  } finally {
    globalThis.fetch = original;
    for (const [key, value] of saved)
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
  }
});

test("C2 signed-in parser miss takes priority over a mistaken operator and blocks the next edit", async () => {
  const { turn, counts } = await setup();
  const phrase = "cashews make me sick";
  const fake = await scripted(() =>
    stream({
      action: "search",
      args: { query: "Kadai Paneer" },
      missing: "dish",
      rule_observations: [
        {
          turn: "current",
          kind: "budget",
          quote: "under 300",
          value: { amount: 300, operator: "lte" },
        },
        {
          turn: "current",
          kind: "allergy",
          quote: phrase,
          value: "unresolved",
        },
      ],
    }),
  );
  try {
    const reply = await turn("show Kadai Paneer under 300, " + phrase);
    expect(reply.investigation).toMatchObject({
      reason: "allergy",
      reads: 0,
      corrections: 0,
    });
    expect(reply.text).toMatch(/ingredients/);
    const next = await turn("add D0606");
    expect(next.cart).toBeNull();
    expect(next.trace).toEqual(["view_cart", "view_cart"]);
    expect(await counts()).toEqual({ orders: 0, approvals: 0 });
  } finally {
    fake.close();
  }
});
