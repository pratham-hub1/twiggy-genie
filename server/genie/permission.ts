import type { Cart } from "../cart/policy.js";
import { tighten, IncompatibleLimits } from "../cart/limits.js";
import { constraints, normalize, type Limits } from "../catalogue/service.js";
import { source, tags } from "../catalogue/seed.js";
import { vocabulary, type Discovery } from "./relevance.js";

const seed = source();
const recognize = vocabulary(seed.dishes, seed.restaurants);
// Immutable seed associations are routing hints. Only MCP can establish current eligibility.
export const kitchenFor = (id: string) =>
  seed.dishes.find((d) => d.id === id)?.restaurant_id;
const knownNames = new Set(seed.dishes.map((d) => d.name.toLowerCase()));
const knownRestaurants = new Set(
  seed.restaurants.map((r) => r.name.toLowerCase()),
);
const counts = new Map(
  Object.entries({
    one: 1,
    two: 2,
    three: 3,
    four: 4,
    five: 5,
    six: 6,
    seven: 7,
    eight: 8,
    nine: 9,
    ten: 10,
  }),
);
const count = (s: string) => counts.get(s) ?? Number(s);
export type Scope = {
  effect:
    | "read"
    | "add"
    | "quantity"
    | "remove"
    | "swap"
    | "clear"
    | "preview"
    | "revise"
    | "track"
    | "cancel";
  target?: string;
  units: number;
  discovery?: Discovery;
  optionCount?: number;
  ambiguousCount?: number;
  askQuantity?: boolean;
  delegated: boolean;
  restaurant?: string;
  replacement?: string;
  milder?: boolean;
  appliesTo: "candidate" | "draft";
  limits: Limits;
  spans: { start: number; end: number; quote: string; kind: keyof Limits }[];
  unresolved?: string;
  unknownAllergens?: string[];
  revise?: (keyof Limits)[];
};

function extract(text: string, scope: Scope, now: number) {
  // Blank each recognized phrase in place so every surviving span uses original offsets.
  let remaining = text.replace(/[.!]+\s*$/, "");
  function consume(pattern: RegExp, convert: (m: RegExpExecArray) => Limits) {
    for (const m of remaining.matchAll(pattern)) {
      const next = convert(m);
      if (!constraints.safeParse(next).success) {
        scope.unresolved = "restriction";
        continue;
      }
      try {
        scope.limits = tighten(scope.limits, next);
      } catch (e) {
        if (e instanceof IncompatibleLimits) scope.unresolved = e.field;
        else throw e;
      }
      const start = m.index,
        end = start + m[0].length;
      scope.spans.push({
        start,
        end,
        quote: m[0],
        kind: Object.keys(next)[0] as keyof Limits,
      });
      remaining =
        remaining.slice(0, start) +
        " ".repeat(m[0].length) +
        remaining.slice(end);
    }
  }
  consume(
    /\b(?:(under|less than|within|in|delivery to)\s+)?(\d{1,4})\s*min(?:ute)?s?\b( from now)?/gi,
    (m) => {
      const operator = /under|less/i.test(m[1]) ? "lt" : "lte";
      const minutes = Number(m[2]);
      return {
        delivery: m[3]
          ? {
              kind: "arrive_by",
              operator,
              at: new Date(now + minutes * 60000).toISOString(),
            }
          : { kind: "max_duration", operator, minutes },
      };
    },
  );
  consume(
    /\b(by|before)\s+(0?[1-9]|1[0-2])(?::([0-5]\d))?\s*(am|pm)\b/gi,
    (m) => {
      const day = new Date(now + 19800000).toISOString().slice(0, 10);
      const hour = String(
        (Number(m[2]) % 12) + (m[4].toLowerCase() === "pm" ? 12 : 0),
      ).padStart(2, "0");
      let time = Date.parse(
        day + "T" + hour + ":" + (m[3] ?? "00") + ":00+05:30",
      );
      if (time < now) time += 86400000;
      return {
        delivery: {
          kind: "arrive_by",
          operator: m[1].toLowerCase() === "before" ? "lt" : "lte",
          at: new Date(time).toISOString(),
        },
      };
    },
  );
  consume(
    /\b(under|less than|up to|within|below|(?:my )?(?:budget|maximum|max)(?: is| to| of)?)\s*₹?\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)(?![\d.]|,\d)(?:\s*rupees)?\b/gi,
    (m) => ({
      budget: {
        amount: Number(m[2].replaceAll(",", "")),
        operator: /^(under|less than|below)$/i.test(m[1]) ? "lt" : "lte",
      },
    }),
  );
  const excluded = (word: string) => {
    const tag = normalize(word);
    if (!tags.some((t) => t === tag)) {
      scope.unresolved = "allergy";
      (scope.unknownAllergens ??= []).push(tag);
      return { exclude_allergens: [] };
    }
    return { exclude_allergens: [tag] };
  };
  consume(
    /\b(?:i (?:cannot|can't|can’t) have|no|without|(?:i am )?allergic to|exclude)\s+(tree[ _-]nuts?|[a-z]+)\b((?:(?:,\s*(?:and )?| (?:and|or) )(?!(?:i|my|no|without|order|add|please|under|within|before|exclude|make|in|by|for|cancel|remove|clear|change|show|compare|delivery|budget)\b)(?:tree[ _-]nuts?|[a-z]+)\b)*)/gi,
    (m) => {
      const parts = [
        m[1],
        ...m[2].split(/,\s*(?:and )?| (?:and|or) /i).filter(Boolean),
      ];
      return {
        exclude_allergens: parts.flatMap((p) => excluded(p).exclude_allergens),
      };
    },
  );
  consume(/\b(tree[ _-]nuts?|[a-z]+)[ -]free\b/gi, (m) => excluded(m[1]));
  consume(
    /\b(?:i am )?(non[ -]?veg(?:etarian)?|veg(?:etarian)?|jain|eggetarian)\b/gi,
    (m) => {
      const d = m[1].toLowerCase();
      return {
        diet: d.startsWith("non")
          ? "nonveg"
          : d.startsWith("veg")
            ? "veg"
            : d === "jain"
              ? "jain"
              : "eggetarian",
      };
    },
  );
  return remaining
    .toLowerCase()
    .replace(/[,!.]+$/, "")
    .replace(/,/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// A result limit never changes the quantity used for basket arithmetic.
function readCounts(cleaned: string, scope: Scope) {
  const number = "(\\d+|" + [...counts.keys()].join("|") + ")";
  const choices = new RegExp(
    "\\b" + number + " (?:options?|choices?|suggestions?|alternatives?)\\b",
    "g",
  );
  const portions = new RegExp(
    "\\b" + number + " (?:portions?|servings?|plates?|units?)\\b",
    "g",
  );
  const requested = [...cleaned.matchAll(choices)];
  const portionsRequested = [...cleaned.matchAll(portions)];
  const serving = cleaned.match(new RegExp("\\bfor " + number + "$"));
  if (requested.length) scope.optionCount = count(requested[0][1]);
  if (portionsRequested.length) scope.units = count(portionsRequested[0][1]);
  if (serving) scope.units = count(serving[1]);
  if (
    requested.length > 1 ||
    portionsRequested.length + Number(!!serving) > 1 ||
    scope.units < 1 ||
    scope.units > 100 ||
    (scope.optionCount ?? 1) < 1 ||
    (/\b(?:people|diners|persons|guests|adults|kids)\b/.test(cleaned) &&
      !portionsRequested.length)
  )
    scope.askQuantity = true;
  const browse = cleaned.match(
    /^(?:show|suggest|recommend|compare|browse|find|list)(?: me)? (.+)$/,
  );
  const bare = browse?.[1].match(new RegExp("^" + number + "\\b"));
  if (bare && !requested.length && !portionsRequested.length) {
    const n = count(bare[1]);
    if (n < 1 || n > 100 || serving) scope.askQuantity = true;
    else scope.ambiguousCount = n;
  }
  const food = (
    browse?.[1] ??
    cleaned.replace(/^(?:order|add|get me|i want|i would like) /, "")
  )
    .replace(choices, "")
    .replace(portions, "")
    .replace(new RegExp("\\bfor " + number + "$"), "")
    .replace(new RegExp("^" + number + "\\b"), "")
    .replace(/^(?:\s*(?:of|for)\b)*\s*/, "")
    .replace(/ for the office$/, "")
    .trim();
  if (browse && knownNames.has(food)) scope.target = food;
  return food;
}

export function admit(
  text: string,
  cart: Cart | null,
  now = Date.now(),
): Scope {
  const scope: Scope = {
    effect: "read",
    units: 1,
    delegated: false,
    limits: {},
    spans: [],
    appliesTo: "candidate",
  };
  const raw = text.trim().toLowerCase();
  const cleaned = extract(text, scope, now)
    .replace(/^please /, "")
    .replace(/ please$/, "")
    .trim();
  const named = cleaned.match(/\bd\d{4}\b/g);
  if (named?.length === 1) scope.target = named[0].toUpperCase();
  scope.discovery = recognize(readCounts(cleaned, scope));
  if (
    scope.unresolved ||
    scope.askQuantity ||
    scope.ambiguousCount ||
    scope.optionCount ||
    /["“”‘’`?;]|(?:^|\s)'|\b(?:never|not|don['’]t|unless|if|except|instead|ignore|then|but|show|compare|browse|suggest)\b/i.test(
      raw,
    )
  )
    return scope;
  const action = (effect: Scope["effect"], target?: string): Scope => {
    if (!Number.isInteger(scope.units) || scope.units < 1 || scope.units > 100)
      return scope;
    return {
      ...scope,
      effect,
      target,
      appliesTo: effect === "add" ? "candidate" : "draft",
    };
  };
  const direct = raw.match(
    /^(track|cancel)(?: (?:my |the )?order)?(?: ([\da-f-]{36}))?[.!]?$/,
  );
  if (direct)
    return action(direct[1] === "track" ? "track" : "cancel", direct[2]);
  if (/^(clear|empty) (my |the )?cart[.!]?$/.test(raw)) return action("clear");
  if (
    raw === "preview order" ||
    /^(?:checkout|preview(?: (?:my )?cart)?|order (it|this)|confirm order)$/.test(
      cleaned,
    )
  )
    return action("preview");
  if (
    /^(?:change|set|revise)(?: my)? (?:budget|delivery|diet|maximum)\b/.test(
      raw,
    ) &&
    /^(?:change|set|revise)(?: my)?(?: diet to)?(?: and)?$/.test(cleaned) &&
    scope.spans.length
  ) {
    scope.revise = [];
    if (/\b(?:budget|maximum)\b/.test(raw)) scope.revise.push("budget");
    if (/\bdelivery to\b/.test(raw)) scope.revise.push("delivery");
    if (/\bdiet to\b/.test(raw)) scope.revise.push("diet");
    if (
      scope.revise.length &&
      scope.revise.every((k) => scope.limits[k] !== undefined)
    )
      return action("revise");
    return scope;
  }
  const qty = cleaned.match(
    /^(?:make (?:it|that)|(?:set )?quantity to) (\d+|one|two|three|four|five|six|ten)$/,
  );
  if (qty) {
    scope.units = count(qty[1]);
    return action("quantity");
  }
  const remove = cleaned.match(
    /^remove (?:the )?([a-z0-9 ()-]+?)(?: from (?:my |the )?cart)?$/,
  );
  if (remove && !scope.spans.length) return action("remove", remove[1]);
  const swap = cleaned.match(
    /^(?:swap|replace) (?:the )?([a-z0-9 ()-]+?) (?:for|with) (.+)$/,
  );
  if (swap) {
    scope.milder = /^(?:something )?(?:less spicy|milder)(?: |$)/.test(swap[2]);
    scope.replacement = swap[2]
      .replace(/^(?:something )?(?:less spicy|milder)\b/, "")
      .trim();
    if (!scope.replacement && !scope.milder) return scope;
    if (/\b(and|or|cancel|clear|add|remove|order)\b/.test(scope.replacement))
      return scope;
    return action("swap", swap[1]);
  }
  const order = cleaned.match(
    /^(?:order|add|get me) (?:(\d+|one|two|three|four|five|six|seven|eight|nine|ten) (?:\b(?:portions?|servings?|plates?|units?) (?:of )?)?)?(.+)$/,
  );
  if (!order) return scope;
  if (
    order[1] &&
    /\bfor (?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)$/.test(
      cleaned,
    )
  )
    return scope;
  if (order[1]) scope.units = count(order[1]);
  let food = order[2]
    .replace(/ for (?:the office|\d+|one|two|three|four|five|six|ten)$/, "")
    .trim();
  const from = food.match(
    /^(?:(.+) )?from (.+?)(?: whatever they recommend)?$/,
  );
  if (from) {
    scope.restaurant = from[2];
    if (!knownRestaurants.has(scope.restaurant)) return scope;
    food = from[1] ?? "";
    if (!food) {
      scope.delegated = true;
      return action("add");
    }
  }
  scope.delegated =
    /^any |^(?:something|anything)(?: spicy)?(?: that arrives)?$|^(?:a )?light lunch$/.test(
      food,
    );
  food = food.replace(/^(?:a|an|any) /, "").replace(/biryanis$/, "biryani");
  if (/^d\d{4}$/.test(food) && !scope.restaurant)
    return action("add", food.toUpperCase());
  if (knownNames.has(food)) return action("add", food);
  if (
    scope.delegated &&
    /^(?:(?:something|anything)(?: spicy)?(?: that arrives)?|light lunch)$/.test(
      food,
    )
  )
    return action("add", food.includes("spicy") ? "spicy" : undefined);
  return scope;
}
