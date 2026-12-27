import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { app } from "../server/app.js";
import { once } from "node:events";
import { pool } from "../server/db/client.js";
import assert from "node:assert/strict";
const db = new URL(process.env.DATABASE_URL!);
if (
  !["localhost", "127.0.0.1", "[::1]"].includes(db.hostname) ||
  db.pathname.endsWith("_test")
) {
  throw Error("Use the seeded local development database for smoke checks");
}
const server = app.listen(0, "127.0.0.1");
await once(server, "listening");
const base =
  "http://127.0.0.1:" +
  (server.address() as import("node:net").AddressInfo).port;
const required = [
  "search_restaurants",
  "get_menu",
  "add_to_cart",
  "view_cart",
  "preview_order",
  "place_order",
  "track_order",
  "cancel_order",
];
const clients: Client[] = [];
async function connect() {
  const res = await fetch(base + "/api/eval/token", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    }),
  });
  assert.equal(res.status, 200);
  const payload = await res.json();
  assert.deepEqual(Object.keys(payload), ["token"]);
  assert(typeof payload.token === "string" && payload.token.length > 0);
  const client = new Client({ name: "external-smoke", version: "1" });
  clients.push(client);
  await client.connect(
    new StreamableHTTPClientTransport(new URL(base + "/mcp"), {
      requestInit: { headers: { Authorization: "Bearer " + payload.token } },
    }),
  );
  const { tools } = await client.listTools();
  for (const name of required) {
    const tool = tools.find((t) => t.name === name);
    assert.equal(tool?.inputSchema.type, "object", name);
    assert.equal(tool?.outputSchema?.type, "object", name);
  }
  return async function call(name: string, args: Record<string, unknown> = {}) {
    const r = await client.callTool({ name, arguments: args });
    const result = r.structuredContent as any;
    assert.equal(result?.ok, true, result?.error?.code ?? name);
    return result.data;
  };
}

try {
  const call = await connect(),
    other = await connect();
  console.log(
    "Two POST /api/eval/token responses OK, eight typed tools discovered by both clients",
  );
  const { restaurants } = await call("search_restaurants");
  assert(
    restaurants.some(
      (r: { restaurant_id: string }) => r.restaurant_id === "R001",
    ),
  );
  const menu = await call("get_menu", { restaurant_id: "R001" });
  assert.equal(menu.restaurant.restaurant_id, "R001");
  const dish = menu.dishes.find(
    (d: { dish_id: string }) => d.dish_id === "D0001",
  );
  assert.equal(dish?.price, 343);
  assert.deepEqual(dish.blockers, []);
  const added = await call("add_to_cart", { dish_id: "D0001" });
  assert.equal(added.cart.total, 343);
  const otherCart = await other("view_cart");
  assert.equal(otherCart.cart, null);
  const { cart } = await call("view_cart");
  assert.equal(cart.revision, 1);
  assert.equal(cart.items.length, 1);
  assert.equal(cart.items[0].dish_id, "D0001");
  assert.equal(cart.items[0].quantity, 1);
  const preview = await call("preview_order");
  assert.equal(preview.cart.cart_id, cart.cart_id);
  assert.equal(preview.cart.revision, cart.revision);
  assert.deepEqual(preview.cart.items, cart.items);
  assert.equal(preview.cart.total, 343);
  assert.equal(preview.requires_additional_approval, false);
  assert(
    preview.confirmation_id && Date.parse(preview.expires_at) > Date.now(),
  );
  console.log("R001 / D0001, INR 343, separate empty cart, valid preview");
  const { order } = await call("place_order", {
    confirmation_id: preview.confirmation_id,
  });
  assert.deepEqual(order.items, preview.cart.items);
  assert.equal(order.total, preview.cart.total);
  assert.equal(order.restaurant_id, "R001");
  assert.equal(order.status, "PLACED");
  const { order_id } = order;
  const tracked = (await call("track_order", { order_id })).order;
  assert.equal(tracked.order_id, order_id);
  assert(
    tracked.cancellable && ["PLACED", "ACCEPTED"].includes(tracked.status),
  );
  const cancelled = (await call("cancel_order", { order_id })).order;
  assert.equal(cancelled.order_id, order_id);
  assert.equal(cancelled.status, "CANCELLED");
  console.log(
    "placed / tracked / cancelled",
    order.status,
    tracked.status,
    cancelled.status,
  );
} finally {
  await Promise.allSettled(clients.map((client) => client.close()));
  server.close();
  await pool.end();
}
