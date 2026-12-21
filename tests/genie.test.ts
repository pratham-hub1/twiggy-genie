import { test, beforeAll, afterAll, expect } from "vitest";
import { once } from "node:events";
import { app } from "../server/app.js";
import { account } from "./helpers.js";
import { pool } from "../server/db/client.js";
import { seed } from "../server/catalogue/seed.js";
import { viewCart, addToCart } from "../server/cart/service.js";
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
  let payload = "";
  const fake = createServer(async (req, res) => {
    for await (const chunk of req) payload += chunk;
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const part = (name: string, args: string) =>
      "data: " +
      JSON.stringify({
        choices: [
          {
            delta: {
              tool_calls: [{ index: 0, function: { name, arguments: args } }],
            },
          },
        ],
      }) +
      "\n\n";
    res.write(part("plan_order", '{"action":"find",'));
    res.end(
      part(
        "",
        '"filters":{"query":"Kadai Paneer"},"limits":{"budget":{"amount":300,"operator":"lt"}}}',
      ) + "data: [DONE]\n\n",
    );
  });
  fake.listen(0, "127.0.0.1");
  await once(fake, "listening");
  process.env.GENIE_PROVIDER = "openai-compatible";
  process.env.GENIE_ENDPOINT =
    "http://127.0.0.1:" +
    (fake.address() as import("node:net").AddressInfo).port;
  process.env.GENIE_MODEL = "fixture";
  try {
    const v = await turn("Kadai Paneer under 300");
    expect(payload).not.toContain("Lake View");
    expect(v.preview.cart.total).toBeLessThan(300);
    expect((await counts()).orders).toBe(0);
    expect((await turn("yes", v.prompt.id)).outcome).toBe("placed");
  } finally {
    fake.close();
    process.env.GENIE_PROVIDER = "offline";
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
