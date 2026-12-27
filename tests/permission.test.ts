import { expect, test, vi } from "vitest";
import {
  admit,
  editReadiness,
  executionRoute,
} from "../server/genie/permission.js";
import { resolveReview } from "../server/genie/restrictions.js";
import type { Cart } from "../server/cart/policy.js";
import { tighten } from "../server/cart/limits.js";
import type { Limits } from "../server/catalogue/service.js";
import { relevance } from "../server/genie/relevance.js";

test("Online Genie separates choice instructions from ingredient exclusions", () => {
  vi.stubEnv("GENIE_PROVIDER", "openai-compatible");
  try {
    for (const phrase of ["No alternatives please", "No substitutions"]) {
      const scope = admit(
        "Sirf chicken biryani chahiye, 350 ke andar. " + phrase + ".",
        null,
      );
      expect(scope.unresolved).toBeUndefined();
      expect(resolveReview(scope, [], {}).concerns).toEqual([]);
      expect(scope.discovery).toMatchObject({
        dish: "chicken biryani",
        exactOnly: true,
      });
      const venue = { name: "Cafe", cuisine: "Indian", is_open: true };
      const dish = { dish_id: "D0001", name: "Butter Chicken", spice_level: 2 };
      expect(relevance(scope.discovery!, venue, dish)).toBeUndefined();
      expect(
        relevance(scope.discovery!, venue, {
          ...dish,
          name: "Chicken Biryani",
        }),
      ).toEqual({ alternative: false });
    }
    expect(admit("No preference", null).unresolved).toBeUndefined();
    const mixed = admit(
      "Show me Kadai Paneer, no alternatives, no peanuts",
      null,
    );
    expect(mixed.limits.exclude_allergens).toEqual(["peanut"]);
    expect(mixed.unresolved).toBeUndefined();
    expect(mixed.discovery).toMatchObject({
      dish: "kadai paneer",
      exactOnly: true,
    });
    expect(admit("Add Kadai Paneer, no substitutions", null).effect).toBe(
      "read",
    );
    for (const text of [
      "No sesame or peanuts",
      "No alternatives with peanuts",
      "No extra cheese",
      "No alternatives, no sesame",
      "I have a food allergy",
      "No alternatives. I must avoid sesame.",
    ])
      expect(admit(text, null).unresolved).toBe("allergy");
  } finally {
    vi.unstubAllEnvs();
  }
});

test("Online Genie keeps the named venue separate from portions and price", () => {
  vi.stubEnv("GENIE_PROVIDER", "openai-compatible");
  try {
    const browse = admit(
      "Find two portions of Idli Sambar at Chaat Hub 1 under Rs 600",
      null,
    );
    expect(browse).toMatchObject({
      effect: "read",
      units: 2,
      discovery: { dish: "idli sambar", venue: "chaat hub 1" },
      limits: { budget: { amount: 600, operator: "lt" } },
    });
    for (const text of [
      "Please get me one Mysore Masala Dosa from Chaat Hub 1 for less than 350 rupees",
      "Add Mysore Masala Dosa at Chaat Hub 1 under ₹350",
    ]) {
      const scope = admit(text, null);
      expect(scope).toMatchObject({
        effect: "add",
        target: "mysore masala dosa",
        restaurant: "chaat hub 1",
        units: 1,
        limits: { budget: { amount: 350, operator: "lt" } },
      });
      expect(executionRoute(scope, resolveReview(scope, [], {}))).toBe(
        "direct",
      );
    }
  } finally {
    vi.unstubAllEnvs();
  }
});

test("Online Genie venue matching cannot grant consent or discard qualifiers", () => {
  vi.stubEnv("GENIE_PROVIDER", "openai-compatible");
  try {
    for (const text of [
      "Show me Idli Sambar at Chaat Hub 1",
      "Don't add Idli Sambar at Chaat Hub 1",
      "Add Idli Sambar at Chaat Hub 1?",
      "Add Idli Sambar at Chaat Hub 1 if available",
      "Add Idli Sambar at Chaat Hub 1000",
      "Add special Idli Sambar at Chaat Hub 1",
      "Add Idli Sambar at Chaat Hub 1 or Chaat Hub 2",
      "Add Idli Sambar at Chaat Hub 1 for two",
      "Add one at Chaat Hub 1",
      "Order two at Chaat Hub 1",
    ]) {
      const scope = admit(text, null);
      expect(scope.effect, text).toBe("read");
      expect(
        executionRoute(scope, resolveReview(scope, [], {})),
        text,
      ).not.toBe("direct");
    }
  } finally {
    vi.unstubAllEnvs();
  }
});

test.each(["I'm", "I’m", "I am"])(
  "DR3 delegated versus browse with %s",
  (prefix) => {
    for (const command of [
      "order",
      "show me",
      "don't order",
      "order only if available",
    ]) {
      const text = `${command} something spicy under ₹300 that arrives in 30 minutes, no peanuts, ${prefix} vegetarian.`;
      const scope = admit(text, null);
      expect(scope.limits).toEqual({
        budget: { operator: "lt", amount: 300 },
        delivery: { kind: "max_duration", operator: "lte", minutes: 30 },
        exclude_allergens: ["peanut"],
        diet: "veg",
      });
      expect(scope.discovery?.minSpice).toBe(4);
      const diet = scope.spans.find((s) => s.kind === "diet")!;
      expect(text.slice(diet.start, diet.end)).toBe(prefix + " vegetarian");
      expect(executionRoute(scope, resolveReview(scope, [], {}))).toBe(
        command === "order" ? "search" : "read",
      );
      expect(scope.effect).toBe(command === "order" ? "add" : "read");
    }
  },
);

test.each([
  "under Rs 2OO",
  "under INR 200.999",
  "under Rs. 100-300",
  "under ₹2,00",
  "under 200.999",
])("DR2 ambiguous money %s cannot grant an edit", (phrase) => {
  const s = admit("add D0601 " + phrase, null);
  expect(s.effect).toBe("read");
  expect(s.unresolved).toBe("budget");
});
test("DR2 capture the basket cap independently of portions, venue and ETA", () => {
  const s = admit(
    "Show 2 portions of dosa from Chaat Hub 1 under Rs. 400 within 20 minutes",
    null,
  );
  expect(s.discovery?.venue).toBe("chaat hub 1");
  expect(s.units).toBe(2);
  expect(s.limits).toMatchObject({
    budget: { amount: 400, operator: "lt" },
    delivery: { minutes: 20, operator: "lte" },
  });
});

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

function checkEdit(
  text: string,
  cart: Cart | null = null,
  active: Limits = {},
) {
  const scope = admit(text, cart, seven);
  const review = resolveReview(scope, [], active);
  const readiness = editReadiness(scope, review);
  return { scope, review, readiness };
}
test.each([
  "add D0618",
  "please add D0618!",
  "order D0618, I cannot have dairy",
  "add 2 D0618 under ₹350 within 20 minutes",
  "order two portions of Kadai Paneer",
])("B4 direct command keeps the exact request in %s", (text) => {
  const { scope, review, readiness } = checkEdit(text);
  expect(readiness).toBe("direct");
  expect(scope.effect).toBe("add");
  expect(scope.target).toBe(text.includes("Paneer") ? "kadai paneer" : "D0618");
  expect(scope.units).toBe(/ 2 | two /.test(text) ? 2 : 1);
  if (text.includes("dairy"))
    expect(review.effective.exclude_allergens).toEqual(["dairy"]);
});
test.each([
  "show D0618, do not add",
  "do not add D0618",
  "add D0618?",
  "D0618",
  "show two options for Kadai Paneer",
  "show two portions of Kadai Paneer",
  "chicken biryani for two",
  "add D0618 without sesame",
  "add D0618 kaju suit nahi karta",
])("B4 blocks edits for %s", (text) => {
  expect(checkEdit(text).readiness).toBe("blocked");
});
test.each([
  "add D0618, lekin …",
  "add D0618 200rs me",
  "add D0618 under ₹200 each",
  "add D0618 around 15 minutes",
  "add D0618 for two diners",
  "add D0618 for two",
  "add D9999",
  "remove D0618 lekin",
  "swap paneer for D0618 lekin",
  "add D0618 and D0001",
])(
  "B4 routes incomplete commands to review even with omitted observations in %s",
  (text) => {
    expect(checkEdit(text).readiness).toBe("review");
  },
);
test("B4 option counts, portions and diners retain separate meaning", () => {
  expect(checkEdit("show two options for Kadai Paneer").scope).toMatchObject({
    effect: "read",
    optionCount: 2,
    units: 1,
  });
  expect(checkEdit("show two portions of Kadai Paneer").scope).toMatchObject({
    effect: "read",
    units: 2,
  });
  expect(checkEdit("show two Kadai Paneer").scope.ambiguousCount).toBe(2);
  expect(checkEdit("order D0618 for two diners").scope.askQuantity).toBe(true);
  expect(checkEdit("chicken biryani for two").scope).toMatchObject({
    effect: "read",
    units: 2,
  });
});

function draft(second = false): Cart {
  const items = [
    {
      line_id: "line-a",
      dish_id: "D0618",
      name: "Kadai Paneer (Regular)",
      quantity: 1,
      unit_price: 272,
      line_total: 272,
    },
  ];
  if (second)
    items.push({
      ...items[0],
      line_id: "line-b",
      dish_id: "D0620",
      name: "Paneer Butter Masala (Special)",
    });
  return {
    cart_id: "draft-a",
    revision: 3,
    restaurant_id: "R025",
    currency: "INR",
    items,
    total: items.length * 272,
    eta: null,
    checkout_eligible: false,
    blockers: [],
    constraints: {},
  };
}
test.each([
  "make it two",
  "quantity to 2",
  "remove D0618",
  "remove line-a",
  "remove the paneer",
  "swap paneer for D0620",
  "clear my cart",
  "change budget to 300",
])("B4 explicit %s can follow its own existing guard", (text) => {
  const cart = draft();
  const before = structuredClone(cart);
  expect(checkEdit(text, cart).readiness).toBe("direct");
  expect(cart).toEqual(before);
});
test.each([
  "remove p",
  "remove D0620",
  "remove paneer lekin",
  "swap paneer for D0620 lekin",
  "swap paneer for D0001",
  "swap paneer for D0618",
  "swap paneer for something milder",
  "change budget to 300 within 15 minutes",
  "set budget to 300 under 500",
  "make it two 200rs me",
])(
  "B4 %s cannot target a partial line, unexplained term or different kitchen",
  (text) => {
    expect(checkEdit(text, draft()).readiness).not.toBe("direct");
  },
);
test("B4 requires a unique line and preserves a repair on an over-cap cart", () => {
  for (const text of [
    "make it two",
    "remove paneer",
    "swap paneer for D0619",
  ]) {
    expect(checkEdit(text).readiness).toBe("review");
    expect(checkEdit(text, draft(true)).readiness).toBe("review");
  }
  const cart = draft(true);
  cart.constraints = { budget: { operator: "lt", amount: 200 } };
  expect(checkEdit("remove D0618", cart, cart.constraints).readiness).toBe(
    "direct",
  );
});
test.each([
  "add 0 D0618",
  "add 101 D0618",
  "add 2 D0618 for three",
  "add 2 portions and 3 servings of D0618",
  "add 2 options of D0618",
  "add D0618 for the office",
  "add any D0618",
  "add D0618 unless I confirm",
  "add D0618 under ₹300.999",
  "add D0618 under 300 or 400",
  "add D0618 5 mins extra",
  "add D0618 not without dairy",
  "add D0618 and clear cart",
  "order D0618 with extra cheese",
])("B4 rejects fast routing for %s", (text) => {
  expect(checkEdit(text).readiness).not.toBe("direct");
});

test.each([
  "for  two",
  "for, two",
  "for under 300 two",
  "for  the office",
  "for\ntwo",
  "veg non veg",
  "jain nonveg",
])("B4 cannot hide a count or incompatible diet in %s", (suffix) => {
  expect(checkEdit("add D0618 " + suffix).readiness).toBe("review");
});
test.each([
  "show 2 D0618",
  "add D0618 under 200 each",
  "add D0618, lekin ...",
  "add D0618 around 15 minutes",
  "add D0618 without sesame",
  "add D0618 kaju suit nahi karta",
  "add D0618, if cheap",
])(
  "B4 complete, empty and forged provider reports cannot authorize %s",
  (text) => {
    const s = admit(text, null, seven);
    for (const evidence of [
      s.observations,
      [],
      admit("under 500", null, seven).observations,
    ]) {
      expect(editReadiness(s, resolveReview(s, evidence, {}))).not.toBe(
        "direct",
      );
    }
  },
);
test("B4 direct admission is bound to the exact effect, ID, units and review", () => {
  const first = admit("add 2 D0618 under 300", null, seven);
  const second = admit("add 2 D0618 under 300", null, seven);
  const r = resolveReview(first, [], {});
  expect(editReadiness(first, r)).toBe("direct");
  expect(editReadiness(second, r)).toBe("blocked");
  expect(editReadiness(first, structuredClone(r))).toBe("blocked");
  expect(editReadiness(structuredClone(first), r)).toBe("blocked");
  for (const change of [
    { units: 3 },
    { target: "D0620" },
    { effect: "clear" },
    { limits: {} },
    { delegated: true },
  ]) {
    const s = admit("add 2 D0618 under 300", null, seven);
    Object.assign(s, change);
    expect(editReadiness(s, resolveReview(s, [], {}))).toBe("blocked");
  }
  r.effective.budget!.amount = 900;
  expect(editReadiness(first, r)).toBe("blocked");
});
test("B4 missing active constraints and erased evidence fail closed", () => {
  const cart = draft();
  cart.constraints = {
    exclude_allergens: ["peanut"],
    budget: { operator: "lt", amount: 250 },
  };
  const s = admit("add D0618", cart, seven);
  expect(editReadiness(s, resolveReview(s, [], {}))).toBe("blocked");
  const good = resolveReview(s, [], cart.constraints);
  expect(editReadiness(s, good)).toBe("direct");
  const unsafe = resolveReview(s, [], {
    ...cart.constraints,
    exclude_allergens: ["peanut", "sesame"],
  });
  unsafe.concerns.length = 0;
  unsafe.unknownAllergens.length = 0;
  expect(editReadiness(s, unsafe)).toBe("blocked");
});
test.each([
  "checkout",
  "preview order",
  "confirm order",
  "track my order",
  "cancel my order",
])("B4 %s cannot grant a cart edit", (text) => {
  expect(checkEdit(text, draft()).readiness).toBe("blocked");
});
test("B4 complete and partial revisions are distinct", () => {
  expect(
    checkEdit("change budget to 600 and delivery to 40 minutes", draft())
      .readiness,
  ).toBe("direct");
  expect(
    checkEdit("change budget to 600 without peanuts", draft()).readiness,
  ).toBe("review");
});

test("B4 distinguishes a complete dish name from a size label", () => {
  const cart = draft();
  expect(checkEdit("remove Kadai Paneer", cart).readiness).toBe("direct");
  expect(checkEdit("remove regular", cart).readiness).toBe("review");
  expect(checkEdit("remove Kadai Paneer (Regular)", cart).readiness).toBe(
    "direct",
  );
});
test("B4 all legitimate unit boundaries preserve the user's exact quantity", () => {
  for (const n of [1, 2, 10, 99, 100]) {
    const { scope, readiness } = checkEdit("add " + n + " D0618");
    expect([scope.units, scope.target, readiness]).toEqual([
      n,
      "D0618",
      "direct",
    ]);
  }
});
test("B4 resolving ambiguity on a stored scope requires fresh admission", () => {
  const s = admit("show two Kadai Paneer", null, seven);
  const r = resolveReview(s, [], {});
  expect(editReadiness(s, r)).toBe("blocked");
  s.units = 2;
  delete s.ambiguousCount;
  expect(editReadiness(s, r)).toBe("blocked");
});
test("B4 read and review cannot grant delegation through a fabricated effect", () => {
  const s = admit("add D0618 lekin", null, seven);
  expect(s.effect).toBe("read");
  expect(editReadiness(s, resolveReview(s, [], {}))).toBe("review");
  s.effect = "add";
  expect(editReadiness(s, resolveReview(s, [], {}))).toBe("blocked");
});

test("DR3 read punctuation and diners never promote an edit or change explicit counts", () => {
  expect(admit("Could I get a Masala Dosa for two?", null)).toMatchObject({
    units: 2,
    diners: 2,
    effect: "read",
  });
  expect(admit("Show me two options for Masala Dosa?", null)).toMatchObject({
    units: 1,
    optionCount: 2,
    effect: "read",
  });
  expect(
    admit("Show me two portions of Masala Dosa", null).diners,
  ).toBeUndefined();
  expect(admit("Chicken biryani for two", null).diners).toBeUndefined();
  expect(admit("Can I get it for two?", null).effect).toBe("read");
  expect(admit("Show it for two?", null).askQuantity).toBe(true);
  expect(admit("make it two", null).effect).toBe("quantity");
  expect(admit("add D0618?", null).effect).toBe("read");
  expect(admit("order two portions of dosa for three?", null).askQuantity).toBe(
    true,
  );
});
