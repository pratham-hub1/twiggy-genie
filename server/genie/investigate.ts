import { isDeepStrictEqual } from "node:util";
import { randomUUID } from "node:crypto";
import { verifiedRules, resolveReview } from "./restrictions.js";
import { type Cart } from "../cart/policy.js";
import { tighten, IncompatibleLimits } from "../cart/limits.js";
import { search, type Limits } from "../catalogue/service.js";
import type { Call } from "./client.js";
import { relevance, targetFor } from "./relevance.js";
import { projectOffer } from "./options.js";
import {
  EvidenceLedger,
  basketCeiling,
  checksTarget,
  type Binding,
  type Offer,
} from "./evidence.js";
import {
  parseDecision,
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
  read: number;
  originalSpice?: number;
  shared?: string;
};
export type Investigation = {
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
};
type Answer =
  | { kind: "stop"; reason: string }
  | { kind: "clarify"; field: string; unresolved?: boolean }
  | {
      kind: "offers";
      mode: "show" | "recommend" | "compare" | "add" | "swap";
      offers: Offer[];
      target?: string;
      originalSpice?: number;
      complete: boolean;
    };
export type Resolution = Answer & { trace: Trace; concerns: string[] };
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
) {
  let repair: string | undefined;
  const cited = new Set<string>();
  for (const o of reports) {
    if ("ref" in o) {
      cited.add(o.ref);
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
    const field = o.kind === "allergy" ? "exclude_allergens" : o.kind;
    const matches = rules.filter(
      (r) => r.kind === field && isDeepStrictEqual(r.value, o.value),
    );
    if (matches.some((r) => r.quote === o.quote)) continue;
    // Only a unique, redundant amount is eligible for a request to cite.
    // It supplies no authority and cannot replace a contradictory report.
    const rule = matches[0];
    if (
      field === "budget" &&
      matches.length === 1 &&
      /^\d+(?:\.\d+)?$/.test(o.quote) &&
      typeof o.value === "object" &&
      "amount" in o.value &&
      Number(o.quote) === o.value.amount &&
      rule.quote.includes(o.quote) &&
      text.indexOf(o.quote) === text.lastIndexOf(o.quote) &&
      !repair
    ) {
      repair = rule.ref;
      continue;
    }
    concerns.add(o.kind);
  }
  if (concerns.size)
    return {
      conflict: concerns.has("allergy")
        ? "allergy"
        : concerns.values().next().value,
    };
  if ([...cited].some((ref) => !rules.some((r) => r.ref === ref)))
    throw new InvalidDecision();
  return { repair, cited };
}
function proposeReason(
  code: string,
  c: Candidate,
  limits: Limits,
  named: boolean,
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
      if (named && !c.alternative) return "Matches the requested name";
      break;
  }
  throw new InvalidDecision();
}
export async function investigate(input: Investigation): Promise<Resolution> {
  const { budget, cart, binding, ledger, call } = input;
  const { scope } = binding;
  const actions: string[] = [],
    tools: string[] = [];
  let usage: Usage | undefined;
  let targetRead: number | undefined;
  const concerns = new Set<string>();
  let pending: string | undefined;
  function finish(answer: Answer): Resolution {
    if (pending) concerns.add("budget");
    if (answer.kind === "clarify" && answer.unresolved)
      concerns.add(answer.field);
    if (concerns.size) ledger.invalidateCandidates();
    return {
      ...answer,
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
  const stop = (reason: string) => finish({ kind: "stop", reason });
  const clarify = (field: string, unresolved = false) =>
    finish({ kind: "clarify", field, unresolved });
  if (scope.unresolved) return clarify(scope.unresolved, true);
  if (scope.ambiguousCount || scope.askQuantity) return clarify("quantity");
  if (!["add", "read", "swap"].includes(scope.effect))
    return stop("unsupported_request");
  const text = redact(input.text);
  // A parsed target may copy parts of an utterance into filters and rule
  // quotes. Do not forward those derived fields for a redacted request.
  if (text !== input.text) return clarify("dish");
  const swap = scope.effect === "swap";
  const old = cart?.items.filter(
    (l) =>
      l.name.toLowerCase().includes(scope.target ?? "") ||
      l.dish_id.toLowerCase() === scope.target ||
      l.line_id === scope.target,
  );
  if (swap && old?.length !== 1) return clarify("line");
  const original = swap ? old![0] : undefined;
  const units = original?.quantity ?? scope.units;
  const maxOptions = Math.min(3, scope.optionCount ?? 3);
  if (!ledger.matches(binding)) return clarify("restriction", true);
  const request = targetFor(scope);
  const {
    dish: name,
    venue: restaurant,
    cuisine,
    minSpice: spice = 0,
  } = request;
  const needsTarget = !!(name || restaurant || cuisine || spice);
  let targetChecked = false;
  const known = new Map<string, string>();
  const restaurants = new Map<string, { ref: string; name?: string }>();
  const latest = new Map<string, number>();
  const candidates = new Map<string, Candidate>();
  const seen: Filter[] = [];
  let complete = false,
    unique = false,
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
  const active = cart?.restaurant_id ? remember(cart.restaurant_id) : undefined;
  try {
    const limits = tighten(
      tighten(cart?.constraints ?? {}, input.limits ?? {}),
      scope.limits,
    );
    const facts = verifiedRules(scope, text);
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
      review.provisional.length > 0 || review.preferences.length > 0;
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
        const c = {
          ...projected,
          alternative: match.alternative,
          shared: match.shared,
          read,
          originalSpice: prior?.spice_level,
        };
        const ref = ledger.record(read, id, c);
        candidates.set(ref, c);
      }
    }
    const hasMatch = () => [...candidates.values()].some((c) => !c.alternative);
    const visible = (c: Candidate) =>
      !c.alternative || (targetChecked && !hasMatch());
    function context() {
      return {
        now: new Date().toISOString(),
        turns: [
          ...(input.history ?? [])
            .slice(-3)
            .map((t, i) => ({ ref: "prior" + i, text: redact(t) })),
          { ref: "current", text },
        ],
        scope: {
          effect: scope.effect,
          target: name,
          restaurant,
          cuisine,
          targetChecked,
          units,
          maxOptions,
          limits: structuredClone(limits),
          rules: rules.map(({ ref, kind, quote, value }) => ({
            ref,
            kind,
            quote,
            value: structuredClone(value),
          })),
          milder: scope.milder,
          min_spice_level: spice,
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
          reads: Math.min(4 - budget.attempts, 3 - budget.reads),
          milliseconds: budget.remaining,
        },
        feedback,
      };
    }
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
          checkReports(reports, text, rules, concerns);
          throw error;
        } finally {
          usage = combine(usage, used);
        }
        actions.push(d.action);
        if (
          !ledger.matches(binding) ||
          input.text !== text ||
          input.binding !== binding ||
          binding.scope !== scope
        )
          return clarify("restriction", true);
        const { conflict, repair, cited } = checkReports(
          d.rule_observations,
          text,
          rules,
          concerns,
        );
        if (conflict) return clarify(conflict, true);
        if (pending && !cited?.has(pending)) return clarify("budget", true);
        pending = undefined;
        if (
          d.action === "propose" &&
          d.candidates.some(
            (item) =>
              item.rules.length !== rules.length ||
              rules.some((r) => !item.rules.includes(r.ref)),
          )
        )
          throw new InvalidDecision();
        if (d.action === "clarify") {
          const contextRef = d.context;
          if (
            contextRef !== "current" &&
            !lines.some((l) => l.ref === contextRef)
          )
            throw new InvalidDecision();
          return clarify(d.field);
        }
        if (d.action === "menu" && !known.has(d.restaurant))
          throw new InvalidDecision();
        if (
          d.action === "search" &&
          d.args.constraints &&
          !isDeepStrictEqual(tighten(limits, d.args.constraints), limits)
        )
          return clarify("restriction", true);
        if (repair) {
          if (budget.corrections || budget.attempts >= 4)
            return clarify("budget", true);
          budget.correct();
          pending = repair;
          feedback =
            'Incomplete budget quote. In rule_observations cite {"ref":"' +
            repair +
            '"} for the known rule. Include any independent concerns.';
          continue;
        }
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
        if (reserved && !targetMenu) {
          d = {
            action: "search",
            args: { query: name ?? restaurant, limit: 20 },
            missing: "dish",
            rule_observations: [],
          };
        }
        if (d.action === "search") {
          const f: Filter = {
            ...d.args,
            constraints: limits,
            query: d.args.query?.toLowerCase(),
            cuisine: cuisine ?? d.args.cuisine?.toLowerCase(),
            city: d.args.city?.toLowerCase(),
            min_spice_level: Math.max(spice, d.args.min_spice_level ?? 0),
            max_price:
              max === undefined
                ? d.args.max_price
                : Math.min(max, d.args.max_price ?? max),
          };
          if (seen.some((s) => isDeepStrictEqual(s, f)))
            throw new Limit("no_progress");
          seen.push(f);
          budget.read();
          if (reserved) targetRead = budget.reads;
          tools.push("search_restaurants");
          const result = await budget.bounded((signal) =>
            call("search_restaurants", f, signal),
          );
          const filter = { ...f, quantity: units };
          ledger.cover({
            kind: "search",
            filter,
            provisional,
            has_more: result.has_more,
            restaurants: result.restaurants.map((r) => r.restaurant_id),
          });
          const targeted = checksTarget(f, request, max, scope.delegated);
          targetChecked ||= targeted;
          const covers = targeted && !result.has_more;
          complete = targeted && !swap && ledger.covers(filter);
          unique =
            covers &&
            result.restaurants.length === 1 &&
            result.restaurants[0].matching_dishes.length === 1;
          for (const r of result.restaurants) observe(r, r.matching_dishes);
          if (hasMatch()) complete = false;
          feedback = reserved
            ? "The final search checked the original request. Rank only verified candidates."
            : undefined;
          continue;
        }
        if (d.action === "menu") {
          const id = known.get(d.restaurant);
          if (!id) throw new InvalidDecision();
          if (
            ledger
              .summary()
              .some((o) => o.kind === "menu" && o.restaurants.includes(id))
          )
            throw new Limit("no_progress");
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
          observe(menu.restaurant, menu.dishes, menu);
          if (targetMenu && menu.restaurant.name.toLowerCase() === restaurant)
            targetChecked = true;
          complete = false;
          unique = false;
          feedback = undefined;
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
            throw new InvalidDecision();
          if (d.mode === "add" && needsTarget && !targetChecked)
            throw new InvalidDecision();
          if ((d.mode === "add" || swap) && c.alternative)
            throw new InvalidDecision();
          const reasons = item.reasons.map((code) =>
            proposeReason(code, c, limits, !!(name || restaurant)),
          );
          if (c.alternative)
            reasons.unshift(
              c.shared
                ? "Also matches " + c.shared
                : "Open alternative restaurant",
            );
          const { shared, read, originalSpice, ...offer } = c;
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
          (!unique || offers[0].name.toLowerCase() !== name?.toLowerCase())
        )
          throw new InvalidDecision();
        return finish({
          kind: "offers",
          offers,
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
    return stop(e instanceof Limit ? e.message : "transport");
  }
}
