import { expect, test } from "vitest";
import { randomUUID } from "node:crypto";
import { pool } from "../server/db/client.js";
import { claimTurn, turn } from "../server/genie/turns.js";
import { account } from "./helpers.js";

test.each([
  ["interpretation", "yes"],
  ["comparison", "yes"],
  ["revision", "yes"],
  ["revision_switch", "yes"],
  ["unknown", "yes"],
  ["switch", "place it"],
  ["choice", "yes"],
  ["confirm", "choose 1"],
])(
  "L3 %s cannot consume an unrelated or disabled reply %s",
  async (kind, text) => {
    const {
      p: { owner },
    } = await account();
    const id = randomUUID(),
      event_id = randomUUID();
    await pool.query("insert into conversations(owner,state) values($1,$2)", [
      owner,
      { pending: { id, kind } },
    ]);
    expect(await claimTurn(owner, { event_id, prompt_id: id, text })).toBe(
      true,
    );
    const { rows } = await pool.query(
      "select consumed_prompt,state->'pending' as pending from genie_events join conversations using(owner) where owner=$1 and event_id=$2",
      [owner, event_id],
    );
    expect(rows).toEqual([{ consumed_prompt: null, pending: { id, kind } }]);
  },
);
test("L3 wire turn cannot inject terms, owner or model approval", () => {
  const event = {
    event_id: randomUUID(),
    prompt_id: randomUUID(),
    text: "yes",
  };
  for (const field of [
    "owner",
    "kind",
    "approved",
    "limits",
    "terms",
    "consent",
    "source",
    "now",
  ])
    expect(turn.safeParse({ ...event, [field]: true }).success).toBe(false);
});

import {
  consentFor,
  revisionQuestion,
  type Pending,
  type RevisionTerms,
} from "../server/genie/consent.js";

const now = Date.parse("2026-12-23T13:30:00Z");
const owner = randomUUID(),
  id = randomUUID(),
  request = randomUUID();
const event = { owner, event_id: randomUUID(), prompt_id: id, text: "yes" };
const base = {
  id,
  owner,
  request,
  issued: now - 1000,
  acknowledged: now,
  expires: now + 300000,
};
const cap = { amount: 200, operator: "lt" } as const;
const time = { kind: "max_duration", minutes: 15, operator: "lt" } as const;
const quote = {
  restaurant_id: "R025",
  restaurant_name: "Kitchen",
  dish_id: "D0618",
  dish_name: "Paneer",
  quantity: 2,
  unit_price: 90,
  basket_total: 220,
  lines: [
    { dish_id: "D0618", quantity: 2, unit_price: 90 },
    { dish_id: "D0620", quantity: 1, unit_price: 40 },
  ],
  basket_minutes: 19,
  location_basis: "city_reference" as const,
  offer_id: randomUUID(),
  expires_at: new Date(base.expires).toISOString(),
};
const budget = { amount: 220, operator: "lte" } as const;
const delivery = { ...time, minutes: 20, operator: "lte" } as const;
const terms: RevisionTerms = {
  before: { budget: cap, delivery: time },
  changes: { budget, delivery },
  cart: { cart_id: randomUUID(), revision: 3, restaurant_id: "R025" },
  destinationRevision: "2",
  quote,
};
const revision = { ...base, kind: "revision" as const, terms };
const decide = (p: unknown, e = event, t = now) =>
  consentFor(e, p as Pending, t);
test("L3 interpretation and one-response comparison carry only the named meaning", () => {
  const interpret = { ...base, kind: "interpretation", budget };
  expect(decide(interpret)).toEqual({
    kind: "interpretation",
    owner,
    request,
    prompt_id: id,
    event_id: event.event_id,
    budget,
  });
  const compare = { ...base, kind: "comparison", bounds: { minutes: 25 } };
  expect(decide(compare)).toEqual({
    kind: "comparison",
    owner,
    request,
    prompt_id: id,
    event_id: event.event_id,
    bounds: { minutes: 25 },
  });
  for (const bad of [
    { ...interpret, terms },
    { ...compare, terms },
    { ...compare, bounds: {} },
    { ...compare, bounds: { allergies: [] } },
    { ...interpret, budget: { amount: 220 } },
  ])
    expect(decide(bad).kind).toBe("denied");
});
test.each([
  ["budget", { budget: cap }, { budget }],
  ["delivery", { delivery: time }, { delivery }],
  ["both", terms.before, terms.changes],
] as const)(
  "L3 disclosed %s revision records the exact add and only the changed fields",
  (_, before, changes) => {
    const proposal = { ...revision, terms: { ...terms, before, changes } };
    const d = decide(proposal);
    expect(d).toEqual({
      kind: "revision",
      owner,
      request,
      prompt_id: id,
      event_id: event.event_id,
      terms: proposal.terms,
    });
    expect(d).not.toHaveProperty("confirmation_id");
    expect(d).not.toHaveProperty("approval");
    if (d.kind === "revision")
      expect(d.terms.quote.lines).not.toBe(quote.lines);
  },
);
test.each([
  "no",
  "no thanks",
  "yes but not now",
  "yes and checkout",
  "yes, but under 210",
  "yes?",
  "choose 1",
  "place it",
  "maybe",
  "yes no",
  "confirm the budget only",
])("L3 denies incomplete or conflicting reply %s", (text) => {
  expect(decide(revision, { ...event, text }).kind).toBe("denied");
});
test("L3 rejects missing, stale, foreign, expired or unacknowledged contexts", () => {
  for (const p of [
    undefined,
    null,
    { ...revision, id: randomUUID() },
    { ...revision, owner: randomUUID() },
    { ...revision, acknowledged: undefined },
    { ...revision, issued: now - 30000 },
    { ...revision, expires: now + 300001 },
    { ...revision, kind: "extra" },
    { ...revision, kind: "confirm" },
    { ...revision, kind: "choice" },
    { ...revision, kind: "switch" },
  ])
    expect(decide(p).kind).toBe("denied");
  for (const t of [now - 1, base.expires, NaN])
    expect(decide(revision, event, t).kind).toBe("denied");
  expect(decide(revision, event, base.expires - 1).kind).toBe("revision");
  expect(
    consentFor({ ...event, prompt_id: undefined }, revision, now).kind,
  ).toBe("denied");
  expect(decide(revision, { ...event, event_id: request }).kind).toBe("denied");
});
test("L3 strict equality is a relaxation in paise and minutes and omitted fields stay active", () => {
  const before = {
    budget: { ...cap, amount: 220 },
    delivery: { ...time, minutes: 19 },
  };
  const both = {
    ...terms,
    before,
    changes: { budget, delivery: { ...delivery, minutes: 19 } },
  };
  expect(decide({ ...revision, terms: both }).kind).toBe("revision");
  for (const changes of [
    { budget },
    { delivery },
    {},
    { budget: before.budget, delivery },
    { budget: { ...budget, amount: 219.99 }, delivery },
    { budget, delivery: { ...delivery, operator: "lt", minutes: 19 } },
  ])
    expect(decide({ ...revision, terms: { ...both, changes } }).kind).toBe(
      "denied",
    );
});
test("L3 fixed deadline stays anchored across confirmation", () => {
  const at = (minutes: number) => ({
    kind: "arrive_by",
    operator: "lte",
    at: new Date(now + minutes * 60000).toISOString(),
  });
  const p = {
    ...revision,
    terms: {
      ...terms,
      before: { delivery: at(15) },
      changes: { delivery: at(20) },
    },
  };
  expect(decide(p, event, now + 60000).kind).toBe("revision");
  expect(decide(p, event, now + 60001).kind).toBe("denied");
  expect(
    decide({ ...p, terms: { ...p.terms, changes: { delivery } } }).kind,
  ).toBe("denied");
});
test("L3 no diet, allergy, checkout, mismatched quote or missing bound can ride a revision", () => {
  for (const changes of [
    { budget, delivery, diet: "veg" },
    { budget, delivery, exclude_allergens: [] },
    { budget, delivery: { kind: "max_duration", minutes: 20 } },
    { budget, delivery, checkout: true },
  ])
    expect(decide({ ...revision, terms: { ...terms, changes } }).kind).toBe(
      "denied",
    );
  for (const patch of [
    { dish_id: "D9999" },
    { quantity: 3 },
    { unit_price: 91 },
    { basket_total: 219 },
    { basket_minutes: 21 },
    { location_basis: undefined },
    { lines: [...quote.lines, quote.lines[0]] },
    { pending_constraints: {} },
    { expires_at: new Date(base.expires + 1).toISOString() },
  ])
    expect(
      decide({
        ...revision,
        terms: { ...terms, quote: { ...quote, ...patch } },
      }).kind,
    ).toBe("denied");
  for (const patch of [
    { destinationRevision: "" },
    { cart: null },
    { before: {} },
    { changes: {} },
    { approved: true },
  ])
    expect(decide({ ...revision, terms: { ...terms, ...patch } }).kind).toBe(
      "denied",
    );
});
test("L3 missing budget proposes the precise inclusive total only, time always needs explicit bounds", () => {
  expect(revisionQuestion({ budget: cap }, quote, now)).toEqual({
    kind: "propose",
    budget,
  });
  expect(
    revisionQuestion({ budget: cap }, { ...quote, basket_total: 220.09 }, now),
  ).toEqual({ kind: "propose", budget: { amount: 220.09, operator: "lte" } });
  expect(revisionQuestion(terms.before, quote, now)).toEqual({
    kind: "ask",
    fields: ["budget", "delivery"],
  });
  expect(revisionQuestion({ delivery: time }, quote, now)).toEqual({
    kind: "ask",
    fields: ["delivery"],
  });
  expect(revisionQuestion({}, quote, now)).toEqual({ kind: "none" });
});
test("L3 cross-restaurant revision needs its own second event on identical unexpired terms", () => {
  const cross = {
    ...revision,
    terms: {
      ...terms,
      cart: { ...terms.cart, restaurant_id: "R001" },
      quote: {
        ...quote,
        unit_price: 110,
        lines: [{ ...quote.lines[0], unit_price: 110 }],
      },
    },
  };
  const prior = decide(cross);
  expect(prior.kind).toBe("revision");
  const next = { ...event, event_id: randomUUID(), prompt_id: randomUUID() };
  const child = {
    ...cross,
    id: next.prompt_id,
    kind: "revision_switch",
    prior,
  };
  expect(decide(child, next).kind).toBe("switch");
  for (const bad of [
    { ...child, prior: undefined },
    { ...child, prior: { ...prior, owner: randomUUID() } },
    { ...child, terms: { ...cross.terms, destinationRevision: "3" } },
    {
      ...child,
      terms: {
        ...cross.terms,
        quote: { ...cross.terms.quote, restaurant_name: "Other" },
      },
    },
    { ...child, terms, prior: decide(revision) },
  ])
    expect(decide(bad, next).kind).toBe("denied");
  expect(decide(child, { ...next, event_id: event.event_id }).kind).toBe(
    "denied",
  );
  expect(decide(child, next, base.expires).kind).toBe("denied");
});

test("L3 a switch replaces every existing line and cannot carry over a prior basket", () => {
  const cross = { ...terms, cart: { ...terms.cart, restaurant_id: "R001" } };
  expect(decide({ ...revision, terms: cross }).kind).toBe("denied");
});

test("L3 equivalent discrete thresholds do not create a revision", () => {
  const unchanged = {
    ...terms,
    before: { budget, delivery },
    changes: {
      budget: { amount: 220.01, operator: "lt" },
      delivery: { ...time, minutes: 21 },
    },
  };
  expect(decide({ ...revision, terms: unchanged }).kind).toBe("denied");
});
test("L3 the meaning helper rejects model-authored fields even beside a genuine prompt", () => {
  expect(
    decide(revision, { ...event, ...{ source: "model", terms } }).kind,
  ).toBe("denied");
});

test("L3 budget and delivery operator table agrees with independent reachable maxima", () => {
  let n = 0;
  for (const field of ["budget", "delivery"] as const)
    for (const old of ["lt", "lte"] as const)
      for (const op of ["lt", "lte"] as const)
        for (const shift of [-1, 0, 1, 2]) {
          const a = field === "budget" ? 22000 : 19;
          const b = a + shift;
          const bound = (units: number, operator: "lt" | "lte") =>
            field === "budget"
              ? { budget: { amount: units / 100, operator } }
              : {
                  delivery: { kind: "max_duration", minutes: units, operator },
                };
          const before = bound(a, old),
            changes = bound(b, op);
          const candidates = [a - 2, a - 1, a, a + 1, a + 2];
          const allowed = (v: number, x: number, cmp: string) =>
            cmp === "lt" ? v < x : v <= x;
          const wider = candidates.some(
            (v) => allowed(v, b, op) && !allowed(v, a, old),
          );
          const answer = decide({
            ...revision,
            terms: { ...terms, before, changes },
          });
          expect(answer.kind, JSON.stringify({ before, changes })).toBe(
            wider && allowed(a, b, op) ? "revision" : "denied",
          );
          n++;
        }
  expect(n).toBe(32);
});
test("L3 comparison permission stays scoped to one request with independent dimensions", () => {
  for (const bounds of [
    { amount: 220.01 },
    { minutes: 20 },
    { amount: 220.01, minutes: 20 },
  ]) {
    const p = { ...base, kind: "comparison", bounds };
    expect(decide(p)).toMatchObject({
      kind: "comparison",
      bounds,
      request,
      event_id: event.event_id,
    });
    expect(decide({ ...p, terms }).kind).toBe("denied");
    expect(decide(p, { ...event, text: "choose 1" }).kind).toBe("denied");
  }
});
