import { expect, test } from "vitest";
import { admit } from "../server/genie/permission.js";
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
