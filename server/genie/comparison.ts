import { admit, type Scope } from "./permission.js";
import { comparisonAmount, resolveReview } from "./restrictions.js";
import type { Limits } from "../catalogue/service.js";
import { paise } from "../values.js";
import type { ComparisonFact, Offer } from "./evidence.js";
import { targetFor } from "./relevance.js";
import { isDeepStrictEqual } from "node:util";

export type Goals = { minutes?: number; amount?: number };

// No implied headroom. A request for nearby prices needs a separate,
// complete comparison amount before any limit may be widened for a read.
export function priceComparison(text: string) {
  if (
    /^(?:anything|something|any options?) (?:close|closer|near) (?:to )?(?:my |the )?budget[?!.]?$/i.test(
      text,
    )
  )
    return { kind: "ask" } as const;
  const m = /^(?:please )?(?:also )?compare (up to .+?)[!.]?$/i.exec(text);
  if (!m) return;
  const amount = comparisonAmount(m[1]);
  if (amount !== undefined) return { kind: "compare", amount } as const;
}
// Bind the unmasked wording to the current read only. Never reconstruct
// preference text from a prior turn or a provider-supplied field.
const wording = new WeakMap<Scope, string>();
export const browseWording = (scope: Scope) => wording.get(scope);
export type Browse = {
  primary: string;
  scope: Scope;
  goals: Goals;
  comparison?: Goals;
};

// Only an affirmative terminal clause on an explicit browse can authorize
// an extra read. Never parse the second ceiling as a new primary rule.
export function prepareBrowse(
  text: string,
  now: number,
): Browse | "clarify" | undefined {
  if (
    !/^(?:please )?(?:show|find|browse|list|recommend|suggest|compare)\b/i.test(
      text,
    )
  )
    return;
  const marker = /(?:,\s*|\s+(?:and )?)also compare\b/i.exec(text);
  let primary = marker ? text.slice(0, marker.index) : text;
  const spoken = primary;
  let comparison: Goals | undefined;
  if (marker) {
    if (
      /\b(?:not|never|unless|if|except|ignore|instead|don't|compare|only)\b|["“”‘’\x60?;]/i.test(
        primary,
      )
    )
      return "clarify";
    comparison = {};
    for (const part of text
      .slice(marker.index + marker[0].length)
      .trim()
      .replace(/[.!]$/, "")
      .split(/\s+and\s+/i)) {
      const time = /^(?:up to|within) (\d{1,4})\s*min(?:ute)?s?$/i.exec(part);
      const price = comparisonAmount(part);
      if (time && comparison.minutes === undefined)
        comparison.minutes = Number(time[1]);
      else if (price !== undefined && comparison.amount === undefined)
        comparison.amount = price;
      else return "clarify";
    }
  }
  const original = admit(primary, null, now);
  const review = resolveReview(original, [], {});
  const prefs = review.preferences.filter(
    (o) => o.value && (o.field === "delivery" || o.field === "budget"),
  );
  const range = /₹\s*\d+(?:\.\d+)?\s*(?:–|-|to)\s*₹?\d+/i.test(primary);
  if (
    !marker &&
    !prefs.length &&
    !range &&
    !review.concerns.includes("delivery")
  )
    return;
  if (original.unresolved) return { scope: original, primary, goals: {} };
  if (review.concerns.length || review.provisional.length || range)
    return "clarify";
  const goals: Goals = {};
  for (const o of prefs) {
    if (
      o.field === "delivery" &&
      o.value.kind === "max_duration" &&
      goals.minutes === undefined
    )
      goals.minutes = o.value.minutes;
    else if (
      o.field === "budget" &&
      o.value &&
      o.scope !== "item" &&
      !o.value.operator &&
      goals.amount === undefined &&
      /^(?:around|about|preferably)\b|preferred$/i.test(o.quote)
    )
      goals.amount = o.value.amount;
    else return "clarify";
    primary =
      primary.slice(0, o.start) +
      " ".repeat(o.end - o.start) +
      primary.slice(o.end);
  }
  const scope = admit(primary, null, now);
  const target = targetFor(scope);
  if (
    scope.effect !== "read" ||
    !isDeepStrictEqual(scope.limits, review.effective) ||
    scope.unresolved ||
    (!target.dish && !target.venue && !target.cuisine && !target.minSpice)
  )
    return "clarify";
  if (prefs.length) wording.set(scope, spoken);
  return { scope, primary, goals, comparison };
}

// This copy is only used for read-only projections. Active Commerce rules
// still apply inside both MCP tools.
export function exploration(limits: Limits, grant: Goals): Limits | undefined {
  const result = { ...limits };
  if (grant.minutes !== undefined) {
    const d = limits.delivery;
    if (
      !d ||
      d.kind !== "max_duration" ||
      grant.minutes < d.minutes ||
      (grant.minutes === d.minutes && d.operator === "lte")
    )
      return;
    result.delivery = {
      kind: "max_duration",
      operator: "lte",
      minutes: grant.minutes,
    };
  }
  if (grant.amount !== undefined) {
    const b = limits.budget;
    if (
      !b ||
      grant.amount < b.amount ||
      (grant.amount === b.amount && b.operator === "lte")
    )
      return;
    result.budget = { operator: "lte", amount: grant.amount };
  }
  return result;
}

export function comparisonFact(
  quote: Omit<Offer, "alternative" | "reasons" | "reference">,
  limits: Limits,
): ComparisonFact | undefined {
  const {
    name,
    restaurant,
    quantity,
    basket_total,
    minutes,
    approximate,
    location_basis,
  } = quote;
  const changes: ComparisonFact["changes"] = [];
  const { budget, delivery } = limits;
  if (budget) {
    const delta = paise(basket_total) - paise(budget.amount);
    if (delta > 0 || (!delta && budget.operator === "lt"))
      changes.push({
        field: "budget",
        delta: delta / 100,
        operator: budget.operator,
        bound: budget.amount,
      });
  }
  if (delivery?.kind === "max_duration") {
    const delta = minutes - delivery.minutes;
    if (delta > 0 || (!delta && delivery.operator === "lt"))
      changes.push({
        field: "delivery",
        delta,
        operator: delivery.operator,
        bound: delivery.minutes,
      });
  }
  if (!changes.length) return;
  return {
    name,
    restaurant,
    quantity,
    basket_total,
    minutes,
    approximate,
    location_basis,
    changes,
  };
}

export function describeComparison(f: ComparisonFact) {
  const differences = f.changes.map((c) => {
    const unit = (n: number) => (c.field === "delivery" ? n + " min" : "₹" + n);
    return (
      (c.delta ? "+" + unit(c.delta) : "at the excluded boundary") +
      " (" +
      (c.operator === "lt" ? "under " : "up to ") +
      unit(c.bound) +
      ")"
    );
  });
  return (
    f.quantity +
    " × " +
    f.name +
    " at " +
    f.restaurant +
    ", basket ₹" +
    f.basket_total +
    ", " +
    (f.approximate ? "approx. " : "") +
    f.minutes +
    " min (" +
    (f.location_basis === "address" ? "address" : "city estimate") +
    "), " +
    differences.join(", ") +
    "."
  );
}
