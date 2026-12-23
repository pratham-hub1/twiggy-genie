import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Scope } from "./permission.js";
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
  scope: Scope;
};
type Filter = Record<string, unknown>;
type Coverage = {
  kind: "search" | "menu";
  filter: Filter;
  has_more: boolean;
  restaurants: string[];
};
type Fact = { dish_id: string; price: number };
export class EvidenceLedger<T extends Fact = Fact> {
  private readonly facts = new Map<
    string,
    { read: number; restaurant: string; fact: T }
  >();
  private readonly observations: Coverage[] = [];
  private readonly binding: Binding;
  constructor(binding: Binding) {
    this.binding = structuredClone(binding);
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
    return this.observations.some(
      (o) =>
        !o.has_more &&
        isDeepStrictEqual(filter, o.filter) &&
        (o.kind === "search"
          ? o.restaurants.length === 0
          : o.restaurants.length === 1 &&
            filter.restaurant_id === o.restaurants[0]),
    );
  }
  summary() {
    return structuredClone(this.observations);
  }
}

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
