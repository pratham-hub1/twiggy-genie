import "dotenv/config";
import { chromium } from "playwright-core";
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
try {
  await mkdir(".local", { recursive: true });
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
    const first = page.locator(".option").first();
    await first.waitFor();
    try {
      assert(await first.isDisabled());
      assert.match(await first.innerText(), /Basket ₹\d+.*min/i);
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
