import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { stream } from "./provider.js";

const endpoint = "https://integrate.api.nvidia.com/v1/chat/completions";
const lightning = "nvidia/nemotron-3.5-lightning-30b-a3b";
const sse = (name: string, args: unknown) =>
  stream(args).replace("twiggy_decision", name);
const success = (
  name = "twiggy_stop",
  args: unknown = { reason: "insufficient_evidence", rule_observations: [] },
) =>
  new Response(sse(name, args), {
    headers: { "content-type": "text/event-stream" },
  });
let send: (signal?: AbortSignal) => Promise<unknown>;
let fetcher: ReturnType<typeof vi.fn<typeof fetch>>;
beforeEach(async () => {
  vi.resetModules();
  vi.stubEnv("GENIE_ENDPOINT", endpoint)
    .stubEnv("GENIE_PROVIDER", "openai-compatible")
    .stubEnv("GENIE_MODEL", lightning)
    .stubEnv("GENIE_API_KEY", "fixture");
  fetcher = vi.fn<typeof fetch>(async () => success());
  vi.stubGlobal("fetch", fetcher);
  const { nextDecision } = await import("../server/genie/provider.js");
  send = (signal = new AbortController().signal) =>
    nextDecision({ input: {}, usage: () => {} }, signal);
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
test("Lightning caps reasoning inside the output limit without affecting other endpoints", async () => {
  await send();
  vi.stubEnv("GENIE_ENDPOINT", "http://localhost:9000/v1/chat/completions");
  fetcher.mockResolvedValueOnce(
    success("twiggy_decision", {
      action: "stop",
      reason: "insufficient_evidence",
      rule_observations: [],
    }),
  );
  await send();
  const bodies = fetcher.mock.calls.map(([, init]) =>
    JSON.parse(String(init?.body)),
  );
  expect(bodies[0]).toMatchObject({
    max_tokens: 1024,
    reasoning_budget: 256,
    stream: true,
  });
  expect(bodies[1]).not.toHaveProperty("reasoning_budget");
});
test("NIM spaces starts across owners and a cancelled waiter spends no provider request", async () => {
  await send();
  const a = new AbortController();
  const abandoned = expect(send(a.signal)).rejects.toThrow();
  a.abort();
  await abandoned;
  const second = send();
  await vi.advanceTimersByTimeAsync(2999);
  expect(fetcher).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  await second;
  expect(fetcher).toHaveBeenCalledTimes(2);
});
test("NIM admits only one active stream even after the gap", async () => {
  let release!: () => void;
  const held = new ReadableStream({
    start(c) {
      release = () => {
        c.enqueue(
          new TextEncoder().encode(
            sse("twiggy_stop", {
              reason: "insufficient_evidence",
              rule_observations: [],
            }),
          ),
        );
        c.close();
      };
    },
  });
  fetcher.mockResolvedValueOnce(
    new Response(held, { headers: { "content-type": "text/event-stream" } }),
  );
  const a = send(),
    b = send();
  await vi.advanceTimersByTimeAsync(5000);
  expect(fetcher).toHaveBeenCalledTimes(1);
  release();
  await Promise.all([a, b]);
  expect(fetcher).toHaveBeenCalledTimes(2);
});
test.each([
  [429, "10", 10000],
  [429, "date", 90000],
  [429, "invalid", 60000],
  [429, "", 60000],
  [503, "15", 15000],
] as const)(
  "NIM cooldown %i %s prevents retries and gates future turns",
  async (status, header, delay) => {
    vi.setSystemTime(new Date("2026-12-23T00:00:00Z"));
    fetcher.mockResolvedValueOnce(
      new Response(null, {
        status,
        headers: header
          ? {
              "retry-after":
                header === "date" ? "Wed, 23 Dec 2026 00:01:30 GMT" : header,
            }
          : {},
      }),
    );
    await expect(send()).rejects.toThrow("rate_limit");
    await vi.advanceTimersByTimeAsync(delay - 1);
    await expect(send()).rejects.toThrow("rate_limit");
    expect(fetcher).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await send();
    expect(fetcher).toHaveBeenCalledTimes(2);
  },
);
test("a length finish is a bounded output failure, never a usable partial action", async () => {
  fetcher.mockResolvedValueOnce(
    new Response(
      'data: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\ndata: [DONE]\n\n',
      { headers: { "content-type": "text/event-stream" } },
    ),
  );
  await expect(send()).rejects.toThrow("output_size");
  expect(fetcher).toHaveBeenCalledTimes(1);
});

test("time spent waiting reduces the provider budget and an expired turn never dispatches", async () => {
  const { nextDecision } = await import("../server/genie/provider.js");
  const { TurnBudget } = await import("../server/genie/decisions.js");
  await send();
  const budget = new TurnBudget();
  const delayed = budget.bounded((signal) =>
    nextDecision(
      {
        input: { remaining: { milliseconds: 30000, reads: 3, attempts: 3 } },
        usage: () => {},
        remainingMs: () => budget.remaining,
      },
      signal,
    ),
  );
  await vi.advanceTimersByTimeAsync(3000);
  await delayed;
  const body = JSON.parse(String(fetcher.mock.calls[1][1]?.body));
  expect(JSON.parse(body.messages[1].content).remaining).toEqual({
    milliseconds: 27000,
    reads: 3,
    attempts: 3,
  });
  const late = new TurnBudget();
  await vi.advanceTimersByTimeAsync(29000);
  await send();
  const pending = expect(
    late.bounded((signal) => send(signal)),
  ).rejects.toThrow("timeout");
  await vi.advanceTimersByTimeAsync(1000);
  await pending;
  await vi.advanceTimersByTimeAsync(4000);
  expect(fetcher).toHaveBeenCalledTimes(3);
});

test.each([
  ["search", { args: { query: "Idli", limit: 10 }, missing: "dish" }],
  ["menu", { restaurant: "known", missing: "price" }],
  [
    "propose",
    {
      mode: "show",
      candidates: [
        { ref: "choice", quantity: 1, rules: [], reasons: ["price"] },
      ],
    },
  ],
  ["clarify", { field: "dish", context: "current" }],
  ["stop", { reason: "insufficient_evidence" }],
] as const)(
  "Lightning can select %s via a typed function",
  async (action, args) => {
    const fields = { ...args, rule_observations: [] };
    fetcher.mockResolvedValueOnce(success("twiggy_" + action, fields));
    await expect(send()).resolves.toEqual({ ...fields, action });
    const body = JSON.parse(String(fetcher.mock.calls[0][1]?.body));
    expect(body.tool_choice).toBe("required");
    const names = body.tools.map((t: any) => t.function.name);
    expect(names).toEqual([
      "twiggy_search",
      "twiggy_menu",
      "twiggy_propose",
      "twiggy_clarify",
      "twiggy_stop",
    ]);
    const schema = body.tools[0].function.parameters;
    expect(schema).toMatchObject({
      type: "object",
      properties: {
        rule_observations: { type: "array" },
        args: { type: "object" },
        missing: { type: "string" },
      },
      additionalProperties: false,
    });
    expect(schema.properties).not.toHaveProperty("action");
  },
);
test.each([
  [
    "twiggy_search",
    { rule_observations: "[]", args: '{"query":"Idli"}', missing: '["dish"]' },
  ],
  [
    "twiggy_search",
    { rule_observations: [], args: { max_price: null }, missing: "dish" },
  ],
  [
    "twiggy_search",
    { action: "stop", args: {}, missing: "dish", rule_observations: [] },
  ],
  ["place_order", { rule_observations: [], reason: "insufficient_evidence" }],
  [
    "twiggy_stop",
    { reason: "insufficient_evidence", rule_observations: [], action: "stop" },
  ],
] as const)(
  "invalid %s arguments cannot gain authority",
  async (name, args) => {
    fetcher.mockResolvedValueOnce(success(name, args));
    await expect(send()).rejects.toThrow();
  },
);

test.each([408, 504])(
  "HTTP %i reports timeout without a retry",
  async (status) => {
    fetcher.mockResolvedValueOnce(new Response(null, { status }));
    await expect(send()).rejects.toThrow("timeout");
    expect(fetcher).toHaveBeenCalledTimes(1);
  },
);
test("the original deadline aborts an active stream and releases the next turn", async () => {
  const { TurnBudget } = await import("../server/genie/decisions.js");
  const budget = new TurnBudget();
  fetcher.mockImplementationOnce(
    async (_url, init) =>
      new Response(
        new ReadableStream({
          start(c) {
            init?.signal?.addEventListener(
              "abort",
              () => c.error(new Error("closed")),
              { once: true },
            );
          },
        }),
        { headers: { "content-type": "text/event-stream" } },
      ),
  );
  const pending = expect(
    budget.bounded((signal) => send(signal)),
  ).rejects.toThrow("timeout");
  await vi.advanceTimersByTimeAsync(30000);
  await pending;
  expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true);
  await send();
  expect(fetcher).toHaveBeenCalledTimes(2);
});

test.each([
  ["nested missing", { args: { query: "Kadai Paneer", missing: "dish" } }],
  [
    "extra missing even with a valid category",
    {
      args: { query: "Kadai Paneer", missing: "dish" },
      missing: "dish",
    },
  ],
  [
    "top-level exclusion in args",
    { args: { query: "Kadai Paneer", exclude_allergens: [] }, missing: "dish" },
  ],
  [
    "misplaced profile on repair",
    {
      args: { query: "Kadai Paneer", exclude_allergens: [], diet: "veg" },
      missing: "dish",
    },
  ],
  ["stringified args", { args: '{"query":"Kadai Paneer"}', missing: "dish" }],
  [
    "stringified observations",
    {
      args: { query: "Kadai Paneer" },
      missing: "dish",
      rule_observations: "[]",
    },
  ],
  [
    "invalid missing enum",
    { args: { query: "Kadai Paneer" }, missing: '["dish"]' },
  ],
  [
    "null optional filter",
    { args: { query: "Kadai Paneer", max_price: null }, missing: "dish" },
  ],
  [
    "empty optional filter",
    { args: { query: "Kadai Paneer", cuisine: "" }, missing: "dish" },
  ],
] as const)(
  "A2 rejects %s as an invalid decision before investigation",
  async (_, fields) => {
    const { InvalidDecision } = await import("../server/genie/decisions.js");
    fetcher.mockResolvedValueOnce(
      success("twiggy_search", { rule_observations: [], ...fields }),
    );
    await expect(send()).rejects.toBeInstanceOf(InvalidDecision);
    expect(fetcher).toHaveBeenCalledTimes(1);
  },
);

test.each(["Show me Kadai Paneer", "Show me Kadai Paneer under 300"])(
  "A2 pre-header stall for %s consumes the deadline without retry or MCP dispatch",
  async (text) => {
    const { TurnBudget } = await import("../server/genie/decisions.js");
    const { investigate } = await import("../server/genie/investigate.js");
    const { admit } = await import("../server/genie/permission.js");
    const { EvidenceLedger } = await import("../server/genie/evidence.js");
    const { nextDecision } = await import("../server/genie/provider.js");
    const binding = {
      owner: "fixture",
      turn: crypto.randomUUID(),
      scope: admit(text, null),
      version: "",
      destinationRevision: "0",
    };
    const call = vi.fn(async () => {
      throw Error("Unexpected MCP dispatch");
    });
    fetcher.mockImplementationOnce(
      (_url, init) =>
        new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener(
            "abort",
            () => reject(init.signal?.reason),
            { once: true },
          );
        }),
    );
    const pending = investigate({
      text,
      binding,
      ledger: new EvidenceLedger(binding),
      cart: null,
      budget: new TurnBudget(),
      provider: nextDecision,
      call,
    });
    await vi.advanceTimersByTimeAsync(29999);
    expect(fetcher).toHaveBeenCalledTimes(1);
    const signal = fetcher.mock.calls[0][1]?.signal;
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(signal?.aborted).toBe(true);
    expect(await pending).toMatchObject({
      kind: "stop",
      reason: "timeout",
      trace: {
        attempts: 1,
        reads: 0,
        corrections: 0,
        actions: [],
        usage: null,
      },
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(call).not.toHaveBeenCalled();
  },
);
