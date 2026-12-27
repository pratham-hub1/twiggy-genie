import type { Dish, Restaurant } from "../catalogue/seed.js";
import type { Scope } from "./permission.js";
import { sameCuisine } from "../values.js";

export type Discovery = {
  exactOnly?: boolean;
  dish?: string;
  venue?: string;
  cuisine?: string;
  minSpice?: number;
  maxSpice?: number;
};
const words = (s: string): string[] =>
  s.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
const spelling = (s: string) =>
  s.replace(/\bpanir\b/g, "paneer").replace(/\bbiriyani\b/g, "biryani");
const phrase = (s: string) => words(s).join(" ");
function includesPhrase(title: string, requested: string) {
  const term = phrase(requested);
  return !!term && (" " + phrase(title) + " ").includes(" " + term + " ");
}

export function matchesDish(
  d: { name: string; dish_id: string },
  requested: string,
) {
  return /^d\d{4}$/i.test(requested)
    ? requested.toUpperCase() === d.dish_id
    : includesPhrase(d.name, requested);
}

const modifiers = new Set([
  "special",
  "regular",
  "large",
  "combo",
  "veg",
  "dum",
  "fried",
  "butter",
  "masala",
  "grilled",
]);
// Strip only explicit ordering language from the discovery copy. The model
// still receives the original wording and decides the order.
export function discoverySubject(text: string) {
  return text.replace(
    /\s+(?:(?:fastest|cheapest|price|speed) first|prefer (?:fast delivery|lower prices?)|prioritize (?:price|speed))(?=$| from )/,
    "",
  );
}

// Only remove conversational framing at the edges of a read. Everything
// inside (including an unfamiliar variant or negation) stays in the query.
export function dishHypothesis(scope: Scope) {
  const literal = scope.discovery?.dish;
  if (!literal || scope.target || scope.effect !== "read") return;
  const core = literal
    .replace(
      /^(?:(?:can|could|may) i (?:get|have|see)|i (?:would (?:love|like)|want|am looking for)|mujhe) (?:a |an |some )?/,
      "",
    )
    .replace(/ (?:chahiye|please)$/, "");
  if (core && core !== literal) return core;
}

// Only broaden a recognizable dish when its leading food word also
// appears on another dish. Title hints never establish availability.
export function relatedTerm(dish: string, titles: Iterable<string>) {
  const terms = words(dish);
  if (terms.length < 2) return;
  const term = terms.find((t) => t.length >= 3 && !modifiers.has(t));
  if (!term) return;
  let original = false,
    other = false;
  for (const title of titles) {
    if (includesPhrase(title, dish)) original = true;
    else if (includesPhrase(title, term)) other = true;
    if (original && other) return term;
  }
}

export function alternativeReasons(
  shared: string | undefined,
  venue: string | undefined,
  actual: string,
) {
  const reasons = shared ? ["Also matches " + shared] : [];
  if (venue && venue.toLowerCase() !== actual.toLowerCase())
    reasons.push("Open alternative restaurant");
  return reasons;
}

// Seed words identify what to look for. Availability and prices always come from MCP.
export function vocabulary(dishes: Dish[], restaurants: Restaurant[]) {
  const foodWords = new Set<string>();
  const titles = new Map<string, string>();
  for (const dish of dishes) {
    titles.set(phrase(dish.name), dish.name.toLowerCase());
    for (const word of words(dish.name))
      if (!modifiers.has(word)) foodWords.add(word);
  }
  const cuisines = new Set(restaurants.map((r) => r.cuisine.toLowerCase()));
  const venues = new Set(restaurants.map((r) => r.name.toLowerCase()));
  return function recognize(cleaned: string): Discovery {
    const request: Discovery = {};
    // A venue-first browse is a search hint only, never an edit command.
    const first = cleaned.match(/^(.+?) (?:ki|ka|ke) (.+?)(?: dikhao)?$/);
    if (
      first &&
      venues.has(first[1]) &&
      process.env.GENIE_PROVIDER === "openai-compatible"
    )
      cleaned = first[2] + " from " + first[1];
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
    let subject = food
      .replace(/\bbiryanis\b/g, "biryani")
      .replace(/^(?:a|an|any|the) /, "")
      .replace(/ (?:options|choices|suggestions|dishes)$/, "");
    if (request.minSpice) subject = subject.replace(/^spicy /, "");
    if (request.cuisine) {
      const prefix =
        request.cuisine === "biryani" ? "biryani cuisine" : request.cuisine;
      if (subject === prefix) subject = "";
      else if (subject.startsWith(prefix + " "))
        subject = subject.slice(prefix.length + 1);
      if (request.minSpice) subject = subject.replace(/^spicy /, "");
    }
    if (/^non[ -]spicy /.test(subject)) {
      subject = subject.replace(/^non[ -]spicy /, "");
      request.minSpice = 0;
      request.maxSpice = 1;
    }
    const parts = words(spelling(subject));
    // A known word identifies a potential dish. Retain unfamiliar modifiers
    // so a partial name can only be offered as an alternative.
    if (parts.some((word) => foodWords.has(word)))
      request.dish = titles.get(parts.join(" ")) ?? parts.join(" ");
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

// Public search is literal. Split a model's combined target only when it
// repeats the requested attributes. Leave independent dish exploration alone.
export function searchTerms(
  request: Discovery,
  query?: string,
  cuisine?: string,
) {
  const { dish, venue } = request;
  const q = query && spelling(query.toLowerCase());
  const filter = request.cuisine ?? cuisine?.toLowerCase();
  if (dish && q && includesPhrase(q, dish)) {
    const combined = venue && includesPhrase(q, venue);
    const literal =
      combined || phrase(q) === phrase(dish) || request.maxSpice !== undefined;
    return {
      query: literal ? dish : q,
      cuisine:
        !request.cuisine && filter && includesPhrase(dish, filter)
          ? undefined
          : filter,
    };
  }
  if (
    !dish &&
    !venue &&
    request.cuisine &&
    q &&
    includesPhrase(q, request.cuisine)
  )
    return { query: undefined, cuisine: request.cuisine };
  return { query: q, cuisine: filter };
}

export function relevance(
  request: Discovery,
  r: { name: string; cuisine: string; is_open: boolean },
  d: { name: string; dish_id: string; spice_level: number },
) {
  if (
    !r.is_open ||
    d.spice_level < (request.minSpice ?? 0) ||
    d.spice_level > (request.maxSpice ?? 5) ||
    (request.cuisine && !sameCuisine(request.cuisine, r.cuisine))
  )
    return;
  const venueMatches =
    !request.venue || r.name.toLowerCase() === request.venue.toLowerCase();
  const dish = request.dish;
  const id = dish && /^d\d{4}$/i.test(dish);
  const matches = !dish || matchesDish(d, dish);
  if (matches && venueMatches) return { alternative: false };
  if (request.exactOnly) return;
  if (!matches) {
    if (id) return;
    const tokens = words(d.name);
    const shared = words(dish).find(
      (t) => !modifiers.has(t) && tokens.includes(t),
    );
    if (!shared) return;
    return { alternative: true, shared };
  }
  return { alternative: true };
}
