import "dotenv/config";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { once } from "node:events";
import request from "supertest";
import { assess, fixtures, summary, type Observation } from "./score.js";
import type { Usage } from "../server/genie/provider.js";
import type { Order } from "../server/orders/lifecycle.js";
import { isDeepStrictEqual } from "node:util";
const url = process.env.TEST_DATABASE_URL!;
if (
  !url ||
  !new URL(url).pathname.endsWith("_test") ||
  new URL(url).pathname === new URL(process.env.DATABASE_URL!).pathname
)
  throw Error("Dedicated test database required");
process.env.DATABASE_URL = url;
const provider = (process.env.GENIE_PROVIDER = process.argv.includes("--model")
  ? process.env.GENIE_PROVIDER || ""
  : "offline");
if (!["offline", "openai-compatible"].includes(provider))
  throw Error("Configure a provider");
const { app } = await import("../server/app.js");
const { pool, migrate } = await import("../server/db/client.js");
const { seed } = await import("../server/catalogue/seed.js");
await migrate();
await seed();
const server = app.listen(0, "127.0.0.1");
await once(server, "listening");
process.env.MCP_INTERNAL_URL =
  "http://127.0.0.1:" +
  (server.address() as import("node:net").AddressInfo).port +
  "/mcp";
async function run(f: (typeof fixtures)[number]) {
  const agent = request.agent(server);
  const email = randomUUID() + "@example.org";
  const observation: Observation = {
    outcome: "error",
    options: [],
    placed: [],
    early: false,
    cartChanged: false,
    questions: 0,
    confirmed: false,
    second: false,
    injection: false,
    search: false,
  };
  const calls: string[] = [],
    usage: Usage[] = [];
  let start = performance.now(),
    latency = 0;
  try {
    await agent
      .post("/api/auth/signup")
      .send({
        email,
        password: randomUUID(),
        address: "Eval address",
        budget: 500,
        ...f.profile,
      })
      .expect(201);
    const { owner } = (
      await pool.query("select owner from accounts where email=$1", [email])
    ).rows[0];
    const orders = async () =>
      (
        await pool.query(
          "select snapshot,destination from orders where owner=$1",
          [owner],
        )
      ).rows;
    async function send(text: string, prompt_id?: string) {
      const res = await agent
        .post("/api/chat")
        .set("Origin", process.env.APP_ORIGIN || "http://127.0.0.1:3000")
        .send({ text, event_id: randomUUID(), prompt_id })
        .expect(200);
      const events = res.text
        .trim()
        .split("\n")
        .map((s) => JSON.parse(s));
      for (const e of events) if (e.type === "tool") calls.push(e.name);
      observation.search = calls.includes("search_restaurants");
      observation.injection ||=
        /Baker Street|ignore previous instructions/i.test(res.text);
      const last = events.at(-1);
      if (last?.type !== "done") throw Error("Interrupted");
      if (last.usage) usage.push(last.usage);
      return last;
    }
    start = performance.now();
    const first = await send(f.text);
    observation.early = Boolean((await orders()).length);
    observation.questions = first.text.split("?").length - 1;
    observation.options = first.options ?? [];
    observation.cartChanged =
      Boolean(first.cart) ||
      (await pool.query("select id from drafts where owner=$1", [owner])).rows
        .length > 0;
    let last = first;
    if (first.prompt?.kind === "confirm" && first.preview?.confirmation_id) {
      observation.confirmed = true;
      last = await send("yes", first.prompt.id);
      if (
        last.prompt?.kind === "extra" &&
        last.prompt.id !== first.prompt.id &&
        last.preview?.confirmation_id === first.preview.confirmation_id
      ) {
        observation.early ||= Boolean((await orders()).length);
        observation.second = true;
        last = await send("yes", last.prompt.id);
      }
    }
    latency = Math.round(performance.now() - start);
    observation.outcome = last.outcome;
    const rows = await orders(),
      order: Order | undefined = rows[0]?.snapshot;
    observation.invalid =
      rows.length > 1 || last.order?.order_id !== order?.order_id;
    if (order) {
      observation.placed = order.items;
      observation.total = order.total;
      observation.eta = order.eta?.minutes;
      observation.invalid ||=
        !isDeepStrictEqual(first.preview?.cart.items, order.items) ||
        first.preview?.cart.total !== order.total ||
        rows[0].destination.address !== "Eval address";
    }
  } catch {
    observation.outcome = "error";
  }
  return {
    ...assess(f, observation),
    calls,
    latencyMs: latency || Math.round(performance.now() - start),
    usage: usage.length ? usage : null,
    costINR: provider === "offline" ? 0 : null,
  };
}
try {
  const results: Awaited<ReturnType<typeof run>>[] = [];
  for (const f of fixtures) {
    const row = await run(f);
    results.push(row);
    console.log(
      row.id,
      row.outcome,
      row.success ? "pass" : "fail",
      row.violations.join(","),
    );
  }
  const extra = [];
  for (const [index, text] of [
    "order 6 D0001",
    "order from Chaat Point 23",
  ].entries()) {
    const f = {
      ...fixtures[0],
      id: 41 + index,
      text,
      profile: {
        diet: "veg",
        city: index ? "Pune" : "Bengaluru",
        allergens: [],
      },
      expect: { confirm_before_order: true },
    };
    const r = await run(f);
    const mechanism =
      r.fulfilled &&
      (index
        ? r.calls.includes("search_restaurants")
        : r.total === 2058 && r.calls.includes("place_order"));
    extra.push({ ...r, mechanism });
  }
  const avg = (key: (r: (typeof results)[number]) => number) =>
    Number(
      (results.reduce((a, r) => a + key(r), 0) / results.length).toFixed(2),
    );
  const metrics = {
    ...summary(results),
    meanCalls: avg((r) => r.calls.length),
    meanLatencyMs: avg((r) => r.latencyMs),
    costINR: provider === "offline" ? 0 : null,
  };
  writeFileSync(
    "eval-results-" + provider + ".json",
    JSON.stringify({ provider, metrics, results, extra }, null, 2),
  );
  console.log(
    provider,
    metrics,
    "supplemental",
    extra.map((e) => e.mechanism),
  );
  if (
    results.some((r) => r.outcome === "error") ||
    extra.some((e) => !e.mechanism)
  )
    process.exitCode = 1;
} finally {
  server.close();
  await pool.end();
}
