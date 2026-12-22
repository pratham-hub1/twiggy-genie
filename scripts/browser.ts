import "dotenv/config";
import { chromium, type Page } from "playwright-core";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
const url = process.env.TEST_DATABASE_URL!;
if (
  !new URL(url).pathname.endsWith("_test") ||
  new URL(url).pathname === new URL(process.env.DATABASE_URL!).pathname
)
  throw Error("Dedicated test database required");
process.env.DATABASE_URL = url;
process.env.GENIE_PROVIDER = "offline";
const origin = (process.env.APP_ORIGIN = "http://127.0.0.1:37941");
process.env.MCP_INTERNAL_URL = origin + "/mcp";
const { app } = await import("../server/app.js");
const { migrate, pool } = await import("../server/db/client.js");
const { seed } = await import("../server/catalogue/seed.js");
await migrate();
await seed();
const server = app.listen(37941, "127.0.0.1");
await once(server, "listening");
const browser = await chromium.launch({ channel: "chrome", headless: true });

async function verifyOffers(page: Page) {
  page.setDefaultTimeout(6000);
  await page.goto(origin);
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const input = page.getByLabel("Message Genie");
  const last = page.locator("article").last();
  const count = page.locator("aside .tag");
  const checkout = button("Yes, place order");
  const choose = button("Choose 1").last();
  const say = async (text: string) => {
    await input.fill(text);
    await input.press("Enter");
  };
  const events = new Set<string>();
  async function turn(action: string | (() => Promise<void>)) {
    const response = page.waitForResponse(origin + "/api/chat");
    if (typeof action === "string") await say(action);
    else await action();
    const r = await response;
    const body = r.request().postDataJSON();
    assert(body.event_id && !events.has(body.event_id));
    events.add(body.event_id);
    const lines = (await r.text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    const reply = lines.at(-1);
    assert.equal(reply.type, "done");
    await last.getByText(reply.text, { exact: true }).waitFor();
    await page.locator("form[aria-busy=false]").waitFor();
    return { reply, body };
  }
  async function api(path: string, data: unknown) {
    const r = await page.request.post(origin + "/api/" + path, {
      headers: { Origin: origin },
      data,
    });
    assert(r.ok());
    return r.json();
  }
  async function expire(prompt: string) {
    const edit = await pool.query(
      "update conversations set state=jsonb_set(state,'{pending,expires}',to_jsonb(0)) where state#>>'{pending,id}'=$1",
      [prompt],
    );
    assert.equal(edit.rowCount, 1);
  }
  await page.getByLabel("Email").fill(randomUUID() + "@example.org");
  await page.getByLabel("Password").fill("local-smoke-password");
  await page.getByLabel("Delivery address").fill("17 Lake Lane");
  await button("Create account").click();
  await input.waitFor();
  const query = "show 2 options for Kadai Paneer under 300";
  let release!: () => void;
  const unblock = new Promise<void>((resolve) => {
    release = resolve;
  });
  const displays: string[] = [];
  let late = false;
  await page.route("**/api/chat/offers/display", async (route) => {
    if (late) {
      const { prompt_id } = route.request().postDataJSON();
      await pool.query(
        "update conversations set state=jsonb_set(state,'{pending,issued}',to_jsonb(0)) where state#>>'{pending,id}'=$1",
        [prompt_id],
      );
    }
    const response = await route.fetch();
    if (response.ok()) displays.push((await response.json()).expires_at);
    if (displays.length === 1) await unblock;
    await route.fulfill({ response });
  });
  await say(query);
  try {
    await button("Choose 1").waitFor();
    await button("Choose 2").waitFor();
    assert.equal(await page.locator(".option").count(), 2);
    assert(await choose.isDisabled());
    assert.equal(await count.innerText(), "0");
    assert.equal(await checkout.count(), 0);
    const card = await page.locator(".option").first().innerText();
    assert.match(card, /1 × Kadai Paneer/i);
    assert.match(card, /₹\d+ each/);
    assert.match(card, /Basket ₹\d+.*approx\. \d+ min/i);
    assert.match(card, /city reference/i);
    assert.match(card, /Matches the requested filters/i);
    assert.match(await last.innerText(), /under ₹300/);
    assert.match(
      await last.locator(".trace").innerText(),
      /search restaurants/i,
    );
  } finally {
    release();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator(".option button:enabled").first().waitFor();
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.screenshot({ path: ".local/offers.png" });
  await turn(() => button("No thanks").click());
  assert(await choose.isDisabled());
  const clarify = await turn("show 2 Kadai Paneer under 300");
  assert.match(clarify.reply.text, /portions.*options/i);
  assert.equal(clarify.reply.text.split("?").length, 2);
  assert.equal(await count.innerText(), "0");
  const { reply: list } = await turn("options");
  await last.locator(".option button:enabled").first().waitFor();
  const again = await api("chat/offers/display", {
    offer_id: list.offer_id,
    prompt_id: list.prompt.id,
  });
  assert.equal(again.expires_at, displays.at(-1));
  await expire(list.prompt.id);
  const expired = await turn(() => choose.click());
  assert.equal(expired.body.prompt_id, list.prompt.id);
  assert.equal(expired.body.text, "choose 1");
  assert.equal(expired.reply.cart, null);
  assert.notEqual(expired.reply.offer_id, list.offer_id);
  assert.match(expired.reply.text, /expired/i);
  await last.locator(".option button:enabled").waitFor();
  late = true;
  await turn(query);
  await last.getByText(/Offer unavailable/i).waitFor();
  assert(await choose.isDisabled());
  late = false;
  await seed();
  try {
    const { reply: first } = await turn(query);
    const dish = first.options[0];
    await pool.query("update dishes set price=price+1 where id=$1", [
      dish.dish_id,
    ]);
    const { reply: fresh } = await turn(() => choose.click());
    assert.notEqual(fresh.offer_id, first.offer_id);
    assert.equal(fresh.options[0].price, dish.price + 1);
    assert.equal(await count.innerText(), "0");
    assert.equal(await checkout.count(), 0);
    assert((await last.innerText()).includes("₹" + (dish.price + 1) + " each"));
    await pool.query(
      "update dishes set prep_minutes=prep_minutes-1 where id=$1",
      [dish.dish_id],
    );
    const { reply: added } = await turn(() => choose.click());
    await checkout.waitFor();
    assert.equal(added.preview.cart.eta.minutes, dish.minutes - 1);
    assert(
      (await last.locator(".review").innerText()).includes(
        dish.minutes - 1 + " min",
      ),
    );
    assert.equal(await count.innerText(), "1");
    const old = added.cart.revision;
    const { reply: replacement } = await turn("add D1955 under 300");
    assert.equal(await checkout.count(), 0);
    assert(replacement.text.includes(dish.restaurant));
    assert.match(await last.innerText(), /Spice Kitchen 79/);
    assert.match(await last.innerText(), /Basket ₹148/);
    const declined = await turn(() => button("No thanks").click());
    assert.equal(declined.reply.cart.revision, old);
    assert.equal(declined.reply.cart.items[0].dish_id, dish.dish_id);
  } finally {
    await seed();
  }
  await turn("clear cart");
  await turn("order D0001");
  const { reply: parent } = await turn(query);
  const { reply: child } = await turn(() => choose.click());
  await last
    .locator(".actions button:enabled")
    .filter({ hasText: "Yes, replace cart" })
    .waitFor();
  assert.equal(child.offer_id, parent.offer_id);
  assert.notEqual(child.prompt.id, parent.prompt.id);
  assert.equal(child.expires_at, displays.at(-2));
  assert.equal(displays.at(-1), child.expires_at);
  await expire(child.prompt.id);
  const rejected = await turn(() => button("Yes, replace cart").click());
  assert.equal(rejected.reply.cart.items[0].dish_id, "D0001");
  assert.match(rejected.reply.text, /expired/i);
  assert.equal(await checkout.count(), 0);

  // Cut the real edit response before its terminal event. Replay that exact
  // envelope through the transport after a second client edits the basket.
  let envelope = "";
  await page.route(
    "**/api/chat",
    async (route) => {
      envelope = route.request().postData()!;
      const response = await route.fetch();
      const lines = (await response.text()).trim().split("\n");
      assert.equal(JSON.parse(lines.pop()!).cart.items[0].quantity, 2);
      await route.fulfill({ response, body: lines.join("\n") + "\n" });
    },
    { times: 1 },
  );
  await say("make it two");
  await last.getByText(/lost the response/i).waitFor();
  assert.equal(await last.locator(".review,.receipt,.actions").count(), 0);
  await count.filter({ hasText: /^2$/ }).waitFor();
  await api("commerce/add_to_cart", { dish_id: "D0001" });
  await page.route(
    "**/api/chat",
    async (route) => {
      const response = await route.fetch({ postData: envelope });
      await route.fulfill({ response });
    },
    { times: 1 },
  );
  await say("make it two");
  await last.locator(".receipt").waitFor();
  const history = await last.locator(".receipt").innerText();
  assert.match(history, /Earlier edit.*2 × D0001.*₹686/is);
  assert.match(history, /At recovery.*3 × D0001.*₹1029/is);
  assert.equal(await count.innerText(), "3");
  assert.equal(await checkout.count(), 0);
  const typed = await turn("preview order");
  assert.equal(typed.reply.preview?.cart.total, 1029);
  await checkout.waitFor();
  await turn("preview order and place it");
  assert.equal(await checkout.count(), 0);
  const review = await turn(() => button("Review cart").click());
  assert.equal(review.body.text, "preview cart");
  assert.equal(review.reply.preview?.cart.total, 1029);
  assert.notEqual(review.reply.prompt.id, typed.reply.prompt.id);
  await checkout.waitFor();
  await api("commerce/add_to_cart", { dish_id: "D0001" });
  await count.filter({ hasText: /^4$/ }).waitFor({ timeout: 10000 });
  assert.equal(await checkout.count(), 0);
  await last.getByText(/review.*again/i).waitFor();
  await turn("clear cart");
  const missing = await turn(
    "order from Spice House 7, whatever they recommend",
  );
  assert.equal(missing.reply.outcome, "unavailable");
  await last.getByText("Alternatives", { exact: true }).waitFor();
  await last.locator(".option button:enabled").first().waitFor();
  assert.match(
    await last.locator(".option").first().innerText(),
    /Open alternative restaurant/i,
  );
  assert.equal(await count.innerText(), "0");
  assert.equal(await checkout.count(), 0);
  console.log(
    "Chrome verified offer evidence, consent, deadlines, price refresh, faster basket, interruption, edit history and external changes",
  );
}
try {
  await mkdir(".local", { recursive: true });
  if (!process.argv.includes("--offers")) {
    const offers = await browser.newPage();
    try {
      await verifyOffers(offers);
    } finally {
      await offers.close();
    }
  }
  const page = await browser.newPage({
    viewport: { width: 1360, height: 860 },
  });
  page.setDefaultTimeout(6000);
  page.on("pageerror", (err) => console.error(err.message));
  await page.goto(origin);
  const capture = (n: string) =>
    page.screenshot({ path: ".local/" + n + ".png" });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  if (!process.argv.includes("--offers")) await capture("signup");
  await page.getByLabel("Email").fill(randomUUID() + "@example.org");
  await page.getByLabel("Password").fill("local-smoke-password");
  await page.getByLabel("Delivery address").fill("17 Lake Lane");
  if (process.argv.includes("--offers")) {
    await button("Create account").click();
    const say = async (s: string) => {
      const input = page.getByLabel("Message Genie");
      await input.fill(s);
      await input.press("Enter");
    };
    let release!: () => void;
    const unblock = new Promise<void>((resolve) => {
      release = resolve;
    });
    let displays = 0;
    await page.route("**/api/chat/offers/display", async (route) => {
      displays++;
      const response = await route.fetch();
      if (displays === 1) await unblock;
      await route.fulfill({ response });
    });
    await say("show Kadai Paneer under 300");
    const first = button("Choose 1");
    await first.waitFor();
    try {
      assert(await first.isDisabled());
      assert.match(
        await page.locator(".option").first().innerText(),
        /Basket ₹\d+.*min/i,
      );
      await page
        .getByText(/under ₹300/)
        .last()
        .waitFor();
    } finally {
      release();
    }
    await first.click();
    await button("Yes, place order").waitFor();
    await say("add D1955 under 300");
    await button("Yes, replace cart").waitFor();
    await page
      .locator("article")
      .last()
      .getByText(/Basket ₹148/)
      .waitFor();
    await button("Yes, replace cart").click();
    await button("Yes, place order").waitFor();
    await page.locator("aside").getByText(/D1955/).waitFor();
    assert.equal(displays, 2);
    console.log(
      "Chrome verified delayed display, basket terms, choice, switch and separate preview",
    );
  } else {
    // Hold back the first empty cart read until after the add has rendered.
    let release!: () => void, captured!: () => void, delivered!: () => void;
    const oldRead = new Promise<void>((resolve) => {
      captured = resolve;
    });
    const unblock = new Promise<void>((resolve) => {
      release = resolve;
    });
    const finished = new Promise<void>((resolve) => {
      delivered = resolve;
    });
    await page.route(
      "**/api/commerce/view_cart",
      async (route) => {
        const response = await route.fetch();
        captured();
        await unblock;
        await route.fulfill({ response });
        delivered();
      },
      { times: 1 },
    );
    await button("Create account").click();
    const input = page.getByLabel("Message Genie");
    await input.waitFor();
    await oldRead;
    await capture("home");
    const say = async (s: string) => {
      await input.fill(s);
      await input.press("Enter");
    };
    await say("order D0618");
    await button("Yes, place order").waitFor();
    await page.getByText("17 Lake Lane, Bengaluru", { exact: true }).waitFor();
    release();
    await finished;
    await page.evaluate(
      () =>
        new Promise((r) =>
          requestAnimationFrame(() => requestAnimationFrame(r)),
        ),
    );
    assert.match(await page.locator("aside").innerText(), /Kadai Paneer/);
    await capture("review");
    await button("Yes, place order").click();
    await button("Track order").waitFor();
    await button("Cancel order").click();
    await page.getByText("CANCELLED", { exact: true }).last().waitFor();
    await say("order 6 D0001");
    await button("Yes, continue").click();
    await button("Confirm ₹2058").waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await capture("phone");
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await button("Confirm ₹2058").click();
    await button("Track order").last().waitFor();
    const api = async (path: string, data: unknown) => {
      const r = await page.request.post(origin + path, {
        headers: { Origin: origin },
        data,
      });
      assert(r.ok());
      return r.json();
    };
    await api("/api/commerce/add_to_cart", { dish_id: "D0001", quantity: 6 });
    const v = (await api("/api/commerce/preview_order", {})).data;
    const path = origin + "/approve/" + v.confirmation_id;
    await page.goto(path);
    await button("Approve ₹2058").waitFor();
    const count = async () =>
      (
        await pool.query(
          "select count(*)::int n from approvals where preview=$1",
          [v.confirmation_id],
        )
      ).rows[0].n;
    assert.equal(await count(), 0);
    await button("Approve ₹2058").click();
    await page.getByText(/Approval recorded/).waitFor();
    assert.equal(await count(), 1);
    console.log(
      "Chrome verified signup, preview address, ordinary checkout, cancel, two high-value prompts, mobile width, external approval GET and POST",
    );
  }
} finally {
  await browser.close();
  server.close();
  await pool.end();
}
