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
  await button("Open Genie").click();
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
  const ambiguous = await turn("make it two");
  assert.equal(ambiguous.reply.outcome, "clarify");
  assert.equal(ambiguous.reply.cart.revision, rejected.reply.cart.revision);
  await turn("clear cart");
  await turn("order D0001");

  // Cut the real edit response before its terminal event. Replay that exact
  // envelope through the transport after a second client edits the basket.
  let envelope = "";
  await page.route(
    "**/api/chat",
    async (route) => {
      envelope = route.request().postData()!;
      const response = await route.fetch();
      const lines = (await response.text()).trim().split("\n");
      const terminal = JSON.parse(lines.pop()!);
      assert.equal(terminal.cart.items[0].quantity, 2, terminal.text);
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
  // G3 follows the visible menu and sends no dish ID in chat.
  const named = await turn(
    "show Mysore Masala Dosa from Chaat Hub 1 under ₹800",
  );
  const position = named.reply.options.findIndex(
    (o: { name: string; restaurant: string }) =>
      o.name === "Mysore Masala Dosa" && o.restaurant === "Chaat Hub 1",
  );
  assert(position >= 0);
  const row = last.locator(".option").nth(position);
  const shown = await row.innerText();
  assert.match(shown, /1 × Mysore Masala Dosa · ₹343/);
  assert.match(shown, /Chaat Hub 1 · ₹343 each/);
  assert.match(shown, /Basket ₹343 · approx. 37 min/);
  const selected = await turn(() => row.getByRole("button").click());
  assert.equal(selected.reply.preview.cart.total, 343);
  await checkout.waitFor();
  await api("commerce/add_to_cart", {
    dish_id: named.reply.options[position].dish_id,
  });
  await count.filter({ hasText: /^2$/ }).waitFor({ timeout: 10000 });
  assert.equal(await checkout.count(), 0);
  const fresh = await turn("preview my cart");
  assert.notEqual(
    fresh.reply.preview.confirmation_id,
    selected.reply.preview.confirmation_id,
  );
  assert.match(await last.locator(".review").innerText(), /₹686/);
  const confirmed = await turn(() => checkout.click());
  assert.equal(confirmed.body.prompt_id, fresh.reply.prompt.id);
  const order = confirmed.reply.order;
  assert.equal(order.total, 686);
  assert.equal(order.items[0].quantity, 2);
  const saved = await pool.query(
    "select confirmation,snapshot from orders where id=$1",
    [order.order_id],
  );
  assert.deepEqual(saved.rows, [
    { confirmation: fresh.reply.preview.confirmation_id, snapshot: order },
  ]);
  await turn("cancel order");
  await last.getByText("CANCELLED", { exact: true }).waitFor();
  console.log(
    "G3 Chrome verified named dish, stale ₹343 preview, fresh ₹686 consent and persisted order",
  );
}
async function verifyRevisions(page: Page) {
  page.setDefaultTimeout(9000);
  const { references } = await import("../server/catalogue/eta.js");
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
  await page.goto(origin);
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const input = page.getByLabel("Message Genie");
  const last = page.locator("article").last();
  const email = randomUUID() + "@example.org";
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("local-smoke-password");
  await page.getByLabel("Delivery address").fill("17 Lake Lane");
  await button("Create account").click();
  await button("Open Genie").click();
  await input.waitFor();
  const { owner } = (
    await pool.query("select owner from accounts where email=$1", [email])
  ).rows[0];
  const calls: string[] = [];
  page.on("request", (r) => {
    if (r.url() === origin + "/api/chat") calls.push(r.postDataJSON().text);
  });
  async function type(text: string) {
    await input.fill(text);
    await input.press("Enter");
  }
  async function turn(action: string | (() => Promise<void>)) {
    const response = page.waitForResponse(origin + "/api/chat");
    if (typeof action === "string") await type(action);
    else await action();
    const res = await response;
    const done = JSON.parse((await res.text()).trim().split("\n").at(-1)!);
    await page.locator("form[aria-busy=false]").waitFor();
    return done;
  }
  const command = "add D1955 up to 220 within 20 minutes";
  const first = await turn("add D1951 up to 200 under 15 minutes");
  assert.equal(first.cart.total, 40);
  const headers = {
    Origin: origin,
    "X-Genie-Version": "2",
    "X-Genie-Revisions": "1",
  };
  const displayPath = origin + "/api/chat/offers/display";
  const saved = async () =>
    (
      await pool.query("select state from conversations where owner=$1", [
        owner,
      ])
    ).rows[0].state;
  const persisted = async () =>
    (
      await pool.query(
        "select revision,limits,lines from drafts where owner=$1 and active",
        [owner],
      )
    ).rows[0];
  const api = async (path: string, data: unknown) =>
    page.request.post(origin + "/api/" + path, { headers, data });
  const old = await page.request.post(origin + "/api/chat", {
    headers: { Origin: origin, "X-Genie-Version": "2" },
    data: { text: command, event_id: randomUUID() },
  });
  const legacy = JSON.parse((await old.text()).trim().split("\n").at(-1)!);
  assert(!legacy.prompt && !legacy.revision_terms);
  assert.equal(legacy.cart.total, 40);
  // That external turn superseded the first preview. Start with a fresh tab.
  await page.reload();
  await input.waitFor();
  const noSubmit = async (text: string) => {
    const n = calls.length;
    await type(text);
    assert.equal(await input.inputValue(), text);
    assert.equal(calls.length, n);
    await input.fill("");
  };
  const bounds = async () => {
    await page.waitForFunction(() => {
      const feed = document.querySelector(".feed")!.getBoundingClientRect();
      const article = document.querySelector("article:last-child")!;
      return (
        article.querySelector(".revision")!.getBoundingClientRect().top >=
          feed.top - 1 &&
        article.querySelector(".revision-actions")!.getBoundingClientRect()
          .bottom <=
          feed.bottom + 1
      );
    });
    assert(
      await page.evaluate(() =>
        [
          document.documentElement,
          ...document.querySelectorAll(".feed,.revision,.revision-actions"),
        ].every((el) => el.scrollWidth <= el.clientWidth + 1),
      ),
    );
  };
  const accept = button("Apply limits and add");
  let release!: () => void, notify!: () => void;
  const gate = new Promise<void>((r) => (release = r)),
    waiting = new Promise<void>((r) => (notify = r));
  await page.route(
    displayPath,
    async (route) => {
      notify();
      await gate;
      await route.continue();
    },
    { times: 1 },
  );
  const offer = await turn(command);
  assert.equal(offer.prompt?.kind, "revision", offer.text);
  const ack = page.waitForResponse(displayPath);
  try {
    await Promise.race([waiting, page.waitForTimeout(3000)]);
    assert(await accept.isDisabled());
    assert.equal((await saved()).revisionOffer.displayed, false);
    await noSubmit("yes");
    await noSubmit("confirm");
    assert.equal((await persisted()).revision, first.cart.revision);
  } finally {
    release();
  }
  const activation = await ack;
  assert.equal(activation.status(), 200);
  const expiry = (await activation.json()).expires_at;
  const data = { offer_id: offer.offer_id, prompt_id: offer.prompt.id };
  const again = await page.request.post(displayPath, { headers, data });
  assert.equal((await again.json()).expires_at, expiry);
  assert.equal(
    (await saved()).revisionOffer.question.expires,
    (await saved()).revisionOffer.question.acknowledged + 300000,
  );
  const terms = await last.locator(".revision").innerText();
  for (const s of [
    "1 × Rasmalai",
    "D1955",
    "Spice Kitchen 79",
    "₹180 each",
    "Up to ₹200",
    "Up to ₹220",
    "Under 15 min",
    "Within 20 min",
    "₹220",
    "Approx. 19 min",
    "City reference",
  ])
    assert(terms.includes(s), terms);
  for (const [width, height] of [
    [1360, 860],
    [390, 844],
    [320, 640],
  ]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    await bounds();
    assert((await accept.boundingBox())!.height >= 44);
    await page.screenshot({ path: ".local/g1-after-" + width + ".png" });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await accept.focus();
  await page.keyboard.press("Tab");
  assert(
    await button("Keep current cart").evaluate(
      (el) => document.activeElement === el,
    ),
  );
  await page.keyboard.press("Shift+Tab");
  const request = page.waitForRequest(origin + "/api/chat");
  const edited = await turn(() => page.keyboard.press("Enter"));
  const envelope = (await request).postData()!;
  assert.equal(JSON.parse(envelope).prompt_id, offer.prompt.id);
  assert.equal(edited.cart.total, 220);
  assert.equal(edited.prompt.kind, "confirm");
  assert.equal((await persisted()).revision, first.cart.revision + 1);
  assert.equal((await persisted()).limits.delivery.minutes, 20);
  await button("Yes, place order").waitFor();
  await page.route(
    "**/api/chat",
    async (route) => {
      const response = await route.fetch({ postData: envelope });
      await route.fulfill({ response });
    },
    { times: 1 },
  );
  await turn("yes");
  assert.match(
    await last.locator(".receipt").innerText(),
    /Approved limits.*₹220.*Within 20 min/i,
  );
  assert.equal(await button("Yes, place order").count(), 0);
  const switchText = "add D0001 up to 350 within 100 minutes";
  const approve = button("Approve limits for replacement");
  const replace = button("Replace cart and apply limits");
  const parent = await turn(switchText);
  await approve.click({ trial: true });
  const deadline = (await saved()).revisionOffer.question.expires;
  const submitted = calls.length;
  const child = await turn(() =>
    approve.evaluate((b) => {
      (b as HTMLButtonElement).click();
      (b as HTMLButtonElement).click();
    }),
  );
  assert.equal(calls.length, submitted + 1);
  assert.equal(child.prompt.kind, "revision_switch");
  assert.notEqual(child.prompt.id, parent.prompt.id);
  await last.locator(".revision-actions button:first-child:enabled").waitFor();
  assert.equal((await saved()).revisionOffer.question.expires, deadline);
  await bounds();
  await page.screenshot({ path: ".local/g1-switch.png" });
  await turn(() => button("Keep current cart").click());
  assert.equal((await persisted()).revision, edited.cart.revision);
  assert(!(await saved()).revisionOffer);
  const oldPrompt = await turn(switchText);
  await approve.click({ trial: true });
  const other = await page.context().newPage();
  try {
    await other.goto(origin + "/#genie");
    const box = other.getByLabel("Message Genie");
    await box.fill("preview cart");
    await box.press("Enter");
    await other.getByRole("button", { name: "Yes, place order" }).waitFor();
    await last.getByText(/out of date/).waitFor();
    assert(await approve.isDisabled());
    const prior = calls.length;
    await approve.evaluate((b) => (b as HTMLButtonElement).click());
    await noSubmit("yes");
    assert.equal(calls.length, prior);
    const stale = await api("chat", {
      text: "yes",
      prompt_id: oldPrompt.prompt.id,
      event_id: randomUUID(),
    });
    const result = JSON.parse((await stale.text()).trim().split("\n").at(-1)!);
    assert.equal(result.outcome, "stale");
    assert.equal((await persisted()).revision, edited.cart.revision);
  } finally {
    await other.close();
    await page.bringToFront();
  }
  await page.route(
    displayPath,
    async (route) => {
      await pool.query(
        "update conversations set state=jsonb_set(state,'{revisionOffer,question,issued}',to_jsonb($2::bigint)) where owner=$1",
        [owner, Date.now() - 31000],
      );
      await route.continue();
    },
    { times: 1 },
  );
  const late = await turn(switchText);
  assert.equal(late.prompt?.kind, "revision", late.text);
  await last.getByText(/Offer unavailable/).waitFor();
  assert(await approve.isDisabled());
  await noSubmit("yes");
  // Shorten only the client deadline. The server would still accept this ID.
  await page.route(
    displayPath,
    async (route) => {
      const response = await route.fetch();
      assert.equal(response.status(), 200);
      await route.fulfill({
        response,
        json: { expires_at: new Date(Date.now() + 750).toISOString() },
      });
    },
    { times: 1 },
  );
  await turn(switchText);
  await last.locator(".revision-actions button:first-child:enabled").waitFor();
  await last.getByText(/Offer unavailable/).waitFor();
  assert(await approve.isDisabled());
  await noSubmit("yes");
  await turn(switchText);
  await turn(() => approve.click());
  await replace.click({ trial: true });
  await pool.query(
    "update conversations set state=jsonb_set(state,'{revisionOffer,question,expires}','1') where owner=$1",
    [owner],
  );
  const expired = await turn(() => replace.click());
  assert.equal(expired.outcome, "stale");
  assert.equal(expired.cart.total, 220);
  await turn(switchText);
  await turn(() => approve.click());
  await last.locator(".revision-actions button:first-child:enabled").waitFor();
  const won = await turn(() => replace.press("Space"));
  assert.equal(won.cart.total, 343);
  assert.equal((await persisted()).revision, edited.cart.revision + 1);
  assert.equal(won.prompt.kind, "confirm");
  await turn("clear cart");
  const compare = await turn("show D0618 up to ₹250, also compare up to ₹300");
  assert.equal(compare.comparisons.length, 1);
  await last.locator(".comparisons").waitFor();
  assert.equal(await last.locator("button").count(), 0);
  async function synthetic(payload: object) {
    await page.route(
      "**/api/chat",
      (route) =>
        route.fulfill({
          contentType: "application/x-ndjson",
          body:
            JSON.stringify({
              type: "done",
              text: "Unsupported question",
              ...payload,
            }) + "\n",
        }),
      { times: 1 },
    );
    await turn("test unsupported question");
    await last.getByText(/isn’t supported/).waitFor();
    assert.equal(await last.locator("button").count(), 0);
    await noSubmit("yes");
    await noSubmit("choose 1");
  }
  await synthetic({ prompt: { kind: "unknown", id: randomUUID() } });
  await synthetic({
    prompt: { kind: "choice", id: randomUUID() },
    offer_id: randomUUID(),
    options: compare.comparisons,
  });
  await last.locator(".comparisons").waitFor();
  await synthetic({
    prompt: offer.prompt,
    offer_id: offer.offer_id,
    revision_terms: { ...offer.revision_terms, changes: {} },
  });
  // A different client can edit without posting a tab notification.
  await turn("clear cart");
  await turn("add D1951 up to 200 under 15 minutes");
  const { edit } = await import("../server/identity/service.js");
  for (const change of ["address", "cart"]) {
    await page.route(
      displayPath,
      async (route) => {
        if (change === "address")
          await edit(owner, { address: "18 Lake Lane" });
        else
          assert(
            (await api("commerce/add_to_cart", { dish_id: "D1951" })).ok(),
          );
        await route.continue();
      },
      { times: 1 },
    );
    const response = page.waitForResponse(displayPath);
    assert.equal((await turn(command)).prompt?.kind, "revision");
    assert.equal((await response).status(), 409);
    await last.getByText(/Offer unavailable|out of date/).waitFor();
    assert(await accept.isDisabled());
    await noSubmit("confirm");
    assert.equal((await saved()).revisionOffer?.displayed, false);
  }
  assert.equal((await persisted()).limits.budget.amount, 200);
  assert.equal(
    (await pool.query("select id from orders where owner=$1", [owner]))
      .rowCount,
    0,
  );
  console.log(
    "G1 Chrome verified combined revision, recovery, shared expiry, keyboard, stale tabs, comparison safety and persisted effects",
  );
}
try {
  await mkdir(".local", { recursive: true });
  const context = await browser.newContext();
  const revisions = await context.newPage();
  try {
    await verifyRevisions(revisions);
  } finally {
    await context.close();
    await seed();
  }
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
    await button("Open Genie").click();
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
    await button("Open Genie").click();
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
