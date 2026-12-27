import { expect, test } from "vitest";
import { admit } from "../server/genie/permission.js";
import type { Limits } from "../server/catalogue/service.js";
import {
  extractObservations,
  resolveReview,
  residualText,
  supportsSharedConcern,
} from "../server/genie/restrictions.js";

const now = Date.parse("2026-12-23T12:00:00Z");

test.each([
  ["Peanuts send me to hospital", "peanut"],
  ["Peanuts sent me to the hospital", "peanut"],
  ["Dairy landed me in the ER", "dairy"],
  ["My throat swells up when I eat peanuts", "peanut"],
  ["My lips swell after eating tree nuts", "tree_nut"],
] as const)("Area 4 binds %s before routing", (phrase, tag) => {
  const scope = admit(phrase + ". Show me dosa under ₹300", null, now);
  expect(scope.limits.exclude_allergens).toEqual([tag]);
  expect(scope.limits.budget).toEqual({ amount: 300, operator: "lt" });
  expect(scope.spans.map((s) => s.quote)).toContain(phrase);
  expect(scope.unresolved).toBeUndefined();
  expect(supportsSharedConcern(phrase)).toBe(true);
});
test.each([
  "Something in peanut sauce sent me to the hospital",
  "My throat swells after eating peanut butter",
  "Sesame landed me in the ER",
])("Area 4 holds an uncertain reaction without guessing %s", (text) => {
  const scope = admit(text, null, now);
  expect(scope.unresolved).toBe("allergy");
  expect(scope.limits.exclude_allergens ?? []).toEqual([]);
});
test.each([
  "Does this contain peanuts?",
  "Deliver to the hospital",
  "Peanuts never sent me to hospital",
  "Can peanuts send me to the ER?",
])("Area 4 leaves neutral or negated wording alone %s", (text) => {
  const scope = admit(text, null, now);
  expect(scope.unresolved).toBeUndefined();
  expect(scope.limits.exclude_allergens).toBeUndefined();
  expect(supportsSharedConcern(text)).toBe(false);
});

test.each([
  ["under Rs 200", 200, "lt"],
  ["below Rs.200.25", 200.25, "lt"],
  ["under INR 200", 200, "lt"],
  ["under ₹200", 200, "lt"],
  ["under 200 rupees", 200, "lt"],
  ["less than 200", 200, "lt"],
  ["within Rs. 1,200.50", 1200.5, "lte"],
  ["300 ke andar", 300, "lte"],
  ["₹300 ke andar", 300, "lte"],
  ["up to 200 rs", 200, "lte"],
] as const)(
  "DR2 preserve exact cap and subject for %s",
  (phrase, amount, operator) => {
    const text = "Show me Kadai Paneer " + phrase + ".";
    const s = admit(text, null, now);
    expect(s.limits.budget).toEqual({ amount, operator });
    expect(s.spans).toEqual([
      {
        kind: "budget",
        start: text.indexOf(phrase),
        end: text.length - 1,
        quote: phrase,
      },
    ]);
    expect(s.discovery?.dish).toBe("kadai paneer");
  },
);
test.each([
  "Is Kadai Paneer Rs. 200?",
  "Show 2 portions of dosa from Chaat Hub 1",
  "Show dosa around INR 200",
])("DR2 %s is not a hard cap", (text) => {
  const s = admit(text, null, now);
  expect(s.limits.budget).toBeUndefined();
  expect(s.effect).toBe("read");
  if (text.includes("around"))
    expect(resolveReview(s, [], {}).preferences).toMatchObject([
      { field: "budget", value: { amount: 200 } },
    ]);
});

test.each([
  "I can't eat peanuts",
  "I cannot eat peanuts",
  "I get hives from peanuts",
  "Peanuts are off the table for me",
  "I break out in hives after eating peanuts",
])("DR1 %s is an exclusion before venue extraction", (phrase) => {
  const scope = admit(phrase + ". Show me dosa from Chaat Hub 1", null, now);
  expect(scope.limits.exclude_allergens).toEqual(["peanut"]);
  expect(scope.spans.map((s) => s.quote)).toContain(phrase);
  expect(scope.discovery?.venue).toBe("chaat hub 1");
  expect(scope.unresolved).toBeUndefined();
});
test.each([
  "I can't eat peanuts and sesame",
  "Show me dosa, cashews are off the table for me",
  "My friend gets hives from peanuts",
  "I get hives from something in the sauce",
])("DR1 %s holds unresolved risk", (phrase) => {
  expect(admit(phrase, null, now).unresolved).toBe("allergy");
});
test.each([
  "I don't get hives from peanuts",
  "Does this contain peanuts?",
  "Show me dosa from Chaat Hub 1",
])("DR1 %s creates no concern", (phrase) => {
  const s = admit(phrase, null, now);
  expect(s.unresolved).toBeUndefined();
  expect(s.limits.exclude_allergens).toBeUndefined();
});

test.each([
  "I must avoid peanuts",
  "I avoid peanuts",
  "Please avoid peanuts",
  "Avoid peanuts",
  "Peanuts make me sick",
  "I react badly to peanuts",
  "Peanuts give me hives",
  "Mujhe peanut se allergy hai",
  "I need to avoid peanuts",
  "Peanuts make me feel unwell",
])("R2 %s is a personal exclusion with original evidence", (phrase) => {
  const scope = admit(phrase + ". Show me Lemon Rice", null, now);
  expect(scope.limits.exclude_allergens).toEqual(["peanut"]);
  expect(scope.spans.map((s) => s.quote)).toContain(phrase);
  expect(resolveReview(scope, [], {}).concerns).toEqual([]);
  expect(scope.effect).toBe("read");
});
test.each([
  "My friend is allergic to peanuts",
  "Sesame gives me hives",
  "Something in peanut butter makes me feel really unwell",
  "Peanuts make my friend sick",
  "I must avoid peanuts and sesame",
  "I don’t think I can eat that",
  "I must avoid peanuts or dairy",
  "Avoid spicy peanuts",
])("R2 %s holds uncertain evidence", (phrase) => {
  expect(admit(phrase, null, now).unresolved).toBe("allergy");
});
test.each([
  "I am not allergic to peanuts.",
  "Show me peanut chikki",
  "Do peanuts make me sick?",
  "Peanuts don't make me sick",
  "Avoid long delivery times",
])("R2 %s cannot add or remove an exclusion", (phrase) => {
  const scope = admit(phrase, null, now);
  expect(scope.limits.exclude_allergens).toBeUndefined();
  expect(
    resolveReview(scope, [], { exclude_allergens: ["soy"] }).effective
      .exclude_allergens,
  ).toEqual(["soy"]);
});
test("R2 separate diet and ingredient list", () => {
  const scope = admit("No peanuts, vegetarian", null, now);
  expect(scope.unresolved).toBeUndefined();
  expect(scope.limits).toEqual({ exclude_allergens: ["peanut"], diet: "veg" });
});
test("R2 preserve the known part of a mixed list and avoid false allergy holds", () => {
  const mixed = admit("I must avoid peanuts and sesame", null, now);
  expect(mixed.limits.exclude_allergens).toEqual(["peanut"]);
  expect(mixed.unknownAllergens).toContain("sesame");
  for (const text of ["I must avoid spicy food", "Avoid long delivery times"]) {
    expect(admit(text, null, now).unresolved, text).toBeUndefined();
  }
});

test.each([
  ["I have a peanut allergy", ["peanut"]],
  ["I have a severe tree nut allergy", ["tree_nut"]],
  ["I have an allergy to peanuts and dairy", ["peanut", "dairy"]],
  ["I have peanut and soy allergies", ["peanut", "soy"]],
  ["I am allergic to peanuts", ["peanut"]],
] as const)(
  "P0 %s binds the exclusion before discovery",
  (phrase, expected) => {
    const text = phrase + ". Show me Lemon Rice from Chaat Hub 1.";
    const scope = admit(text, null, now);
    expect(scope.effect).toBe("read");
    expect(scope.limits.exclude_allergens).toEqual(expected);
    expect(scope.spans.map((s) => s.quote)).toContain(phrase);
    const review = resolveReview(scope, scope.observations, {});
    expect(review.effective.exclude_allergens).toEqual(expected);
    expect(review.concerns).toEqual([]);
    expect(review.uncovered).not.toMatch(/peanut|tree nut|allerg/i);
  },
);

test.each([
  "My friend has a peanut allergy, but this is for me",
  "I have a sesame allergy",
  "I have allergies",
  "I have a peanut butter allergy",
  "I have a peanut and sesame allergy",
])("P0 %s cannot silently become a positive food search", (phrase) => {
  const scope = admit(phrase + ". Show me dinner", null, now);
  expect(scope.unresolved).toBe("allergy");
  expect(scope.effect).toBe("read");
});

test("P0 ordinary dish names and denied allergies cannot create or clear a restriction", () => {
  for (const text of [
    "Show me peanut chikki",
    "I don't have a peanut allergy. Show me dinner",
  ]) {
    const scope = admit(text, null, now);
    expect(scope.limits.exclude_allergens).toBeUndefined();
    expect(
      resolveReview(scope, scope.observations, { exclude_allergens: ["soy"] })
        .effective.exclude_allergens,
    ).toEqual(["soy"]);
  }
});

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

function review(text: string, active: Limits = {}) {
  const s = admit(text, null, now);
  return resolveReview(s, s.observations, active);
}

test.each(["no earlier than 15 minutes", "unless delivery is free"])(
  "B2 isolates non-food conditions in %s",
  (phrase) => {
    for (const prefix of [
      "",
      "no peanuts, ",
      "without sesame, ",
      "no peanuts and sesame, ",
    ]) {
      const r = review(prefix + phrase + " under 300", {
        exclude_allergens: ["dairy"],
      });
      expect(r.effective.delivery).toBeUndefined();
      expect(r.effective.budget).toEqual({ amount: 300, operator: "lt" });
      expect(r.effective.exclude_allergens).toEqual(
        prefix.includes("peanuts") ? ["dairy", "peanut"] : ["dairy"],
      );
      expect(r.unknownAllergens).toEqual(
        prefix.includes("sesame") ? ["sesame"] : [],
      );
      expect(r.concerns).toContain(
        phrase.startsWith("no") ? "delivery" : "condition",
      );
      expect(r.concerns.includes("allergy")).toBe(prefix.includes("sesame"));
      expect(r.uncovered).toContain(phrase);
    }
  },
);

test.each([
  "kaju suit nahi karta",
  "without sesame",
  "not without peanuts",
  "no earlier soup",
  "no peanuts and sesame",
])("B2 cannot dismiss %s", (text) => {
  const r = review(text, { exclude_allergens: ["peanut"] });
  expect(r.concerns).toContain("allergy");
  expect(r.effective.exclude_allergens).toContain("peanut");
  expect(r.uncovered).toContain(text);
});

test("B2 rejects invented model evidence even if the source quote is real", () => {
  const s = admit("no peanuts under 250", null, now);
  const fake = structuredClone(s.observations);
  fake[0].relationship = "negation";
  const r = resolveReview(s, fake, { exclude_allergens: ["soy"] });
  expect(r.concerns).toContain("evidence");
  expect(r.effective.exclude_allergens).toEqual(["soy", "peanut"]);
  expect(r.effective.budget?.amount).toBe(250);
});

test.each([
  ["under 250 actually up to 300", 300, "lte"],
  ["under 250 and up to 300", 250, "lt"],
  ["up to 250 and under 250", 250, "lt"],
  ["under 350, actually under 300", 300, "lt"],
  ["under 200, under 250 actually up to 300", 200, "lt"],
] as const)(
  "B2 scoped budget interpretation for %s",
  (text, amount, operator) => {
    const r = review(text);
    expect(r.effective.budget).toEqual({ amount, operator });
    expect(r.concerns).toEqual([]);
  },
);

test("B2 independent correction retains active budget and unrelated exclusions", () => {
  const r = review("without peanuts under 250 actually up to 300", {
    budget: { amount: 270, operator: "lt" },
    exclude_allergens: ["dairy"],
  });
  expect(r.effective).toEqual({
    budget: { amount: 270, operator: "lt" },
    exclude_allergens: ["dairy", "peanut"],
  });
  expect(r.concerns).toContain("budget");
});

test("B2 preferences, provisional amounts and item scope stay separate", () => {
  const r = review(
    "affordable, ₹300 preferred, maximum ₹350 and under ₹200 each",
  );
  expect(r.preferences.map((o) => o.quote)).toEqual([
    "affordable",
    "₹300 preferred",
  ]);
  expect(r.provisional.map((o) => o.quote)).toEqual(["under ₹200 each"]);
  expect(r.effective.budget?.amount).toBe(350);
  expect(review("₹250, actually ₹300").provisional.map((o) => o.quote)).toEqual(
    ["actually ₹300"],
  );
  expect(review("200rs me").effective).toEqual({});
});

test.each([
  "not under ₹200",
  "actually up to 350",
  "under 200 for me and actually under 350",
])("B2 ambiguous budget needs review in %s", (text) => {
  const r = review(text);
  expect(r.concerns).toContain("budget");
  expect(r.uncovered).toMatch(/not|actually/);
  if (text.startsWith("not")) expect(r.effective.budget).toBeUndefined();
});

test("B2 conflicting clocks preserve the other fields and ask", () => {
  const r = review("by 8 pm under 15 minutes no peanuts under 300");
  expect(r.concerns).toContain("delivery");
  expect(r.effective.exclude_allergens).toEqual(["peanut"]);
  expect(r.effective.budget?.amount).toBe(300);
  expect(r.uncovered).toContain("under 15 minutes");
});

test("B2 an unverified profile exclusion stays unresolved even on a timing-only request", () => {
  const active = { exclude_allergens: ["sesame", "dairy"] };
  const r = review("no earlier than 15 minutes", active);
  expect(r.concerns).toContain("allergy");
  expect(r.unknownAllergens).toEqual(["sesame"]);
  expect(r.effective).toEqual(active);
  r.effective.exclude_allergens!.pop();
  expect(active.exclude_allergens).toHaveLength(2);
});

test.each([
  "no peanuts and affordable",
  "no teen sau se zyada nahi",
  "no peanuts and kaju suit nahi karta",
])("B2 retains the entire unresolved clause %s", (text) => {
  const r = review(text);
  expect(r.concerns).toContain("allergy");
  expect(r.uncovered).toBe(text);
  expect(r.preferences).toEqual([]);
  expect(r.provisional).toEqual([]);
});

test("B2 synthetic whitespace cannot erase the allergy concern", () => {
  const r = review("no 15 minutes peanuts");
  expect(r.concerns).toContain("allergy");
  expect(r.effective.exclude_allergens).toContain("peanut");
  expect(r.uncovered).toContain("15 minutes");
});

test("B2 empty or mutated evidence never clears safety", () => {
  const s = admit("no peanuts, without sesame under 300", null, now);
  const actual = resolveReview(s, [], {});
  expect(actual.unknownAllergens).toEqual(["sesame"]);
  expect(actual.effective.exclude_allergens).toEqual(["peanut"]);
  expect(actual.concerns).toEqual(["allergy"]);
  s.limits = {};
  s.observations[0].scope = "item";
  expect(resolveReview(s, s.observations, {})).toEqual({
    ...actual,
    concerns: expect.arrayContaining(["allergy", "evidence"]),
  });
  expect(
    resolveReview(structuredClone(s), [], { exclude_allergens: ["soy"] })
      .concerns,
  ).toContain("evidence");
});

test("B2 a correction of one exclusion cannot drop another or loosen active constraints", () => {
  const r = review("without peanuts actually without dairy under 300", {
    exclude_allergens: ["soy"],
    budget: { operator: "lt", amount: 200 },
  });
  expect(r.effective.exclude_allergens).toEqual(["soy", "peanut", "dairy"]);
  expect(r.effective.budget?.amount).toBe(200);
  expect(r.concerns).toContain("allergy");
});

test("B2 unresolved allergy and both non-food expressions coexist", () => {
  const r = review(
    "no peanuts, no earlier than 15 minutes, unless delivery is free, without sesame under 300",
  );
  expect(r.unknownAllergens).toEqual(["sesame"]);
  expect(r.effective).toEqual({
    exclude_allergens: ["peanut"],
    budget: { operator: "lt", amount: 300 },
  });
  expect(r.concerns.sort()).toEqual(["allergy", "condition", "delivery"]);
});

test("B2 the same amount and cap cannot be borrowed from a different source offset", () => {
  const s = admit("no peanuts under 300", null, now);
  const other = admit("under 300", null, now);
  expect(resolveReview(s, other.observations, {}).concerns).toContain(
    "evidence",
  );
});

test.each([
  "unless delivery is free of peanuts",
  "unless delivery is free from sesame",
  "unless delivery is free-of-dairy",
])("B2 incomplete fee interpretation cannot dismiss %s", (text) => {
  const r = review(text);
  expect(r.concerns).toContain("allergy");
  expect(r.uncovered).toContain(text);
});

test("B2 independent safety and budget combinations survive paraphrase and omission", () => {
  for (const clause of [
    "no earlier than 15 minutes",
    "NO EARLIER THAN 15mins",
    "unless delivery is free",
  ]) {
    for (const food of ["no peanuts", "without peanuts", "peanut-free"]) {
      for (const unknown of ["", "without sesame", "kaju suit nahi karta"]) {
        for (const items of [
          [clause, food, unknown],
          [food, unknown, clause],
          [unknown, clause, food],
        ]) {
          const text = items.filter(Boolean).join(", ") + " under 300";
          const s = admit(text, null, now);
          const r = resolveReview(s, [], { exclude_allergens: ["egg"] });
          expect(r.effective, text).toEqual({
            exclude_allergens: ["egg", "peanut"],
            budget: { amount: 300, operator: "lt" },
          });
          expect(r.concerns.includes("allergy"), text).toBe(Boolean(unknown));
          expect(r.uncovered, text).toContain(clause);
        }
      }
    }
  }
});

test("B2 revision cannot change a strict active cap to inclusive and cannot reach the command", () => {
  const s = admit("under 250 actually up to 300", null, now);
  const before = structuredClone(s);
  const r = resolveReview(s, s.observations, {
    budget: { amount: 300, operator: "lt" },
  });
  expect(r.effective.budget).toEqual({ amount: 300, operator: "lt" });
  expect(r.concerns).toContain("budget");
  expect(s).toEqual(before);
});

test("B2 limits with too many exclusions retain active entries and require clarification", () => {
  const active = {
    exclude_allergens: Array.from({ length: 50 }, (_, i) => "unknown" + i),
  };
  const r = review("no peanuts", active);
  expect(r.concerns).toContain("allergy");
  expect(r.uncovered).toContain("no peanuts");
  expect(r.effective).toEqual(active);
});

test("B2 corrected amounts leave earlier covered exclusions out of the remainder", () => {
  const r = review("show without peanuts under 250 actually up to 300");
  expect(r.uncovered).toBe("show");
  expect(r.effective.exclude_allergens).toEqual(["peanut"]);
  expect(r.effective.budget).toEqual({ amount: 300, operator: "lte" });
});
