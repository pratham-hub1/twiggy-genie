import { expect, test } from "vitest";
import { admit } from "../server/genie/permission.js";
import {
  extractObservations,
  residualText,
} from "../server/genie/restrictions.js";

const now = Date.parse("2026-12-23T12:00:00Z");

test("B1 keeps a provisional rupee phrase separate from a strict delivery rule", () => {
  const request = admit("200rs me under 15 mins kch dikhao", null, now);
  expect(request).toMatchObject({
    effect: "read",
    observations: [
      {
        turn: "current",
        start: 0,
        end: 8,
        quote: "200rs me",
        field: "budget",
        value: { amount: 200, operator: "lte" },
        scope: "unknown",
        relationship: "provisional",
      },
      {
        turn: "current",
        start: 9,
        end: 22,
        quote: "under 15 mins",
        field: "delivery",
        value: { kind: "max_duration", minutes: 15, operator: "lt" },
        scope: "basket",
        relationship: "additional",
      },
    ],
  });
  expect(request.limits).toEqual({
    delivery: { kind: "max_duration", minutes: 15, operator: "lt" },
  });
  expect(
    residualText("200rs me under 15 mins kch dikhao", request.observations),
  ).toBe("kch dikhao");
});

test.each([
  [
    "teen sau se zyada nahi",
    [
      [
        "teen sau se zyada nahi",
        { amount: 300, operator: "lte" },
        "provisional",
      ],
    ],
  ],
  ["affordable", [["affordable", null, "preference"]]],
  [
    "₹300 preferred, maximum ₹350",
    [
      ["₹300 preferred", { amount: 300 }, "preference"],
      ["maximum ₹350", { amount: 350, operator: "lte" }, "additional"],
    ],
  ],
  [
    "₹250, actually ₹300",
    [
      ["₹250", { amount: 250 }, "provisional"],
      ["actually ₹300", { amount: 300 }, "correction"],
    ],
  ],
  [
    "under 300 actually up to 350",
    [
      ["under 300", { amount: 300, operator: "lt" }, "additional"],
      ["actually up to 350", { amount: 350, operator: "lte" }, "correction"],
    ],
  ],
  [
    "not under ₹200",
    [["not under ₹200", { amount: 200, operator: "lt" }, "negation"]],
  ],
] as const)("B1 retains each original budget phrase in %s", (text, phrases) => {
  const request = admit(text, null, now);
  expect(request.observations).toEqual(extractObservations(text, now));
  expect(residualText(text, request.observations)).toBe(
    text.includes(",") ? "," : "",
  );
  expect(request).toMatchObject({
    observations: phrases.map(([quote, value, relationship]) => ({
      turn: "current",
      start: text.indexOf(quote),
      end: text.indexOf(quote) + quote.length,
      quote,
      field: "budget",
      value,
      relationship,
    })),
  });
});

test.each([
  "",
  "add D0618 lekin",
  "D0200",
  "₹300.999",
  "₹3,00",
  "under ₹1,23.40",
  "₹1000000001",
  "teen sau pachaas",
  "2 portions for 3 people",
])("B1 unsupported or non-price wording remains visible: %s", (text) => {
  const observations = extractObservations(text, now);
  expect(observations).toEqual([]);
  expect(residualText(text, observations)).toBe(text);
});

test("B1 retains exact decimal evidence and repeated phrases at distinct offsets", () => {
  const text = "🍛 under ₹1,200.50 and under ₹1,200.50 lekin";
  const observations = extractObservations(text, now);
  expect(observations.map((o) => [o.start, o.end, o.quote, o.value])).toEqual([
    [3, 18, "under ₹1,200.50", { amount: 1200.5, operator: "lt" }],
    [23, 38, "under ₹1,200.50", { amount: 1200.5, operator: "lt" }],
  ]);
  expect(residualText(text, observations)).toBe("🍛 and lekin");
});

test("B1 separate subjects and per-item amounts do not imply a shared cap", () => {
  const text = "I have ₹250 and my friend has ₹300";
  const separate = admit(text, null, now);
  expect(separate.limits.budget).toBeUndefined();
  expect(separate.observations.map((o) => [o.scope, o.value])).toEqual([
    ["unknown", { amount: 250 }],
    ["unknown", { amount: 300 }],
  ]);
  expect(residualText(text, separate.observations)).toBe(
    "I have and my friend has",
  );
  const grouped = extractObservations("under ₹200 each and ₹350 total", now);
  expect(grouped.map((o) => [o.quote, o.scope])).toEqual([
    ["under ₹200 each", "item"],
    ["₹350 total", "basket"],
  ]);
});

test("B1 observes original timing, diet and exclusions without reinterpreting minutes as money", () => {
  const text = "veg under 15 mins without peanuts and sesame up to ₹299.99";
  const observations = extractObservations(text, now);
  expect(observations.map((o) => [o.field, o.value, o.relationship])).toEqual([
    ["diet", "veg", "additional"],
    [
      "delivery",
      { kind: "max_duration", minutes: 15, operator: "lt" },
      "additional",
    ],
    ["exclude_allergens", ["peanut"], "unresolved"],
    ["budget", { amount: 299.99, operator: "lte" }, "additional"],
  ]);
  for (const o of observations)
    expect(text.slice(o.start, o.end)).toBe(o.quote);
  expect(admit(text, null, now).unresolved).toBe("allergy");
});

test("B1 preserves each normalized value before legacy tightening and isolates evidence", () => {
  const request = admit("under 250 actually up to 300", null, now);
  expect(request.observations.map((o) => o.value)).toEqual([
    { amount: 250, operator: "lt" },
    { amount: 300, operator: "lte" },
  ]);
  const first = request.observations[0];
  if (first.field !== "budget" || !first.value) throw Error("Expected budget");
  first.value.amount = 800;
  expect(request.limits.budget).toEqual({ amount: 250, operator: "lt" });
});

test("B1 unsupported qualifiers stay visible on direct edit attempts", () => {
  for (const text of [
    "add D0618 200rs me",
    "add D0618 teen sau se zyada nahi",
    "add D0618 affordable",
    "add D0618 ₹250, actually ₹300",
  ]) {
    const r = admit(text, null, now);
    expect(r.effect).toBe("read");
    expect(r.limits.budget).toBeUndefined();
    expect(r.spans).toEqual([]);
  }
});

test("B1 anchored time and unresolved allergens retain their own source evidence", () => {
  const text = "within 15 minutes from now, without sesame and peanuts";
  const request = admit(text, null, now);
  expect(request.observations).toMatchObject([
    {
      quote: "within 15 minutes from now",
      field: "delivery",
      value: {
        kind: "arrive_by",
        at: "2026-12-23T12:15:00.000Z",
        operator: "lte",
      },
    },
    {
      quote: "without sesame and peanuts",
      field: "exclude_allergens",
      relationship: "unresolved",
      value: ["peanut"],
    },
  ]);
  expect(request.unknownAllergens).toEqual(["sesame"]);
  expect(request.effect).toBe("read");
});

test.each([
  ["around ₹199.90", 199.9, "preference"],
  ["DO SAU SE JYADA NAHI", 200, "provisional"],
  ["450.25 rupees tak", 450.25, "provisional"],
])("B1 %s does not mint a verified limit", (text, amount, relationship) => {
  const s = admit(text, null, now);
  expect(s.observations).toMatchObject([
    { quote: text, field: "budget", value: { amount }, relationship },
  ]);
  expect(s.limits).toEqual({});
});

test("B1 preserves an unsupported qualifier between otherwise recognizable fragments", () => {
  const text = "under 15 minutes and 300rs me, unless delivery is free";
  const observations = extractObservations(text, now);
  expect(observations.slice(0, 2).map((o) => o.quote)).toEqual([
    "under 15 minutes",
    "300rs me",
  ]);
  expect(residualText(text, observations)).toBe(
    "and , unless delivery is free",
  );
});

test("B1 a negated unknown exclusion remains unresolved and reviewable", () => {
  const text = "not without sesame";
  const request = admit(text, null, now);
  expect(request.observations).toMatchObject([
    { quote: text, field: "exclude_allergens", relationship: "unresolved" },
  ]);
  expect(residualText(text, request.observations)).toBe(text);
  expect(request.unresolved).toBe("allergy");
});

test.each(["no peanuts and affordable", "no teen sau se zyada nahi"])(
  "B1 overlapping budget evidence cannot hide unresolved wording in %s",
  (text) => {
    const request = admit(text, null, now);
    expect(request.observations.map((o) => o.field)).toEqual([
      "exclude_allergens",
      "budget",
    ]);
    expect(request.unresolved).toBe("allergy");
    expect(residualText(text, request.observations)).toBe(text);
  },
);
