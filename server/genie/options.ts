import type { Call } from "./client.js";
import type { Intent } from "./provider.js";
import { normalize, type Limits } from "../catalogue/service.js";
import { passesDelivery } from "../catalogue/eta.js";
import { paise, sameCuisine } from "../values.js";
import type { Cart } from "../cart/policy.js";
import type { tools } from "../mcp/tools.js";
import { relevance, targetFor } from "./relevance.js";
import {
  EvidenceLedger,
  projectBasket,
  basketCeiling,
  checksTarget,
  type Offer,
  type TimedLine,
  type Binding,
} from "./evidence.js";

export type Option = Offer;
type Menu = Extract<
  ReturnType<typeof tools.get_menu.output.parse>,
  { ok: true }
>["data"];
type Dish = Menu["dishes"][number];
type Restaurant = Menu["restaurant"];

function permitted(d: Dish, limits: Limits) {
  if (!d.eta || d.blockers.length || !passesDelivery(d.eta, limits.delivery))
    return false;
  if (limits.diet === "jain" && !d.jain_friendly) return false;
  if ((limits.diet === "veg" || limits.diet === "jain") && d.veg_type !== "veg")
    return false;
  if (limits.diet === "eggetarian" && d.veg_type === "nonveg") return false;
  return !limits.exclude_allergens?.some((tag) =>
    d.allergens.some((a) => normalize(a) === normalize(tag)),
  );
}

export function projectOffer(
  r: Restaurant,
  dish: Dish,
  quantity: number,
  limits: Limits,
  cart: Cart | null,
  menu?: Menu,
  replace?: string,
) {
  if (
    !r.is_open ||
    !dish.eta ||
    dish.restaurant_id !== r.restaurant_id ||
    !permitted(dish, limits)
  )
    return;
  const keep = cart?.restaurant_id === r.restaurant_id;
  if (replace && (!keep || !cart.items.some((l) => l.dish_id === replace)))
    return;
  const current: TimedLine[] = [];
  if (keep) {
    if (
      !menu ||
      menu.restaurant.restaurant_id !== r.restaurant_id ||
      !menu.restaurant.is_open
    )
      return;
    for (const line of cart.items) {
      if (line.dish_id === replace) continue;
      const d = menu.dishes.find((x) => x.dish_id === line.dish_id);
      if (
        !d?.eta ||
        d.restaurant_id !== r.restaurant_id ||
        d.eta.location_basis !== dish.eta.location_basis ||
        !permitted(d, limits)
      )
        return;
      current.push({
        dish_id: d.dish_id,
        minutes: d.eta.minutes,
        unit_price: d.price,
        quantity: line.quantity,
      });
    }
  }
  const ceiling = basketCeiling(limits.budget, quantity, current);
  if (ceiling !== undefined && paise(dish.price) > ceiling) return;
  const result = projectBasket(current, {
    dish_id: dish.dish_id,
    quantity,
    unit_price: dish.price,
    minutes: dish.eta.minutes,
  });
  if (!result) return;
  return {
    ...result,
    restaurant_id: r.restaurant_id,
    restaurant: r.name,
    dish_id: dish.dish_id,
    name: dish.name,
    price: dish.price,
    quantity,
    total: (paise(dish.price) * quantity) / 100,
    spice_level: dish.spice_level,
    approximate: dish.eta.approximate,
    location_basis: dish.eta.location_basis,
    dish_minutes: dish.eta.minutes,
  };
}

export async function find(
  call: Call,
  plan: Intent,
  limits: Limits,
  cart: Cart | null,
  binding: Binding,
) {
  const ledger = new EvidenceLedger<Omit<Offer, "reference">>(binding);
  const target = targetFor(binding.scope);
  const quantity = binding.scope.units,
    restaurant = target.venue ?? plan.restaurant?.toLowerCase(),
    dishQuery =
      target.dish ??
      (restaurant ? undefined : plan.filters?.query?.toLowerCase()),
    query = dishQuery ?? restaurant;
  const filters = {
    ...plan.filters,
    cuisine: target.cuisine ?? plan.filters?.cuisine,
    min_spice_level: target.minSpice ?? plan.filters?.min_spice_level,
  };
  const request = {
    ...target,
    dish: dishQuery,
    venue: restaurant,
    cuisine: filters.cuisine,
    minSpice: filters.min_spice_level,
  };
  let reads = 0,
    activeMenu: Menu | undefined;
  const ceiling = basketCeiling(limits.budget, quantity, []);
  const max_price =
    ceiling === undefined
      ? filters.max_price
      : Math.min(filters.max_price ?? Infinity, ceiling / 100);
  const requestedFilter = {
    ...filters,
    query,
    max_price,
    limit: 20,
    constraints: limits,
  };
  async function search(q: string | undefined, alternatives = false) {
    const options: Offer[] = [];
    if (
      reads >= 3 ||
      quantity < 1 ||
      quantity > 100 ||
      (max_price !== undefined && max_price < 0)
    )
      return { options, more: true };
    const read = ++reads;
    const result = await call("search_restaurants", {
      ...requestedFilter,
      query: q,
    });
    ledger.cover({
      kind: "search",
      filter: { ...requestedFilter, query: q, quantity },
      has_more: result.has_more,
      restaurants: result.restaurants.map((r) => r.restaurant_id),
    });
    for (const r of result.restaurants) {
      if (restaurant && !alternatives && r.name.toLowerCase() !== restaurant)
        continue;
      const retained = r.restaurant_id === cart?.restaurant_id;
      if (retained && !activeMenu) {
        if (reads >= 3) continue;
        reads++;
        const observed = await call("get_menu", {
          restaurant_id: r.restaurant_id,
        });
        if (
          observed.restaurant.restaurant_id !== r.restaurant_id ||
          observed.dishes.some((d) => d.restaurant_id !== r.restaurant_id)
        )
          return { options, more: true };
        activeMenu = observed;
        ledger.cover({
          kind: "menu",
          open: activeMenu.restaurant.is_open,
          filter: { restaurant_id: r.restaurant_id },
          has_more: false,
          restaurants: [r.restaurant_id],
        });
      }
      const menu = retained ? activeMenu : undefined;
      const venue = menu?.restaurant ?? r;
      if (
        venue.name !== r.name ||
        !sameCuisine(venue.cuisine, r.cuisine) ||
        venue.rating < (plan.filters?.min_rating ?? 0)
      )
        continue;
      for (const dish of menu?.dishes ?? r.matching_dishes) {
        const match = relevance(request, venue, dish);
        if (!match || match.alternative !== alternatives) continue;
        if (
          (max_price !== undefined && dish.price > max_price) ||
          dish.spice_level > (filters.max_spice_level ?? 5)
        )
          continue;
        if (alternatives && !restaurant && q && match.shared !== q) continue;
        const quote = projectOffer(venue, dish, quantity, limits, cart, menu);
        if (!quote) continue;
        const reasons = [
          alternatives
            ? match.shared
              ? "Also matches " + match.shared
              : "Open alternative restaurant"
            : "Matches the requested filters",
          "Basket ₹" + quote.basket_total,
          "Spice " + quote.spice_level,
        ];
        const fact = { ...quote, reasons, alternative: alternatives };
        const reference = ledger.record(
          menu ? reads : read,
          venue.restaurant_id,
          fact,
        );
        options.push({ ...fact, reference });
        if (options.length === 3) return { options, more: true };
      }
    }
    return { options, more: result.has_more };
  }
  const { options: matches, more } = await search(query);
  if (matches.length) return { match: matches[0], matches, more };
  const complete =
    checksTarget(
      requestedFilter,
      target,
      ceiling === undefined ? undefined : ceiling / 100,
      binding.scope.delegated,
    ) && ledger.covers({ ...requestedFilter, quantity });
  const words = query?.split(/\s+/).filter((w) => w.length >= 3) ?? [];
  let options: Offer[] = [];
  if (restaurant) {
    options = (await search(dishQuery, true)).options;
    if (!options.length && dishQuery)
      options = (await search(undefined, true)).options;
  } else if (words.length > 1) {
    for (const word of words) {
      options = (await search(word, true)).options;
      if (options.length || reads >= 3) break;
    }
  }
  return { options, complete };
}
