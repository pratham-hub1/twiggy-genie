import { test, expect } from "vitest";
import { user } from "./helpers.js";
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
