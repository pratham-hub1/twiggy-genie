import type { Cart } from "../cart/policy.js";
import { isDeepStrictEqual } from "node:util";
import { tighten, IncompatibleLimits } from "../cart/limits.js";
import type { Limits } from "../catalogue/service.js";
import { source } from "../catalogue/seed.js";
import {
  bindReviewSource,
  scanRestrictions,
  residualText,
  verifiedReviewSource,
  type Review,
  type Observation,
} from "./restrictions.js";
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
  observations: Observation[];
  spans: { start: number; end: number; quote: string; kind: keyof Limits }[];
  unresolved?: string;
  unknownAllergens?: string[];
  revise?: (keyof Limits)[];
};

function extract(text: string, scope: Scope, now: number) {
  const { remaining, rules, observations } = scanRestrictions(text, now);
  scope.observations = observations;
  for (const { span, limits, unknowns, valid } of rules) {
    if (unknowns.length) {
      scope.unresolved = "allergy";
      (scope.unknownAllergens ??= []).push(...unknowns);
    }
    if (!valid) {
      scope.unresolved = "restriction";
      continue;
    }
    try {
      scope.limits = tighten(scope.limits, limits);
    } catch (e) {
      if (e instanceof IncompatibleLimits) scope.unresolved = e.field;
      else throw e;
    }
    scope.spans.push(span);
  }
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

// Match the dispatcher's candidate set, then require a complete target word.
// A unique substring such as "p" does not establish the intended line.
function uniqueEditLine(scope: Scope, cart: Cart) {
  const hint = scope.target?.toLowerCase();
  const matches = cart.items.filter(
    (l) =>
      !hint ||
      l.dish_id.toLowerCase() === hint ||
      l.line_id === hint ||
      l.name.toLowerCase().includes(hint),
  );
  if (matches.length !== 1) return false;
  const line = matches[0];
  if (scope.effect === "quantity") return true;
  if (!hint) return false;
  const name = line.name.toLowerCase();
  const base = name.replace(/\s*\([^()]*\)$/, "");
  if (
    hint !== line.line_id &&
    hint !== line.dish_id.toLowerCase() &&
    hint !== name &&
    hint !== base &&
    !base.split(/[^a-z0-9]+/).includes(hint)
  )
    return false;
  if (scope.effect === "remove") return true;
  const id = scope.replacement?.toUpperCase();
  return (
    !!id &&
    !scope.milder &&
    id !== line.dish_id &&
    !!cart.restaurant_id &&
    kitchenFor(id) === cart.restaurant_id
  );
}

// Retain only the admission facts needed here. Execution must still lock
// and check the current cart version and eligibility.
const draftFacts = new WeakMap<Scope, { unique: boolean; limits: Limits }>();

export function admit(
  text: string,
  cart: Cart | null,
  now = Date.now(),
): Scope {
  const scope = parseCommand(text, now);
  bindReviewSource(scope, text, now);
  if (cart) {
    const lineEdit =
      scope.effect === "quantity" ||
      scope.effect === "remove" ||
      scope.effect === "swap";
    draftFacts.set(scope, {
      unique: lineEdit && uniqueEditLine(scope, cart),
      limits: structuredClone(cart.constraints),
    });
  }
  return scope;
}

// Advisory only. A direct result keeps exactly the already admitted effect.
// Commerce still verifies the target, cart revision, policy and eligibility.
export function editReadiness(
  scope: Scope,
  review: Review,
): "direct" | "review" | "blocked" {
  const source = verifiedReviewSource(scope, review);
  if (
    !source ||
    !isDeepStrictEqual(scope, parseCommand(source.text, source.now))
  )
    return "blocked";
  const text = source.text.trim().toLowerCase();
  if (
    review.concerns.includes("evidence") ||
    review.concerns.includes("allergy") ||
    scope.unresolved === "allergy" ||
    scope.optionCount !== undefined ||
    !Number.isInteger(scope.units) ||
    scope.units < 1 ||
    scope.units > 100
  )
    return "blocked";
  if (scope.effect === "read") {
    if (
      !/^(?:please\s+)?(?:add|order|get me|remove|swap|replace|make|set|change|revise|quantity|clear|empty)\b/.test(
        text,
      ) ||
      /["“”‘’`?;]|\b(?:not|never|don't|unless|if|except|ignore|show|compare|browse|suggest)\b/.test(
        text,
      )
    )
      return "blocked";
    return "review";
  }
  if (
    scope.effect === "track" ||
    scope.effect === "cancel" ||
    scope.effect === "preview"
  )
    return "blocked";
  if (
    review.concerns.length ||
    review.preferences.length ||
    review.provisional.length ||
    scope.unresolved ||
    scope.askQuantity ||
    scope.ambiguousCount ||
    scope.delegated
  )
    return "review";
  // Every removed phrase must have the same original boundaries and meaning
  // on both paths. The remaining command was parsed by the anchored grammar.
  if (
    scope.spans.length !== scope.observations.length ||
    !scope.observations.every(
      (o) =>
        o.relationship === "additional" &&
        scope.spans.some(
          (s) =>
            s.start === o.start &&
            s.end === o.end &&
            s.quote === o.quote &&
            s.kind === o.field,
        ),
    ) ||
    residualText(source.text, scope.observations) !== review.uncovered
  )
    return "review";
  const facts = draftFacts.get(scope);
  if (facts) {
    try {
      if (
        !isDeepStrictEqual(
          tighten(review.effective, facts.limits),
          review.effective,
        )
      )
        return "blocked";
    } catch (e) {
      if (e instanceof IncompatibleLimits) return "blocked";
      throw e;
    }
  }
  if (scope.effect === "revise") {
    const fields = scope.revise ?? [];
    if (
      fields.length !== scope.spans.length ||
      !fields.every((k) => scope.spans.some((s) => s.kind === k))
    )
      return "review";
  }
  const diets = scope.observations.flatMap((o) =>
    o.field === "diet" ? [o.value] : [],
  );
  if (new Set(diets).size > 1) return "review";
  if (scope.effect === "add") {
    if (
      !scope.target ||
      (/^D\d{4}$/.test(scope.target) && !kitchenFor(scope.target))
    )
      return "review";
    // The legacy "for two" convention supplies a proposed serving count.
    // It cannot substitute for explicit units on the direct edit path.
    if (/\bfor\b/i.test(review.uncovered)) return "review";
  }
  if (
    scope.effect === "remove" ||
    scope.effect === "swap" ||
    scope.effect === "quantity"
  )
    return facts?.unique ? "direct" : "review";
  return "direct";
}

function parseCommand(text: string, now: number): Scope {
  const scope: Scope = {
    effect: "read",
    units: 1,
    delegated: false,
    limits: {},
    observations: [],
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
