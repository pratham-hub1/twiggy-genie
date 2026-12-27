import type { Call } from "./client.js";
import { comparisonFact, exploration, type Goals } from "./comparison.js";
import type { TurnBudget } from "./decisions.js";
import type { ComparisonFact } from "./evidence.js";
import type { Intent } from "./provider.js";
import { normalize, type Limits } from "../catalogue/service.js";
import { passesDelivery } from "../catalogue/eta.js";
import { paise, sameCuisine } from "../values.js";
import type { Cart } from "../cart/policy.js";
import type { tools } from "../mcp/tools.js";
import {
  alternativeReasons,
  dishHypothesis,
  relevance,
  targetFor,
} from "./relevance.js";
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
export type Menu = Extract<
  ReturnType<typeof tools.get_menu.output.parse>,
  { ok: true }
>["data"];
type Dish = Menu["dishes"][number];
type Restaurant = Menu["restaurant"];

function permitted(d: Dish, limits: Limits, revising?: Limits) {
  // get_menu reports the current draft bounds. Only an isolated revision
  // projection can price the basket against proposed bounds instead.
  if (
    !d.eta ||
    d.blockers.some(
      (code) =>
        !(
          (code === "BUDGET_EXCEEDED" && revising?.budget) ||
          (code === "ETA_EXCEEDED" && revising?.delivery)
        ),
    ) ||
    !passesDelivery(d.eta, limits.delivery)
  )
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
  return project(r, dish, quantity, limits, cart, menu, replace);
}

export function projectRevision(
  menu: Menu,
  id: string,
  quantity: number,
  cart: Cart,
  limits: Limits,
) {
  const dish = menu.dishes.find((d) => d.dish_id === id);
  return (
    dish &&
    project(
      menu.restaurant,
      dish,
      quantity,
      limits,
      cart,
      menu,
      undefined,
      cart.constraints,
    )
  );
}

function project(
  r: Restaurant,
  dish: Dish,
  quantity: number,
  limits: Limits,
  cart: Cart | null,
  menu?: Menu,
  replace?: string,
  revising?: Limits,
) {
  if (
    !r.is_open ||
    !dish.eta ||
    dish.restaurant_id !== r.restaurant_id ||
    !permitted(dish, limits, revising)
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
        !permitted(d, limits, revising)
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
  goals?: Goals,
  comparisonBudget?: TurnBudget,
) {
  const ledger = new EvidenceLedger<Omit<Offer, "reference">>(binding);
  const target = targetFor(binding.scope);
  target.dish = dishHypothesis(binding.scope) ?? target.dish;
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
    max_spice_level: target.maxSpice ?? plan.filters?.max_spice_level,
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
    const requestSearch = (signal?: AbortSignal) =>
      call("search_restaurants", { ...requestedFilter, query: q }, signal);
    comparisonBudget?.read();
    const result = comparisonBudget
      ? await comparisonBudget.bounded(requestSearch)
      : await requestSearch();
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
        const requestMenu = (signal?: AbortSignal) =>
          call("get_menu", { restaurant_id: r.restaurant_id }, signal);
        comparisonBudget?.read();
        const observed = comparisonBudget
          ? await comparisonBudget.bounded(requestMenu)
          : await requestMenu();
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
          ...(alternatives
            ? alternativeReasons(match.shared, restaurant, venue.name)
            : ["Matches the requested filters"]),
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
        if (!goals && options.length === 3) return { options, more: true };
      }
    }
    if (goals) {
      // Stable fallback only. Model proposals retain their submitted order.
      const distance = (o: Offer) => [
        goals.minutes === undefined ? 0 : Math.abs(o.minutes - goals.minutes),
        goals.amount === undefined
          ? 0
          : Math.abs(paise(o.basket_total) - paise(goals.amount)),
      ];
      options.sort((a, b) => {
        const x = distance(a),
          y = distance(b);
        return x[0] - y[0] || x[1] - y[1];
      });
    }
    return {
      options: options.slice(0, 3),
      more: result.has_more || options.length > 3,
    };
  }
  const { options: matches, more } = await search(query);
  if (matches.length) return { match: matches[0], matches, more };
  // If the customer asked for a wider comparison of this dish, reserve
  // remaining reads for that subject before substituting a different dish.
  if (comparisonBudget) return { options: [], complete: false };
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
  return { options, complete: !goals && complete };
}

// Secondary observations never enter the candidate ledger or the prompt.
export async function compareRead(
  call: Call,
  budget: TurnBudget,
  scope: Binding["scope"],
  limits: Limits,
  cart: Cart | null,
  grant: Goals,
  offers: Offer[],
  tools: string[],
  eligibleCount = offers.length,
) {
  const room =
    Math.min(3, scope.optionCount ?? 3) -
    Math.max(offers.length, eligibleCount);
  const facts: ComparisonFact[] = [];
  const target = targetFor(scope);
  const exploratory = exploration(limits, grant);
  if (
    room <= 0 ||
    !exploratory ||
    scope.effect !== "read" ||
    !(target.dish || target.venue || target.cuisine || target.minSpice)
  )
    return facts;
  const units = scope.units;
  const ceiling = basketCeiling(exploratory.budget, units, []);
  if (ceiling !== undefined && ceiling < 0) return facts;
  const seen = new Set(offers.map((o) => o.dish_id));
  budget.read();
  tools.push("search_restaurants");
  const result = await budget.bounded((signal) =>
    call(
      "search_restaurants",
      {
        query: target.dish ?? target.venue,
        cuisine: target.cuisine,
        min_spice_level: target.minSpice,
        max_spice_level: target.maxSpice,
        constraints: exploratory,
        max_price: ceiling === undefined ? undefined : ceiling / 100,
        limit: 20,
      },
      signal,
    ),
  );
  for (const r of result.restaurants) {
    let menu: Menu | undefined;
    if (r.restaurant_id === cart?.restaurant_id) {
      if (budget.reads >= 3) continue;
      budget.read();
      tools.push("get_menu");
      menu = await budget.bounded((signal) =>
        call("get_menu", { restaurant_id: r.restaurant_id }, signal),
      );
      if (
        menu.restaurant.restaurant_id !== r.restaurant_id ||
        menu.restaurant.name !== r.name
      )
        continue;
    }
    const venue = menu?.restaurant ?? r;
    for (const d of menu?.dishes ?? r.matching_dishes) {
      if (
        seen.has(d.dish_id) ||
        relevance(target, venue, d)?.alternative !== false
      )
        continue;
      const quote = projectOffer(venue, d, units, exploratory, cart, menu);
      if (!quote) continue;
      const fact = comparisonFact(quote, limits);
      if (!fact) continue;
      seen.add(d.dish_id);
      facts.push(fact);
      if (facts.length === room) return facts;
    }
  }
  return facts;
}
