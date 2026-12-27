import { z } from "zod";
import { isDeepStrictEqual } from "node:util";
import type { Turn } from "./turns.js";
import type { Option } from "./options.js";
import type { tools } from "../mcp/tools.js";
import { expectedSelection, type SelectionBinding } from "../cart/selection.js";
import { version } from "../cart/service.js";
import { budget, type Limits } from "../catalogue/service.js";
import { compare, operator } from "../catalogue/eta.js";
import { label, money, paise } from "../values.js";

type Preview = Extract<
  ReturnType<typeof tools.preview_order.output.parse>,
  { ok: true }
>["data"];
export type OfferTerms = Pick<
  SelectionBinding,
  "minSpice" | "maxSpice" | "cuisine" | "minRating"
>;
export type OfferPrompt = {
  id: string;
  kind: "choice" | "switch";
  options: Option[];
  terms: OfferTerms;
  limits: Limits;
  version: string;
  destinationRevision: string;
  offer_id: string;
  issued?: number;
  expires?: number;
};
export type LivePrompt =
  | OfferPrompt
  | { id: string; kind: "confirm"; preview: Preview }
  | { id: string; kind: "extra"; firstEvent: string; preview: Preview };

export function isLive(p: Pending): p is LivePrompt {
  return (
    p.kind === "choice" ||
    p.kind === "switch" ||
    p.kind === "confirm" ||
    p.kind === "extra"
  );
}

// Used by both durable claim and response. Ordinary messages from the web
// client may include the current prompt ID without answering the question.
export function classifyReply(event: Turn, p?: LivePrompt) {
  const text = event.text.trim().toLowerCase();
  const stale = { kind: "stale" } as const;
  if (event.prompt_id && event.prompt_id !== p?.id) return stale;
  const choice = text.match(/^(?:choose|option|pick)\s+(\d+)$/);
  const no = /^(no|no thanks)[.!]?$/.test(text);
  const yes = affirmative(text);
  const place = /^place it[.!]?$/.test(text);
  if (!choice && !yes && !no && !place) return { kind: "message" } as const;
  if (!p || !isLive(p) || !event.prompt_id) return stale;
  if (no) return { kind: "decline" } as const;
  if (p.kind === "choice") {
    const index = choice ? Number(choice[1]) - 1 : -1;
    if (!p.options?.[index]) return { kind: "range" } as const;
    return { kind: "choice", index } as const;
  }
  if (p.kind === "switch") return yes ? ({ kind: "switch" } as const) : stale;
  if (!yes && !place) return stale;
  if (p.kind === "extra" && p.firstEvent === event.event_id) return stale;
  return { kind: p.kind } as const;
}
export const affirmative = (text: string) =>
  /^(yes|yes please|confirm)[.!]?$/i.test(text.trim());

// Revision replies have their own guarded path. Never default an undisclosed operator.
const time = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("max_duration"),
    minutes: z.int().nonnegative(),
    operator,
  }),
  z.strictObject({
    kind: z.literal("arrive_by"),
    at: z.iso.datetime({ offset: true }),
    operator,
  }),
]);
const bounds = z.strictObject({
  budget: budget.optional(),
  delivery: time.optional(),
});
const revisionTerms = z.strictObject({
  before: bounds,
  changes: bounds,
  cart: version.extend({ restaurant_id: label }),
  destinationRevision: label,
  quote: expectedSelection.omit({ pending_constraints: true }),
});
export type RevisionTerms = z.output<typeof revisionTerms>;
const stamp = z.int().nonnegative();
const context = {
  owner: z.uuid(),
  request: z.uuid(),
  id: z.uuid(),
  issued: stamp,
  acknowledged: stamp,
  expires: stamp,
};
const revisionRecord = z.strictObject({
  kind: z.literal("revision"),
  owner: z.uuid(),
  request: z.uuid(),
  event_id: z.uuid(),
  prompt_id: z.uuid(),
  terms: revisionTerms,
});
const proposal = z.discriminatedUnion("kind", [
  z.strictObject({ ...context, kind: z.literal("interpretation"), budget }),
  z.strictObject({
    ...context,
    kind: z.literal("comparison"),
    bounds: z.strictObject({
      amount: money.optional(),
      minutes: z.int().nonnegative().optional(),
    }),
  }),
  z.strictObject({
    ...context,
    kind: z.literal("revision"),
    terms: revisionTerms,
  }),
  z.strictObject({
    ...context,
    kind: z.literal("revision_switch"),
    terms: revisionTerms,
    prior: revisionRecord,
  }),
]);
export type Pending = LivePrompt | z.output<typeof proposal>;
export type RevisionOffer = {
  question: Extract<Pending, { kind: "revision" | "revision_switch" }>;
  spice: number;
  displayed: boolean;
};
type Bounds = RevisionTerms["before"];
type Quote = RevisionTerms["quote"];

function deadline(d: NonNullable<Bounds["delivery"]>) {
  return d.kind === "arrive_by" ? Date.parse(d.at) : d.minutes;
}
function misses(b: Bounds, q: Quote, now: number) {
  const d = b.delivery;
  return {
    budget:
      !!b.budget &&
      !compare(
        paise(q.basket_total),
        paise(b.budget.amount),
        b.budget.operator,
      ),
    delivery:
      !!d &&
      !compare(
        d.kind === "arrive_by"
          ? now + q.basket_minutes * 60000
          : q.basket_minutes,
        deadline(d),
        d.operator,
      ),
  };
}

// Input is a verified projected basket. A suggestion has no edit authority.
export function revisionQuestion(before: Bounds, quote: Quote, now: number) {
  const missing = misses(before, quote, now);
  if (missing.delivery)
    return {
      kind: "ask",
      fields: missing.budget ? ["budget", "delivery"] : ["delivery"],
    } as const;
  if (missing.budget)
    return {
      kind: "propose",
      budget: { amount: quote.basket_total, operator: "lte" },
    } as const;
  return { kind: "none" } as const;
}

function wider(
  old: number,
  op: "lt" | "lte",
  next: number,
  nextOp: "lt" | "lte",
) {
  // Compare the last permitted paise, whole minute or timestamp millisecond.
  return next - Number(nextOp === "lt") > old - Number(op === "lt");
}
export function revisionChanges(
  before: Bounds,
  requested: Bounds,
  quote: Quote,
  now: number,
) {
  const changes: Bounds = {};
  const b = requested.budget,
    d = requested.delivery;
  if (
    b &&
    before.budget &&
    wider(
      paise(before.budget.amount),
      before.budget.operator,
      paise(b.amount),
      b.operator,
    )
  )
    changes.budget = b;
  if (
    d &&
    before.delivery &&
    d.kind === before.delivery.kind &&
    wider(
      deadline(before.delivery),
      before.delivery.operator,
      deadline(d),
      d.operator,
    )
  )
    changes.delivery = d;
  const missing = revisionQuestion({ ...before, ...changes }, quote, now);
  if (missing.kind === "ask") return missing;
  if (missing.kind === "propose") {
    if (b) return { kind: "ask", fields: ["budget"] } as const;
    changes.budget = missing.budget;
  }
  return changes.budget || changes.delivery ? changes : undefined;
}

export function describeRevision({ question }: RevisionOffer) {
  const { before, changes, quote: q, cart } = question.terms;
  const budget = (b: NonNullable<Bounds["budget"]>) =>
    (b.operator === "lt" ? "under" : "up to") + " ₹" + b.amount;
  const time = (d: NonNullable<Bounds["delivery"]>) =>
    d.kind === "arrive_by"
      ? (d.operator === "lt" ? "before " : "by ") + d.at
      : (d.operator === "lt" ? "under " : "within ") + d.minutes + " minutes";
  const item =
    q.quantity +
    " × " +
    q.dish_name +
    " from " +
    q.restaurant_name +
    " at ₹" +
    q.unit_price +
    " each";
  const terms = [
    changes.budget &&
      "basket maximum from " +
        budget(before.budget!) +
        " to " +
        budget(changes.budget),
    changes.delivery &&
      "delivery limit from " +
        time(before.delivery!) +
        " to " +
        time(changes.delivery),
  ]
    .filter(Boolean)
    .join(" and ");
  const cross = cart.restaurant_id !== q.restaurant_id;
  return {
    outcome: question.kind,
    text:
      (question.kind === "revision_switch"
        ? "Replace your entire current cart with " +
          item +
          " and change the " +
          terms +
          "?"
        : "Add " +
          item +
          " and change the " +
          terms +
          "?" +
          (cross
            ? " Replacing your cart requires a separate confirmation."
            : "")) +
      " Resulting basket ₹" +
      q.basket_total +
      ". Estimated delivery " +
      q.basket_minutes +
      " minutes (" +
      (q.location_basis === "address"
        ? "saved address"
        : "approximate city reference") +
      ").",
  };
}
function validRevision(
  { before, changes, cart, quote: q }: RevisionTerms,
  now: number,
) {
  const b = changes.budget,
    d = changes.delivery;
  if (!b && !d) return false;
  if (
    b &&
    (!before.budget ||
      !wider(
        paise(before.budget.amount),
        before.budget.operator,
        paise(b.amount),
        b.operator,
      ))
  )
    return false;
  if (
    d &&
    (!before.delivery ||
      before.delivery.kind !== d.kind ||
      !wider(
        deadline(before.delivery),
        before.delivery.operator,
        deadline(d),
        d.operator,
      ))
  )
    return false;
  const target = q.lines.find((l) => l.dish_id === q.dish_id);
  if (
    !target ||
    (cart.restaurant_id !== q.restaurant_id &&
      (q.lines.length !== 1 || target.quantity !== q.quantity)) ||
    target.quantity < q.quantity ||
    target.unit_price !== q.unit_price ||
    new Set(q.lines.map((l) => l.dish_id)).size !== q.lines.length ||
    q.lines.reduce((sum, l) => sum + paise(l.unit_price) * l.quantity, 0) !==
      paise(q.basket_total)
  )
    return false;
  const fail = misses(
    { budget: b ?? before.budget, delivery: d ?? before.delivery },
    q,
    now,
  );
  return !fail.budget && !fail.delivery;
}

const signedReply = z.strictObject({
  event_id: z.uuid(),
  prompt_id: z.uuid(),
  owner: z.uuid(),
  text: z.string(),
});

// Interpret only an authenticated owner turn against server-held terms.
// This pure result records meaning. Single use belongs to the owner/event
// claim and later registration, never to a boolean supplied by a client.
export function consentFor(
  event: Turn & { owner: string },
  pending: Pending | undefined,
  now: number,
) {
  const deny = { kind: "denied" } as const;
  const p = proposal.safeParse(pending).data;
  if (
    !p ||
    !Number.isSafeInteger(now) ||
    !signedReply.safeParse(event).success ||
    !affirmative(event.text) ||
    p.owner !== event.owner ||
    p.id !== event.prompt_id ||
    event.event_id === p.request ||
    p.acknowledged < p.issued ||
    p.acknowledged - p.issued >= 30000 ||
    now < p.acknowledged ||
    p.expires !== p.acknowledged + 300000 ||
    now >= p.expires
  )
    return deny;
  const record = {
    owner: p.owner,
    request: p.request,
    prompt_id: p.id,
    event_id: event.event_id,
  };
  if (p.kind === "interpretation")
    return { ...record, kind: p.kind, budget: p.budget } as const;
  if (p.kind === "comparison") {
    if (p.bounds.minutes === undefined && p.bounds.amount === undefined)
      return deny;
    return { ...record, kind: p.kind, bounds: p.bounds } as const;
  }
  if (
    Date.parse(p.terms.quote.expires_at) !== p.expires ||
    !validRevision(p.terms, now)
  )
    return deny;
  if (p.kind === "revision")
    return { ...record, kind: p.kind, terms: p.terms } as const;
  const prior = p.prior;
  if (
    prior.owner !== p.owner ||
    prior.request !== p.request ||
    prior.prompt_id === p.id ||
    prior.event_id === event.event_id ||
    prior.event_id === p.request ||
    p.terms.cart.restaurant_id === p.terms.quote.restaurant_id ||
    !isDeepStrictEqual(prior.terms, p.terms)
  )
    return deny;
  return { ...record, kind: "switch", terms: p.terms, prior } as const;
}
