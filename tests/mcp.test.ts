import { test, expect, beforeAll, afterAll } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { app } from "../server/app.js";
import { seed } from "../server/catalogue/seed.js";
import { base, account } from "./helpers.js";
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
async function token() {
  const response = await fetch(new URL("/api/eval/token", endpoint), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(base),
  });
  const payload = await response.json();
  expect(Object.keys(payload)).toEqual(["token"]);
  return payload.token as string;
}
async function connect(key: string) {
  const client = new Client({ name: "twiggy-smoke", version: "1" });
  clients.push(client);
  await client.connect(
    new StreamableHTTPClientTransport(endpoint, {
      requestInit: { headers: { Authorization: "Bearer " + key } },
    }),
  );
  const tools = (await client.listTools()).tools;
  expect(tools).toHaveLength(9);
  expect(tools.some((t) => t.name === "update_cart")).toBe(true);
  for (const t of tools) {
    expect(t.inputSchema.type).toBe("object");
    expect(t.outputSchema?.type).toBe("object");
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
