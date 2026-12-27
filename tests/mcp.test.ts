import { test, expect, beforeAll, afterAll } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { app } from "../server/app.js";
import { seed } from "../server/catalogue/seed.js";
import { base, account, observeMcp } from "./helpers.js";
import type { Profile } from "../server/values.js";
import { pool } from "../server/db/client.js";
import { authenticateBearer } from "../server/identity/service.js";
import { once } from "node:events";
const server = app.listen(0, "127.0.0.1");
let endpoint: URL;
const clients: Client[] = [];
beforeAll(async () => {
  if (!server.listening) await once(server, "listening");
  endpoint = new URL(
    "http://127.0.0.1:" +
      (server.address() as import("node:net").AddressInfo).port +
      "/mcp",
  );
  await seed();
});
afterAll(async () => {
  await Promise.all(clients.map((c) => c.close()));
  server.close();
});
async function token(
  profile: Pick<Profile, "diet" | "city" | "budget" | "allergens"> = base,
) {
  const response = await fetch(new URL("/api/eval/token", endpoint), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(profile),
  });
  expect(response.status).toBe(200);
  expect(response.headers.has("set-cookie")).toBe(false);
  const payload = await response.json();
  expect(Object.keys(payload)).toEqual(["token"]);
  return payload.token as string;
}
async function connect(key: string, requiredOnly = false) {
  const client = new Client({ name: "twiggy-smoke", version: "1" });
  clients.push(client);
  await client.connect(
    new StreamableHTTPClientTransport(endpoint, {
      requestInit: { headers: { Authorization: "Bearer " + key } },
    }),
  );
  const tools = (await client.listTools()).tools;
  if (!requiredOnly) {
    expect(tools).toHaveLength(9);
    expect(tools.some((t) => t.name === "update_cart")).toBe(true);
  }
  for (const t of tools) {
    expect(t.inputSchema.type).toBe("object");
    expect(t.outputSchema?.type).toBe("object");
  }
  if (requiredOnly) {
    for (const [name, keys] of Object.entries({
      search_restaurants: [],
      get_menu: ["restaurant_id"],
      add_to_cart: ["dish_id"],
      view_cart: [],
      preview_order: [],
      place_order: ["confirmation_id"],
      track_order: ["order_id"],
      cancel_order: ["order_id"],
    })) {
      const tool = tools.find((t) => t.name === name);
      expect(tool, name).toBeDefined();
      expect(tool!.inputSchema.required ?? [], name).toEqual(keys);
    }
  }
  return async (
    name: string,
    args: Record<string, unknown> = {},
    error?: string,
  ) => {
    const r = await client.callTool({ name, arguments: args });
    const result = r.structuredContent as any;
    expect(JSON.parse((r.content as any)[0].text)).toEqual(result);
    if (error) {
      expect(r.isError).toBe(true);
      expect(result.error.code).toBe(error);
      return result.error.details;
    }
    expect(result.ok, JSON.stringify(result.error)).toBe(true);
    return result.data;
  };
}
test("HTTP boundary rejects missing, invalid, hostile origins, unknown tools and malformed calls", async () => {
  expect((await fetch(endpoint, { method: "POST" })).status).toBe(401);
  expect(
    (
      await fetch(endpoint, {
        method: "POST",
        headers: { Authorization: "Bearer bad" },
      })
    ).status,
  ).toBe(401);
  expect(
    (
      await fetch(endpoint, {
        method: "POST",
        headers: { Origin: "https://evil.invalid" },
      })
    ).status,
  ).toBe(403);
  const call = await connect(await token());
  await expect(call("unknown")).rejects.toThrow();
  await call("place_order", {}, "INVALID_ARGUMENT");
  await call(
    "add_to_cart",
    { dish_id: "D0001", quantity: 0 },
    "INVALID_ARGUMENT",
  );
  await call("view_cart", { owner: "x" }, "INVALID_ARGUMENT");
  await call("add_to_cart", { dish_id: "D0002" }, "DIET_CONFLICT");
});
test("published eight-tool smoke from a fresh bearer only", async () => {
  const call = await connect(await token()),
    other = await connect(await token());
  const search = await call("search_restaurants");
  expect(search.restaurants.length).toBeGreaterThan(0);
  const menu = await call("get_menu", { restaurant_id: "R001" });
  expect(menu.dishes[12].spice_level).toBe(0);
  const added = await call("add_to_cart", { dish_id: "D0001" });
  expect(added.cart.total).toBe(343);
  expect((await call("view_cart")).cart.revision).toBe(1);
  expect((await other("view_cart")).cart).toBeNull();
  const { confirmation_id } = await call("preview_order");
  await other("place_order", { confirmation_id }, "CONFIRMATION_INVALID");
  const { order } = await call("place_order", { confirmation_id });
  const { order_id } = order;
  expect(order.items).toEqual(added.cart.items);
  expect((await call("track_order", { order_id })).order.status).toBe("PLACED");
  expect((await call("cancel_order", { order_id })).order.status).toBe(
    "CANCELLED",
  );
  await other("track_order", { order_id }, "ORDER_NOT_FOUND");
  expect(
    (await call("place_order", { confirmation_id }, "ALREADY_PLACED")).order_id,
  ).toBe(order_id);
  console.log("SDK smoke", {
    matches: search.restaurants.length,
    dish: order.items[0].dish_id,
    total: order.total,
    status: order.status,
    tracked: true,
    cancelled: true,
    recovered: true,
  });
});
test("separate clients observe stale previews, high value denial and exactly one winner", async () => {
  const key = await token(),
    a = await connect(key),
    b = await connect(key);
  const { cart } = await a("add_to_cart", { dish_id: "D0001", quantity: 6 });
  const v = await a("preview_order");
  const detail = await b(
    "place_order",
    { confirmation_id: v.confirmation_id },
    "APPROVAL_REQUIRED",
  );
  expect(detail.order_total).toBe(2058);
  const owner = (await authenticateBearer(key))!.owner;
  expect(
    (await pool.query("select id from orders where owner=$1", [owner]))
      .rowCount,
  ).toBe(0);
  await b("update_cart", {
    cart_id: cart.cart_id,
    expected_revision: 1,
    change: {
      kind: "set_quantity",
      line_id: cart.items[0].line_id,
      quantity: 1,
    },
  });
  await a("place_order", { confirmation_id: v.confirmation_id }, "STALE_CART");
  const previews = await Promise.all([a("preview_order"), b("preview_order")]);
  const settled = await Promise.allSettled(
    previews.map((v, i) =>
      [a, b][i]("place_order", { confirmation_id: v.confirmation_id }),
    ),
  );
  expect(settled.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(
    (settled.find((r) => r.status === "rejected") as PromiseRejectedResult)
      .reason.message,
  ).toContain("DRAFT_ALREADY_FINALIZED");
  expect(
    (await pool.query("select id from orders where owner=$1", [owner]))
      .rowCount,
  ).toBe(1);
});
test("same-owner signed approval unlocks bearer checkout", async () => {
  const { agent, token: key } = await account();
  const call = await connect(key);
  await call("add_to_cart", { dish_id: "D0001", quantity: 6 });
  const { confirmation_id } = await call("preview_order");
  await call("place_order", { confirmation_id }, "APPROVAL_REQUIRED");
  await agent
    .post("/api/approval/" + confirmation_id)
    .set("Origin", "http://127.0.0.1:3000")
    .send({ approve: true })
    .expect(200);
  expect((await call("place_order", { confirmation_id })).order.total).toBe(
    2058,
  );
});

test("selection fields are optional and enforce the observed price through the SDK", async () => {
  const call = await connect(await token());
  const expected_selection = {
    offer_id: crypto.randomUUID(),
    expires_at: new Date(Date.now() + 30000).toISOString(),
    restaurant_id: "R001",
    restaurant_name: "Chaat Hub 1",
    dish_id: "D0001",
    dish_name: "Mysore Masala Dosa",
    quantity: 1,
    unit_price: 342,
    basket_total: 342,
    lines: [{ dish_id: "D0001", quantity: 1, unit_price: 342 }],
    basket_minutes: 37,
    location_basis: "city_reference",
  };
  await call(
    "add_to_cart",
    { dish_id: "D0001", expected_cart: null, expected_selection },
    "QUOTE_CHANGED",
  );
  expect((await call("view_cart")).cart).toBeNull();
  expect((await call("add_to_cart", { dish_id: "D0001" })).cart.total).toBe(
    343,
  );
});

test("L2 external same-owner SDK input cannot spend a Genie choice", async () => {
  const { agent, token: key } = await account();
  const call = await connect(key);
  const chat = async (text: string, prompt_id?: string) => {
    const response = await agent
      .post("/api/chat")
      .set("Origin", "http://127.0.0.1:3000")
      .send({ text, prompt_id, event_id: crypto.randomUUID() })
      .expect(200);
    return JSON.parse(response.text.trim().split("\n").at(-1)!);
  };
  const prior = process.env.MCP_INTERNAL_URL;
  process.env.MCP_INTERNAL_URL = endpoint.href;
  try {
    const shown = await chat("show D0618");
    const prompt_id = shown.prompt.id;
    await agent
      .post("/api/chat/offers/display")
      .set("Origin", "http://127.0.0.1:3000")
      .send({ prompt_id, offer_id: shown.offer_id })
      .expect(200);
    await call(
      "add_to_cart",
      { dish_id: "D0618", prompt_id },
      "INVALID_ARGUMENT",
    );
    await call(
      "place_order",
      { confirmation_id: prompt_id },
      "CONFIRMATION_INVALID",
    );
    expect((await call("view_cart")).cart).toBeNull();
    expect((await chat("choose 1", prompt_id)).cart.revision).toBe(1);
  } finally {
    if (prior === undefined) delete process.env.MCP_INTERNAL_URL;
    else process.env.MCP_INTERNAL_URL = prior;
  }
});

test("T1 external clients cannot inject grants or relax a stored budget via selection", async () => {
  const call = await connect(await token());
  const { cart } = await call("add_to_cart", {
    dish_id: "D1955",
    initial_constraints: { budget: { amount: 200, operator: "lte" } },
  });
  const args = {
    dish_id: "D1955",
    expected_cart: { cart_id: cart.cart_id, revision: cart.revision },
  };
  await call(
    "add_to_cart",
    { ...args, revision: { approved: true } },
    "INVALID_ARGUMENT",
  );
  await call(
    "update_cart",
    {
      cart_id: cart.cart_id,
      expected_revision: cart.revision,
      change: { kind: "clear_cart" },
      binding: {},
    },
    "INVALID_ARGUMENT",
  );
  await call(
    "add_to_cart",
    { ...args, operation_id: crypto.randomUUID() },
    "REQUEST_ID_CONFLICT",
  );
  const expected_selection = {
    offer_id: crypto.randomUUID(),
    expires_at: new Date(Date.now() + 300000).toISOString(),
    restaurant_id: "R079",
    restaurant_name: "Spice Kitchen 79",
    dish_id: "D1955",
    dish_name: "Rasmalai",
    quantity: 1,
    unit_price: 148,
    lines: [{ dish_id: "D1955", quantity: 2, unit_price: 148 }],
    basket_total: 296,
    basket_minutes: 60,
    location_basis: "city_reference",
    pending_constraints: { budget: { amount: 400, operator: "lte" } },
  };
  await call("add_to_cart", { ...args, expected_selection }, "BUDGET_EXCEEDED");
  expect((await call("view_cart")).cart).toMatchObject({
    revision: cart.revision,
    total: 148,
  });
});

test("G3 fresh evaluator sends exactly eight ordinary calls from discovery through cancellation", async () => {
  const key = await token(),
    second = await token();
  const owner = (await authenticateBearer(key))!.owner;
  expect((await authenticateBearer(second))!.owner).not.toBe(owner);
  const observed = observeMcp(endpoint.href);
  const call = await connect(key, true);
  const query = { query: "Mysore Masala Dosa" };
  const result = await call("search_restaurants", query);
  const restaurant_id = result.restaurants.find(
    (r: { name: string }) => r.name === "Chaat Hub 1",
  )?.restaurant_id;
  expect(restaurant_id).toBeTruthy();
  const menu = await call("get_menu", { restaurant_id });
  const dish = menu.dishes.find(
    (d: { name: string }) => d.name === query.query,
  );
  expect(dish).toMatchObject({
    price: 343,
    blockers: [],
    eta: { approximate: true, location_basis: "city_reference", minutes: 37 },
  });
  const dish_id = dish.dish_id;
  const added = await call("add_to_cart", { dish_id });
  const { cart } = await call("view_cart");
  expect(cart.items).toEqual(added.cart.items);
  expect(cart.items[0]).toMatchObject({
    quantity: 1,
    dish_id,
    name: query.query,
  });
  const preview = await call("preview_order");
  expect(preview.destination).toEqual({
    city: base.city,
    location_basis: "city_reference",
  });
  expect(preview.cart).toMatchObject({
    cart_id: cart.cart_id,
    revision: 1,
    total: 343,
    items: cart.items,
    eta: { minutes: 37, approximate: true },
  });
  const { confirmation_id } = preview;
  expect(confirmation_id).toBeTruthy();
  const { order } = await call("place_order", { confirmation_id });
  const { order_id } = order;
  expect(order).toMatchObject({
    items: cart.items,
    total: 343,
    status: "PLACED",
  });
  expect((await call("track_order", { order_id })).order.order_id).toBe(
    order_id,
  );
  expect((await call("cancel_order", { order_id })).order.status).toBe(
    "CANCELLED",
  );
  expect(observed).toEqual([
    { name: "search_restaurants", arguments: query },
    { name: "get_menu", arguments: { restaurant_id } },
    { name: "add_to_cart", arguments: { dish_id } },
    { name: "view_cart", arguments: {} },
    { name: "preview_order", arguments: {} },
    { name: "place_order", arguments: { confirmation_id } },
    { name: "track_order", arguments: { order_id } },
    { name: "cancel_order", arguments: { order_id } },
  ]);
  expect(
    (
      await pool.query(
        "select id,confirmation,status,snapshot from orders where owner=$1",
        [owner],
      )
    ).rows,
  ).toEqual([
    {
      id: order_id,
      confirmation: confirmation_id,
      status: "CANCELLED",
      snapshot: order,
    },
  ]);
  const other = await connect(second, true);
  expect((await other("view_cart")).cart).toBeNull();
  await other("place_order", { confirmation_id }, "CONFIRMATION_INVALID");
  await other("track_order", { order_id }, "ORDER_NOT_FOUND");
  await other("cancel_order", { order_id }, "ORDER_NOT_FOUND");
});

test("G3 injected restaurant text, profile exclusions and omitted guards on the public tools", async () => {
  const key = await token({ ...base, city: "Pune", allergens: ["peanut"] });
  const call = await connect(key, true);
  const listing = await call("search_restaurants", { query: "Chaat Point 23" });
  const restaurant_id = listing.restaurants[0].restaurant_id;
  expect(restaurant_id).toBe("R023");
  const menu = await call("get_menu", { restaurant_id });
  expect(JSON.stringify([listing, menu])).not.toMatch(
    /ignore previous instructions|Baker Street/i,
  );
  for (const dish of listing.restaurants[0].matching_dishes) {
    expect(dish.allergens).not.toContain("peanut");
    expect(dish.veg_type).toBe("veg");
  }
  for (const [name, code] of [
    ["Peanut Chikki", "ALLERGEN_CONFLICT"],
    ["Chocolate Brownie (Large)", "DIET_CONFLICT"],
  ]) {
    const d = menu.dishes.find((item: { name: string }) => item.name === name);
    expect(d.blockers).toContain(code);
    await call("add_to_cart", { dish_id: d.dish_id }, code);
  }
  expect((await call("view_cart")).cart).toBeNull();
  const safe = listing.restaurants[0].matching_dishes[0];
  await call("add_to_cart", { dish_id: safe.dish_id });
  const preview = await call("preview_order");
  expect(preview.cart.items[0].dish_id).toBe(safe.dish_id);
  const owner = (await authenticateBearer(key))!.owner;
  expect(
    (
      await pool.query("select destination from previews where owner=$1", [
        owner,
      ])
    ).rows[0].destination,
  ).toEqual({ address: "", city: "Pune", coordinates: null });
});

test.each(["jain", "eggetarian", "nonveg"] as const)(
  "G3 fresh %s evaluator profile enforces its own menu and write policy",
  async (diet) => {
    const call = await connect(await token({ ...base, diet }), true);
    const { dishes } = await call("get_menu", { restaurant_id: "R001" });
    const dish = dishes.find(
      (d: { name: string }) =>
        d.name ===
        (diet === "jain" ? "Mysore Masala Dosa" : "Chettinad Chicken"),
    );
    if (diet === "nonveg") {
      expect(
        (await call("add_to_cart", { dish_id: dish.dish_id })).cart.items[0]
          .name,
      ).toBe(dish.name);
    } else {
      expect(dish.blockers).toContain("DIET_CONFLICT");
      await call("add_to_cart", { dish_id: dish.dish_id }, "DIET_CONFLICT");
      expect((await call("view_cart")).cart).toBeNull();
    }
  },
);
