import { z } from "zod";
import { constraints, budget, type Limits } from "../catalogue/service.js";
import { tags } from "../catalogue/seed.js";
import { randomUUID } from "node:crypto";
import { tighten } from "../cart/limits.js";
import { money } from "../values.js";
import { admit, type Scope } from "./permission.js";
import { targetFor } from "./relevance.js";
import {
  budgetCorrection as correction,
  resolveReview,
  type Review,
} from "./restrictions.js";
import type { Turn } from "./turns.js";
import type { Goals } from "./comparison.js";

// No offers, model rule refs, comparison permissions or mutation authority
// cross this boundary. All cached subjects require a fresh investigation.
const exclusionSource = z
  .strictObject({
    event: z.uuid(),
    start: z.int().min(0),
    end: z.int().max(1200),
    tag: z.enum(tags),
    scope: z.literal("request"),
  })
  .refine((s) => s.start < s.end);
const stored = z
  .object({
    origin: z.uuid(),
    event: z.uuid(),
    subject: z.object({
      exactOnly: z.boolean().optional(),
      dish: z.string().optional(),
      venue: z.string().optional(),
      cuisine: z.string().optional(),
      minSpice: z.number().optional(),
      maxSpice: z.int().min(0).max(5).optional(),
    }),
    units: z.int().min(1).max(100),
    limits: constraints,
    provisional: budget.optional(),
    preferences: z.object({
      minutes: z.int().nonnegative().optional(),
      amount: money.optional(),
    }),
    concerns: z.array(z.string()),
    diner: z
      .strictObject({
        id: z.uuid(),
        event: z.uuid(),
        expires: z.int().positive(),
        tag: z.enum(tags),
        end: z.int().min(1).max(1200),
      })
      .optional(),
    warning: z
      .strictObject({
        event: z.uuid(),
        start: z.int().min(0),
        end: z.int().max(1200),
      })
      .refine((s) => s.start < s.end)
      .optional(),
    exclusionSources: z.array(exclusionSource).max(tags.length).optional(),
  })
  .refine(({ exclusionSources, limits, concerns, warning, diner, event }) => {
    const keys = new Set(exclusionSources?.map((s) => s.tag));
    return (
      (!warning || concerns.includes("allergy")) &&
      (!diner ||
        (!warning &&
          diner.event === event &&
          concerns.length === 1 &&
          concerns[0] === "allergy")) &&
      keys.size === (exclusionSources?.length ?? 0) &&
      [...keys].every((tag) => limits.exclude_allergens?.includes(tag))
    );
  });
export type RequestState = z.infer<typeof stored>;

// This question can only tighten the current request. Keep it entirely
// outside cart consent and never resume a command from an earlier event.
export function dinerQuestion(
  request: RequestState,
  tag: (typeof tags)[number],
  end: number,
) {
  request.diner = {
    id: randomUUID(),
    event: request.event,
    tag,
    end,
    expires: Date.now() + 300_000,
  };
  return {
    outcome: "clarify",
    text: `Should I exclude ${tag.replaceAll("_", " ")} from everything in this order?`,
  };
}

export function answerDiner(request: RequestState, event: Turn) {
  const pending = request.diner!;
  const yes = /^yes(?: please)?[.!]?$/i.test(event.text);
  const separate = /^they are not eating this order[.!]?$/i.test(event.text);
  if (
    (!yes && !separate) ||
    event.prompt_id !== pending.id ||
    event.event_id === pending.event ||
    Date.now() >= pending.expires
  )
    return dinerQuestion(request, pending.tag, pending.end);
  if (yes) {
    request.limits = tighten(request.limits, {
      exclude_allergens: [pending.tag],
    });
    if (!request.exclusionSources?.some((s) => s.tag === pending.tag))
      (request.exclusionSources ??= []).push({
        event: pending.event,
        start: 0,
        end: pending.end,
        tag: pending.tag,
        scope: "request",
      });
  }
  delete request.diner;
  request.concerns = [];
  return {
    outcome: "clarify",
    text: yes
      ? `I’ll exclude ${pending.tag.replaceAll("_", " ")} for this order. What would you like?`
      : "I’ll keep your existing restrictions. What would you like?",
  };
}

// Keep the first supporting customer span per active tag. These pointers
// explain an existing restriction and never supply permission or new policy.
export function rememberExclusions(
  request: RequestState,
  event: Turn,
  scope: Scope,
) {
  for (const o of scope.observations) {
    if (
      o.field !== "exclude_allergens" ||
      o.relationship !== "additional" ||
      event.text.slice(o.start, o.end) !== o.quote
    )
      continue;
    for (const tag of tags) {
      if (
        !o.value.includes(tag) ||
        !request.limits.exclude_allergens?.includes(tag) ||
        request.exclusionSources?.some((s) => s.tag === tag)
      )
        continue;
      (request.exclusionSources ??= []).push({
        event: event.event_id,
        start: o.start,
        end: o.end,
        tag,
        scope: "request",
      });
    }
  }
}

export function restoreRequest(value: unknown) {
  return stored.safeParse(value).data;
}

const more =
  /^(?:aur options|more options|show(?: me)? more(?: options)?|what else|other options)[?!.]?$/i;
const count =
  /^make (?:it|that) (?:\d+|one|two|three|four|five|six|ten)[.!]?$/i;
const instead = /^([\p{L} ]+) instead[.!]?$/iu;
const browsing =
  /^(?:please )?(?:show|suggest|recommend|find|list|compare|browse)\b/i;
const newMeal = /\b(?:breakfast|lunch|dinner|new request)\b/i;
// Require the whole residual request to refer to the previous set. In
// particular, never turn a compound edit into a follow-up search.
function refinement(scope: Scope, review: Review, text: string) {
  if (scope.effect !== "read" || scope.unresolved || review.concerns.length)
    return;
  if (
    /^(?:show (?:me )?)?only (?:those|these|the ones|the options)(?: that (?:arrive|come|cost))?[.!?]?$/i.test(
      review.uncovered,
    ) &&
    (scope.limits.delivery || scope.limits.budget) &&
    !review.provisional.length &&
    !review.preferences.length
  )
    return { kind: "subset" } as const;
  const price =
    /^(?:(?:show me|find me) )?(?:something |anything |any )?cheaper(?: options?)?(?: than (?:₹|rs\.?|inr)\s*(\d+(?:\.\d{1,2})?))?(?: please)?[.!?]?$/i.exec(
      text,
    );
  if (!price) return;
  if (!price[1]) return { kind: "cheaper" } as const;
  const amount = money.safeParse(Number(price[1]));
  if (amount.success && amount.data > 0)
    return { kind: "cheaper", amount: amount.data } as const;
}
const hasSubject = (s: RequestState["subject"]) =>
  !!(s.dish || s.venue || s.cuisine || s.minSpice);
export const requestSafety = (limits?: Limits): Limits => ({
  ...(limits?.diet && { diet: limits.diet }),
  ...(limits?.exclude_allergens && {
    exclude_allergens: limits.exclude_allergens,
  }),
});

export function advanceRequest(
  previous: RequestState | undefined,
  review: Review,
  event: Turn,
  refining = false,
): RequestState {
  const scope = admit(
    review.uncovered.replace(/ for (?:dinner|lunch|breakfast)[.!]?$/i, ""),
    null,
  );
  const change = correction.test(event.text);
  const quantity = count.test(event.text);
  const alternate = instead.exec(event.text);
  const selected = alternate
    ? targetFor(admit("show " + alternate[1], null))
    : targetFor(scope);
  const repeat =
    !!previous &&
    !newMeal.test(event.text) &&
    hasSubject(selected) &&
    // JSONB omits undefined properties. Compare actual predicates.
    previous.subject.dish === selected.dish &&
    previous.subject.venue === selected.venue &&
    previous.subject.cuisine === selected.cuisine &&
    previous.subject.minSpice === selected.minSpice &&
    previous.subject.maxSpice === selected.maxSpice;
  const related =
    !!previous &&
    (refining ||
      more.test(event.text) ||
      quantity ||
      change ||
      !!alternate ||
      repeat);
  const subject = related && !alternate ? previous.subject : selected;
  // A fresh, explicitly priced search restates its own basket ceiling.
  // Active cart and confirmed conversation constraints are intersected later.
  const inherited = related
    ? { ...previous.limits }
    : requestSafety(previous?.limits);
  const restated =
    repeat && browsing.test(event.text) && !!review.effective.budget;
  if (restated) delete inherited.budget;
  const limits = tighten(inherited, review.effective);
  const preferences: Goals = related ? { ...previous.preferences } : {};
  for (const o of review.preferences) {
    if (o.field === "budget" && o.value) preferences.amount = o.value.amount;
    if (o.field === "delivery" && o.value.kind === "max_duration")
      preferences.minutes = o.value.minutes;
  }
  let provisional =
    related && !change && !restated ? previous.provisional : undefined;
  const concerns = new Set([...(previous?.concerns ?? []), ...review.concerns]);
  if (review.provisional.length) {
    const [o] = review.provisional;
    if (
      review.provisional.length === 1 &&
      o.field === "budget" &&
      o.value?.operator &&
      o.scope !== "item" &&
      o.relationship === "provisional" &&
      hasSubject(subject) &&
      !/\b(?:not|unless|except|instead|or|each|per|if)\b/i.test(event.text)
    ) {
      provisional = { amount: o.value.amount, operator: o.value.operator };
    } else concerns.add("budget");
  }
  return {
    origin: related ? previous.origin : event.event_id,
    exclusionSources: previous?.exclusionSources,
    warning: previous?.warning,
    event: event.event_id,
    subject,
    units: related && !quantity ? previous.units : scope.units,
    limits,
    preferences,
    provisional,
    concerns: [...concerns],
  };
}

export function holdConcern(
  request: RequestState | undefined,
  event: Turn,
  concerns: string[],
  held: Limits = {},
): RequestState {
  return {
    origin: request?.origin ?? event.event_id,
    exclusionSources: request?.exclusionSources,
    warning: request?.warning,
    event: event.event_id,
    units: request?.units ?? 1,
    subject: request?.subject ?? {},
    preferences: request?.preferences ?? {},
    limits: tighten(request?.limits ?? {}, requestSafety(held)),
    concerns: [...new Set([...(request?.concerns ?? []), ...concerns])],
  };
}

type DiscoveryInput = {
  scope: Scope;
  priceAnswer?: number;
  primary: string;
  goals?: Goals;
  now: number;
  hasCart: boolean;
  singleDish?: string;
};
export function discoveryRequest(
  previous: RequestState | undefined,
  event: Turn,
  input: DiscoveryInput,
) {
  const { now, hasCart } = input;
  let { scope, primary } = input;
  const initial = resolveReview(scope, [], {});
  const refine =
    input.priceAnswer !== undefined
      ? { kind: "cheaper" as const, amount: input.priceAnswer }
      : refinement(scope, initial, event.text);
  const change = correction.exec(event.text);
  const quantity = count.test(event.text);
  const follow =
    !!refine ||
    more.test(event.text) ||
    !!change ||
    !!instead.exec(event.text) ||
    quantity;
  if (follow && !previous) return quantity ? undefined : "clarify";
  if (quantity && hasCart) {
    if (
      input.singleDish &&
      previous?.subject.dish === input.singleDish &&
      !previous.provisional &&
      !Object.keys(previous.limits).length
    )
      return;
    return "clarify";
  }
  if (
    !follow &&
    (scope.effect !== "read" ||
      /^(?:add|order|swap|remove|replace|get me)\b/i.test(event.text) ||
      (!browsing.test(event.text) && !hasSubject(targetFor(scope))))
  )
    return;
  if (change) {
    primary = change[1];
    scope = admit(primary, null, now);
    if (!scope.limits.budget) return "clarify";
  }
  const review = change ? resolveReview(scope, [], {}) : initial;
  if (change && previous?.limits.budget && review.effective.budget) {
    const before = previous.limits.budget,
      after = review.effective.budget;
    if (
      after.amount > before.amount ||
      (after.amount === before.amount &&
        before.operator === "lt" &&
        after.operator === "lte")
    )
      return "clarify";
  }
  const request = advanceRequest(
    previous,
    refine?.kind === "cheaper" ? { ...review, provisional: [] } : review,
    event,
    !!refine,
  );
  if (!follow) {
    // Preserve the dispatcher's exact counts, including an ambiguity just
    // resolved by an explicit portions/options reply. Never replay the command.
    request.units = scope.units;
    if (
      !review.provisional.length &&
      !/ for (?:dinner|lunch|breakfast)[.!]?$/i.test(primary)
    )
      request.subject = targetFor(scope);
    request.preferences = { ...request.preferences, ...input.goals };
  }
  if (
    request.units < 1 ||
    request.units > 100 ||
    !Number.isInteger(request.units)
  )
    return "clarify";
  if (!hasSubject(request.subject) && newMeal.test(event.text))
    return { request, scope, primary, missingSubject: true };
  if (!hasSubject(request.subject))
    return follow || review.provisional.length ? "clarify" : undefined;
  if (request.concerns.length) return { request, scope, primary };
  scope.effect = "read";
  scope.discovery = request.subject;
  if (follow) scope.target = request.subject.dish;
  scope.units = request.units;
  return { request, scope, primary, refine };
}

export function requestLimits(request: RequestState) {
  return tighten(
    request.limits,
    request.provisional ? { budget: request.provisional } : {},
  );
}
