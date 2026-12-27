import { test, expect } from "vitest";
import { user } from "./helpers.js";
import { admit } from "../server/genie/permission.js";
import { resolveReview } from "../server/genie/restrictions.js";
import { pool } from "../server/db/client.js";
import { seed, source } from "../server/catalogue/seed.js";
import {
  estimateEta,
  passesDelivery,
  references,
} from "../server/catalogue/eta.js";
import { searchRestaurants, getMenu } from "../server/catalogue/service.js";
test("validated idempotent import retains joins and spice zero", async () => {
  await seed();
  await seed();
  const bad = source();
  bad.dishes[0].restaurant_id = "R999";
  bad.restaurants[0].name = "broken";
  await expect(seed(bad)).rejects.toThrow();
  expect(
    (await pool.query("select count(*)::int as n from restaurants")).rows[0].n,
  ).toBe(120);
  expect(
    (
      await pool.query(
        "select count(*)::int as n,count(*) filter(where spice_level=0)::int as zero from dishes join restaurants on restaurant_id=restaurants.id",
      )
    ).rows[0],
  ).toEqual({ n: 3000, zero: 430 });
  const p = await user();
  const menu = await getMenu(p, { restaurant_id: "R001" });
  expect(menu.restaurant.name).toBe("Chaat Hub 1");
  expect(menu.dishes[12]).toMatchObject({ dish_id: "D0013", spice_level: 0 });
  expect(
    (await getMenu(p, { restaurant_id: "R013" })).dishes[0].blockers,
  ).toContain("RESTAURANT_CLOSED");
  expect(
    (await searchRestaurants(p, { max_spice_level: 0 })).restaurants[0]
      .matching_dishes[0].spice_level,
  ).toBe(0);
});
test("conjunction uses the same dish, omits descriptions, only open city witnesses", async () => {
  const p = await user({ allergens: ["peanuts"] });
  expect(
    (
      await searchRestaurants(p, {
        query: "Chaat Hub 1",
        max_price: 228,
        constraints: { exclude_allergens: ["gluten"] },
      })
    ).restaurants.filter((r) => r.restaurant_id === "R001"),
  ).toHaveLength(0);
  const results = await searchRestaurants(p, {
    query: "Kadai Paneer",
    max_price: 299,
    min_spice_level: 4,
    constraints: { delivery: { kind: "max_duration", minutes: 30 } },
  });
  const matches = results.restaurants.find(
    (r) => r.restaurant_id === "R025",
  )!.matching_dishes;
  expect(matches.some((d) => d.dish_id === "D0601")).toBe(false);
  expect(matches.find((d) => d.dish_id === "D0618")?.eta).toMatchObject({
    minutes: 27,
    approximate: true,
  });
  expect(JSON.stringify(results)).not.toContain("description");
  expect(
    (await searchRestaurants(p, { limit: 20 })).restaurants.every(
      (r) => r.is_open && r.city === "Bengaluru",
    ),
  ).toBe(true);
});
test("maximum prep, one conservative rounding, strict and absolute cutoffs", () => {
  expect(references.Bengaluru).toEqual({ lat: 12.96801, lng: 77.5871 });
  const r = { lat: 0, lng: 0 };
  const eta = estimateEta(r, { city: "Delhi", coordinates: r }, [12, 25], 0)!;
  expect(eta).toMatchObject({ minutes: 25, approximate: false });
  expect(estimateEta(r, { city: "unknown" }, [25], 0)).toBeNull();
  expect(
    estimateEta(
      r,
      { city: "Delhi", coordinates: { ...r, lat: 0.00001 } },
      [25],
      0,
    )?.minutes,
  ).toBe(26);
  for (const operator of ["lt", "lte"] as const) {
    expect(
      passesDelivery(eta, { kind: "max_duration", operator, minutes: 25 }),
    ).toBe(operator === "lte");
    expect(
      passesDelivery(eta, {
        kind: "arrive_by",
        operator,
        at: "1970-01-01T00:25:00Z",
      }),
    ).toBe(operator === "lte");
  }
});

const eventTime = Date.parse("2026-12-23T19:00:00+05:30");
function etaAt(minutes: number, elapsed = 0) {
  const point = references.Bengaluru;
  return estimateEta(
    point,
    { city: "Bengaluru", coordinates: point },
    [minutes],
    eventTime + elapsed * 60000,
  );
}
test.each(["under 15 minutes", "within 15 minutes"])(
  "B3 %s has no automatic 5 or 10 minute grace",
  (text) => {
    const s = admit(text, null, eventTime);
    const limit = resolveReview(s, [], {}).effective.delivery;
    expect(
      [14, 15, 20, 25].map((m) => passesDelivery(etaAt(m), limit)),
    ).toEqual([true, text.startsWith("within"), false, false]);
    expect(passesDelivery(etaAt(12, 4), limit)).toBe(true);
  },
);
test("B3 anchored deadline rejects 19:16 across retries and after expiry", () => {
  const s = admit("within 15 minutes from now", null, eventTime);
  const first = resolveReview(s, [], {}).effective.delivery;
  const later = admit("show more", null, eventTime + 4 * 60000);
  const bound = resolveReview(later, [], { delivery: first }).effective
    .delivery;
  expect(bound).toEqual(first);
  expect(passesDelivery(etaAt(11, 4), bound)).toBe(true);
  expect(passesDelivery(etaAt(12, 4), bound)).toBe(false);
  expect(passesDelivery(etaAt(0, 16), bound)).toBe(false);
  expect(
    passesDelivery(etaAt(12, 4), resolveReview(s, [], {}).effective.delivery),
  ).toBe(false);
});
test("B3 fixed before and by treat equality differently", () => {
  for (const prefix of ["before", "by"]) {
    const s = admit(prefix + " 8 PM", null, eventTime);
    const limit = resolveReview(s, [], {}).effective.delivery;
    expect([59, 60, 61].map((m) => passesDelivery(etaAt(m), limit))).toEqual([
      true,
      prefix === "by",
      false,
    ]);
  }
});
test("B3 missing destination basis never establishes a time match", () => {
  const point = references.Bengaluru;
  const absent = estimateEta(point, { city: "unknown" }, [14], eventTime);
  expect(absent).toBeNull();
  expect(
    passesDelivery(absent, {
      kind: "max_duration",
      operator: "lte",
      minutes: 15,
    }),
  ).toBe(false);
  expect(
    passesDelivery(absent, {
      kind: "arrive_by",
      operator: "lte",
      at: "2026-12-23T13:45:00Z",
    }),
  ).toBe(false);
  expect(
    estimateEta(point, { city: "Bengaluru" }, [14], eventTime),
  ).toMatchObject({
    approximate: true,
    location_basis: "city_reference",
    minutes: 14,
  });
  expect(etaAt(14)).toMatchObject({
    approximate: false,
    location_basis: "address",
  });
});

test("B3 nearby estimates under a soft goal remain subject to independent hard caps", () => {
  const s = admit("around 15 minutes under ₹200", null, eventTime);
  const soft = resolveReview(s, [], {});
  expect(soft.effective.delivery).toBeUndefined();
  expect(soft.effective.budget).toEqual({ amount: 200, operator: "lt" });
  const cap = resolveReview(s, [], {
    delivery: { kind: "max_duration", operator: "lt", minutes: 15 },
  });
  const inclusive = resolveReview(s, [], {
    delivery: { kind: "max_duration", operator: "lte", minutes: 20 },
  });
  for (const minutes of [10, 14, 15, 20, 25]) {
    const eta = etaAt(minutes);
    expect(passesDelivery(eta, soft.effective.delivery)).toBe(true);
    expect(passesDelivery(eta, cap.effective.delivery)).toBe(minutes < 15);
    expect(passesDelivery(eta, inclusive.effective.delivery)).toBe(
      minutes <= 20,
    );
  }
});
test("B3 deadline at midnight remains fixed across the date boundary", () => {
  const late = Date.parse("2026-12-23T23:58:00+05:30");
  const p = references.Bengaluru;
  const s = admit("within 15 minutes from now", null, late);
  const limit = resolveReview(s, [], {}).effective.delivery;
  expect(limit).toMatchObject({ at: "2026-12-23T18:43:00.000Z" });
  expect(
    passesDelivery(
      estimateEta(p, { city: "Bengaluru" }, [12], late + 4 * 60000),
      limit,
    ),
  ).toBe(false);
});

test("DR6 literal catalogue queries keep punctuation and the city boundary", async () => {
  await seed();
  const p = await user();
  const ids = async (query: string) =>
    (await searchRestaurants(p, { query })).restaurants.flatMap((r) =>
      r.matching_dishes.map((d) => d.dish_id),
    );
  expect(await ids("masala dosa combo")).toEqual([]);
  expect(await ids("Masala Dosa (Combo)")).toEqual(["D0018", "D0020"]);
  expect(await ids("Spice Junction 13")).toEqual([]);
  expect(await ids("Dosa Express 2")).toEqual([]);
});
