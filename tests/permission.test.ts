import { expect, test } from "vitest";
import { admit } from "../server/genie/permission.js";
import { resolveReview } from "../server/genie/restrictions.js";
import { tighten } from "../server/cart/limits.js";
import type { Limits } from "../server/catalogue/service.js";

test("P1 preserves all 320 budget intersections", () => {
  const bounds = Array.from({ length: 4 }, (_, amount) =>
    (["lt", "lte"] as const).map((operator) => ({ amount, operator })),
  ).flat();
  const pass = (n: number, b: (typeof bounds)[number]) =>
    n < b.amount || (n === b.amount && b.operator === "lte");
  let checked = 0;
  for (const a of bounds)
    for (const b of bounds) {
      const c = tighten({ budget: a }, { budget: b }).budget!;
      for (let n = 0; n <= 4; n++) {
        expect(pass(n, c)).toBe(pass(n, a) && pass(n, b));
        checked++;
      }
    }
  expect(checked).toBe(320);
});
test("P1 checks all 4096 profile, active, request and dish combinations", () => {
  const subsets = Array.from({ length: 8 }, (_, mask) =>
    ["soy", "egg", "peanut"].filter((_, i) => mask & (1 << i)),
  );
  const tagged = (d: string[], tags: string[]) =>
    d.some((t) => tags.includes(t));
  let checked = 0;
  for (const p of subsets)
    for (const a of subsets)
      for (const b of subsets) {
        const merged = tighten(
          { exclude_allergens: a },
          { exclude_allergens: b },
        );
        for (const d of subsets) {
          expect(tagged(d, [...p, ...(merged.exclude_allergens ?? [])])).toBe(
            tagged(d, p) || tagged(d, a) || tagged(d, b),
          );
          checked++;
        }
      }
  expect(checked).toBe(4096);
});
test("unlike delivery limits require clarification and diets only narrow", () => {
  const relative: Limits = {
    delivery: { kind: "max_duration", minutes: 40, operator: "lte" },
  };
  const fixed: Limits = {
    delivery: { kind: "arrive_by", at: "2026-12-22T10:00:00Z", operator: "lt" },
  };
  expect(() => tighten(relative, fixed)).toThrow(/delivery/i);
  expect(tighten({ diet: "jain" }, { diet: "veg" })).toEqual({ diet: "jain" });
  expect(tighten({ diet: "eggetarian" }, { diet: "veg" }).diet).toBe("veg");
  expect(tighten(fixed, {})).toEqual(fixed);
});
test("exclusions and time spans are tied to actual user wording", () => {
  const text =
    "Order D0618 without dairy and peanuts under 300 within 30 minutes";
  const r = admit(text, null);
  expect(r.effect).toBe("add");
  expect(r.limits).toMatchObject({
    exclude_allergens: ["dairy", "peanut"],
    budget: { operator: "lt", amount: 300 },
    delivery: { operator: "lte", minutes: 30 },
  });
  expect(r.spans.length).toBeGreaterThanOrEqual(3);
  for (const span of r.spans)
    expect(text.slice(span.start, span.end)).toBe(span.quote);
  expect(admit("order D0618 within 250 rupees", null).limits.budget).toEqual({
    operator: "lte",
    amount: 250,
  });
  expect(admit("order D0618 without sesame", null).unresolved).toBeTruthy();
});
test("only complete positive commands grant an effect", () => {
  for (const s of [
    "D0618",
    "not order D0618",
    "order D0618 unless it's spicy",
    "order D0618 and cancel order",
    "do not remove rice",
    "‘clear my cart’",
    "order D0618, with extra cheese",
    "order D0618 or D0001",
    "please show D0618",
  ])
    expect(admit(s, null).effect, s).toBe("read");
  expect(admit("get me a light jain lunch", null).effect).toBe("add");
  expect(
    admit(
      "order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian",
      null,
    ).effect,
  ).toBe("add");
  expect(admit("chicken biryani for two", null).units).toBe(2);
});

test.each([
  "peanuts and sesame",
  "sesame and peanuts",
  "peanuts or sesame",
  "peanuts, sesame",
  "peanuts, dairy and sesame",
])("unknowns survive any position: %s", (words) => {
  const r = admit("order D0618 without " + words, null);
  expect(r.unresolved).toBe("allergy");
  expect(r.effect).toBe("read");
  expect(r.limits.exclude_allergens).toContain("peanut");
});
test("sentence punctuation is distinct from malformed money", () => {
  expect(admit("make it two under ₹300.", null)).toMatchObject({
    effect: "quantity",
    limits: { budget: { amount: 300, operator: "lt" } },
  });
  expect(admit("make it two under ₹300.999", null).effect).toBe("read");
  expect(admit("make it two under ₹300.50.", null).limits.budget?.amount).toBe(
    300.5,
  );
});

test("browse counts separate portions from result count and preserve restrictions", () => {
  for (const [text, units, options] of [
    ["show 2 portions of Kadai Paneer", 2, undefined],
    ["show me two options for Kadai Paneer", 1, 2],
    ["suggest 2 choices for three servings of Kadai Paneer", 3, 2],
    ["show 1 option for Kadai Paneer for two", 2, 1],
    ["show Kadai Paneer for two", 2, undefined],
    ["show Kadai Paneer for 2 people", 1, undefined],
  ] as const) {
    const s = admit(text + " under 600 without dairy", null);
    expect([
      s.effect,
      s.units,
      s.optionCount,
      s.limits.budget?.amount,
      s.limits.exclude_allergens,
    ]).toEqual(["read", units, options, 600, ["dairy"]]);
  }
  for (const text of [
    "show two Kadai Paneer",
    "show me 2 Kadai Paneer",
    "compare 2 Kadai Paneer",
    "suggest 2 Kadai Paneer",
  ]) {
    expect(admit(text, null).ambiguousCount).toBe(2);
  }
  expect(
    admit("show 2 portions of Kadai Paneer without sesame", null).unresolved,
  ).toBe("allergy");
  expect(
    admit("order 2 portions of Kadai Paneer under 600", null),
  ).toMatchObject({ effect: "add", units: 2, target: "kadai paneer" });
  expect(admit("order 2 Kadai Paneer", null).units).toBe(2);
  expect(admit("chicken biryani for two", null).units).toBe(2);
});

const seven = Date.parse("2026-12-23T19:00:00+05:30");
function timing(text: string, active: Limits = {}, event = seven) {
  const s = admit(text, null, event);
  return resolveReview(s, s.observations, active);
}
test.each(["around 15 minutes", "about 15 mins", "roughly 15 min"])(
  "B3 %s is a preference, with exact source and other constraints intact",
  (phrase) => {
    const text = "no peanuts under ₹200 " + phrase;
    const r = timing(text);
    expect(r.effective).toEqual({
      budget: { operator: "lt", amount: 200 },
      exclude_allergens: ["peanut"],
    });
    expect(r.preferences).toMatchObject([
      {
        field: "delivery",
        quote: phrase,
        start: text.indexOf(phrase),
        end: text.length,
        relationship: "preference",
        value: { kind: "max_duration", minutes: 15 },
      },
    ]);
    expect(r.uncovered).toBe("");
  },
);
test.each([
  "15–20 minutes",
  "15-20 mins",
  "15 to 20 min",
  "between 15 and 20 minutes",
  "15 minutes to 20 minutes",
  "at least 15 minutes",
  "no earlier than 15 minutes",
  "no earlier than 8 pm",
])("B3 retains unsupported %s for clarification", (phrase) => {
  const r = timing(phrase + " under 250 without peanuts");
  expect(r.concerns).toEqual(["delivery"]);
  expect(r.uncovered).toContain(phrase);
  expect(r.effective).toEqual({
    budget: { operator: "lt", amount: 250 },
    exclude_allergens: ["peanut"],
  });
});
test.each([
  "15 minutes then actually 20 minutes",
  "15 minutes, actually 20 minutes",
  "15 then actually 20 minutes",
])("B3 adjacent correction %s replaces only the same turn duration", (text) => {
  const r = timing(text);
  expect(r.effective.delivery).toEqual({
    kind: "max_duration",
    operator: "lte",
    minutes: 20,
  });
  expect(r.concerns).toEqual([]);
  expect(r.uncovered).toBe("");
});
test.each(["within 15 minutes from now", "within 15 from now"])(
  "B3 %s is anchored once at 19:00 IST",
  (text) => {
    const r = timing(text);
    expect(r.effective).toEqual({
      delivery: {
        kind: "arrive_by",
        operator: "lte",
        at: "2026-12-23T13:45:00.000Z",
      },
    });
  },
);
test.each(["by 8 PM", "before 8 PM"])(
  "B3 %s respects local day, equality and midnight",
  (text) => {
    const operator = text.startsWith("by") ? "lte" : "lt";
    expect(timing(text).effective.delivery).toEqual({
      kind: "arrive_by",
      operator,
      at: "2026-12-23T14:30:00.000Z",
    });
    const late = Date.parse("2026-12-23T23:58:00+05:30");
    expect(timing(text, {}, late).effective.delivery).toMatchObject({
      operator,
      at: "2026-12-24T14:30:00.000Z",
    });
    expect(timing("by 12 am", {}, late).effective.delivery?.kind).toBe(
      "arrive_by",
    );
    expect(timing("by 12 am", {}, late).effective.delivery).toMatchObject({
      at: "2026-12-23T18:30:00.000Z",
    });
  },
);

test.each([
  "5 minutes extra is fine",
  "10 min later is okay",
  "another 5 minutes",
  "5–10 minutes late is fine",
  "20 minutes is fine too",
  "25 minutes is okay too",
  "up to 10 minutes more",
])(
  "B3 %s cannot become a duration cap or change the original limit",
  (phrase) => {
    const r = timing("no peanuts under ₹200 under 15 minutes, " + phrase);
    expect(r.effective).toEqual({
      exclude_allergens: ["peanut"],
      budget: { amount: 200, operator: "lt" },
      delivery: { kind: "max_duration", minutes: 15, operator: "lt" },
    });
    expect(r.concerns).toContain("delivery");
    expect(r.uncovered).toContain(phrase);
  },
);
test.each([
  "15 minutes actually within 20 minutes",
  "15 minutes then actually 20 minutes",
])("B3 %s cannot silently relax an established limit", (text) => {
  const active: Limits = {
    delivery: { kind: "max_duration", minutes: 15, operator: "lt" },
  };
  const r = timing(text, active);
  expect(r.effective).toEqual(active);
  expect(r.concerns).toContain("delivery");
});
test("B3 concurrent duration and deadline remain distinct in either order", () => {
  for (const text of [
    "by 8 pm within 15 minutes",
    "within 15 minutes by 8 pm",
  ]) {
    const r = timing(text + " without sesame under ₹200");
    expect(r.concerns).toEqual(expect.arrayContaining(["delivery", "allergy"]));
    expect(r.unknownAllergens).toEqual(["sesame"]);
    expect(r.uncovered).toContain(
      text.startsWith("by") ? "within 15 minutes" : "by 8 pm",
    );
    expect(r.effective.budget?.amount).toBe(200);
  }
});
test("B3 a soft preference and simultaneous maximum both survive", () => {
  const r = timing("around 15 minutes, within 20 minutes");
  expect(r.preferences).toMatchObject([{ value: { minutes: 15 } }]);
  expect(r.effective.delivery).toEqual({
    kind: "max_duration",
    minutes: 20,
    operator: "lte",
  });
  expect(timing("around 15 minutes from now").preferences).toMatchObject([
    { value: { kind: "arrive_by", at: "2026-12-23T13:45:00.000Z" } },
  ]);
});
test.each([
  "under 15 minutes, actually 20",
  "15 minutes, actually 20 rupees",
  "under 15 minutes actually by 8 pm",
])("B3 unresolved correction %s cannot overwrite a duration", (text) => {
  const r = timing(text);
  expect(r.concerns.length).toBeGreaterThan(0);
  expect(r.effective.delivery).toMatchObject({ minutes: 15 });
  expect(r.uncovered).toContain("actually");
});
test.each(["delivery in 15–20", "ETA 15–20", "ETA 15 then actually 20"])(
  "B3 unitless ETA cues stay open without inventing money in %s",
  (text) => {
    const r = timing(text);
    expect(r.concerns).toContain("delivery");
    expect(r.effective).toEqual({});
    expect(r.uncovered).toBe(text);
  },
);

test.each([
  "budget 15 then actually 20 minutes",
  "under ₹15 then actually 20 minutes",
  "₹ 15 then actually 20 minutes",
  "₹15 to 20 minutes",
])("B3 never consumes separate currency in %s", (text) => {
  const r = timing(text);
  expect(r.concerns).toContain("delivery");
  expect(r.effective.delivery).toBeUndefined();
  if (text.startsWith("₹"))
    expect(r.provisional).toMatchObject([{ value: { amount: 15 } }]);
  else expect(r.effective.budget?.amount).toBe(15);
});
test.each([
  "under 15 minutes or 20 minutes",
  "under 15 minutes, actually around 20 minutes",
  "under 15 minutes, actually within 20 from now",
])("B3 uncertain broadening stays uncovered in %s", (text) => {
  const r = timing(text);
  expect(r.effective.delivery).toMatchObject({ minutes: 15, operator: "lt" });
  expect(r.concerns).toContain("delivery");
  expect(r.uncovered).toContain("20");
});
test.each([
  "around 15 minutes",
  "15–20 minutes",
  "no earlier than 8 pm",
  "within 15 from now",
])(
  "B3 %s cannot remove unresolved allergy, active exclusions or budget",
  (phrase) => {
    const r = timing("without sesame and peanuts, under ₹200 " + phrase, {
      exclude_allergens: ["dairy"],
    });
    expect(r.effective.budget).toEqual({ amount: 200, operator: "lt" });
    expect(r.effective.exclude_allergens).toEqual(["dairy", "peanut"]);
    expect(r.unknownAllergens).toEqual(["sesame"]);
    expect(r.concerns).toContain("allergy");
  },
);
test("B3 strict anchored correction keeps a tighter active deadline", () => {
  const active: Limits = {
    delivery: {
      kind: "arrive_by",
      at: "2026-12-23T13:45:00.000Z",
      operator: "lt",
    },
  };
  const r = timing("before 7:10 pm actually by 7:15 pm", active);
  expect(r.effective).toEqual(active);
  expect(r.concerns).toContain("delivery");
});

test.each([
  "5 minutes flexibility",
  "±5 minutes",
  "give or take 10 minutes",
  "5 minute buffer",
  "plus 5 minutes",
  "5 minutes grace",
  "5 mins upar niche",
  "10 min aage peeche",
])(
  "B3 preserves %s as a qualifier without creating a second limit",
  (phrase) => {
    for (const prefix of ["around", "under"]) {
      const r = timing(prefix + " 15 minutes " + phrase);
      expect(r.concerns).toContain("delivery");
      expect(r.uncovered).toContain(phrase);
      if (prefix === "under")
        expect(r.effective.delivery).toEqual({
          kind: "max_duration",
          operator: "lt",
          minutes: 15,
        });
      else {
        expect(r.preferences[0]?.value).toMatchObject({ minutes: 15 });
        expect(r.effective.delivery).toBeUndefined();
      }
    }
  },
);
test("B3 negated shorthand deadline stays open", () => {
  const r = timing("not within 15 from now");
  expect(r.concerns).toContain("delivery");
  expect(r.effective).toEqual({});
  expect(r.uncovered).toBe("not within 15 from now");
});
