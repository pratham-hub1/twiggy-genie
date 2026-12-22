import type { Dish, Restaurant } from "../catalogue/seed.js";
import type { Scope } from "./permission.js";
import { sameCuisine } from "../values.js";

export type Discovery = {
  dish?: string;
  venue?: string;
  cuisine?: string;
  minSpice?: number;
};
const words = (s: string): string[] =>
  s.toLowerCase().match(/[a-z0-9]+/g) ?? [];
const phrase = (s: string) => words(s).join(" ");
function includesPhrase(title: string, requested: string) {
  return (" " + phrase(title) + " ").includes(" " + phrase(requested) + " ");
}

// Seed words identify what to look for. Availability and prices always come from MCP.
export function vocabulary(dishes: Dish[], restaurants: Restaurant[]) {
  const foodWords = new Set<string>();
  const modifiers = new Set([
    "special",
    "regular",
    "large",
    "combo",
    "veg",
    "dum",
    "fried",
    "butter",
    "grilled",
  ]);
  for (const dish of dishes) {
    for (const word of words(dish.name))
      if (!modifiers.has(word)) foodWords.add(word);
  }
  const cuisines = new Set(restaurants.map((r) => r.cuisine.toLowerCase()));
  const venues = new Set(restaurants.map((r) => r.name.toLowerCase()));
  return function recognize(cleaned: string): Discovery {
    const request: Discovery = {};
    const from = cleaned.match(/\bfrom (.+?)(?: whatever they recommend)?$/);
    const food = cleaned.slice(0, from?.index).trim();
    if (from) request.venue = from[1];
    if (venues.has(food)) {
      request.venue = food;
      return request;
    }
    if (/\bspicy\b/.test(food) && !/\b(?:less|not|too|non) spicy\b/.test(food))
      request.minSpice = 4;
    for (const cuisine of cuisines) {
      if (cuisine === "biryani" && !/\bbiryani cuisine\b/.test(food)) continue;
      if (
        includesPhrase(food, cuisine) ||
        (cuisine === "desserts" && /\bdessert\b/.test(food))
      ) {
        request.cuisine = cuisine;
        break;
      }
    }
    const parts = words(
      food
        .replace(/\bbiryanis\b/g, "biryani")
        .replace(/^(?:a|an|any|the) /, "")
        .replace(/^spicy /, "")
        .replace(/ (?:options|choices|suggestions|dishes)$/, ""),
    );
    // A known word identifies a potential dish. Retain unfamiliar modifiers
    // so a partial name can only be offered as an alternative.
    if (parts.some((word) => foodWords.has(word)))
      request.dish = parts.join(" ");
    return request;
  };
}

export function targetFor(scope: Scope): Discovery {
  if (scope.effect === "swap") return { dish: scope.replacement };
  const target = scope.target === "spicy" ? undefined : scope.target;
  return {
    ...scope.discovery,
    dish: target ?? scope.discovery?.dish,
    venue: scope.restaurant ?? scope.discovery?.venue,
  };
}

export function relevance(
  request: Discovery,
  r: { name: string; cuisine: string; is_open: boolean },
  d: { name: string; dish_id: string; spice_level: number },
) {
  if (
    !r.is_open ||
    d.spice_level < (request.minSpice ?? 0) ||
    (request.cuisine && !sameCuisine(request.cuisine, r.cuisine))
  )
    return;
  const venueMatches =
    !request.venue || r.name.toLowerCase() === request.venue.toLowerCase();
  const dish = request.dish;
  const id = dish && /^d\d{4}$/i.test(dish);
  const matches =
    !dish ||
    (id ? dish.toUpperCase() === d.dish_id : includesPhrase(d.name, dish));
  if (matches && venueMatches) return { alternative: false };
  if (!matches) {
    if (id) return;
    const tokens = words(d.name);
    const shared = words(dish).find(
      (t) =>
        ![
          "regular",
          "large",
          "combo",
          "special",
          "veg",
          "fried",
          "dum",
        ].includes(t) && tokens.includes(t),
    );
    if (!shared) return;
    return { alternative: true, shared };
  }
  return { alternative: true };
}
