import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { app } from "../server/app.js";
import { once } from "node:events";
import { pool } from "../server/db/client.js";
import assert from "node:assert/strict";
const server = app.listen(0, "127.0.0.1");
await once(server, "listening");
const base =
  "http://127.0.0.1:" +
  (server.address() as import("node:net").AddressInfo).port;
const client = new Client({ name: "external-smoke", version: "1" });
try {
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
  const { token } = await res.json();
  console.log("POST /api/eval/token", res.status);
  await client.connect(
    new StreamableHTTPClientTransport(new URL(base + "/mcp"), {
      requestInit: { headers: { Authorization: "Bearer " + token } },
    }),
  );
  console.log((await client.listTools()).tools.map((t) => t.name).join(", "));
  async function call(name: string, args = {}) {
    const r = await client.callTool({ name, arguments: args });
    const result = r.structuredContent as any;
    assert.equal(result.ok, true, result.error?.code);
    return result.data;
  }
  console.log(
    "restaurants",
    (await call("search_restaurants")).restaurants.length,
  );
  console.log(
    "menu R001",
    (await call("get_menu", { restaurant_id: "R001" })).dishes.length,
  );
  console.log(
    "D0001 total",
    (await call("add_to_cart", { dish_id: "D0001" })).cart.total,
  );
  console.log("revision", (await call("view_cart")).cart.revision);
  const { confirmation_id, cart } = await call("preview_order");
  console.log("preview", cart.total, cart.eta.minutes);
  const { order } = await call("place_order", { confirmation_id });
  assert.deepEqual(order.items, cart.items);
  const order_id = order.order_id;
  console.log(
    "placed / tracked / cancelled",
    order.status,
    (await call("track_order", { order_id })).order.status,
    (await call("cancel_order", { order_id })).order.status,
  );
} finally {
  await client.close();
  server.close();
  await pool.end();
}
