import type { Call } from "./client.js";
import type { Intent } from "./provider.js";
import type { Limits } from "../catalogue/service.js";
import { compare } from "../catalogue/eta.js";
import { paise } from "../values.js";
export type Option = {
  dish_id: string;
  spice_level?: number;
  name: string;
  restaurant: string;
  price: number;
  total: number;
  quantity: number;
  minutes: number;
  approximate: boolean;
};
export async function find(
  call: Call,
  plan: Intent,
  limits: Limits,
  active?: Limits,
) {
  const quantity = plan.quantity ?? 1,
    restaurant = plan.restaurant?.toLowerCase(),
    dishQuery =
      plan.filters?.query?.toLowerCase() === restaurant
        ? undefined
        : plan.filters?.query?.toLowerCase(),
    query = dishQuery ?? restaurant;
  async function search(q?: string, alternatives = false) {
    const result = await call("search_restaurants", {
      ...plan.filters,
      query: q,
      limit: 20,
      constraints: limits,
    });
    const options: Option[] = [];
    for (const r of result.restaurants) {
      if (restaurant && !alternatives && r.name.toLowerCase() !== restaurant)
        continue;
      for (const dish of r.matching_dishes) {
        if (!dish.eta || dish.blockers.length || !r.is_open) continue;
        if (
          q &&
          (!restaurant || dishQuery || alternatives) &&
          !dish.name.toLowerCase().includes(q)
        )
          continue;
        const cost = paise(dish.price) * quantity;
        if (
          [active?.budget, limits.budget].some(
            (b) => b && !compare(cost, paise(b.amount), b.operator),
          )
        )
          continue;
        if (options.some((o) => o.dish_id === dish.dish_id)) continue;
        options.push({
          dish_id: dish.dish_id,
          spice_level: dish.spice_level,
          name: dish.name,
          restaurant: r.name,
          quantity,
          price: dish.price,
          total: cost / 100,
          minutes: dish.eta.minutes,
          approximate: dish.eta.approximate,
        });
      }
    }
    return { options, more: result.has_more };
  }
  const { options: matches, more } = await search(query);
  if (matches.length)
    return { match: matches[0], matches: matches.slice(0, 3), more };
  const words = query?.split(/\s+/).filter((w) => w.length >= 3) ?? [];
  let options: Option[] = [];
  if (restaurant) {
    options = (await search(dishQuery, true)).options;
    if (!options.length && dishQuery)
      options = (await search(undefined, true)).options;
  } else if (words.length > 1)
    for (const word of words) {
      options = (await search(word, true)).options;
      if (options.length) break;
    }
  return { options: options.slice(0, 3) };
}
