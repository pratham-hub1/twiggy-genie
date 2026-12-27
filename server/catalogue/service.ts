import { active, effectiveLimits, held, reviewUrl } from "../cart/draft.js";
import { z } from "zod";
import { sql } from "drizzle-orm";
import {
  diet,
  label,
  allergens,
  money,
  paise,
  sameCuisine,
  fail,
  type Profile,
} from "../values.js";
import { db, clock, type Tx } from "../db/client.js";
import { lockProfile, type Principal } from "../identity/service.js";
import { type Restaurant, type Dish, tags, rating, spice } from "./seed.js";
import {
  estimateEta,
  passesDelivery,
  delivery,
  operator,
  compare,
} from "./eta.js";
export const budget = z.strictObject({ amount: money, operator });
export const constraints = z.strictObject({
  budget: budget.optional(),
  delivery: delivery.optional(),
  diet: diet.optional(),
  exclude_allergens: allergens.optional(),
});
export type Limits = z.output<typeof constraints>;
export const search = z.strictObject({
  city: label.optional(),
  query: label.optional(),
  cuisine: label.optional(),
  max_price: money.optional(),
  sort_by: z.literal("price").optional(),
  min_rating: rating.optional(),
  min_spice_level: spice.optional(),
  max_spice_level: spice.optional(),
  constraints: constraints.optional(),
  limit: z.int().min(1).max(20).default(10),
});
export const menu = z.strictObject({ restaurant_id: label });
export function normalize(s: string) {
  const name = s
    .trim()
    .toLowerCase()
    .replace(/[ _-]+/g, "_");
  return ["peanuts", "eggs", "tree_nuts"].includes(name)
    ? name.slice(0, -1)
    : name;
}
export function safety(p: Profile, limits: Limits[], d?: Dish) {
  const issues: string[] = [];
  const exclusions = [
    ...p.allergens,
    ...limits.flatMap((l) => l.exclude_allergens ?? []),
  ].map(normalize);
  if (exclusions.some((e) => !tags.some((t) => e === t)))
    issues.push("ALLERGEN_UNVERIFIED");
  if (d) {
    if (
      [p.diet, ...limits.map((l) => l.diet)].some((rule) =>
        rule === "jain"
          ? d.veg_type !== "veg" || !d.jain_friendly
          : rule === "veg"
            ? d.veg_type !== "veg"
            : rule === "eggetarian" && d.veg_type === "nonveg",
      )
    )
      issues.push("DIET_CONFLICT");
    if (d.allergens.some((t) => exclusions.includes(t)))
      issues.push("ALLERGEN_CONFLICT");
  }
  return issues;
}
export async function catalogue(tx: Tx, ids?: string[], city?: string) {
  const where = ids
    ? sql`where id=any(${sql.param(ids)}::text[])`
    : sql`where city=${city}`;
  const rs = await tx.execute<Restaurant>(
    sql`select * from restaurants ${where} order by id for share`,
  );
  const ds = await tx.execute<Dish>(
    sql`select *,price::float8 as price from dishes where restaurant_id=any(${sql.param(rs.rows.map((r) => r.id))}::text[]) order by id for share`,
  );
  return { rs: rs.rows, ds: ds.rows };
}
function describe({ id, lat, lng, ...rest }: Restaurant) {
  return { ...rest, restaurant_id: id };
}
function describeDish(
  { id, ...d }: Dish,
  r: Restaurant,
  p: Profile,
  limits: Limits[],
  now: number,
) {
  const eta = estimateEta(r, p, [d.prep_minutes], now);
  const blockers = safety(p, limits, { id, ...d });
  if (!r.is_open) blockers.push("RESTAURANT_CLOSED");
  if (r.city !== p.city) blockers.push("LOCATION_MISMATCH");
  if (!eta) blockers.push("LOCATION_UNAVAILABLE");
  if (
    limits.some(
      (l) =>
        l.budget &&
        !compare(paise(d.price), paise(l.budget.amount), l.budget.operator),
    )
  )
    blockers.push("BUDGET_EXCEEDED");
  if (limits.some((l) => !passesDelivery(eta, l.delivery)))
    blockers.push("ETA_EXCEEDED");
  return { ...d, dish_id: id, blockers, eta };
}
export async function getMenu(
  { owner }: Principal,
  input: z.input<typeof menu>,
) {
  const { restaurant_id } = menu.parse(input);
  return db.transaction(async (tx) => {
    const p = await lockProfile(tx, owner);
    const draft = await active(tx, owner);
    const limits: Limits[] = [effectiveLimits(draft)];
    const {
      rs: [r],
      ds,
    } = await catalogue(tx, [restaurant_id]);
    if (!r) fail("RESTAURANT_NOT_FOUND");
    const now = await clock(tx);
    return {
      restaurant: describe(r),
      dishes: ds.map((d) => {
        const item = describeDish(d, r, p, limits, now);
        if (draft && held(draft)) item.blockers.push("SAFETY_REVIEW_REQUIRED");
        return item;
      }),
    };
  });
}
export async function searchRestaurants(
  { owner }: Principal,
  input: z.input<typeof search>,
) {
  const f = search.parse(input);
  return db.transaction(async (tx) => {
    const p = await lockProfile(tx, owner);
    if (f.city && f.city.toLowerCase() !== p.city.toLowerCase())
      fail("LOCATION_MISMATCH");
    const draft = await active(tx, owner);
    if (draft && held(draft))
      fail("SAFETY_REVIEW_REQUIRED", { safety_review_url: reviewUrl(draft) });
    const limits: Limits[] = [effectiveLimits(draft), f.constraints ?? {}];
    if (safety(p, limits).length) fail("ALLERGEN_UNVERIFIED");
    const { rs, ds } = await catalogue(tx, undefined, p.city);
    const now = await clock(tx);
    const q = f.query?.toLowerCase() ?? "";
    const rank = (d: { price: number; name: string }) =>
      f.sort_by === "price"
        ? d.price
        : (q && d.name.toLowerCase() === q ? 0 : 2) +
          Number(!limits.some((l) => l.budget) && d.price > p.budget);
    const results = rs
      .filter(
        (r) =>
          r.is_open &&
          r.rating >= (f.min_rating ?? 0) &&
          (!f.cuisine || sameCuisine(r.cuisine, f.cuisine)),
      )
      .map((r) => {
        const matching_dishes = ds
          .filter(
            (d) =>
              d.restaurant_id === r.id &&
              (!q ||
                [d.name, r.name].some((s) => s.toLowerCase().includes(q))) &&
              d.price <= (f.max_price ?? Infinity) &&
              d.spice_level >= (f.min_spice_level ?? 0) &&
              d.spice_level <= (f.max_spice_level ?? 5),
          )
          .map((d) => describeDish(d, r, p, limits, now))
          .filter((d) => !d.blockers.length)
          .sort((a, b) => rank(a) - rank(b))
          .slice(0, 3);
        return { ...describe(r), matching_dishes };
      })
      .filter((r) => r.matching_dishes.length)
      .sort(
        (a, b) =>
          (f.sort_by ? 0 : Number(b.name.toLowerCase() === q) -
            Number(a.name.toLowerCase() === q)) ||
          rank(a.matching_dishes[0]) - rank(b.matching_dishes[0]),
      );
    return {
      restaurants: results.slice(0, f.limit),
      has_more: results.length > f.limit,
    };
  });
}
