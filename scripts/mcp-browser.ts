import "dotenv/config";
import { chromium, type Page } from "playwright-core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { once } from "node:events";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";

const url = new URL(process.env.TEST_DATABASE_URL!);
assert(
  url.hostname === "127.0.0.1" &&
    url.pathname.endsWith("_test") &&
    !url.search &&
    url.pathname !== new URL(process.env.DATABASE_URL!).pathname,
);
const schema = "browser_" + randomUUID().replaceAll("-", "");
const admin = new pg.Client({ connectionString: url.href });
const origin = "http://127.0.0.1:38633";
url.searchParams.set("options", "-c search_path=" + schema);
Object.assign(process.env, {
  APP_ORIGIN: origin,
  MCP_INTERNAL_URL: origin + "/mcp",
  DATABASE_URL: url.href,
  SCHEDULE_SECONDS: "0,10,30,55,85",
});
await admin.connect();
await admin.query("create schema " + schema);
const { pool, migrate } = await import("../server/db/client.js");
const { app } = await import("../server/app.js");
const { seed } = await import("../server/catalogue/seed.js");
const server = app.listen(38633, "127.0.0.1");
const clients: Client[] = [];
const browser = await chromium.launch({ channel: "chrome", headless: true });
const errors: string[] = [];
function button(p: Page, name: string) {
  return p.getByRole("button", { name, exact: true });
}
const credentials = new Map<Page, { email: string; password: string }>();
async function signup(width: number) {
  const context = await browser.newContext({
    viewport: { width, height: 844 },
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const p = await context.newPage();
  p.setDefaultTimeout(9000);
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto(origin);
  const email = randomUUID() + "@example.org",
    password = randomUUID();
  credentials.set(p, { email, password });
  await p.getByLabel("Email").fill(email);
  await p.getByLabel("Password").fill(password);
  await p.getByLabel("Delivery address").fill("17 Test Lane");
  await button(p, "Create account").click();
  await button(p, "Connect via MCP").waitFor();
  return p;
}
async function fits(p: Page) {
  assert(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  );
}
async function connect(p: Page) {
  await fits(p);
  await button(p, "Connect via MCP").click();
  await button(p, "Generate private token").click();
  await button(p, "Copy configuration").click();
  await p.getByText("Configuration copied", { exact: true }).waitFor();
  const config = JSON.parse(
    await p.evaluate(() => navigator.clipboard.readText()),
  ).mcpServers["twiggy-genie"];
  assert.equal(config.serverUrl, origin + "/mcp");
  const auth = config.headers.Authorization;
  assert(/^Bearer [\w-]{43}$/.test(auth));
  assert(!(await p.content()).includes(auth.slice(7)));
  assert(
    await p.evaluate(() => !localStorage.length && !sessionStorage.length),
  );
  await fits(p);
  await button(p, "Copy all details").click();
  await p.getByText("Details copied", { exact: true }).waitFor();
  const details = await p.evaluate(() => navigator.clipboard.readText());
  assert(
    details.includes(auth) &&
      details.includes(origin + "/mcp") &&
      details.includes("Streamable HTTP"),
  );
  await button(p, "Copy token").click();
  await p.getByText("Token copied", { exact: true }).waitFor();
  assert(
    (await p.evaluate(() => navigator.clipboard.readText())) === auth.slice(7),
  );
  await button(p, "Copy server URL").click();
  await p.getByText("URL copied", { exact: true }).waitFor();
  assert.equal(
    await p.evaluate(() => navigator.clipboard.readText()),
    origin + "/mcp",
  );
  const client = new Client({ name: "account-test", version: "1" });
  clients.push(client);
  await client.connect(
    new StreamableHTTPClientTransport(new URL(config.serverUrl), {
      requestInit: { headers: { Authorization: auth } },
    }),
  );
  assert.equal((await client.listTools()).tools.length, 9);
  return async (name: string, args: Record<string, unknown> = {}) =>
    (await client.callTool({ name, arguments: args })).structuredContent as any;
}
try {
  if (!server.listening) await once(server, "listening");
  assert.equal(
    (await pool.query("select current_schema() s")).rows[0].s,
    schema,
  );
  await migrate();
  await seed();
  const a = await signup(1280),
    first = await connect(a);
  const b = await signup(360),
    second = await connect(b);
  const add = await first("add_to_cart", { dish_id: "D0001" });
  assert.equal(add.data.cart.total, 343);
  await a
    .locator("aside")
    .getByText(/Mysore Masala Dosa/)
    .waitFor();
  assert.equal((await second("view_cart")).data.cart, null);
  assert.equal(await b.getByText(/Mysore Masala Dosa/).count(), 0);
  const quote = (await first("preview_order")).data;
  const ref = { confirmation_id: quote.confirmation_id };
  assert.equal(
    (await second("place_order", ref)).error.code,
    "CONFIRMATION_INVALID",
  );
  const order = (await first("place_order", ref)).data.order;
  await a
    .locator(".order-card")
    .getByText(/Mysore Masala Dosa/)
    .waitFor();
  assert.equal(
    (await second("track_order", { order_id: order.order_id })).error.code,
    "ORDER_NOT_FOUND",
  );
  assert.equal(await b.locator(".order-card").count(), 0);
  await button(a, "Cancel order").click();
  await a.locator(".order-card").getByText("CANCELLED").waitFor();
  await a.setViewportSize({ width: 320, height: 780 });
  await fits(a);
  await button(a, "Genie").click();
  await a.getByLabel("Message Genie").waitFor();
  await a.reload();
  await a.getByLabel("Message Genie").waitFor();
  await button(a, "MCP").click();
  await button(a, "Generate private token").waitFor();
  const tab = await a.context().newPage();
  await tab.goto(origin + "/#mcp");
  await button(tab, "Generate private token").click();
  await button(tab, "Copy configuration").waitFor();
  await button(a, "Sign out").click();
  await tab.getByLabel("Email").waitFor({ timeout: 8000 });
  assert.equal(await button(tab, "Copy configuration").count(), 0);
  await tab.close();
  await button(a, "Already registered? Sign in").click();
  const login = credentials.get(b)!;
  await a.getByLabel("Email").fill(login.email);
  await a.getByLabel("Password").fill(login.password);
  await button(a, "Sign in").click();
  await button(a, "Connect via MCP").click();
  await a.getByText("Items your assistant adds will appear here.").waitFor();
  assert.equal(await a.locator(".order-card").count(), 0);
  assert.equal(await button(a, "Copy configuration").count(), 0);
  await a.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", { value: undefined }),
  );
  await button(a, "Generate private token").click();
  await button(a, "Copy configuration").click();
  await button(a, "Show for manual copy").waitFor();
  assert.equal(await a.getByLabel("Manual copy").count(), 0);
  await button(a, "Show for manual copy").click();
  await a.getByLabel("Manual copy").waitFor();
  await button(a, "Hide setup").click();
  assert.equal(await a.getByLabel("Manual copy").count(), 0);
  await button(a, "Show setup").click();
  await button(a, "Clear from screen").click();
  await button(a, "Generate private token").waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "MCP setup, mobile fit, owner isolation, cart, checkout, cancellation, Genie and cross-tab logout passed",
  );
} finally {
  for (const client of clients) await client.close();
  await browser.close();
  server.close();
  await pool.end();
  await admin.query("drop schema " + schema + " cascade");
  await admin.end();
}
