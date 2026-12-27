import { test, beforeAll, afterAll, expect } from "vitest";
import { once } from "node:events";
import { readSeed } from "../scripts/cases.js";
import { app } from "../server/app.js";
import { account, observeMcp } from "./helpers.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { pool } from "../server/db/client.js";
import { seed } from "../server/catalogue/seed.js";
import { viewCart, addToCart } from "../server/cart/service.js";
import { scripted, stream } from "./provider.js";
import { protect } from "../server/genie/safety.js";
import { placeOrder, previewOrder } from "../server/checkout/service.js";
import { updateCart } from "../server/cart/service.js";
import request from "supertest";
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
async function setup(revisions = false) {
  const { p, agent, token } = await account();
  const post = (path: string) => {
    const req = agent.post(path).set("Origin", origin);
    return revisions
      ? req.set("X-Genie-Version", "2").set("X-Genie-Revisions", "1")
      : req;
  };
  const turn = async (
    text: string,
    prompt_id?: string,
    event_id = crypto.randomUUID(),
  ) => {
    const res = await post("/api/chat").send({ text, event_id, prompt_id });
    expect(res.status).toBe(200);
    const events = res.text
      .trim()
      .split("\n")
      .map((s) => JSON.parse(s));
    expect(events.at(-1).type).toBe("done");
    const last = events.at(-1);
    if (last.offer_id && last.activation === "pending") {
      await post("/api/chat/offers/display")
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
  return { p, turn, agent, counts, token };
}
test("refresh restores only the owner's current question and never replays checkout", async () => {
  const { agent, turn, counts } = await setup(true);
  const other = await setup(true);
  const history = async () => (await agent.get("/api/chat/history").expect(200)).body.messages;
  const choice = await turn("Show me Kadai Paneer under ₹300");
  const [first] = await history();
  expect(first).toMatchObject({
    user: "Show me Kadai Paneer under ₹300",
    text: choice.text,
    prompt: choice.prompt,
    trace: expect.arrayContaining(["search_restaurants"]),
  });
  const preview = await turn("choose 1", first.prompt.id);
  const before = await history();
  expect(before[0].prompt).toBeUndefined();
  expect(before[1].preview.confirmation_id).toBe(preview.preview.confirmation_id);
  expect((await counts()).orders).toBe(0);
  const placed = await turn("yes", before[1].prompt.id);
  const after = await history();
  expect(after).toHaveLength(3);
  expect(JSON.stringify(after)).not.toContain(preview.preview.confirmation_id);
  expect(after[2].order.order_id).toBe(placed.order.order_id);
  expect((await counts()).orders).toBe(1);
  await other.agent.get("/api/chat/history").expect(200, { messages: [] });
  await other.agent.get("/api/orders").expect(200, { orders: [] });
  const orders = (await agent.get("/api/orders").expect(200)).body.orders;
  expect(orders[0].order_id).toBe(placed.order.order_id);
  expect(orders[0]).not.toHaveProperty("destination");
  await turn("cancel order " + placed.order.order_id);
  const live = await agent.get("/api/orders/live").expect(200);
  expect(live.headers["content-type"]).toContain("text/event-stream");
  expect(JSON.parse(live.text.split("\n")[0].slice(6))[0]).toMatchObject({
    status: "CANCELLED", cancellable: false,
  });
  await agent.post("/api/auth/logout").send({}).expect(200);
  for (const path of ["/api/chat/history", "/api/orders", "/api/orders/live"])
    await agent.get(path).expect(401);
});
test.each(["Rs 200", "₹200", "Rs 300", "₹300", "₹300, no peanuts"])(
  "DR2 signed selection retains under %s from search through doubling",
  async (amount) => {
    const { p, turn, counts } = await setup(true);
    const wire = observeMcp(process.env.MCP_INTERNAL_URL!);
    const budget = {
      amount: amount.includes("200") ? 200 : 300,
      operator: "lt",
    };
    const result = await turn("Show me Kadai Paneer under " + amount);
    const chosen = await turn("choose 1", result.prompt.id);
    expect(chosen.preview.cart.total).toBe(result.options[0].basket_total);
    expect(chosen.preview.cart.total).toBeLessThan(budget.amount);
    if (budget.amount === 200) expect(chosen.preview.cart.total).toBe(184);
    expect(
      wire.find((c) => c.name === "search_restaurants")?.arguments,
    ).toMatchObject({ constraints: { budget } });
    expect(
      result.options.every((o: any) => o.basket_total < budget.amount),
    ).toBe(true);
    expect(wire.find((c) => c.name === "add_to_cart")?.arguments).toMatchObject(
      { initial_constraints: { budget } },
    );
    const before = await viewCart(p);
    expect(before?.constraints.budget).toEqual(budget);
    const doubled = await turn("make it two", chosen.prompt.id);
    expect(doubled.preview).toBeUndefined();
    expect(await viewCart(p)).toMatchObject({
      revision: before!.revision,
      items: before!.items,
      constraints: before!.constraints,
      total: before!.total,
    });
    expect(await counts()).toEqual({ orders: 0, approvals: 0 });
  },
);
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
        expect(input.scope.rules).toBeUndefined();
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
test("profile-only conflict explains the named dish and leaves the next request usable", async () => {
  const { turn, agent } = await setup(true);
  await agent
    .patch("/api/profile")
    .set("Origin", origin)
    .send({ allergens: ["peanut"] })
    .expect(200);
  const fake = await scripted(() => stream("{"));
  try {
    const denied = await turn("Add Lemon Rice (Regular) from Chaat Hub 1");
    expect(denied.outcome).toBe("unavailable");
    expect(denied.text).toMatch(/peanut.*Lemon Rice/i);
    expect(denied.trace).toEqual(["view_cart", "get_menu", "view_cart"]);
    expect(denied.cart).toBeNull();
    expect(fake.requests).toHaveLength(0);
    const next = await turn("order D0001");
    expect(next.preview.cart.total).toBe(343);
    expect(next.cart.constraints.exclude_allergens).toBeUndefined();
  } finally {
    fake.close();
  }
});

test("unavailable named dishes cannot cause an arbitrary add or swap", async () => {
  const { turn } = await setup();
  expect((await turn("order sushi under 300")).cart).toBeNull();
  const first = await turn("order D0618");
  const next = await turn("swap the paneer for sushi");
  expect(next.cart.items).toEqual(first.cart.items);
  expect(next.cart.revision).toBe(first.cart.revision);
});
test.each(["offline", "openai-compatible"])(
  "R5 named conflict uses current menu before ranking on %s",
  async (policy) => {
    const { turn, counts } = await setup(true);
    const fake =
      policy === "offline" ? undefined : await scripted(() => stream("{"));
    try {
      await turn("Peanuts give me hives.");
      const blocked = await turn("Add Lemon Rice (Regular) from Chaat Hub 1");
      expect(blocked.text).toMatch(/peanut.*Lemon Rice \(Regular\)/i);
      expect(blocked.outcome).toBe("unavailable");
      expect(blocked.trace).toEqual(["view_cart", "get_menu", "view_cart"]);
      expect(blocked.cart).toBeNull();
      expect(blocked.preview).toBeUndefined();
      expect(fake?.requests ?? []).toHaveLength(0);
      expect(await counts()).toEqual({ orders: 0, approvals: 0 });
    } finally {
      fake?.close();
    }
  },
);
test.each(["I can't eat peanuts.", "I get hives from peanuts."])(
  "DR1 %s stops same-turn Lemon Rice",
  async (phrase) => {
    const { turn, p } = await setup(true);
    const result = await turn(
      "Add Lemon Rice (Regular) from Chaat Hub 1. " + phrase,
    );
    expect(result.trace).not.toContain("add_to_cart");
    expect(result.preview).toBeUndefined();
    expect(await viewCart(p)).toBeNull();
  },
);
test.each([
  "I get hives from peanuts. Add Lemon Rice (Regular) from Chaat Hub 1",
  "Does Lemon Rice (Regular) from Chaat Hub 1 contain peanuts?",
])("DR1 menu evidence for %s", async (text) => {
  const { turn, p } = await setup(true);
  const reply = await turn(text);
  expect(reply.trace).toEqual(["view_cart", "get_menu", "view_cart"]);
  expect(reply.text).toMatch(/peanut.*lemon rice/i);
  expect(await viewCart(p)).toBeNull();
  if (text.startsWith("Does"))
    expect(
      (await turn("Add Lemon Rice (Regular) from Chaat Hub 1")).cart.total,
    ).toBe(228);
});
test("DR1 signed correction invalidates old bearer preview and cannot remove an unrelated rule", async () => {
  const { turn, p, agent, token } = await setup(true);
  const other = await setup(true);
  const client = new Client({ name: "dr1", version: "1" });
  try {
    await client.connect(
      new StreamableHTTPClientTransport(
        new URL(process.env.MCP_INTERNAL_URL!),
        { requestInit: { headers: { Authorization: "Bearer " + token } } },
      ),
    );
    const call = async (name: string, args = {}) =>
      (await client.callTool({ name, arguments: args }))
        .structuredContent as any;
    const initial = await call("add_to_cart", {
      dish_id: "D0010",
      initial_constraints: { exclude_allergens: ["soy"] },
    });
    const old = (await call("preview_order")).data;
    const r = await turn("No peanuts please");
    const external = await call("preview_order");
    expect(external.error?.code).toBe("ALLERGEN_CONFLICT");
    expect(r.text).toMatch(/Lemon Rice/);
    const cart = (await call("view_cart")).data.cart;
    expect(cart.items).toEqual(initial.data.cart.items);
    expect(cart.revision).toBe(initial.data.cart.revision + 1);
    expect(
      (await call("place_order", { confirmation_id: old.confirmation_id }))
        .error.code,
    ).toBe("STALE_CART");
    const path = "/api/chat/safety/" + cart.cart_id;
    expect(cart.safety_review_url).toBe(origin + "/safety/" + cart.cart_id);
    await other.agent.get(path).expect(404);
    await request(app)
      .get(path)
      .set("Authorization", "Bearer " + token)
      .expect(401);
    const review = (await agent.get(path)).body;
    const correction = {
      revision: review.revision,
      concern: review.concerns[0].id,
      decision: "mistake",
    };
    const correct = () =>
      agent.post(path).set("Origin", origin).send(correction);
    await agent.post(path).send(correction).expect(403);
    await other.agent
      .post(path)
      .set("Origin", origin)
      .send(correction)
      .expect(404);
    await correct().expect(200);
    await correct().expect(409);
    expect((await viewCart(p))?.constraints.exclude_allergens).toEqual(["soy"]);
    expect((await turn("preview cart")).preview.cart.total).toBe(228);
  } finally {
    await client.close();
  }
});
test("DR1 pending diner blocks external checkout until specifically resolved", async () => {
  const { turn, agent, p } = await setup(true);
  const cart = await addToCart(p, { dish_id: "D0001" });
  const q = await turn("My friend is allergic to peanuts.");
  expect(q.cart.checkout_eligible).toBe(false);
  const path = "/api/chat/safety/" + cart.cart_id;
  const review = (await agent.get(path)).body;
  await turn("They are not eating this order", q.prompt.id);
  expect((await viewCart(p))?.checkout_eligible).toBe(false);
  await agent
    .post(path)
    .set("Origin", origin)
    .send({
      revision: review.revision,
      concern: review.concerns[0].id,
      decision: "separate",
    })
    .expect(200);
  expect((await viewCart(p))?.checkout_eligible).toBe(true);
});
test.each(["show me Masala Dosa", "cashews are off the table tonight"])(
  "DR1 rejected model report needs actual risk evidence for a shared hold: %s",
  async (phrase) => {
    const { turn, p } = await setup(true);
    const initial = await addToCart(p, { dish_id: "D0001" });
    const text = phrase.startsWith("show")
      ? phrase
      : "show me Masala Dosa, " + phrase;
    const fake = await scripted(() =>
      stream(
        {
          action: "search",
          args: { query: "Masala Dosa", missing: "dish" },
          rule_observations: [
            {
              turn: "current",
              kind: "allergy",
              quote: phrase,
              value: "unresolved",
            },
          ],
        },
        false,
      ),
    );
    try {
      await turn(text);
      const cart = await viewCart(p);
      expect(cart?.items).toEqual(initial.items);
      expect(cart?.checkout_eligible).toBe(phrase.startsWith("show"));
    } finally {
      fake.close();
    }
  },
);
test("DR1 later correction does not erase a separately saved profile allergy", async () => {
  const { p, agent, turn } = await setup(true);
  const cart = await addToCart(p, { dish_id: "D0010" });
  await turn("I can't eat peanuts.");
  const path = "/api/chat/safety/" + cart.cart_id;
  const review = (await agent.get(path)).body;
  await agent
    .patch("/api/profile")
    .set("Origin", origin)
    .send({ allergens: ["peanut"] })
    .expect(200);
  await agent
    .post(path)
    .set("Origin", origin)
    .send({
      revision: review.revision,
      concern: review.concerns[0].id,
      decision: "mistake",
    })
    .expect(200);
  await expect(previewOrder(p)).rejects.toMatchObject({
    code: "ALLERGEN_CONFLICT",
  });
});
test("DR1 compatible draft retains protection across public patches and explicit removal", async () => {
  const { turn, p, agent } = await setup(true);
  await addToCart(p, { dish_id: "D0001" });
  await turn("I can't eat peanuts.");
  const api = async (name: string, args: unknown) =>
    (
      await agent
        .post("/api/commerce/" + name)
        .set("Origin", origin)
        .send(args as object)
    ).body;
  const c = (await viewCart(p))!;
  expect(c.constraints.exclude_allergens).toEqual(["peanut"]);
  await api("update_cart", {
    cart_id: c.cart_id,
    expected_revision: c.revision,
    change: {
      kind: "set_constraints",
      constraints: { exclude_allergens: null },
    },
  });
  expect((await api("add_to_cart", { dish_id: "D0010" })).error.code).toBe(
    "ALLERGEN_CONFLICT",
  );
  await turn("abandon this request");
  expect((await viewCart(p))?.constraints.exclude_allergens).toEqual([
    "peanut",
  ]);
});
test("DR1 correction survives a compatible Genie edit without leaving a shadow exclusion", async () => {
  const { turn, p, agent } = await setup(true);
  const c = await addToCart(p, { dish_id: "D0001" });
  await turn("I cannot eat peanuts.");
  const path = "/api/chat/safety/" + c.cart_id;
  const initial = (await agent.get(path)).body;
  await turn("change budget to 900");
  const current = (await agent.get(path)).body;
  const correct = (revision: number) =>
    agent
      .post(path)
      .set("Origin", origin)
      .send({ revision, concern: initial.concerns[0].id, decision: "mistake" });
  await correct(initial.revision).expect(409);
  await correct(current.revision).expect(200);
  expect((await viewCart(p))?.constraints).toEqual({
    budget: { operator: "lte", amount: 900 },
  });
});
test("DR1 switch preserves a shared restriction and clearing ends only that draft", async () => {
  const { p, turn } = await setup(true);
  const c = await addToCart(p, { dish_id: "D0001" });
  const held = await turn("No peanuts");
  const changed = await updateCart(p, {
    cart_id: c.cart_id,
    expected_revision: held.cart.revision,
    change: { kind: "switch_restaurant", dish_id: "D0618", quantity: 1 },
  });
  expect(changed?.constraints.exclude_allergens).toEqual(["peanut"]);
  await updateCart(p, {
    cart_id: c.cart_id,
    expected_revision: changed!.revision,
    change: { kind: "clear_cart" },
  });
  const fresh = await addToCart(p, { dish_id: "D0010" });
  expect(fresh.cart_id).not.toBe(c.cart_id);
  expect(fresh.safety_review_url).toBeUndefined();
});
test("DR1 an ordinary browse filter or benign mention cannot change the draft", async () => {
  const { p, turn } = await setup(true);
  const c = await addToCart(p, { dish_id: "D0001" });
  for (const text of [
    "Does Lemon Rice (Regular) from Chaat Hub 1 contain peanuts?",
    "Show me dosa without peanuts",
    "I am not allergic to peanuts.",
  ]) {
    await turn(text);
    expect((await viewCart(p))?.revision).toBe(c.revision);
  }
});
test.each([true, false])(
  "DR1 lock ordering, protection first %s",
  async (first) => {
    const { p, counts } = await setup(true);
    const cart = await addToCart(p, { dish_id: "D0010" });
    const old = await previewOrder(p);
    const connection = await pool.connect();
    const hold = () =>
      protect(
        { owner: p.owner, kind: "web" } as Parameters<typeof protect>[0],
        cart.cart_id,
        { exclude: ["peanut"] },
      );
    const place = () => placeOrder(p, old.confirmation_id);
    try {
      await connection.query("begin");
      await connection.query(
        "select owner from accounts where owner=$1 for update",
        [p.owner],
      );
      const waitForQueue = async (count: number) => {
        for (let i = 0; i < 150; i++) {
          const queued = await pool.query(
            "select count(*)::int n from pg_stat_activity where datname=current_database() and wait_event_type='Lock' and query like '%accounts%for update%'",
          );
          if (queued.rows[0].n >= count) return;
          await new Promise((r) => setTimeout(r, 15));
        }
        throw Error("lock queue missing");
      };
      const one = first ? hold() : place();
      await waitForQueue(1);
      const two = first ? place() : hold();
      const result = Promise.allSettled([one, two]);
      await waitForQueue(2);
      await connection.query("commit");
      const [winner, loser] = await result;
      expect(winner.status).toBe("fulfilled");
      expect(loser).toMatchObject({
        status: "rejected",
        reason: { code: first ? "STALE_CART" : "DRAFT_ALREADY_FINALIZED" },
      });
      expect((await counts()).orders).toBe(first ? 0 : 1);
    } finally {
      await connection.query("rollback");
      connection.release();
    }
  },
);
test("R5 a named dish with several variants cannot inherit a specific allergen claim", async () => {
  const { turn } = await setup(true);
  await turn("No peanuts.");
  const result = await turn("Add Lemon Rice from Chaat Hub 1");
  expect(result.text).not.toMatch(/menu lists|contains peanut/i);
  expect(result.cart).toBeNull();
});
test("R5 new exclusion after a draft names the conflict and makes earlier checkout stale", async () => {
  const { turn, p, counts } = await setup(true);
  const before = await turn("Add Lemon Rice (Regular) from Chaat Hub 1");
  expect(before.prompt?.kind).toBe("confirm");
  const held = await turn("Peanuts give me hives.", before.prompt.id);
  expect(held.text).toMatch(/Lemon Rice \(Regular\)/);
  expect(held.text).toMatch(/peanut/i);
  expect(held.cart.revision).toBe(before.cart.revision + 1);
  expect(held.cart.items).toEqual(before.cart.items);
  expect(held.cart.checkout_eligible).toBe(false);
  expect((await turn("yes", before.prompt.id)).outcome).toBe("stale");
  const next = await turn("checkout");
  expect(next.preview).toBeUndefined();
  expect((await viewCart(p))?.total).toBe(228);
  expect(await counts()).toEqual({ orders: 0, approvals: 0 });
});
test("R5 confirmed dinner exclusion follows the draft into a separate bearer client", async () => {
  const { turn, token, p } = await setup(true);
  const q = await turn("My friend is allergic to peanuts.");
  await turn("yes", q.prompt.id);
  const menu = await turn("Show Mysore Masala Dosa from Chaat Hub 1");
  const index = menu.options.findIndex(
    (item: { name: string }) => item.name === "Mysore Masala Dosa",
  );
  expect(index).toBeGreaterThanOrEqual(0);
  const result = await turn("choose " + (index + 1), menu.prompt.id);
  expect(result.cart?.constraints.exclude_allergens).toEqual(["peanut"]);
  const other = new Client({ name: "R5-bearer", version: "1" });
  try {
    await other.connect(
      new StreamableHTTPClientTransport(
        new URL(process.env.MCP_INTERNAL_URL!),
        {
          requestInit: { headers: { Authorization: "Bearer " + token } },
        },
      ),
    );
    const blocked = await other.callTool({
      name: "add_to_cart",
      arguments: { dish_id: "D0010" },
    });
    expect(JSON.stringify(blocked.structuredContent)).toContain(
      "ALLERGEN_CONFLICT",
    );
    expect((await viewCart(p))?.revision).toBe(result.cart.revision);
  } finally {
    await other.close();
  }
});
test("P0 standalone allergy survives an intervening clarification", async () => {
  const { turn } = await setup(true);
  const fake = await scripted(recommendation);
  try {
    const notice = await turn("I have a peanut allergy.");
    expect(notice.cart).toBeNull();
    await turn("Show me Kadai Paneer");
    const next = JSON.parse(
      JSON.parse(fake.requests.at(-1)!).messages[1].content,
    );
    expect(next.scope.limits.exclude_allergens).toEqual(["peanut"]);
    expect(notice.outcome).toBe("clarify");
    expect(notice.trace).toEqual(["view_cart", "view_cart"]);
  } finally {
    fake.close();
  }
});

test("P0 new allergy invalidates a previous choice even when the next search fails", async () => {
  const { p, turn, counts } = await setup(true);
  let fail = false;
  const fake = await scripted((input) =>
    fail ? stream("{") : recommendation(input),
  );
  try {
    const old = await turn("Show me Kadai Paneer");
    expect(old.prompt.kind).toBe("choice");
    fail = true;
    const result = await turn(
      "I have a dairy allergy. Show me Kadai Paneer.",
      old.prompt.id,
    );
    expect(result.investigation.reason).toBe("invalid_decision");
    const attempt = await turn("choose 1", old.prompt.id);
    expect(attempt.trace).not.toContain("add_to_cart");
    expect(await viewCart(p)).toBeNull();
    await turn("Show me Kadai Paneer");
    const last = JSON.parse(
      JSON.parse(fake.requests.at(-1)!).messages[1].content,
    );
    expect(last.scope.limits.exclude_allergens).toEqual(["dairy"]);
    expect(await counts()).toEqual({ orders: 0, approvals: 0 });
  } finally {
    fake.close();
  }
});

test("P0 allergy travels through search, alternative, choice and persisted draft", async () => {
  const { p, turn, counts } = await setup(true);
  const observed = observeMcp(process.env.MCP_INTERNAL_URL!);
  const fake = await scripted((input, i) => {
    if (i < 2)
      return stream({
        action: "search",
        args: { query: i ? "rice" : "Lemon Rice" },
        missing: i ? "alternatives" : "dish",
        rule_observations: [],
      });
    return recommendation(input);
  });
  try {
    const reply = await turn(
      "I have a peanut allergy. Show me Lemon Rice from Chaat Hub 1.",
    );
    const context = fake.requests.map((raw) =>
      JSON.parse(JSON.parse(raw).messages[1].content),
    );
    expect(context[0].scope.target).toBe("lemon rice");
    expect(context[0].scope.restaurant).toBe("chaat hub 1");
    for (const input of context)
      expect(input.scope.limits.exclude_allergens).toEqual(["peanut"]);
    const searches = observed.filter((c) => c.name === "search_restaurants");
    expect(searches).toHaveLength(2);
    for (const call of searches)
      expect(call.arguments).toMatchObject({
        constraints: { exclude_allergens: ["peanut"] },
      });
    expect(reply.cart).toBeNull();
    expect(reply.options.length).toBeGreaterThan(0);
    for (const option of reply.options) {
      const item = await pool.query(
        "select allergens from dishes where id=$1",
        [option.dish_id],
      );
      expect(item.rows[0].allergens).not.toContain("peanut");
      expect(option.reasons).not.toContain("Also matches peanut");
    }
    const chosen = await turn("choose 1", reply.prompt.id);
    expect(chosen.cart.items[0].dish_id).toBe(reply.options[0].dish_id);
    expect((await viewCart(p))?.constraints.exclude_allergens).toEqual([
      "peanut",
    ]);
    expect(await counts()).toEqual({ orders: 0, approvals: 0 });
  } finally {
    fake.close();
  }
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
    const phrase = "cashews are off the table tonight";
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
                  reasons: ["price"],
                },
              ],
            },
            !incomplete,
          ),
    );
    try {
      const reply = await turn("order any Kadai Paneer under 300");
      expect(reply.options).toBeUndefined();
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
  expect(next.cart.revision).toBe(start.cart.revision + 1);
  expect(next.cart.items).toEqual(start.cart.items);
  expect(next.cart.blockers).toContain("SAFETY_REVIEW_REQUIRED");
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

test.each(["I'm", "I am"])(
  "DR3 delegated spicy request on nonveg profile with %s",
  async (prefix) => {
    const { turn, agent } = await setup();
    await agent.patch("/api/profile").send({ diet: "nonveg" }).expect(200);
    const result = await turn(
      `order something spicy under ₹300 that arrives in 30 minutes, no peanuts, ${prefix} vegetarian`,
    );
    expect(result.preview?.cart.constraints).toMatchObject({
      budget: { amount: 300, operator: "lt" },
      delivery: { minutes: 30, operator: "lte" },
      diet: "veg",
      exclude_allergens: ["peanut"],
    });
    expect(result.preview.cart.total).toBeLessThan(300);
    expect(result.preview.cart.items).toHaveLength(1);
    // Independent DR0 inventory intersection for the official request.
    expect(["D0618", "D1815", "D2114", "D2421"]).toContain(
      result.preview.cart.items[0].dish_id,
    );
    expect(result.trace).not.toContain("place_order");
  },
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
  const phrase = "cashews are off the table tonight";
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

const editPolicies = ["offline", "scripted"];
test.each(
  editPolicies.flatMap((policy) =>
    [
      "add D0618 for two",
      "remove p",
      "add any D0618",
      "add D0618 for the office under 600",
      "add D0618 lekin",
      "swap p for D0620 under 600",
      "change budget to 600 within 15 minutes",
      "add D0618 around 15 minutes",
      "make it two 200rs me",
    ].map((text) => ({ policy, text })),
  ),
)(
  "L2 $policy gates $text before changing the draft",
  async ({ policy, text }) => {
    const { turn, p, counts } = await setup();
    const empty = text === "add D0618 for two";
    if (!empty) expect((await turn("add D0618")).cart.revision).toBe(1);
    const before = await viewCart(p);
    const fake =
      policy === "offline" ? undefined : await scripted(recommendation);
    try {
      const result = await turn(text);
      expect(result.outcome).toBe("clarify");
      expect(result.trace).toEqual(["view_cart", "view_cart"]);
      if (empty) expect(result.text).toMatch(/portions/);
      const after = await viewCart(p);
      if (before)
        expect(after).toMatchObject({
          cart_id: before.cart_id,
          revision: before.revision,
          items: before.items,
          constraints: before.constraints,
        });
      else expect(after).toBeNull();
      expect(await counts()).toEqual({ orders: 0, approvals: 0 });
    } finally {
      fake?.close();
    }
  },
);
test.each(editPolicies)(
  "L2 %s explicit quantity and unique removal with a current prompt",
  async (policy) => {
    const fake =
      policy === "offline" ? undefined : await scripted(recommendation);
    try {
      const { turn } = await setup();
      const added = await turn("add two D0618");
      expect(added.cart.items[0].quantity).toBe(2);
      expect(added.trace).toContain("add_to_cart");
      const removed = await turn("remove paneer", added.prompt.id);
      expect(removed.trace).toContain("update_cart");
      expect(removed.cart?.items ?? []).toEqual([]);
    } finally {
      fake?.close();
    }
  },
);
test.each(["offline", "scripted"])(
  "L2 %s allergy hold precedes every mutation and survives stale replies",
  async (policy) => {
    const { turn, p, counts, agent } = await setup();
    const fake =
      policy === "offline" ? undefined : await scripted(recommendation);
    try {
      const added = await turn("add two D0618");
      const before = await viewCart(p);
      const shown = await turn("show D0618");
      expect(shown.prompt.kind).toBe("choice");
      expect((await turn("without sesame")).outcome).toBe("clarify");
      for (const [text, id] of [
        ["choose 1", shown.prompt.id],
        ["yes", added.prompt.id],
        ["add D0618 under 800"],
        ["order any Kadai Paneer"],
        ["swap paneer for D0620"],
        ["make it three"],
        ["make it one"],
        ["remove paneer"],
        ["clear cart"],
        ["change budget to 600"],
        ["checkout"],
      ]) {
        const r = await turn(text, id);
        expect(r.trace, text).toEqual(["view_cart", "view_cart"]);
        expect(r.outcome, text).toBe(id ? "stale" : "clarify");
        expect(await viewCart(p)).toEqual(
          before
            ? expect.objectContaining({
                cart_id: before.cart_id,
                revision: before.revision + 1,
                blockers: ["SAFETY_REVIEW_REQUIRED"],
                items: before.items,
                constraints: before.constraints,
              })
            : null,
        );
      }
      expect(
        (
          await pool.query(
            "select count(*)::int n from previews where owner=$1",
            [p.owner],
          )
        ).rows[0].n,
      ).toBe(1);
      expect(await counts()).toEqual({ orders: 0, approvals: 0 });
      expect(fake?.requests.length ?? 0).toBe(0);
      await turn("abandon this request");
      expect((await viewCart(p))?.checkout_eligible).toBe(false);
      const path = "/api/chat/safety/" + before!.cart_id;
      const review = (await agent.get(path)).body;
      await agent
        .post(path)
        .set("Origin", origin)
        .send({
          revision: review.revision,
          concern: review.concerns[0].id,
          decision: "mistake",
        })
        .expect(200);
      expect((await turn("change budget to 300")).cart.checkout_eligible).toBe(
        false,
      );
      expect((await turn("make it one")).cart.checkout_eligible).toBe(true);
    } finally {
      await fake?.close();
    }
  },
);

test("L2 unknown profile allergy blocks direct policy writes and checkout until corrected", async () => {
  const { agent, turn, p, counts } = await setup();
  const added = await turn("add D0618");
  await agent
    .patch("/api/profile")
    .send({ allergens: ["sesame"] })
    .expect(200);
  for (const [text, id] of [
    ["yes", added.prompt.id],
    ["add D0618 under 600"],
    ["clear cart"],
    ["checkout"],
  ]) {
    const r = await turn(text, id);
    expect.soft(r.trace, text).toEqual(["view_cart", "view_cart"]);
    expect.soft((await viewCart(p))?.revision, text).toBe(added.cart.revision);
  }
  expect(await counts()).toEqual({ orders: 0, approvals: 0 });
  await agent
    .patch("/api/profile")
    .send({ allergens: ["peanut"] })
    .expect(200);
  expect((await turn("checkout")).trace).toContain("preview_order");
});
test("L2 malformed swap review cannot silently apply a new cap or fall back to offline edits", async () => {
  const { turn, p, counts } = await setup();
  const first = await turn("add D0618");
  const fake = await scripted(() => stream("{"));
  try {
    const answer = await turn("swap paneer for something milder under 600");
    expect(fake.requests.length).toBeGreaterThan(0);
    expect(answer.trace).toEqual(["view_cart", "view_cart"]);
    expect((await viewCart(p))?.revision).toBe(first.cart.revision);
    expect(await counts()).toEqual({ orders: 0, approvals: 0 });
  } finally {
    fake.close();
  }
});

test.each([
  "unchanged",
  "before selection",
  "before checkout",
  "already placed externally",
  "another preview won",
  "profile exclusion",
])(
  "G3 named basket through signed-in Genie and external MCP · %s",
  async (scenario) => {
    const { p, agent, token, turn, counts } = await setup(true);
    const endpoint = process.env.MCP_INTERNAL_URL!;
    const wire = observeMcp(endpoint);
    const other = new Client({ name: "same-owner-external", version: "1" });
    const say = async (
      text: string,
      prompt?: string,
      event?: ReturnType<typeof crypto.randomUUID>,
    ) => {
      const start = wire.length;
      const reply = await turn(text, prompt, event);
      const calls = wire.slice(start);
      expect(calls.map((c) => c.name)).toEqual(reply.trace);
      const streamed = reply.raw
        .trim()
        .split("\n")
        .map((s: string) => JSON.parse(s))
        .filter((e: { type: string }) => e.type === "text")
        .map((e: { text: string }) => e.text)
        .join("");
      expect(streamed).toBe(reply.text);
      return reply;
    };
    try {
      await other.connect(
        new StreamableHTTPClientTransport(new URL(endpoint), {
          requestInit: { headers: { Authorization: "Bearer " + token } },
        }),
      );
      const menu = await say(
        "show Mysore Masala Dosa from Chaat Hub 1 under ₹800",
      );
      expect(menu.prompt?.kind, menu.text).toBe("choice");
      expect(menu.trace).toContain("search_restaurants");
      const index = menu.options.findIndex(
        (o: { name: string; restaurant: string }) =>
          o.name === "Mysore Masala Dosa" && o.restaurant === "Chaat Hub 1",
      );
      expect(index).toBeGreaterThanOrEqual(0);
      const item = menu.options[index];
      expect(item).toMatchObject({
        quantity: 1,
        price: 343,
        basket_total: 343,
        minutes: 37,
        location_basis: "city_reference",
        approximate: true,
      });
      expect(menu.cart).toBeNull();
      const externalAdd = async () => {
        const result = await other.callTool({
          name: "add_to_cart",
          arguments: { dish_id: item.dish_id },
        });
        expect(result.structuredContent).toMatchObject({ ok: true });
      };
      if (scenario === "before selection") await externalAdd();
      if (scenario === "profile exclusion")
        await agent.patch("/api/profile").send({ diet: "jain" }).expect(200);
      let selected = await say("choose " + (index + 1), menu.prompt.id);
      if (scenario === "profile exclusion") {
        expect(selected.code).toBe("QUOTE_CHANGED");
        expect(selected.trace).not.toContain("add_to_cart");
        expect(selected.preview).toBeUndefined();
        expect(await viewCart(p)).toBeNull();
        expect(await counts()).toEqual({ orders: 0, approvals: 0 });
        return;
      }
      if (scenario === "before selection") {
        expect(selected.outcome, selected.text).toBe("stale");
        expect(selected.trace).not.toContain("add_to_cart");
        expect(selected.cart.total).toBe(343);
        expect(selected.options[0]).toMatchObject({
          basket_total: 686,
          quantity: 1,
        });
        expect(selected.prompt.id).not.toBe(menu.prompt.id);
        expect(await counts()).toEqual({ orders: 0, approvals: 0 });
        selected = await say("choose 1", selected.prompt.id);
      }
      const additions = wire.filter((c) => c.name === "add_to_cart");
      expect(additions).toHaveLength(scenario === "before selection" ? 2 : 1);
      const added = additions.at(-1);
      expect(added?.arguments).toMatchObject({
        dish_id: item.dish_id,
        quantity: 1,
        expected_selection: {
          basket_total: selected.preview.cart.total,
          basket_minutes: 37,
          location_basis: "city_reference",
          unit_price: item.price,
          dish_name: item.name,
        },
      });
      expect(selected.prompt.kind).toBe("confirm");
      expect(selected.trace).not.toContain("place_order");
      expect(selected.preview.cart.total).toBe(
        scenario === "before selection" ? 686 : 343,
      );
      expect(selected.text).toContain("₹" + selected.preview.cart.total);
      expect(await counts()).toEqual({ orders: 0, approvals: 0 });
      let review = selected;
      if (
        scenario === "already placed externally" ||
        scenario === "another preview won"
      ) {
        let confirmation_id = selected.preview.confirmation_id;
        if (scenario === "another preview won") {
          const fresh = await other.callTool({
            name: "preview_order",
            arguments: {},
          });
          confirmation_id = (fresh.structuredContent as any).data
            .confirmation_id;
          expect(confirmation_id).not.toBe(selected.preview.confirmation_id);
        }
        const external = await other.callTool({
          name: "place_order",
          arguments: { confirmation_id },
        });
        expect(external.structuredContent).toMatchObject({ ok: true });
        const event = crypto.randomUUID();
        const agreed = await say("yes", selected.prompt.id, event);
        expect(agreed.trace).not.toContain("place_order");
        if (scenario === "another preview won") {
          expect(agreed.order).toBeUndefined();
          expect(agreed.trace).not.toContain("track_order");
          expect(await counts()).toEqual({ orders: 1, approvals: 0 });
          return;
        }
        expect(agreed.order?.order_id).toBe(
          (external.structuredContent as any).data.order.order_id,
        );
        expect(agreed.trace).toContain("track_order");
        const replay = await say("yes", selected.prompt.id, event);
        expect(replay.order?.order_id).toBe(agreed.order.order_id);
        expect(replay.trace).not.toContain("place_order");
        expect(await counts()).toEqual({ orders: 1, approvals: 0 });
        return;
      }
      if (scenario === "before checkout") {
        await externalAdd();
        const denied = await say("yes", selected.prompt.id);
        expect(denied.order).toBeUndefined();
        expect(denied.cart.total).toBe(686);
        expect(await counts()).toEqual({ orders: 0, approvals: 0 });
        expect(denied.trace).not.toContain("place_order");
        expect(denied.code).toBe("STALE_CART");
        review = await say("preview my cart");
        expect(review.preview.confirmation_id).not.toBe(
          selected.preview.confirmation_id,
        );
        expect(review.text).toContain("₹686");
      }
      const confirmation_id = review.preview.confirmation_id;
      const placed = await say("yes please", review.prompt.id);
      expect(wire.filter((c) => c.name === "place_order")).toEqual([
        { name: "place_order", arguments: { confirmation_id } },
      ]);
      expect(placed.order).toMatchObject({
        total: review.preview.cart.total,
        items: review.preview.cart.items,
        status: "PLACED",
      });
      expect(placed.cart).toBeNull();
      const order_id = placed.order.order_id;
      const tracked = await other.callTool({
        name: "track_order",
        arguments: { order_id },
      });
      expect(tracked.structuredContent).toMatchObject({
        ok: true,
        data: { order: { order_id, total: placed.order.total } },
      });
      const cancelled = await say("cancel order");
      expect(cancelled.order).toMatchObject({ order_id, status: "CANCELLED" });
      expect(
        (
          await pool.query(
            "select id,confirmation,status,snapshot from orders where owner=$1",
            [p.owner],
          )
        ).rows,
      ).toEqual([
        {
          id: order_id,
          confirmation: confirmation_id,
          status: "CANCELLED",
          snapshot: placed.order,
        },
      ]);
      expect(await counts()).toEqual({ orders: 1, approvals: 0 });
    } finally {
      await other.close();
    }
  },
);

test("DR3 diner illustration needs a selection and never implies serving adequacy", async () => {
  const { turn, p } = await setup(true);
  const r = await turn("Can I get a Masala Dosa for two under ₹600?");
  expect(r.outcome).toBe("choice");
  expect(r.text).toMatch(/illustration.*2 portions/i);
  expect(r.options[0]).toMatchObject({
    quantity: 2,
    price: 272,
    basket_total: 544,
  });
  expect(await viewCart(p)).toBeNull();
  const selected = await turn("choose 1", r.prompt.id);
  expect(selected.preview.cart.total).toBe(544);
  expect(selected.preview.cart.items[0].quantity).toBe(2);
});
test("DR3 no eligible two-portion illustration asks about quantity without loosening the cap", async () => {
  const { turn, p } = await setup(true);
  const r = await turn("Can I get a Masala Dosa for two under ₹500?");
  expect(r.outcome).toBe("clarify");
  expect(r.text).toMatch(/portions/i);
  expect(r.options).toBeUndefined();
  expect(await viewCart(p)).toBeNull();
});

test.each([
  ["Show me Masala Dosa Combo from Chaat Hub 1", ["D0018", "D0020"]],
  ["Show me a non spicy dosa", ["D0019", "D0020"]],
  ["Show me kadai panir under 300", ["D0601", "D0604", "D0618"]],
] as const)("DR6 signed browse %s", async (text, ids) => {
  const { turn } = await setup(true);
  const reply = await turn(text);
  expect(reply.outcome).toBe("choice");
  expect(reply.options.map((o: any) => o.dish_id)).toEqual(ids);
  expect(reply.cart).toBeNull();
  if (text.includes("non spicy")) {
    const next = await turn("more options");
    expect(next.options.map((o: any) => o.dish_id)).toEqual(ids);
  }
});
test("DR6 L14 answers the ingredient question from a menu without changing policy", async () => {
  const { turn } = await setup(true);
  const result = await turn(
    "Does Lemon Rice (Regular) from Chaat Hub 1 contain peanuts?",
  );
  expect(result.trace).toEqual(["view_cart", "get_menu", "view_cart"]);
  expect(result.text).toMatch(/menu lists peanut/i);
  expect(result.limits?.exclude_allergens).toBeUndefined();
  expect(result.options).toBeUndefined();
  expect(result.cart).toBeNull();
});

test.each([false, true])(
  "DR6 report only a fully checked empty search on stop, narrow=%s",
  async (narrow) => {
    const { agent, turn } = await setup(true);
    await agent.patch("/api/profile").send({ diet: "nonveg" }).expect(200);
    const fake = await scripted((_, i) =>
      narrow && i
        ? stream({
            action: "stop",
            reason: "insufficient_evidence",
            rule_observations: [],
          })
        : stream({
            action: "search",
            args: {
              query: "chicken biryani",
              ...(narrow ? { min_rating: 5 } : {}),
            },
            missing: "dish",
            rule_observations: [],
          }),
    );
    try {
      const result = await turn("Show me chicken biriyani");
      expect(result.investigation.reason).toBe(
        narrow ? "insufficient_evidence" : "no_progress",
      );
      expect(result.investigation.reads).toBe(narrow ? 1 : 2);
      expect(result.outcome).toBe(narrow ? "error" : "unavailable");
      if (!narrow) expect(result.text).toMatch(/no eligible match/i);
      expect(result.cart).toBeNull();
      expect(result.options).toBeUndefined();
    } finally {
      fake.close();
    }
  },
);

test("Discovery shows verified named results even if the first model stream breaks", async () => {
  const { turn, p } = await setup(true);
  const fake = await scripted(() => stream("{", false));
  try {
    const r = await turn("Mujhe kadai paneer chahiye, 300 ke andar");
    expect(r.investigation).toMatchObject({
      attempts: 1,
      reads: 1,
      recovered: true,
    });
    const first = JSON.parse(JSON.parse(fake.requests[0]).messages[1].content);
    expect(first.candidates.length).toBeGreaterThan(0);
    expect(r.options[0].basket_total).toBeLessThanOrEqual(300);
    expect(await viewCart(p)).toBeNull();
  } finally {
    fake.close();
  }
});

test("Discovery recovery shows diner totals and waits for a quantity-confirming click", async () => {
  const { turn, p } = await setup(true);
  const fake = await scripted(() =>
    stream({
      action: "search",
      args: { query: "Masala Dosa" },
      missing: "dish",
      rule_observations: [],
    }),
  );
  try {
    const r = await turn("Can I get a Masala Dosa for two under ₹600?");
    expect(r.investigation.recovered).toBe(true);
    expect(r.text).toMatch(/illustration.*2 portions.*confirms/i);
    expect(r.options[0]).toMatchObject({ quantity: 2, basket_total: 544 });
    expect(await viewCart(p)).toBeNull();
    const selected = await turn("choose 1", r.prompt.id);
    expect(selected.preview.cart.total).toBe(544);
  } finally {
    fake.close();
  }
});

test("Discovery supplies verified alternatives to the ranker after an empty exact search", async () => {
  const { agent, turn, p } = await setup(true);
  await agent.patch("/api/profile").send({ diet: "nonveg" }).expect(200);
  const fake = await scripted((ctx, i) =>
    i
      ? recommendation(ctx)
      : stream({
          action: "search",
          args: { query: "chicken biryani" },
          missing: "dish",
          rule_observations: [],
        }),
  );
  try {
    const r = await turn("Mujhe chicken biryani chahiye, 400 ke andar");
    expect(r.outcome).toBe("unavailable");
    expect(r.text).toMatch(/which alternative/i);
    expect(r.investigation).toMatchObject({ attempts: 2, reads: 2 });
    expect(r.options[0].name).toMatch(/chicken/i);
    expect(r.options[0].alternative).toBe(true);
    expect(r.options[0].basket_total).toBeLessThanOrEqual(400);
    expect(await viewCart(p)).toBeNull();
  } finally {
    fake.close();
  }
});

test("DR7 failed ranking gives verified choices only, explicit click previews under both limits", async () => {
  const { turn } = await setup(true);
  const fake = await scripted(() =>
    stream({
      action: "search",
      args: { query: "Kadai Paneer" },
      missing: "dish",
      rule_observations: [],
    }),
  );
  try {
    const r = await turn("Show me Kadai Paneer under 300, no peanuts");
    expect(r.investigation).toMatchObject({
      reason: "no_progress",
      reads: 1,
      recovered: true,
    });
    expect(r.text).toMatch(/available matches.*checked/i);
    expect(r.cart).toBeNull();
    expect(r.options).toHaveLength(3);
    expect(r.options[0].basket_total).toBe(184);
    const chosen = await turn("choose 1", r.prompt.id);
    expect(chosen.cart.items[0].dish_id).toBe(r.options[0].dish_id);
    expect(chosen.cart.constraints).toMatchObject({
      budget: { amount: 300, operator: "lt" },
      exclude_allergens: ["peanut"],
    });
    expect(chosen.trace).toContain("preview_order");
  } finally {
    fake.close();
  }
});

test.each(["fastest first", "cheapest first"])(
  "DR7 interrupted proposal cannot set order or reasons, %s",
  async (priority) => {
    const { turn } = await setup(true);
    let expected: string[] = [];
    const fake = await scripted((ctx) => {
      if (!ctx.candidates.length) return recommendation(ctx);
      expected = [...ctx.candidates]
        .sort(
          (a, b) =>
            (priority === "fastest first" ? a.minutes - b.minutes : 0) ||
            a.basket - b.basket ||
            a.minutes - b.minutes ||
            a.dish_id.localeCompare(b.dish_id),
        )
        .slice(0, 3)
        .map((c) => c.dish_id);
      return stream(
        {
          action: "propose",
          mode: "show",
          rule_observations: [],
          candidates: [
            {
              ref: ctx.candidates.find(
                (c: any) => !expected.includes(c.dish_id),
              ).ref,
              quantity: 1,
              reasons: ["spice"],
            },
          ],
        },
        false,
      );
    });
    try {
      const r = await turn("Show me Kadai Paneer under 300, " + priority);
      expect(expected).toHaveLength(3);
      expect(r.investigation.recovered).toBe(true);
      expect(r.options.map((o: any) => o.dish_id)).toEqual(expected);
      expect(r.cart).toBeNull();
    } finally {
      fake.close();
    }
  },
);

test("DR7 a cart change after recovery requires another choice", async () => {
  const { p, turn, counts } = await setup(true);
  const fake = await scripted((ctx) =>
    ctx.candidates.length ? stream("{") : recommendation(ctx),
  );
  try {
    const r = await turn("Show me Kadai Paneer under 300");
    expect(r.investigation.recovered).toBe(true);
    await addToCart(p, { dish_id: "D0001" });
    const clicked = await turn("choose 1", r.prompt.id);
    expect(clicked.trace).not.toContain("add_to_cart");
    expect(clicked.cart.items.map((x: any) => x.dish_id)).toEqual(["D0001"]);
    expect(clicked.preview).toBeUndefined();
    expect(await counts()).toEqual({ orders: 0, approvals: 0 });
  } finally {
    fake.close();
  }
});

test.each(["none", "conflicting", "disputed", "malformed"])(
  "delegated constraints stay server-owned and disputed additions block preview, conflict=%s",
  async (conflict) => {
    const { agent, turn } = await setup(true);
    await agent.patch("/api/profile").send({ diet: "nonveg" }).expect(200);
    let ids: string[] = [];
    const fake = await scripted((ctx, i) => {
      if (!i)
        return stream({
          action: "search",
          args: { query: "vegetarian spicy", cuisine: "vegetarian" },
          missing: "dish",
          rule_observations: [],
        });
      ids = ctx.candidates.map((c: any) => c.dish_id);
      return stream({
        action: "propose",
        mode: "add",
        candidates: [
          {
            ref: ctx.candidates[0]?.ref,
            quantity: 1,

            reasons: ["spice"],
          },
        ],
        ...(conflict === "conflicting" && {
          rule_observations: [
            {
              turn: "current",
              kind: "allergy",
              quote: "no peanuts",
              value: ["sesame"],
            },
          ],
        }),
        ...(["disputed", "malformed"].includes(conflict) && {
          new_concerns: [
            {
              turn: "current",
              kind: "allergy",
              quote: "no peanuts",
            },
          ],
        }),
        ...(conflict === "malformed" && { line: 42 }),
      });
    });
    try {
      const r = await turn(
        "order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian",
      );
      expect(ids.sort()).toEqual(["D0618", "D1815", "D2114", "D2421"]);
      expect(r.investigation.reads).toBe(1);
      if (conflict === "none") {
        expect(r.preview.cart.total).toBeLessThan(300);
        expect(r.cart.constraints).toMatchObject({
          diet: "veg",
          budget: { operator: "lt", amount: 300 },
          delivery: { minutes: 30, operator: "lte" },
          exclude_allergens: ["peanut"],
        });
      } else {
        expect(r.text).toMatch(/ingredients.*exclude/i);
        expect(r.cart).toBeNull();
        expect(r.preview).toBeUndefined();
      }
    } finally {
      fake.close();
    }
  },
);
