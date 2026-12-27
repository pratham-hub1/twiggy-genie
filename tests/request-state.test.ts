import { test, expect, vi, beforeAll, afterAll } from "vitest";
import { once } from "node:events";
import { app } from "../server/app.js";
import { pool } from "../server/db/client.js";
import { seed } from "../server/catalogue/seed.js";
import { account } from "./helpers.js";
import { scripted, stream } from "./provider.js";
import { tools } from "../server/mcp/tools.js";
import { TurnBudget, Limit } from "../server/genie/decisions.js";

const server = app.listen(0, "127.0.0.1");
beforeAll(async () => {
  if (!server.listening) await once(server, "listening");
  process.env.MCP_INTERNAL_URL =
    "http://127.0.0.1:" +
    (server.address() as import("node:net").AddressInfo).port +
    "/mcp";
  await seed();
});
afterAll(() => server.close());
async function customer() {
  const { agent, p } = await account();
  const request = (path: string) =>
    agent.post(path).set("Origin", "http://127.0.0.1:3000");
  const turn = async (
    text: string,
    prompt_id?: string,
    event_id = crypto.randomUUID(),
  ) => {
    const res = await request("/api/chat")
      .send({ text, event_id, prompt_id })
      .expect(200);
    const events = res.text
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(events.at(-1).type).toBe("done");
    return {
      ...events.at(-1),
      event_id,
      tools: events.filter((e) => e.type === "tool").map((e) => e.name),
    };
  };
  const state = async () =>
    (
      await pool.query("select state from conversations where owner=$1", [
        p.owner,
      ])
    ).rows[0].state;
  const save = async (value: unknown) =>
    pool.query("update conversations set state=$1 where owner=$2", [
      JSON.stringify(value),
      p.owner,
    ]);
  return { turn, state, save, request, owner: p.owner };
}
const assumed = "show Kadai Paneer teen sau se zyada nahi";
const friend = "My friend is allergic to peanuts.";
test.each(["I can't eat peanuts.", "I get hives from peanuts."])(
  "DR1 %s persists before the next add",
  async (phrase) => {
    const { turn, state, save, owner } = await customer();
    const first = await turn(phrase);
    const saved = await state();
    await save(saved);
    const next = await turn("Add Lemon Rice (Regular) from Chaat Hub 1");
    expect(next.tools).toEqual(["view_cart", "get_menu", "view_cart"]);
    expect(saved.request.exclusionSources[0]).toMatchObject({
      event: first.event_id,
      tag: "peanut",
    });
    expect(
      (await pool.query("select id from drafts where owner=$1", [owner]))
        .rowCount,
    ).toBe(0);
  },
);
test("R4 scoped yes only tightens the request, never authorizes a cart change", async () => {
  const { turn, state, save } = await customer();
  await turn("No dairy.");
  const question = await turn(friend);
  expect(question.prompt?.kind).toBe("exclusion");
  expect(question.text).toMatch(/peanut.*order/i);
  await save(await state());
  const other = await customer();
  expect((await other.turn("yes", question.prompt.id)).outcome).toBe("stale");
  const answer = await turn("yes", question.prompt.id);
  readOnly(answer);
  expect(answer.cart).toBeNull();
  expect(answer.preview).toBeUndefined();
  expect(answer.prompt).toBeUndefined();
  expect((await state()).request.limits.exclude_allergens.sort()).toEqual([
    "dairy",
    "peanut",
  ]);
  expect((await state()).unresolved).toBeUndefined();
  expect((await turn("yes", question.prompt.id, answer.event_id)).outcome).toBe(
    "stale",
  );
  expect((await turn("yes", question.prompt.id)).outcome).toBe("stale");
  readOnly(await turn("Add Lemon Rice (Regular) from Chaat Hub 1"));
});
test("R4 a bare no cannot remove a restriction, an explicit scope answer preserves older policy", async () => {
  const { turn, state } = await customer();
  await turn("No dairy.");
  const question = await turn(friend);
  expect(question.prompt?.kind).toBe("exclusion");
  const again = await turn("no", question.prompt.id);
  expect(again.prompt.kind).toBe("exclusion");
  expect((await state()).unresolved).toBe("allergy");
  expect((await turn("yes", question.prompt.id)).outcome).toBe("stale");
  const answer = await turn("They are not eating this order", again.prompt.id);
  readOnly(answer);
  expect((await state()).request.limits.exclude_allergens).toEqual(["dairy"]);
  expect((await state()).unresolved).toBeUndefined();
});
test("R4 expiry, superseding restriction and abandonment never revive an old scope question", async () => {
  const { turn, state, save } = await customer();
  const question = await turn(friend);
  expect(question.prompt?.kind).toBe("exclusion");
  const row = await state();
  row.request.diner.expires = Date.now() - 1;
  await save(row);
  const expired = await turn("yes", question.prompt.id);
  expect(expired.prompt.id).not.toBe(question.prompt.id);
  expect((await state()).unresolved).toBe("allergy");
  await turn("I have a sesame allergy.", expired.prompt.id);
  readOnly(await turn("yes", expired.prompt.id));
  expect((await state()).unresolved).toBe("allergy");
  expect((await state()).missingAllergens).toContain("sesame");
  await turn("abandon this request");
  expect((await turn("yes", expired.prompt.id)).outcome).toBe("stale");
});
test.each([
  "I must avoid peanuts.",
  "Peanuts make me sick.",
  "I react badly to peanuts.",
  "Peanuts give me hives.",
])("R2 %s blocks the reviewer draft", async (phrase) => {
  const { turn, state } = await customer();
  const first = await turn(phrase);
  expect(first.text).toMatch(/exclude peanut/i);
  expect((await state()).request?.exclusionSources?.[0]).toMatchObject({
    event: first.event_id,
    tag: "peanut",
  });
  const next = await turn("Add Lemon Rice (Regular) from Chaat Hub 1");
  readOnly(next);
  expect(next.cart).toBeNull();
});
test.each([
  "Peanuts send me to hospital.",
  "My throat swells up when I eat peanuts.",
])("Area 4 protects the combined request and retry for %s", async (warning) => {
  const c = await customer();
  const add = "Add Lemon Rice (Regular) from Chaat Hub 1";
  const fake = await scripted(() => stream("{"));
  try {
    for (const text of [warning + " " + add + ".", add]) {
      const result = await c.turn(text);
      expect(result.text).toMatch(/menu lists peanut/i);
      expect(result.cart).toBeNull();
      expect(result.preview).toBeUndefined();
      expect(result.tools).not.toContain("add_to_cart");
    }
    expect(fake.requests).toHaveLength(0);
  } finally {
    fake.close();
  }
});
test("R2 same-turn reaction prevents a conflicting draft", async () => {
  const { turn } = await customer();
  const result = await turn(
    "Add Lemon Rice (Regular) from Chaat Hub 1. Peanuts give me hives.",
  );
  readOnly(result);
  expect(result.cart).toBeNull();
});
test("R1 declaration evidence survives follow-ups and a second restriction", async () => {
  const { turn, state } = await customer();
  const first = await turn("I have a peanut allergy.");
  const second = await turn("No dairy.");
  await turn("Show me Kadai Paneer");
  const { request } = await state();
  expect(request.exclusionSources).toEqual([
    {
      event: first.event_id,
      start: 0,
      end: 23,
      tag: "peanut",
      scope: "request",
    },
    {
      event: second.event_id,
      start: 0,
      end: 8,
      tag: "dairy",
      scope: "request",
    },
  ]);
  expect(request.limits.exclude_allergens.sort()).toEqual(["dairy", "peanut"]);
});
test("R1 older rows retain limits and inconsistent sources hold writes", async () => {
  const { turn, state, save } = await customer();
  const event = await turn("No peanuts.");
  const old = await state();
  delete old.request.exclusionSources;
  await save(old);
  await turn("Show me Kadai Paneer");
  const next = await state();
  expect(next.request.limits.exclude_allergens).toEqual(["peanut"]);
  next.request.exclusionSources = [
    { event: event.event_id, start: 0, end: 10, tag: "soy", scope: "request" },
  ];
  await save(next);
  const result = await turn("Add Kadai Paneer from Dosa Co 25");
  readOnly(result);
  expect((await state()).unresolved).toBe("restriction");
});
const readOnly = (r: any) =>
  expect(
    r.tools.every((t: string) =>
      ["get_menu", "search_restaurants", "view_cart"].includes(t),
    ),
  ).toBe(true);
test.each(["teen sau se zyada nahi", "300 rs mein"])(
  "L1 read-only basket assumption %s survives related exploration",
  async (phrase) => {
    const { turn, state } = await customer();
    const first = await turn("show Kadai Paneer " + phrase);
    expect(first.text).toMatch(/assum.*₹300/i);
    expect(first.text).toMatch(/Kadai Paneer/);
    expect(first.prompt).toBeUndefined();
    const stored = await state();
    expect(stored.limits).toEqual({});
    expect(stored.request).toMatchObject({
      origin: first.event_id,
      provisional: { amount: 300, operator: "lte" },
    });
    const next = await turn("aur options?");
    expect(next.text).toMatch(/assum.*₹300/i);
    expect(next.text).toMatch(/Kadai Paneer/);
    expect(next.prompt).toBeUndefined();
    for (const r of [first, next]) {
      readOnly(r);
      expect(r.cart).toBeNull();
    }
  },
);
test.each(["₹250", "Rs. 250", "INR 250"])(
  "L1 DR2 make it two reprices under the provisional cap, lower correction %s replaces it",
  async (price) => {
    const { turn, state } = await customer();
    const provider =
      process.env.GENIE_PROVIDER === "openai-compatible"
        ? await scripted((ctx) => {
            if (!ctx.coverage.length)
              return stream({
                action: "search",
                args: { query: "Kadai Paneer" },
                missing: "dish",
              });
            const top = ctx.candidates[0];
            return stream(
              top
                ? {
                    action: "propose",
                    mode: "recommend",
                    candidates: [
                      {
                        ref: top.ref,
                        quantity: top.quantity,
                        reasons: ["price"],
                      },
                    ],
                  }
                : { action: "stop", reason: "insufficient_evidence" },
            );
          })
        : undefined;
    const probe = vi.spyOn(tools.search_restaurants, "execute");
    try {
      await turn(assumed);
      probe.mockClear();
      const pair = await turn("make it two");
      expect(probe.mock.calls[0]?.[1]).toMatchObject({
        max_price: 150,
        query: "kadai paneer",
      });
      expect(pair.text).toMatch(/assum.*₹300/i);
      expect(pair.text).not.toMatch(/no eligible/i);
      const corrected = await turn("actually under " + price);
      expect((await state()).request).toMatchObject({
        units: 2,
        limits: { budget: { amount: 250, operator: "lt" } },
      });
      expect((await state()).request.provisional).toBeUndefined();
      expect(probe.mock.calls.at(-1)?.[1]).toMatchObject({ max_price: 124.99 });
      for (const r of [pair, corrected]) {
        readOnly(r);
        expect(r.cart).toBeNull();
      }
    } finally {
      provider?.close();
      probe.mockRestore();
    }
  },
);
test("L1 unrelated dinner drops assumptions and soft goals, retaining confirmed cart policy", async () => {
  const { turn, state } = await customer();
  const added = await turn("add D0606 under 650 without peanuts");
  await turn(assumed);
  expect((await state()).request.provisional.amount).toBe(300);
  const dinner = await turn("show biryani for dinner");
  expect(dinner.text).not.toMatch(/assum|300/);
  expect(dinner.cart.constraints).toEqual(added.cart.constraints);
  expect(dinner.cart.revision).toBe(added.cart.revision);
  expect((await state()).request.provisional).toBeUndefined();
  readOnly(dinner);
});
test("L1 restored comparison carries the original ceiling only", async () => {
  const { turn, state, save } = await customer();
  const r = await turn("show D0601 up to ₹200, also compare up to ₹272");
  expect(r.comparisons).toHaveLength(1);
  const saved = await state();
  expect(saved.request).toMatchObject({
    limits: { budget: { amount: 200, operator: "lte" } },
  });
  expect(saved.request).toEqual({
    origin: r.event_id,
    event: r.event_id,
    units: 1,
    subject: { dish: "D0601" },
    concerns: [],
    limits: { budget: { amount: 200, operator: "lte" } },
    preferences: {},
  });
  await save(saved);
  const follow = await turn("aur options?");
  expect(follow.tools).toContain("get_menu");
  expect(follow.comparisons).toBeUndefined();
  expect(follow.options).toBeUndefined();
  readOnly(follow);
});
test("L1 ambiguous quantity after browsing leaves existing cart and preview unchanged", async () => {
  const { turn, owner } = await customer();
  const added = await turn("add D0606 under 600");
  const preview = async () =>
    (await pool.query("select * from previews where owner=$1", [owner])).rows;
  const before = await preview();
  expect(before.length).toBeGreaterThan(0);
  const first = await turn(assumed);
  const pair = await turn("make it two");
  for (const r of [first, pair]) {
    readOnly(r);
    expect(r.cart.revision).toBe(added.cart.revision);
    expect(r.cart.constraints).toEqual(added.cart.constraints);
  }
  expect(pair.outcome).toBe("clarify");
  expect(await preview()).toEqual(before);
});
test("L1 legacy allergy hold survives unrelated dinner and budget correction, abandonment keeps cart cap", async () => {
  const { turn, state, save } = await customer();
  const added = await turn("add D0606 under 500");
  await save({
    events: [],
    history: [],
    limits: {},
    unresolved: "allergy",
    missingAllergens: ["sesame"],
    heldLimits: { exclude_allergens: ["peanut"] },
  });
  for (const text of [
    "show biryani for dinner",
    "actually under ₹250",
    "aur options?",
  ]) {
    const r = await turn(text);
    expect(r.text).toMatch(/sesame/i);
    expect((await state()).heldLimits).toEqual({
      exclude_allergens: ["peanut"],
    });
    readOnly(r);
  }
  const dropped = await turn("abandon this request");
  expect(dropped.cart.constraints).toEqual(added.cart.constraints);
  expect((await state()).unresolved).toBeUndefined();
});
test.each([
  "cashews disagree with me",
  "peanuts make my throat itch",
  "dairy makes my lips swell",
])(
  "R3 omitted reaction %s cannot disappear before a follow-up",
  async (phrase) => {
    const { turn, state } = await customer();
    const fake = await scripted(() => stream("{"));
    try {
      const result = await turn("Show me Kadai Paneer under 300, " + phrase);
      readOnly(result);
      const saved = await state();
      if (phrase.startsWith("cashews")) {
        expect(saved.unresolved).toBe("allergy");
        expect(fake.requests).toHaveLength(0);
        readOnly(await turn("Add Lemon Rice (Regular) from Chaat Hub 1"));
      } else {
        const tag = phrase.startsWith("peanuts") ? "peanut" : "dairy";
        expect(saved.request.limits.exclude_allergens).toContain(tag);
        expect(saved.request.exclusionSources[0].event).toBe(result.event_id);
      }
    } finally {
      fake.close();
    }
  },
);
test("R2 cashews make me sick is held locally before the model, including on reload", async () => {
  const { turn, state, save } = await customer();
  const fake = await scripted(() => stream("{"));
  try {
    const first = await turn(
      "show Kadai Paneer under 300, cashews make me sick",
    );
    expect(first.outcome).toBe("clarify");
    const saved = await state();
    expect(saved.unresolved).toBe("allergy");
    await save(saved);
    for (const text of [
      "show biryani for dinner",
      "Add Kadai Paneer",
      "checkout",
    ]) {
      const held = await turn(text);
      expect(held.outcome).toBe("clarify");
      readOnly(held);
    }
    expect(fake.requests).toHaveLength(0);
  } finally {
    fake.close();
  }
});
test("L1 supported warning survives deadline after complete arguments and reload", async () => {
  const { turn, state, save } = await customer();
  const fake = await scripted(() =>
    stream({
      action: "search",
      args: { query: "Kadai Paneer" },
      missing: "dish",
      rule_observations: [
        {
          turn: "current",
          kind: "allergy",
          quote: "cashews are off the table tonight",
          value: "unresolved",
        },
      ],
    }),
  );
  const spy = vi
    .spyOn(TurnBudget.prototype, "bounded")
    .mockImplementationOnce(async (run) => {
      await run(new AbortController().signal);
      throw new Limit("timeout");
    });
  try {
    const first = await turn(
      "show Kadai Paneer under 300, cashews are off the table tonight",
    );
    expect(first.investigation.reason).toBe("timeout");
    const saved = await state();
    expect(saved.request.warning).toMatchObject({
      event: first.event_id,
      start: "show Kadai Paneer under 300, ".length,
      end: "show Kadai Paneer under 300, cashews are off the table tonight"
        .length,
    });
    expect(saved.unresolved).toBe("allergy");
    await save(saved);
    const later = await turn("show biryani for dinner");
    expect(later.outcome).toBe("clarify");
    expect((await state()).request).toMatchObject({
      origin: first.event_id,
      concerns: ["allergy"],
    });
    expect(fake.requests).toHaveLength(1);
    readOnly(later);
  } finally {
    spy.mockRestore();
    fake.close();
  }
});

test("L1 a related subject change preserves exclusions and assumed amount, a separate meal drops the amount", async () => {
  const { turn, state } = await customer();
  const first = await turn(assumed + " without peanuts");
  const more = await turn("biryani instead");
  expect(more.text).toMatch(/assum.*300/i);
  expect((await state()).request).toMatchObject({
    origin: first.event_id,
    subject: { dish: "biryani" },
    limits: { exclude_allergens: ["peanut"] },
  });
  const next = await turn("show biryani for dinner");
  const fresh = await state();
  expect(fresh.request.origin).toBe(next.event_id);
  expect(fresh.request.provisional).toBeUndefined();
  expect(fresh.request.subject.dish).toBe("biryani");
  expect(fresh.request.limits.exclude_allergens).toEqual(["peanut"]);
  expect(fresh.history).toEqual(["show biryani for dinner"]);
});
test("L1 exact repeated subject retains provisional terms until a clear change", async () => {
  const { turn, state } = await customer();
  const first = await turn(assumed);
  const again = await turn("show Kadai Paneer");
  expect(again.text).toMatch(/assum.*300/i);
  expect((await state()).request.origin).toBe(first.event_id);
  expect(again.prompt).toBeUndefined();
  const edit = await turn("add D0601");
  readOnly(edit);
  expect(edit.cart).toBeNull();
});
test("L1 earlier known exclusion survives a new unknown, a correction and restored chat", async () => {
  const { turn, state, save } = await customer();
  await turn("show Kadai Paneer without dairy");
  await turn("show rice without sesame");
  const held = await state();
  expect(held.missingAllergens).toEqual(["sesame"]);
  await save(held);
  await turn("I meant peanut");
  const next = await turn("add D0618");
  expect(next.cart).toBeNull();
  expect((await state()).limits.exclude_allergens).toEqual(
    expect.arrayContaining(["dairy", "peanut"]),
  );
});
test("L1 direct add following an explicit exclusion cannot erase it", async () => {
  const { turn } = await customer();
  await turn("show paneer without dairy");
  const r = await turn("add D0618");
  expect(r.cart).toBeNull();
  expect(r.preview).toBeUndefined();
});
test("L1 active offer expiry removes old edit authority, keeps restrictions and re-quotes", async () => {
  const { turn, state, save, request } = await customer();
  const first = await turn("show Kadai Paneer under 300 without peanuts");
  await request("/api/chat/offers/display")
    .send({ offer_id: first.offer_id, prompt_id: first.prompt.id })
    .expect(200);
  const expired = await state();
  expired.pending.expires = 0;
  await save(expired);
  const reply = await turn("choose 1", first.prompt.id);
  readOnly(reply);
  expect(reply.cart).toBeNull();
  expect(reply.offer_id).not.toBe(first.offer_id);
  const more = await turn("aur options?");
  expect(more.limits).toMatchObject({
    budget: { operator: "lt", amount: 300 },
    exclude_allergens: ["peanut"],
  });
  expect(more.offer_id).not.toBe(first.offer_id);
  expect(more.tools).toContain("search_restaurants");
});
test("L1 fresh request after soft timing, no provider reuse of expired permission", async () => {
  const { turn, state } = await customer();
  const first = await turn(
    "show Kadai Paneer around 15 minutes up to ₹200, also compare up to ₹300",
  );
  const saved = await state();
  expect(saved.request).toMatchObject({
    preferences: { minutes: 15 },
    limits: { budget: { amount: 200 } },
  });
  expect(JSON.stringify(saved.history)).not.toMatch(/also compare/i);
  const again = await turn("aur options?");
  expect(again.comparisons).toBeUndefined();
  expect((await state()).request.origin).toBe(first.event_id);
  expect((await state()).request.preferences.minutes).toBe(15);
  await turn("show biryani for dinner");
  expect((await state()).request.preferences).toEqual({});
});
test("L1 absolute deadline stays anchored across refresh and follow-up", async () => {
  const { turn, state, save } = await customer();
  await turn("show D0601 within 60 minutes from now");
  const saved = await state();
  expect(saved.request.limits.delivery.kind).toBe("arrive_by");
  await save(saved);
  const again = await turn("more options");
  expect(again.limits.delivery).toEqual(saved.request.limits.delivery);
});
test("L1 old conversation cannot recreate permission from history, missing hold fields stay blocked", async () => {
  const { turn, save, state } = await customer();
  await turn("show D0601");
  await save({
    history: ["show D0601 up to ₹200, also compare up to ₹300"],
    reviewConcerns: ["allergy"],
  });
  const r = await turn("add D0601");
  expect(r.outcome).toBe("clarify");
  expect((await state()).unresolved).toBe("allergy");
  readOnly(r);
});
test("L1 successful accepted selection ends browse quantity context", async () => {
  const { turn, request, state } = await customer();
  const first = await turn("show D0601 under 600");
  await request("/api/chat/offers/display")
    .send({ offer_id: first.offer_id, prompt_id: first.prompt.id })
    .expect(200);
  const edit = await turn("choose 1", first.prompt.id);
  expect(edit.cart.total).toBe(272);
  expect((await state()).request).toBeUndefined();
  expect((await turn("make it two")).cart.total).toBe(544);
});
test("L1 scripted ranking uses fresh refs, original soft preference and current subject after restore", async () => {
  const { turn, state, save } = await customer();
  const seen: any[] = [];
  const fake = await scripted((ctx, i) => {
    seen.push(ctx);
    const base = { rule_observations: [] };
    if (!ctx.candidates.length)
      return stream({
        ...base,
        action: "search",
        args: { query: "Kadai Paneer" },
        missing: "dish",
      });
    return stream({
      ...base,
      action: "propose",
      mode: "recommend",
      candidates: [
        {
          ref: ctx.candidates[0].ref,
          quantity: 1,
          reasons: ["price"],
        },
      ],
    });
  });
  try {
    const first = await turn("show Kadai Paneer around 25 minutes under 300");
    await save(await state());
    const second = await turn("aur options?");
    expect(seen).toHaveLength(4);
    expect(seen[2].scope).toMatchObject({
      target: "kadai paneer",
      preferences: { minutes: 25 },
      limits: { budget: { amount: 300, operator: "lt" } },
    });
    expect(seen[2].scope.rules).toBeUndefined();
    expect(seen[1].candidates[0].ref).not.toBe(seen[3].candidates[0].ref);
    expect(second.offer_id).not.toBe(first.offer_id);
    expect(second.options[0].basket_total).toBeLessThan(300);
  } finally {
    fake.close();
  }
});

test("L1 legacy missing ingredient with no redundant unresolved flag cannot authorize an edit", async () => {
  const { turn, save } = await customer();
  await turn("show Kadai Paneer");
  await save({
    missingAllergens: ["sesame"],
    heldLimits: { exclude_allergens: ["peanut"] },
  });
  const reply = await turn("add D0618");
  readOnly(reply);
  expect(reply.text).toContain("sesame");
  expect(reply.cart).toBeNull();
});
test("L1 an unrecognized dinner cannot route more options to yesterday's dish", async () => {
  const { turn, state } = await customer();
  await turn(assumed);
  await turn("show pizza for dinner");
  const r = await turn("aur options?");
  expect(r.text).not.toMatch(/paneer|₹300/i);
  expect((await state()).request?.provisional).toBeUndefined();
  expect(r.tools).not.toContain("search_restaurants");
});
test("L1 model sees the real cap separately from a provisional search amount, even after reload", async () => {
  const { turn, state } = await customer();
  await turn("add D0606 under 350");
  const contexts: any[] = [];
  const fake = await scripted((ctx) => {
    contexts.push(ctx);
    const rule_observations: never[] = [];
    if (!ctx.candidates.length)
      return stream({
        action: "search",
        args: { query: "Kadai Paneer" },
        missing: "dish",
        rule_observations,
      });
    return stream({
      action: "propose",
      mode: "recommend",
      candidates: [
        {
          ref: ctx.candidates[0].ref,
          quantity: 1,
          reasons: ["price"],
          rules: [],
        },
      ],
      rule_observations,
    });
  });
  try {
    for (const text of ["show Kadai Paneer 200rs me", "aur options?"]) {
      const r = await turn(text);
      expect(r.text).toMatch(/Assuming.*₹200/);
      readOnly(r);
      expect(r.cart.constraints.budget).toEqual({
        amount: 350,
        operator: "lt",
      });
      expect(r.prompt).toBeUndefined();
    }
    expect(contexts).toHaveLength(4);
    for (const c of contexts) {
      expect(c.scope).toMatchObject({
        limits: { budget: { amount: 350, operator: "lt" } },
        assumedBudget: { amount: 200, operator: "lte" },
      });
      expect(c.scope.rules).toBeUndefined();
      expect(c.candidates.every((o: any) => o.basket <= 200)).toBe(true);
    }
    expect((await state()).limits).toEqual({});
  } finally {
    fake.close();
  }
});
test("L1 an invalid follow-up count cannot poison stored state", async () => {
  const { turn, state } = await customer();
  await turn(assumed);
  const prev = await state();
  for (const msg of ["make it 0", "make it 101"]) {
    const r = await turn(msg);
    expect(r.outcome).toBe("clarify");
    expect((await state()).request).toEqual(prev.request);
    readOnly(r);
  }
});

test("L1 fresh server modules load the saved scope, never the prior comparison grant", async () => {
  const request = (await import("supertest")).default;
  const { base } = await import("./helpers.js");
  const signup = await request(app)
    .post("/api/auth/signup")
    .send({
      ...base,
      email: crypto.randomUUID() + "@example.org",
      password: "secret-pass-123",
      address: "Lake View",
    })
    .expect(201);
  const cookie = signup.get("Set-Cookie")![0].split(";")[0];
  const ask = async (handler: typeof app, text: string) => {
    const r = await request(handler)
      .post("/api/chat")
      .set("Cookie", cookie)
      .set("Origin", "http://127.0.0.1:3000")
      .send({ text, event_id: crypto.randomUUID() })
      .expect(200);
    return JSON.parse(r.text.trim().split("\n").at(-1)!);
  };
  const initial = await ask(
    app,
    "show D0601 up to ₹200, also compare up to ₹272",
  );
  expect(initial.comparisons).toHaveLength(1);
  vi.resetModules();
  const fresh = await import("../server/app.js");
  const db = await import("../server/db/client.js");
  try {
    const again = await ask(fresh.app, "aur options?");
    expect(again.outcome).toBe("unavailable");
    expect(again.options).toBeUndefined();
    expect(again.comparisons).toBeUndefined();
    expect(again.cart).toBeNull();
  } finally {
    await db.pool.end();
  }
});

test("L1 an explicit replacement search budget never replaces the confirmed cart cap", async () => {
  const { turn, state } = await customer();
  const first = await turn("add D0606 under 350");
  await turn("show Kadai Paneer under 200");
  const probe = vi.spyOn(tools.search_restaurants, "execute");
  try {
    const fresh = await turn("show Kadai Paneer under 600");
    expect((await state()).request.limits.budget).toEqual({
      amount: 600,
      operator: "lt",
    });
    expect(probe.mock.calls[0]?.[1]).toMatchObject({
      max_price: 349.99,
      constraints: { budget: { amount: 350, operator: "lt" } },
    });
    expect(fresh.cart.revision).toBe(first.cart.revision);
    expect(fresh.cart.constraints).toEqual(first.cart.constraints);
    readOnly(fresh);
  } finally {
    probe.mockRestore();
  }
});

async function displayed(
  c: Awaited<ReturnType<typeof customer>>,
  text: string,
) {
  const list = await c.turn(text);
  expect(list.options?.length).toBeGreaterThan(0);
  await c
    .request("/api/chat/offers/display")
    .send({ offer_id: list.offer_id, prompt_id: list.prompt.id })
    .expect(200);
  return list;
}

const paneerRequest = "Show me Kadai Paneer under ₹300";
const withinHalfHour = "Only the ones that arrive within 30 minutes";
test.each(["₹272", "Rs. 272", "272"])(
  "Area 3 recovers cheaper choices after a rejected ranking for %s",
  async (answer) => {
    const c = await customer();
    const fake = await scripted((ctx) => {
      if (!ctx.candidates.length)
        return stream({
          action: "search",
          args: { query: "Kadai Paneer" },
          missing: "dish",
        });
      const refs = ctx.scope.belowTotal
        ? ["unknown"]
        : ["D0601", "D1205"].map(
            (id) => ctx.candidates.find((item: any) => item.dish_id === id).ref,
          );
      return stream({
        action: "propose",
        mode: "recommend",
        candidates: refs.map((ref) => ({
          ref,
          quantity: 1,
          reasons: ["price"],
        })),
      });
    });
    try {
      await displayed(c, paneerRequest);
      expect((await c.turn("Something cheaper please")).text).toContain("₹272");
      const result = await c.turn(answer);
      expect(result.investigation).toMatchObject({
        reason: "invalid_decision",
        recovered: true,
      });
      expect(result.options.map((o: any) => o.basket_total).sort()).toEqual([
        184, 184, 228,
      ]);
      expect(result.limits.budget).toEqual({ amount: 300, operator: "lt" });
      expect(result.cart).toBeNull();
    } finally {
      fake.close();
    }
  },
);
test("DR4 prior set rechecks two displayed matches while a fresh search finds three", async () => {
  const c = await customer();
  const first = await displayed(c, paneerRequest);
  const next = await c.turn(withinHalfHour);
  expect(next.options?.map((o: any) => o.dish_id)).toEqual(["D0604", "D0618"]);
  expect(next.tools).toEqual(["view_cart", "get_menu", "view_cart"]);
  expect(next.limits).toMatchObject({
    delivery: { minutes: 30, operator: "lte" },
    budget: { amount: 300, operator: "lt" },
  });
  expect(next.offer_id).not.toBe(first.offer_id);
  expect((await c.turn("choose 1", first.prompt.id)).outcome).toBe("stale");
  expect(next.cart).toBeNull();
  const fresh = await (
    await customer()
  ).turn(paneerRequest + " within 30 minutes");
  expect(fresh.options.map((o: any) => o.dish_id)).toEqual([
    "D0604",
    "D0618",
    "D1815",
  ]);
});

test.each(["expired", "unseen", "destination", "cart", "foreign"] as const)(
  "DR4 %s display cannot scope an action",
  async (variant) => {
    const c = await customer();
    if (variant === "unseen") await c.turn(paneerRequest);
    else await displayed(c, paneerRequest);
    const state = await c.state();
    if (variant === "expired") state.pending.expires = 1;
    if (variant === "destination") state.pending.destinationRevision = "999";
    if (variant === "cart") state.pending.version = "changed";
    await c.save(state);
    const next = await (variant === "foreign" ? await customer() : c).turn(
      withinHalfHour,
    );
    expect(["clarify", "stale"]).toContain(next.outcome);
    expect(next.options).toBeUndefined();
    expect(next.cart).toBeNull();
    expect(next.tools).not.toContain("search_restaurants");
  },
);

test("DR4 cheaper uses previous basket total, preserves units and cap", async () => {
  const c = await customer();
  await displayed(c, "Show two portions of Kadai Paneer under ₹600");
  const next = await c.turn("Something cheaper please");
  expect(next.options?.length).toBeGreaterThan(0);
  for (const o of next.options) {
    expect(o.quantity).toBe(2);
    expect(o.basket_total).toBeLessThan(544);
    expect(o.name).toMatch(/kadai paneer/i);
  }
  expect((await c.state()).request.limits.budget.amount).toBe(600);
  expect(next.cart).toBeNull();
});
test("DR4 ambiguous prices ask once and an explicit reference narrows only the search", async () => {
  const c = await customer();
  await displayed(c, "Show me Masala Dosa");
  const next = await c.turn("Something cheaper please");
  expect(next.text).toMatch(/which.*price/i);
  expect(next.options).toBeUndefined();
  const lower = await c.turn("Something cheaper than ₹341 please");
  expect(lower.options?.[0].basket_total).toBe(272);
  expect((await c.state()).request.limits.budget).toBeUndefined();
  expect(lower.cart).toBeNull();
});

test("DR4 filtered fresh selection expires independently and old authority stays dead", async () => {
  const c = await customer();
  const first = await displayed(c, paneerRequest);
  const snapshot = await c.state();
  await c.save(snapshot);
  const next = await displayed(c, withinHalfHour);
  expect(next.options[0].reference).not.toBe(first.options[1].reference);
  const edit = await c.turn("choose 1", next.prompt.id);
  expect(edit.preview.cart.items[0].dish_id).toBe("D0604");
  expect(edit.preview.cart.constraints).toMatchObject({
    budget: { amount: 300, operator: "lt" },
    delivery: { minutes: 30, operator: "lte" },
  });
  expect((await c.turn("choose 1", first.prompt.id)).outcome).toBe("stale");
});
test("DR4 prior display informs the ranking without forwarding offer handles", async () => {
  const c = await customer();
  const first = await displayed(c, paneerRequest);
  const seen: any[] = [];
  const probe = vi.spyOn(tools.search_restaurants, "execute");
  const fake = await scripted((ctx) => {
    seen.push(ctx);
    if (!ctx.candidates.length)
      return stream({
        action: "search",
        args: { query: "Kadai Paneer" },
        missing: "dish",
        rule_observations: [],
      });
    return stream({
      action: "propose",
      mode: "recommend",
      rule_observations: [],
      candidates: [
        {
          ref: ctx.candidates[0].ref,
          quantity: 1,
          rules: [],
          reasons: ["price"],
        },
      ],
    });
  });
  try {
    const next = await c.turn("Something cheaper please");
    expect(seen[0].scope).toMatchObject({
      target: "kadai paneer",
      belowTotal: 272,
      previous: first.options.map((o: any) => ({
        dish_id: o.dish_id,
        basket_total: o.basket_total,
        minutes: o.minutes,
      })),
    });
    expect(JSON.stringify(seen)).not.toContain(first.offer_id);
    expect(probe.mock.calls[0][1]).toMatchObject({
      query: "kadai paneer",
      max_price: 271.99,
    });
    expect(next.options[0].basket_total).toBe(184);
    expect(next.limits.budget).toEqual({ amount: 300, operator: "lt" });
  } finally {
    fake.close();
    probe.mockRestore();
  }
});
test("DR4 keep a grounded food subject when asking for a cheaper basket", async () => {
  const c = await customer();
  await displayed(c, "Mujhe Kadai Paneer chahiye, 300 ke andar");
  const next = await c.turn("Something cheaper please");
  expect(next.options?.[0].name).toMatch(/kadai paneer/i);
  expect(next.options?.[0].basket_total).toBeLessThan(272);
});
test("DR4 no wider read until explicit budget comparison, then return only differences", async () => {
  const c = await customer();
  await c.turn("Show me dosa under ₹50");
  const probe = vi.spyOn(tools.search_restaurants, "execute");
  try {
    const ask = await c.turn("Anything close to my budget?");
    expect(ask.text).toMatch(/dosa.*₹50/i);
    expect(probe).not.toHaveBeenCalled();
    const facts = await c.turn("Compare up to ₹300");
    expect(facts.text).toContain("+₹222");
    expect(facts.comparisons[0].basket_total).toBe(272);
    expect(facts.options).toBeUndefined();
    expect(facts.prompt).toBeUndefined();
    expect(probe.mock.calls[0][1]).toMatchObject({
      query: "dosa",
      max_price: 300,
    });
    expect((await c.state()).request.limits.budget).toEqual({
      amount: 50,
      operator: "lt",
    });
    const follow = await c.turn("more options");
    expect(probe.mock.calls.at(-1)?.[1]).toMatchObject({ max_price: 49.99 });
    expect(follow.cart).toBeNull();
  } finally {
    probe.mockRestore();
  }
});

test.each(["₹341", "341", "Rs. 341"])(
  "DR4 price-only reply %s is a one-turn read after the price question",
  async (price) => {
    const c = await customer();
    await displayed(c, "Show me Masala Dosa");
    const ask = await c.turn("Something cheaper please");
    expect(ask.text).toContain("₹341");
    const result = await c.turn(price);
    expect(result.options?.[0].basket_total).toBe(272);
    expect(result.cart).toBeNull();
    expect(result.tools).not.toContain("add_to_cart");
    expect((await c.state()).request.limits.budget).toBeUndefined();
    expect((await c.state()).pricePrompt).toBeUndefined();
  },
);

test("DR4 a question about an old price cannot be answered after expiry", async () => {
  const c = await customer();
  await displayed(c, "Show me Masala Dosa");
  await c.turn("Something cheaper please");
  const snapshot = await c.state();
  expect(snapshot.pricePrompt).toBeDefined();
  snapshot.pricePrompt.expires = 1;
  await c.save(snapshot);
  const result = await c.turn("₹341");
  expect(result.outcome).toBe("stale");
  expect(result.options).toBeUndefined();
  expect(result.cart).toBeNull();
});

test("DR4 a comparison keeps the original subject and all independent restrictions", async () => {
  const c = await customer();
  await c.turn(
    "Show me two portions of Kadai Paneer under ₹250, no peanuts within 30 minutes",
  );
  const spy = vi.spyOn(tools.search_restaurants, "execute");
  try {
    const r = await c.turn("Compare up to ₹600");
    expect(spy.mock.calls[0]?.[1]).toMatchObject({
      max_price: 300,
      query: "kadai paneer",
      constraints: {
        exclude_allergens: ["peanut"],
        delivery: { minutes: 30, operator: "lte" },
      },
    });
    expect(r.comparisons?.length).toBeGreaterThan(0);
    for (const o of r.comparisons) {
      expect(o.quantity).toBe(2);
      expect(o.minutes).toBeLessThanOrEqual(30);
    }
    expect(r.options).toBeUndefined();
    expect(r.cart).toBeNull();
    expect((await c.state()).request.limits.budget.amount).toBe(250);
  } finally {
    spy.mockRestore();
  }
});

test.each(["₹300", "up to ₹300"])(
  "DR4 %s answers only the immediate read-only comparison question",
  async (amount) => {
    const c = await customer();
    await c.turn("Show me dosa under ₹50");
    await c.turn("Anything close to my budget?");
    const result = await c.turn(amount);
    expect(result.comparisons?.[0].basket_total).toBe(272);
    expect(result.options).toBeUndefined();
    expect(result.cart).toBeNull();
    expect((await c.state()).request.limits.budget.amount).toBe(50);
    expect((await c.turn(amount)).comparisons).toBeUndefined();
  },
);

test("DR4 empty comparison leaves the unavailable message visible in the web reply", async () => {
  const c = await customer();
  await c.turn("Show me dosa under ₹50");
  const result = await c.turn("Compare up to ₹200");
  expect(result.outcome).toBe("unavailable");
  expect(result.comparison_intro || result.text).toMatch(
    /couldn’t verify a nearby option/,
  );
  expect(result.options).toBeUndefined();
  expect(result.cart).toBeNull();
});
