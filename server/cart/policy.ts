import { sql } from "drizzle-orm";
import { catalogue, safety } from "../catalogue/service.js";
import { estimateEta, passesDelivery, compare } from "../catalogue/eta.js";
import { type Profile, fail, paise, Problem } from "../values.js";
import { effectiveLimits, held, reviewUrl, type Draft } from "./draft.js";
import type { Tx } from "../db/client.js";
export async function loadKitchen(tx: Tx, d: Draft, target?: string) {
  const ids = [...d.lines.map((l) => l.dish_id), ...(target ? [target] : [])];
  const rows = await tx.execute<{ restaurant_id: string }>(
    sql`select distinct restaurant_id from dishes where id=any(${sql.param(ids)}::text[])`,
  );
  const { rs, ds } = await catalogue(
    tx,
    rows.rows.map((r) => r.restaurant_id),
  );
  return {
    rs,
    dish: (id: string) => ds.find((d) => d.id === id) ?? fail("DISH_NOT_FOUND"),
  };
}
export function evaluateCart(
  d: Draft,
  p: Profile,
  k: Awaited<ReturnType<typeof loadKitchen>>,
  now: number,
) {
  const issues: Problem[] = [];
  const limits = effectiveLimits(d);
  const safety_review_url = reviewUrl(d);
  if (held(d))
    issues.push(new Problem("SAFETY_REVIEW_REQUIRED", { safety_review_url }));
  const add = (code: string, details?: Record<string, unknown>) =>
    issues.push(new Problem(code, details));
  const dishes = d.lines.map((l) => k.dish(l.dish_id));
  const r = k.rs.find((r) => r.id === dishes[0]?.restaurant_id);
  if (!d.lines.length) add("CART_EMPTY");
  if (r && !r.is_open) add("RESTAURANT_CLOSED");
  if (r && r.city !== p.city) add("LOCATION_MISMATCH");
  let sum = 0;
  const items = d.lines.map((l, i) => {
    const dish = dishes[i];
    if (dish.restaurant_id !== r?.id)
      fail("RESTAURANT_SWITCH_REQUIRED", {
        current_restaurant_id: r?.id,
        requested_restaurant_id: dish.restaurant_id,
      });
    if (l.quantity < 1 || l.quantity > 100 || !Number.isInteger(l.quantity))
      fail("INVALID_ARGUMENT", { field: "quantity" });
    for (const code of safety(p, [limits], dish))
      add(code, {
        dish_id: dish.id,
        ...(safety_review_url &&
          code === "ALLERGEN_CONFLICT" && { safety_review_url }),
      });
    const cost = paise(dish.price) * l.quantity;
    sum += cost;
    if (!Number.isSafeInteger(sum)) fail("INVALID_ARGUMENT");
    return {
      ...l,
      name: dish.name,
      unit_price: dish.price,
      line_total: cost / 100,
    };
  });
  const total = sum / 100;
  const { budget, delivery } = d.limits;
  if (budget && !compare(sum, paise(budget.amount), budget.operator))
    add("BUDGET_EXCEEDED", { total, budget });
  const eta = r
    ? estimateEta(
        r,
        p,
        dishes.map((d) => d.prep_minutes),
        now,
      )
    : null;
  if (r && !eta) add("LOCATION_UNAVAILABLE");
  if (eta && !passesDelivery(eta, delivery))
    add("ETA_EXCEEDED", { eta, delivery });
  const cart = {
    cart_id: d.id,
    revision: d.revision,
    restaurant_id: r?.id ?? null,
    items,
    currency: "INR" as const,
    total,
    eta,
    constraints: limits,
    ...(safety_review_url && { safety_review_url }),
    checkout_eligible: !issues.length,
    blockers: [...new Set(issues.map((i) => i.code))],
  };
  return {
    cart,
    requireEligible() {
      if (issues.length) throw issues[0];
      return cart;
    },
  };
}
export type Cart = ReturnType<typeof evaluateCart>["cart"];
