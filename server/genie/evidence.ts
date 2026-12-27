import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Scope } from "./permission.js";
import type { Limits, search } from "../catalogue/service.js";
import type { z } from "zod";
import { dishHypothesis, matchesDish, type Discovery } from "./relevance.js";
import { paise } from "../values.js";

export function unitCeiling(
  capPaise: number,
  retainedPaise: number,
  units: number,
  strict: boolean,
) {
  if (
    ![capPaise, retainedPaise, units].every(Number.isSafeInteger) ||
    capPaise < 0 ||
    retainedPaise < 0 ||
    units < 1 ||
    units > 100
  )
    throw new RangeError("Invalid basket amounts or quantity");
  return Math.floor((capPaise - retainedPaise - Number(strict)) / units);
}

type Line = { dish_id: string; quantity: number; unit_price: number };
// A cross-restaurant search can still lead to a switch (nothing retained).
// Once the restaurant is fixed, pass only the lines that will actually stay.
export function basketCeiling(
  budget: Limits["budget"],
  units: number,
  retained: Line[],
) {
  if (!budget) return;
  const subtotal = retained.reduce(
    (sum, line) => sum + paise(line.unit_price) * line.quantity,
    0,
  );
  return unitCeiling(
    paise(budget.amount),
    subtotal,
    units,
    budget.operator === "lt",
  );
}
export type TimedLine = Line & { minutes: number };
export function projectBasket(
  current: TimedLine[],
  candidate: TimedLine,
  edit: { replace?: string; switch?: boolean } = {},
) {
  if (edit.replace && !current.some((l) => l.dish_id === edit.replace)) return;
  const after = edit.switch
    ? []
    : current.filter((l) => l.dish_id !== edit.replace);
  const lines = new Map<string, Line>();
  let total = 0,
    minutes = 0;
  for (const { dish_id, quantity, unit_price, minutes: duration } of [
    ...after,
    candidate,
  ]) {
    const existing = lines.get(dish_id);
    if (existing && existing.unit_price !== unit_price) return;
    const merged = (existing?.quantity ?? 0) + quantity;
    if (
      !Number.isSafeInteger(quantity) ||
      quantity < 1 ||
      merged > 100 ||
      !Number.isSafeInteger(duration) ||
      duration < 0
    )
      return;
    total += paise(unit_price) * quantity;
    if (!Number.isSafeInteger(total) || total > 100000000000) return;
    minutes = Math.max(minutes, duration);
    lines.set(dish_id, { dish_id, quantity: merged, unit_price });
  }
  return {
    basket_total: total / 100,
    minutes,
    lines: [...lines.values()].sort((a, b) =>
      a.dish_id.localeCompare(b.dish_id),
    ),
  };
}

export type Binding = {
  owner: string;
  turn: string;
  version: string;
  destinationRevision?: string;
  scope: Scope;
};
type Filter = Record<string, unknown>;
// A model query alone cannot replace the admitted dish. Require both the
// whole customer subject and a matching observed dish, never description text.
export function groundedDish(
  scope: Scope,
  query: string | undefined,
  rows: { name: string; dish_id: string }[],
) {
  const core = dishHypothesis(scope);
  if (core && query === core && rows.some((d) => matchesDish(d, core)))
    return core;
}
// Both policies may refine a search for discovery. Only a request covering
// the original predicates can support a negative conclusion.
export function checksTarget(
  f: z.output<typeof search>,
  target: Discovery,
  max: number | undefined,
  delegated: boolean,
) {
  const { dish, venue, cuisine, minSpice = 0 } = target;
  return (
    !!(dish || venue || cuisine || minSpice || delegated) &&
    !f.city &&
    f.query === (dish ?? venue)?.toLowerCase() &&
    f.cuisine === cuisine &&
    !f.min_rating &&
    f.max_price === max &&
    (f.min_spice_level ?? 0) === minSpice &&
    f.max_spice_level === target.maxSpice
  );
}
type Coverage = {
  filter: Filter;
  has_more: boolean;
  restaurants: string[];
} & (
  { kind: "search"; provisional?: boolean } | { kind: "menu"; open: boolean }
);
type Fact = { dish_id: string; price: number };
export class EvidenceLedger<T extends Fact = Fact> {
  private readonly facts = new Map<
    string,
    { read: number; restaurant: string; fact: T }
  >();
  private readonly observations: Coverage[] = [];
  private readonly binding: Binding;
  constructor(private readonly current: Binding) {
    this.binding = structuredClone(current);
  }
  record(read: number, restaurant: string, fact: T) {
    const ref = randomUUID();
    this.facts.set(ref, { read, restaurant, fact: structuredClone(fact) });
    return ref;
  }
  matches(binding: Binding) {
    return isDeepStrictEqual(binding, this.binding);
  }
  invalidateCandidates() {
    // Keep the read history for diagnostics. No prior offer can be selected.
    this.facts.clear();
  }
  resolve(reference: string, binding: Binding) {
    const row = this.facts.get(reference);
    if (row && this.matches(binding)) return structuredClone(row.fact);
  }
  cover(observation: Coverage) {
    this.observations.push(structuredClone(observation));
  }
  covers(filter: Filter) {
    if (!this.matches(this.current)) return false;
    const latest = this.observations.findLast((o) =>
      isDeepStrictEqual(filter, o.filter),
    );
    if (!latest || latest.has_more !== false) return false;
    if (latest.kind === "menu")
      return (
        latest.open &&
        latest.restaurants.length === 1 &&
        filter.restaurant_id === latest.restaurants[0]
      );
    // has_more describes restaurants. Even one returned restaurant carries
    // only samples. An assumption or preference cannot certify absence.
    return (
      !latest.provisional &&
      !latest.restaurants.length &&
      !this.binding.scope.observations.some(
        (o) =>
          o.relationship !== "additional" ||
          (o.field === "budget" && o.scope !== "basket"),
      )
    );
  }
  summary() {
    return structuredClone(this.observations);
  }
}

// No references, dish IDs, cart lines or selectable option state.
export type ComparisonFact = Pick<
  Offer,
  | "name"
  | "restaurant"
  | "quantity"
  | "basket_total"
  | "minutes"
  | "approximate"
  | "location_basis"
> & {
  changes: {
    field: "delivery" | "budget";
    operator: "lt" | "lte";
    bound: number;
    delta: number;
  }[];
};

export type Offer = {
  restaurant_id: string;
  restaurant: string;
  dish_id: string;
  name: string;
  quantity: number;
  price: number;
  total: number;
  basket_total: number;
  minutes: number;
  dish_minutes: number;
  approximate: boolean;
  location_basis: "city_reference" | "address";
  lines: Line[];
  spice_level: number;
  reasons: string[];
  alternative: boolean;
  reference: string;
};
