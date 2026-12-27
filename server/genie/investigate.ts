import { isDeepStrictEqual } from "node:util";
import { randomUUID } from "node:crypto";
import { verifiedRules, resolveReview } from "./restrictions.js";
import { browseWording } from "./comparison.js";
import { type Cart } from "../cart/policy.js";
import { tighten, IncompatibleLimits } from "../cart/limits.js";
import { search, type Limits } from "../catalogue/service.js";
import type { Call } from "./client.js";
import { kitchenNamed, knownCuisine, relatedQuery } from "./permission.js";
import {
  alternativeReasons,
  dishHypothesis,
  matchesDish,
  relevance,
  searchTerms,
  targetFor,
} from "./relevance.js";
import { projectOffer } from "./options.js";
import {
  EvidenceLedger,
  basketCeiling,
  checksTarget,
  groundedDish,
  type Binding,
  type Offer,
} from "./evidence.js";
import {
  parseDecision,
  allergyQuote,
  reportedWarnings,
  InvalidDecision,
  Limit,
  TurnBudget,
  type Decision,
  type DecisionContext,
} from "./decisions.js";
import type { Usage } from "./provider.js";
import type { z } from "zod";

type Candidate = Omit<Offer, "reference" | "reasons"> & {
  alternativeCuisine?: string;
  read: number;
  originalSpice?: number;
  shared?: string;
};
export type Investigation = {
  initialDish?: string;
  cheapest?: string;
  assumedBudget?: Limits["budget"];
  goals?: import("./comparison.js").Goals;
  binding: Binding & { destinationRevision: string };
  cart: Cart | null;
  text: string;
  history?: string[];
  limits?: Limits;
  call: Call;
  budget: TurnBudget;
  ledger: EvidenceLedger<Candidate>;
  provider: (
    context: DecisionContext,
    signal: AbortSignal,
  ) => Promise<Decision>;
};
type Trace = {
  attempts: number;
  reads: number;
  duration: number;
  reason: string;
  usage: Usage | null;
  actions: string[];
  tools: string[];
  corrections: number;
  targetRead?: number;
  recovered?: boolean;
};
type Answer =
  | { kind: "stop"; reason: string; emptySearch?: boolean; matches?: Offer[] }
  | {
      kind: "clarify";
      field: string;
      unresolved?: boolean;
      emptyDish?: boolean;
    }
  | {
      kind: "offers";
      preferredCuisine?: string;
      mode: "show" | "recommend" | "compare" | "add" | "swap";
      offers: Offer[];
      eligibleCount: number;
      target?: string;
      originalSpice?: number;
      complete: boolean;
    };
type WarningSpan = { start: number; end: number };
export type Resolution = Answer & {
  trace: Trace;
  concerns: string[];
  correctedDish?: string;
  warningSpan?: WarningSpan;
};
type Menu = NonNullable<Parameters<typeof projectOffer>[5]>;
type Restaurant = Menu["restaurant"];
type Dish = Menu["dishes"][number];
type Filter = z.output<typeof search>;

function redact(text: string) {
  return text
    .replace(
      /(?:bearer\s+)?[a-z0-9_-]{28,}|[\w.+-]+@[\w.-]+|\+?\d[\d -]{8,}\d/gi,
      "[private]",
    )
    .replace(
      /\b(?:address|deliver to|send to|phone|contact)\b[^,\n]*/gi,
      "[private]",
    );
}
function combine(total: Usage | undefined, usage: Usage | undefined): Usage {
  const sum: Usage = {};
  for (const key of [
    "prompt_tokens",
    "completion_tokens",
    "total_tokens",
  ] as const) {
    const before = total ? total[key] : 0,
      after = usage?.[key];
    if (
      before !== undefined &&
      after !== undefined &&
      Number.isSafeInteger(before + after)
    )
      sum[key] = before + after;
  }
  return sum;
}
type KnownRule = NonNullable<ReturnType<typeof verifiedRules>>[number] & {
  ref: string;
};
function checkReports(
  reports: Decision["rule_observations"],
  text: string,
  rules: KnownRule[],
  concerns: Set<string>,
  prior: ReadonlyMap<string, string>,
  rejected = false,
) {
  let unsupported = false;
  let warningSpan: WarningSpan | undefined;
  const cited = new Set<string>();
  for (const o of reports) {
    if ("ref" in o) {
      cited.add(o.ref);
      continue;
    }
    if (o.kind === "allergy") {
      if (o.turn !== "current") {
        // Only a verbatim, visible customer turn can support a question.
        // History never supplies a new rule, current offset or permission.
        const original = prior.get(o.turn);
        if (original && allergyQuote(original, o.quote)?.complete)
          concerns.add("allergy");
        else unsupported = true;
        continue;
      }
      const span = allergyQuote(text, o.quote);
      if (!span) {
        unsupported = true;
        continue;
      }
      if (
        rules.some(
          (r) =>
            r.kind === "exclude_allergens" &&
            r.quote === o.quote &&
            isDeepStrictEqual(r.value, o.value),
        )
      )
        continue;
      // Fragments can raise a concern but never define an exclusion.
      concerns.add("allergy");
      if (span.complete) warningSpan ??= { start: span.start, end: span.end };
      continue;
    }
    if (
      o.turn !== "current" ||
      o.value === "unresolved" ||
      o.kind === "unknown" ||
      o.kind === "negation"
    ) {
      concerns.add(o.kind);
      continue;
    }
    const field = o.kind;
    const matches = rules.filter(
      (r) => r.kind === field && isDeepStrictEqual(r.value, o.value),
    );
    if (matches.some((r) => r.quote === o.quote)) continue;
    // A unique numeric echo cannot define a cap. The verified original
    // already supplies the same amount AND operator.
    const rule = matches[0];
    if (
      field === "budget" &&
      matches.length === 1 &&
      /^\d+(?:\.\d+)?$/.test(o.quote) &&
      typeof o.value === "object" &&
      "amount" in o.value &&
      Number(o.quote) === o.value.amount &&
      rule.quote.includes(o.quote) &&
      text.indexOf(o.quote) === text.lastIndexOf(o.quote)
    ) {
      continue;
    }
    concerns.add(o.kind);
  }
  if (concerns.size)
    return {
      warningSpan,
      conflict: concerns.has("allergy")
        ? "allergy"
        : concerns.values().next().value,
    };
  if (unsupported && !rejected) throw new InvalidDecision("observations");
  if ([...cited].some((ref) => !rules.some((r) => r.ref === ref)))
    throw new InvalidDecision("observations");
  return {};
}
function proposeReason(
  code: string,
  c: Candidate,
  limits: Limits,
  target: ReturnType<typeof targetFor>,
) {
  switch (code) {
    case "price":
      return "Basket ₹" + c.basket_total;
    case "budget":
      if (limits.budget) return "Within your basket budget";
      break;
    case "delivery":
      return (
        (c.approximate ? "Approx. " : "") + c.minutes + " min for the basket"
      );
    case "spice":
      return "Spice " + c.spice_level;
    case "milder":
      if (c.originalSpice !== undefined && c.spice_level < c.originalSpice)
        return "Milder than the original";
      break;
    case "open":
      return "Open restaurant";
    case "name":
      if ((target.dish || target.venue) && !c.alternative)
        return "Matches the requested name";
      if (target.dish && matchesDish(c, target.dish))
        return "Matches the requested dish";
      break;
  }
  throw new InvalidDecision("reasons");
}
export async function investigate(input: Investigation): Promise<Resolution> {
  const { budget, cart, binding, ledger, call } = input;
  const { scope } = binding;
  const actions: string[] = [],
    tools: string[] = [];
  let usage: Usage | undefined;
  let targetRead: number | undefined;
  const concerns = new Set<string>();
  let correctedDish: string | undefined;
  let warningSpan: WarningSpan | undefined;
  function finish(answer: Answer): Resolution {
    if (answer.kind === "clarify" && answer.unresolved)
      concerns.add(answer.field);
    if (concerns.size) ledger.invalidateCandidates();
    return {
      ...answer,
      ...(correctedDish && !concerns.size && { correctedDish }),
      ...(warningSpan && { warningSpan }),
      concerns: [...concerns],
      trace: {
        attempts: budget.attempts,
        reads: budget.reads,
        reason:
          answer.kind === "stop"
            ? answer.reason
            : answer.kind === "clarify"
              ? answer.field
              : answer.mode,
        duration: budget.elapsed,
        actions,
        tools,
        corrections: budget.corrections,
        targetRead,
        usage: usage && Object.keys(usage).length ? usage : null,
      },
    };
  }
  let complete = false;
  // A later exploration can change current coverage without undoing an
  // exhaustive empty lookup of the same dish under the same limits.
  let emptyDish = false;
  const stop = (reason: string) =>
    finish({
      kind: "stop",
      reason,
      ...(complete &&
        scope.effect === "read" &&
        !concerns.size && { emptySearch: true }),
    });
  const clarify = (field: string, unresolved = false) =>
    finish({
      kind: "clarify",
      field,
      unresolved,
      ...(emptyDish && field === "unknown" && { emptyDish: true }),
    });
  if (scope.unresolved) return clarify(scope.unresolved, true);
  if (scope.ambiguousCount || scope.askQuantity) return clarify("quantity");
  if (!["add", "read", "swap"].includes(scope.effect))
    return stop("unsupported_request");
  const primary = input.text;
  const text = browseWording(scope) ?? primary;
  // A parsed target may copy parts of an utterance into filters and rule
  // quotes. Do not forward those derived fields for a redacted request.
  if (redact(text) !== text || redact(primary) !== primary)
    return clarify("dish");
  const swap = scope.effect === "swap";
  const old = cart?.items.filter(
    (l) =>
      l.name.toLowerCase().includes(scope.target ?? "") ||
      l.dish_id.toLowerCase() === scope.target ||
      l.line_id === scope.target,
  );
  if (swap && old?.length !== 1) return clarify("line");
  const original = swap ? old![0] : undefined;
  if (
    original &&
    (!scope.target ||
      (scope.target !== original.line_id &&
        !matchesDish(original, scope.target)))
  )
    return clarify("line");
  const units = original?.quantity ?? scope.units;
  const maxOptions = swap ? 1 : Math.min(3, scope.optionCount ?? 3);
  if (!ledger.matches(binding)) return clarify("restriction", true);
  const request = targetFor(scope);
  if (input.cheapest) request.dish = input.cheapest;
  let name = request.dish;
  const { venue: restaurant, cuisine, minSpice: spice = 0 } = request;
  const needsTarget = !!(name || restaurant || cuisine || spice);
  let targetChecked = false;
  const known = new Map<string, string>();
  const restaurants = new Map<string, { ref: string; name?: string }>();
  const latest = new Map<string, number>();
  const candidates = new Map<string, Candidate>();
  const seen: Filter[] = [];
  let unique = false,
    feedback: string | undefined;
  const lines = (cart?.items ?? []).map((line, i) => ({
    ref: "line" + (i + 1),
    name: line.name,
    quantity: line.quantity,
    price: line.unit_price,
  }));
  const line = original ? lines[cart!.items.indexOf(original)]?.ref : undefined;
  function remember(id: string, label?: string) {
    const ref = restaurants.get(id)?.ref ?? randomUUID();
    restaurants.set(id, { ref, name: label });
    known.set(ref, id);
    return ref;
  }
  let recoverable = false;
  let minimum: number | undefined;
  let recoverComparison = false;
  const active = cart?.restaurant_id ? remember(cart.restaurant_id) : undefined;
  try {
    const confirmed = tighten(
      tighten(cart?.constraints ?? {}, input.limits ?? {}),
      scope.limits,
    );
    if (input.assumedBudget && scope.effect !== "read")
      return clarify("budget", true);
    const limits = tighten(confirmed, { budget: input.assumedBudget });
    const facts = verifiedRules(scope, primary);
    if (!facts) return clarify("restriction", true);
    const review = resolveReview(scope, [], limits);
    for (const field of review.concerns) concerns.add(field);
    if (review.concerns.length)
      return clarify(
        review.concerns.includes("allergy") ? "allergy" : review.concerns[0],
        true,
      );
    const rules = facts.map((f) => ({ ...f, ref: randomUUID() }));
    // Swaps stay at the current restaurant. A broader search must leave
    // room for other restaurants, then reprice retained lines in projectOffer.
    const retained = original
      ? cart!.items.filter((l) => l.line_id !== original.line_id)
      : [];
    const ceiling = basketCeiling(limits.budget, units, retained);
    const max = ceiling === undefined ? undefined : ceiling / 100;
    const provisional =
      !!input.assumedBudget ||
      review.provisional.length > 0 ||
      review.preferences.length > 0;
    recoverable = scope.effect === "read" && !provisional && needsTarget;
    // Only generic meal words may remain after accounting for customer rules.
    // Unknown cuisine names and other modifiers must survive unchanged.
    const mealModifier = review.uncovered
      .toLowerCase()
      .split(/[\s,.!?]+/)
      .filter(
        (word) =>
          word &&
          !/^(?:please|show|me|suggest|recommend|find|a|an|some|something|food|meals?|dishes|options|breakfast|lunch|dinner)$/.test(
            word,
          ),
      )
      .join(" ");
    const mealBrowse =
      scope.effect === "read" &&
      !needsTarget &&
      !provisional &&
      !cart &&
      !scope.previous &&
      !input.goals;
    let requestedCuisine: string | undefined;
    // Only explicit preferences may broaden automatically. Do not treat
    // arbitrary modifiers (e.g. religious restrictions) as cuisine names.
    let preferredCuisine = mealBrowse && !request.exactOnly
      ? review.uncovered.trim().match(
          /^(?:i (?:would )?prefer|i'd prefer|preferably) (thai|korean|italian|mexican|japanese|vietnamese|lebanese)(?: food| cuisine| meals?)?\s*[.,!?]*\s*(?:what do you recommend\??)?$/i,
        )?.[1]
      : undefined;
    const orderChoices =
      scope.effect === "add" &&
      !!name &&
      !scope.delegated &&
      !provisional &&
      !cart &&
      !restaurant &&
      !scope.previous;
    // Chat already resolved this amount against a cheaper-only request.
    // Allow terminal matches without changing search, absence or cart policy.
    const [amount] = review.provisional;
    recoverComparison =
      scope.effect === "read" &&
      needsTarget &&
      scope.belowTotal !== undefined &&
      !input.assumedBudget &&
      !review.preferences.length &&
      review.provisional.length === 1 &&
      amount.field === "budget" &&
      amount.value?.amount === scope.belowTotal &&
      limits.budget !== undefined &&
      (limits.budget.amount < scope.belowTotal ||
        (limits.budget.amount === scope.belowTotal &&
          limits.budget.operator === "lt"));
    if (max !== undefined && max < 0) return stop("budget");
    function observe(r: Restaurant, dishes: Dish[], menu?: Menu) {
      const id = r.restaurant_id,
        read = budget.reads;
      remember(id, r.name);
      latest.set(id, read);
      for (const [ref, c] of candidates)
        if (c.restaurant_id === id) candidates.delete(ref);
      const prior =
        original && dishes.find((d) => d.dish_id === original.dish_id);
      if (original && (!menu || !prior || cart?.restaurant_id !== id)) return;
      if (cart?.restaurant_id === id && !menu) return;
      for (const dish of dishes) {
        const match = relevance(request, r, dish);
        if (!match) continue;
        if (
          original &&
          (match.alternative ||
            dish.dish_id === original.dish_id ||
            (scope.milder && dish.spice_level >= prior!.spice_level))
        )
          continue;
        const projected = projectOffer(
          r,
          dish,
          units,
          limits,
          cart,
          menu,
          original?.dish_id,
        );
        if (!projected) continue;
        const alternativeCuisine =
          requestedCuisine && r.cuisine.toLowerCase() !== requestedCuisine
            ? r.cuisine
            : undefined;
        if (alternativeCuisine && request.exactOnly) continue;
        const c = {
          ...projected,
          alternative: match.alternative || !!alternativeCuisine,
          alternativeCuisine,
          shared: match.shared,
          read,
          originalSpice: prior?.spice_level,
        };
        const ref = ledger.record(read, id, c);
        candidates.set(ref, c);
      }
    }
    async function readSearch(f: Filter) {
      seen.push(f);
      budget.read();
      tools.push("search_restaurants");
      const result = await budget.bounded((signal) =>
        call("search_restaurants", f, signal),
      );
      ledger.cover({
        kind: "search",
        filter: { ...f, quantity: units },
        provisional,
        has_more: result.has_more,
        restaurants: result.restaurants.map((r) => r.restaurant_id),
      });
      return result;
    }
    const hasMatch = () => [...candidates.values()].some((c) => !c.alternative);
    let rankNow = false;
    const visible = (c: Candidate) =>
      !c.alternative
        ? minimum === undefined || c.basket_total === minimum
        : (targetChecked || !!c.alternativeCuisine) && !hasMatch();
    // One redirect shared by search and menu. The duplicate already spent
    // a model attempt. It supplies no new evidence or extra read budget.
    let redirected = false;
    function redirectRepeat(kind: "search" | "menu") {
      if (redirected || budget.attempts >= 4) throw new Limit("no_progress");
      redirected = true;
      const canRead = budget.attempts < 3 && budget.reads < 3;
      feedback = [
        `Already checked this ${kind}. Use the existing coverage. Do not repeat it.`,
        [...candidates.values()].some(visible)
          ? "Propose a ranking of relevant visible candidates now if sufficient."
          : "No visible candidates yet. Partial results do not prove absence.",
        canRead
          ? "If a fact is missing, use a different read or stop."
          : "Final decision. Do not read again. Stop if evidence is insufficient.",
      ].join(" ");
    }
    const prior = new Map<string, string>();
    const previousTurns = (input.history ?? []).slice(-3).map((original, i) => {
      const ref = "prior" + i;
      const text = redact(original);
      if (text === original) prior.set(ref, text);
      return { ref, text };
    });
    function context() {
      return {
        now: new Date().toISOString(),
        turns: [...previousTurns, { ref: "current", text }],
        scope: {
          // A related dish is a new choice, never an authorized substitution.
          effect:
            orderChoices && emptyDish && candidates.size
              ? "read"
              : scope.effect,
          delegated: (scope.effect === "add" && scope.delegated) || undefined,
          target: name,
          restaurant,
          cuisine,
          targetChecked,
          previous: scope.previous,
          belowTotal: scope.belowTotal,
          units,
          preferences: input.goals,
          maxOptions,
          limits: structuredClone(confirmed),
          assumedBudget: input.assumedBudget && { ...input.assumedBudget },
          rules: rules.map(({ ref, kind, quote, value }) => ({
            ref,
            kind,
            quote,
            value: structuredClone(value),
          })),
          milder: scope.milder,
          min_spice_level: spice,
          max_spice_level: request.maxSpice,
        },
        cart: { restaurant: active, lines },
        restaurants: [...restaurants.values()],
        candidates: [...candidates]
          .filter(([, c]) => visible(c))
          .map(([ref, c]) => ({
            ref,
            read: c.read,
            dish_id: c.dish_id,
            name: c.name,
            restaurant: restaurants.get(c.restaurant_id)?.ref,
            price: c.price,
            quantity: c.quantity,
            basket: c.basket_total,
            minutes: c.minutes,
            approximate: c.approximate,
            spice: c.spice_level,
            alternative: c.alternative,
            originalSpice: c.originalSpice,
          })),
        coverage: ledger.summary().map((o) => ({
          ...o,
          restaurants: o.restaurants.map((id) => restaurants.get(id)?.ref),
          samples: o.kind === "search",
        })),
        remaining: {
          attempts: 4 - budget.attempts,
          reads: rankNow ? 0 : Math.min(4 - budget.attempts, 3 - budget.reads),
          milliseconds: budget.remaining,
        },
        feedback,
      };
    }
    function reconcileDish(query: string | undefined, dishes: Dish[]) {
      const correction = groundedDish(scope, query, dishes);
      if (!correction || correction === name) return;
      // Re-project the observation without changing the original permission.
      correctedDish = request.dish = name = correction;
      emptyDish = false;
      ledger.invalidateCandidates();
      candidates.clear();
      targetChecked = false;
    }
    async function searchDishes(args: Filter, reserved = false) {
      const f: Filter = {
        ...args,
        ...(input.cheapest && { sort_by: "price" }),
        constraints: limits,
        ...searchTerms(request, args.query, args.cuisine),
        city: args.city?.toLowerCase(),
        min_spice_level: Math.max(spice, args.min_spice_level ?? 0),
        max_price:
          max === undefined
            ? args.max_price
            : Math.min(max, args.max_price ?? max),
      };
      // A model-invented cuisine would force an empty first search.
      if (
        mealBrowse &&
        !budget.reads &&
        !f.query &&
        f.cuisine &&
        !knownCuisine(f.cuisine)
      ) {
        if (!mealModifier && scope.limits.diet) f.cuisine = undefined;
        // A literal customer modifier confirmed by the first cuisine search
        // still governs presentation when the model broadens a later read.
        else if (mealModifier === f.cuisine) requestedCuisine = f.cuisine;
      }
      // Catalogue spice spans 0–5. An explicit full range must not
      // trigger a second target read with the same effective filter.
      if (request.maxSpice !== undefined)
        f.max_spice_level = Math.min(request.maxSpice, f.max_spice_level ?? 5);
      if (f.max_spice_level === 5) delete f.max_spice_level;
      // A repeated empty cuisine lookup may change only the cuisine. Keep
      // the original diet, allergen, price, rating and spice filters.
      if (
        requestedCuisine && !request.exactOnly && !preferredCuisine &&
        !candidates.size && seen.length === 1 && budget.attempts < 4 &&
        (f.cuisine === requestedCuisine || f.query === requestedCuisine)
      ) {
        const first = seen[0];
        preferredCuisine = requestedCuisine;
        const other = await readSearch({ ...first, cuisine: undefined, limit: 3 });
        for (const r of other.restaurants) observe(r, r.matching_dishes);
        rankNow = candidates.size > 0;
        feedback = "The cuisine search was empty. Rank the labelled alternatives without changing restrictions.";
        return;
      }
      if (seen.some((s) => isDeepStrictEqual(s, f))) {
        redirectRepeat("search");
        return;
      }
      const result = await readSearch(f);
      if (reserved) targetRead = budget.reads;
      const filter = { ...f, quantity: units };
      reconcileDish(
        f.query,
        result.restaurants.flatMap((r) => r.matching_dishes),
      );
      // A negative lookup must cover the food itself, not the surrounding
      // conversation. It cannot establish a new positive dish identity.
      const core = input.cheapest ?? dishHypothesis(scope);
      const targeted = checksTarget(
        f,
        core ? { ...request, dish: core } : request,
        max,
        scope.delegated,
      );
      targetChecked ||= targeted;
      const covers = targeted && !result.has_more;
      complete = targeted && !swap && !input.goals && ledger.covers(filter);
      // A later partial read of the same target supersedes an earlier miss.
      // An unrelated alternative search does not replace the target evidence.
      if (targeted && !complete) emptyDish = false;
      unique =
        !restaurant &&
        covers &&
        result.restaurants.length === 1 &&
        result.restaurants[0].matching_dishes.length === 1;
      for (const r of result.restaurants) observe(r, r.matching_dishes);
      if (hasMatch()) complete = emptyDish = false;
      else if (
        complete &&
        name &&
        !restaurant &&
        !cart &&
        !scope.previous &&
        (recoverable || orderChoices)
      )
        emptyDish = true;
      // Keep the exact lookup and its limits. Supply related evidence
      // within the same read budget, leaving the choice to the model.
      if (
        complete &&
        (recoverable || orderChoices) &&
        !request.exactOnly &&
        !restaurant &&
        !candidates.size &&
        f.query &&
        budget.reads < 3
      ) {
        const query = relatedQuery(f.query);
        if (query && !seen.some((s) => s.query === query)) {
          const related = await readSearch({ ...f, query });
          for (const r of related.restaurants) observe(r, r.matching_dishes);
          if (hasMatch()) complete = emptyDish = false;
        }
      }
      feedback =
        complete && !candidates.size
          ? "No eligible matches for this exact search. Stop with proven_absence or explore a related alternative without changing the limits."
          : reserved
            ? "The final search checked the original request. Rank only verified candidates."
            : undefined;
    }
    // Named browsing starts with verified facts, within the same read budget.
    // This lookup cannot supply a ranking, permission or cart edit.
    if (input.cheapest && recoverable) {
      await searchDishes({ query: input.cheapest, limit: 20 });
      if (hasMatch()) {
        // The catalogue sorts eligible dishes before sampling each kitchen.
        // More samples cannot lower this minimum or authorize an edit.
        minimum = Math.min(...[...candidates.values()]
          .filter((c) => !c.alternative).map((c) => c.basket_total));
        rankNow = true;
        correctedDish = input.cheapest;
        feedback = "Rank the lowest-priced verified matches now. Include tied variants when possible.";
      }
    } else if (preferredCuisine) {
      requestedCuisine = preferredCuisine.toLowerCase();
      await searchDishes({ cuisine: requestedCuisine, limit: 10 });
      if (!candidates.size) {
        await searchDishes({ limit: 3 });
        rankNow = candidates.size > 0;
        feedback = "The preferred cuisine was unavailable. Rank only labelled alternatives within the same limits.";
      }
    } else if (input.initialDish && recoverable)
      await searchDishes({ query: input.initialDish, limit: 10 });
    for (;;) {
      try {
        budget.attempt();
        let used: Usage | undefined, d: Decision;
        const reviewBuffer = { args: "" };
        let next: unknown;
        try {
          next = await budget.bounded((signal) =>
            input.provider(
              {
                input: context(),
                reviewBuffer,
                remainingMs: () => budget.remaining,
                usage: (u) => {
                  used = u;
                },
              },
              signal,
            ),
          );
          d = parseDecision(next);
        } catch (error) {
          // Only a complete JSON object can raise a warning. A broken stream
          // or rejected tool never supplies a fact, a read or a permission.
          if (reviewBuffer.args) {
            try {
              next = JSON.parse(reviewBuffer.args);
            } catch {
              next = undefined;
            }
          }
          const reports = reportedWarnings(next, text);
          warningSpan = checkReports(
            reports,
            text,
            rules,
            concerns,
            prior,
            true,
          ).warningSpan;
          throw error;
        } finally {
          usage = combine(usage, used);
        }
        actions.push(d.action);
        if (
          !ledger.matches(binding) ||
          input.text !== primary ||
          input.binding !== binding ||
          binding.scope !== scope
        )
          return clarify("restriction", true);
        const { conflict, warningSpan: span } = checkReports(
          d.rule_observations,
          text,
          rules,
          concerns,
          prior,
        );
        warningSpan = span;
        if (conflict) return clarify(conflict, true);
        if (rankNow && (d.action === "search" || d.action === "menu"))
          throw new InvalidDecision();
        if (
          d.action === "propose" &&
          d.candidates.some(
            ({ rules: refs }) =>
              refs !== undefined &&
              (refs.length !== rules.length ||
                rules.some((r) => !refs.includes(r.ref))),
          )
        )
          throw new InvalidDecision("rules");
        if (d.action === "clarify") {
          const contextRef = d.context;
          if (
            contextRef !== "current" &&
            !lines.some((l) => l.ref === contextRef)
          )
            throw new InvalidDecision("context");
          if (d.field === "unknown" && emptyDish && !candidates.size)
            return stop("proven_absence");
          return clarify(d.field);
        }
        if (d.action === "menu" && !known.has(d.restaurant)) {
          const name = d.restaurant.toLowerCase();
          const matches = [...restaurants.values()].filter(
            (r) => r.name?.toLowerCase() === name,
          );
          if (matches.length !== 1) throw new InvalidDecision();
          d = { ...d, restaurant: matches[0].ref };
        }
        if (
          d.action === "search" &&
          d.args.constraints &&
          !isDeepStrictEqual(tighten(limits, d.args.constraints), limits)
        )
          return clarify("restriction", true);
        // A repair can consume a model turn without using a read. Leave one
        // attempt for the actual proposal after the last possible search.
        const reserved =
          budget.attempts === 3 &&
          needsTarget &&
          !swap &&
          !targetChecked &&
          (d.action === "search" ||
            d.action === "menu" ||
            (!hasMatch() &&
              budget.reads > 0 &&
              (d.action === "propose" ||
                d.reason === "insufficient_evidence")));
        if (d.action === "stop" && !reserved) {
          if (
            emptyDish &&
            !candidates.size &&
            d.reason !== "unsupported_request"
          )
            return finish({
              kind: "stop",
              reason: d.reason,
              emptySearch: true,
            });
          if (d.reason === "proven_absence" && (!complete || candidates.size))
            throw new InvalidDecision();
          if (candidates.size && d.reason === "insufficient_evidence")
            throw new InvalidDecision();
          return stop(d.reason);
        }
        // Spend the last available read on the customer's original target.
        // It counts toward the same limit and still needs a separate proposal.
        // A requested full menu at the exact named venue already checks
        // the target. Repeating a three-dish sample can hide the only fit.
        const targetMenu =
          d.action === "menu" &&
          !!restaurant &&
          restaurants.get(known.get(d.restaurant)!)?.name?.toLowerCase() ===
            restaurant;
        // For a delegated order without a named target, start with the
        // admitted filters. Diet and taste are not literal catalogue names.
        const broad =
          scope.effect === "add" &&
          scope.delegated &&
          !name &&
          !cuisine &&
          !restaurant &&
          !budget.reads &&
          d.action === "search";
        if (broad || (reserved && !targetMenu)) {
          d = {
            action: "search",
            args: {
              query: dishHypothesis(scope) ?? name ?? restaurant,
              limit: 20,
            },
            missing: "dish",
            rule_observations: [],
          };
        }
        if (d.action === "search") {
          await searchDishes(d.args, reserved);
          // The model's warnings were checked before this read. A covering
          // empty search leaves nothing to rank when alternatives were declined.
          if (
            scope.effect === "read" &&
            request.exactOnly &&
            complete &&
            !candidates.size
          )
            return stop("proven_absence");
          continue;
        }
        if (d.action === "menu") {
          const id = known.get(d.restaurant);
          if (!id) throw new InvalidDecision();
          if (
            ledger
              .summary()
              .some((o) => o.kind === "menu" && o.restaurants.includes(id))
          ) {
            redirectRepeat("menu");
            continue;
          }
          budget.read();
          if (reserved) targetRead = budget.reads;
          tools.push("get_menu");
          const menu = await budget.bounded((signal) =>
            call("get_menu", { restaurant_id: id }, signal),
          );
          if (
            id !== menu.restaurant.restaurant_id ||
            menu.dishes.some((d) => d.restaurant_id !== id)
          )
            throw new Limit("stale");
          ledger.cover({
            kind: "menu",
            open: menu.restaurant.is_open,
            filter: { restaurant_id: id, quantity: units, constraints: limits },
            has_more: false,
            restaurants: [id],
          });
          const namedMenu =
            targetMenu && menu.restaurant.name.toLowerCase() === restaurant;
          if (namedMenu) reconcileDish(dishHypothesis(scope), menu.dishes);
          observe(menu.restaurant, menu.dishes, menu);
          if (hasMatch()) emptyDish = false;
          if (namedMenu) targetChecked = true;
          complete = false;
          // A sample cannot establish uniqueness at a named venue. Count even
          // blocked variants in its full menu before accepting an exact add.
          unique = !!(
            namedMenu &&
            restaurant &&
            kitchenNamed(restaurant) === id &&
            menu.dishes.filter((dish) => dish.name.toLowerCase() === name)
              .length === 1
          );
          feedback = swap
            ? "Choose one replacement for " +
              line +
              " with quantity " +
              units +
              "."
            : undefined;
          continue;
        }
        if (
          d.action !== "propose" ||
          d.candidates.length > maxOptions ||
          (d.mode === "add" && scope.effect !== "add") ||
          swap !== (d.mode === "swap") ||
          d.line !== line
        )
          throw new InvalidDecision();
        const offers = d.candidates.map((item) => {
          const c = ledger.resolve(item.ref, binding);
          if (
            !c ||
            !candidates.has(item.ref) ||
            !visible(c) ||
            latest.get(c.restaurant_id) !== c.read ||
            item.quantity !== units
          )
            throw new InvalidDecision("candidates");
          if (d.mode === "add" && needsTarget && !targetChecked)
            throw new InvalidDecision();
          if ((d.mode === "add" || swap) && c.alternative)
            throw new InvalidDecision();
          const reasons = item.reasons.map((code) =>
            proposeReason(code, c, limits, request),
          );
          if (c.alternative)
            reasons.unshift(
              ...alternativeReasons(c.shared, restaurant, c.restaurant),
            );
          const { shared, read, originalSpice, alternativeCuisine, ...offer } = c;
          if (alternativeCuisine)
            reasons.unshift("Different cuisine · " + alternativeCuisine);
          return { ...offer, reasons, reference: item.ref };
        });
        if (
          new Set(offers.map((o) => o.dish_id)).size !== offers.length ||
          new Set(offers.map((o) => o.alternative)).size > 1
        )
          throw new InvalidDecision();
        if (
          d.mode === "add" &&
          !scope.delegated &&
          !unique &&
          restaurant &&
          targetChecked
        )
          return clarify("dish");
        if (
          d.mode === "add" &&
          !scope.delegated &&
          (!unique || offers[0].name.toLowerCase() !== name?.toLowerCase())
        )
          throw new InvalidDecision();
        return finish({
          kind: "offers",
          preferredCuisine,
          offers,
          eligibleCount: new Set(
            [...candidates.values()]
              .filter((c) => !c.alternative)
              .map((c) => c.dish_id),
          ).size,
          mode: d.mode,
          target: original?.line_id,
          originalSpice: candidates.get(offers[0].reference)?.originalSpice,
          complete,
        });
      } catch (error) {
        if (!(error instanceof InvalidDecision)) throw error;
        if (concerns.size) return stop("invalid_decision");
        budget.correct();
        feedback = error.diagnostic.hint;
      }
    }
  } catch (e) {
    if (e instanceof IncompatibleLimits) return clarify(e.field, true);

    const reason = e instanceof Limit ? e.message : "transport";
    if (
      (!recoverable && !recoverComparison) ||
      concerns.size ||
      input.text !== primary ||
      input.binding !== binding ||
      !ledger.matches(binding) ||
      !candidates.size
    )
      return stop(reason);
    // Ignore model output entirely. Only rank observed, still-current direct matches.
    const speed =
      /\b(?:(?:fastest|speed) first|prefer fast delivery|prioritize speed)\b/i.test(
        text,
      );
    const price =
      /\b(?:(?:cheapest|price) first|prefer lower prices?|prioritize price)\b/i.test(
        text,
      );
    const exact = (c: Offer) =>
      Number(c.name.toLowerCase() === name?.toLowerCase());
    const matches: Offer[] = [];
    for (const ref of candidates.keys()) {
      const c = ledger.resolve(ref, binding);
      if (
        !c ||
        c.alternative ||
        (minimum !== undefined && c.basket_total !== minimum) ||
        latest.get(c.restaurant_id) !== c.read ||
        c.quantity !== units
      )
        continue;
      const { shared, read, originalSpice, ...offer } = c;
      matches.push({ ...offer, reference: ref, reasons: ["Verified match"] });
    }
    matches.sort(
      (a, b) =>
        (speed
          ? a.minutes - b.minutes
          : price
            ? a.basket_total - b.basket_total
            : 0) ||
        exact(b) - exact(a) ||
        a.basket_total - b.basket_total ||
        a.minutes - b.minutes ||
        a.dish_id.localeCompare(b.dish_id),
    );
    return matches.length
      ? finish({ kind: "stop", reason, matches: matches.slice(0, maxOptions) })
      : stop(reason);
  }
}
