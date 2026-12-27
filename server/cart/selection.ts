import { z } from "zod";
import { isDeepStrictEqual } from "node:util";
import { constraints, type Limits } from "../catalogue/service.js";
import { fail, label, money, sameCuisine } from "../values.js";
import { tighten, IncompatibleLimits } from "./limits.js";
import type { Cart, loadKitchen } from "./policy.js";
import type { RevisionTerms } from "../genie/consent.js";

const quantity = z.int().min(1).max(100);
export const expectedSelection = z.strictObject({
  restaurant_id: label,
  restaurant_name: label,
  dish_id: label,
  dish_name: label,
  quantity,
  unit_price: money,
  basket_total: money,
  lines: z
    .array(z.strictObject({ dish_id: label, quantity, unit_price: money }))
    .min(1)
    .max(100),
  basket_minutes: z.int().nonnegative(),
  offer_id: label,
  expires_at: z.iso.datetime({ offset: true }),
  location_basis: z.enum(["address", "city_reference"]),
  pending_constraints: constraints.optional(),
});
export type ExpectedSelection = z.output<typeof expectedSelection>;

type Answer = { event_id: string; prompt_id: string };
export type RevisionBinding = Answer & {
  request: string;
  terms: RevisionTerms;
  switch?: Answer;
};

// Trusted server evidence is deliberately separate from the additive wire guard.
export type SelectionBinding = {
  revision?: RevisionBinding;
  destinationRevision: string;
  prompt: string;
  offer?: string;
  dish_id?: string;
  restaurant_id?: string;
  name?: string;
  restaurant?: string;
  spice?: number;
  minSpice?: number;
  maxSpice?: number;
  cuisine?: string;
  minRating?: number;
  milderThan?: { dish_id: string; spice: number };
};

// Reconstruct the whole parsed command. No extra pending constraints,
// initial policy, swap, or separate limits patch may ride the answer.
export function revisionCommand(
  binding: SelectionBinding,
  operation_id: string,
) {
  const evidence = binding.revision!;
  const { cart, quote, destinationRevision } = evidence.terms;
  const cross = cart.restaurant_id !== quote.restaurant_id;
  const last = evidence.switch ?? evidence;
  if (
    cross !== !!evidence.switch ||
    binding.prompt !== last.prompt_id ||
    binding.destinationRevision !== destinationRevision ||
    binding.offer !== quote.offer_id ||
    binding.dish_id !== quote.dish_id ||
    binding.restaurant_id !== quote.restaurant_id ||
    binding.name !== quote.dish_name ||
    binding.restaurant !== quote.restaurant_name ||
    binding.milderThan
  )
    fail("INVALID_ARGUMENT");
  const common = { operation_id, expected_selection: quote };
  const item = { dish_id: quote.dish_id, quantity: quote.quantity };
  return cross
    ? {
        method: "update_cart",
        cmd: {
          ...common,
          cart_id: cart.cart_id,
          expected_revision: cart.revision,
          change: { kind: "switch_restaurant", ...item },
        },
      }
    : {
        method: "add_to_cart",
        cmd: {
          ...common,
          ...item,
          request_id: last.event_id,
          expected_cart: { cart_id: cart.cart_id, revision: cart.revision },
        },
      };
}
// Only a locked, authenticated operation can reach this path. Keep all
// unrelated restrictions, including dietary and allergen exclusions.
export function revisedLimits(
  stored: Limits,
  binding: SelectionBinding,
): Limits {
  if (!binding.revision) fail("REQUEST_ID_CONFLICT");
  const { before, changes } = binding.revision.terms;
  if (
    !isDeepStrictEqual(stored.budget, before.budget) ||
    !isDeepStrictEqual(stored.delivery, before.delivery)
  )
    fail("STALE_CART");
  const next = { ...stored };
  if (changes.budget) next.budget = changes.budget;
  if (changes.delivery) next.delivery = changes.delivery;
  return next;
}
export function guardedLimits(stored: Limits, expected?: ExpectedSelection) {
  if (!expected?.pending_constraints) return stored;
  try {
    return tighten(stored, expected.pending_constraints);
  } catch (e) {
    if (e instanceof IncompatibleLimits) fail("INVALID_ARGUMENT");
    throw e;
  }
}
type Kitchen = Awaited<ReturnType<typeof loadKitchen>>;
const canonical = (lines: ExpectedSelection["lines"]) =>
  lines
    .map(({ dish_id, quantity, unit_price }) => ({
      dish_id,
      quantity,
      unit_price,
    }))
    .sort((a, b) => a.dish_id.localeCompare(b.dish_id));
export function termsMatch(
  expected: ExpectedSelection,
  cart: Cart,
  at: number,
) {
  return (
    at < Date.parse(expected.expires_at) &&
    cart.checkout_eligible &&
    cart.restaurant_id === expected.restaurant_id &&
    cart.total === expected.basket_total &&
    cart.eta?.location_basis === expected.location_basis &&
    cart.eta.minutes <= expected.basket_minutes &&
    isDeepStrictEqual(canonical(cart.items), canonical(expected.lines))
  );
}
export function checkSelection(
  expected: ExpectedSelection | undefined,
  b: SelectionBinding | undefined,
  kitchen: Kitchen,
  cart: Cart,
  at: number,
  id: string,
  units: number,
  originalDish?: string,
) {
  if (!expected && !b) return;
  const dish = kitchen.dish(id),
    r = kitchen.rs.find((r) => r.id === dish.restaurant_id);
  if (!r) fail("QUOTE_CHANGED");
  if (
    expected &&
    (!termsMatch(expected, cart, at) ||
      expected.restaurant_name !== r.name ||
      expected.dish_id !== id ||
      expected.dish_name !== dish.name ||
      expected.quantity !== units ||
      expected.unit_price !== dish.price)
  )
    fail("QUOTE_CHANGED");
  if (!b) return;
  if (
    (b.dish_id !== undefined && b.dish_id !== dish.id) ||
    (b.name !== undefined && b.name !== dish.name) ||
    (b.restaurant_id !== undefined && b.restaurant_id !== r.id) ||
    (b.restaurant !== undefined && b.restaurant !== r.name) ||
    (b.spice !== undefined && b.spice !== dish.spice_level) ||
    dish.spice_level < (b.minSpice ?? 0) ||
    dish.spice_level > (b.maxSpice ?? 5) ||
    (b.cuisine !== undefined && !sameCuisine(b.cuisine, r.cuisine)) ||
    r.rating < (b.minRating ?? 0)
  )
    fail("QUOTE_CHANGED");
  if (b.milderThan) {
    if (originalDish !== b.milderThan.dish_id) fail("QUOTE_CHANGED");
    const original = kitchen.dish(originalDish);
    if (
      original.spice_level !== b.milderThan.spice ||
      original.spice_level <= dish.spice_level
    )
      fail("QUOTE_CHANGED");
  }
}
