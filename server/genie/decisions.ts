import { z } from "zod";
import { budget, search } from "../catalogue/service.js";
import { delivery } from "../catalogue/eta.js";
import { allergens, diet, label } from "../values.js";
import type { Usage } from "./provider.js";

const field = z.enum([
  "dish",
  "restaurant",
  "quantity",
  "line",
  "preference",
  "budget",
  "delivery",
  "diet",
  "allergy",
  "negation",
  "unknown",
]);
const missing = z.enum([
  "dish",
  "restaurant",
  "price",
  "timing",
  "alternatives",
]);
// JSON Schema cannot express trim(). Check the advertised length before
// normalization and require a non-space character in both representations.
const searchLabel = z
  .string()
  .min(1)
  .max(label.maxLength!)
  .regex(/^\s*[^\s\x00][^\x00]*$/)
  .pipe(label)
  .optional();

// Lightning can refine discovery. The dispatcher owns identity, location,
// applied constraints and the price ceiling. Keep the generic union compatible.
export const modelSearch = search
  .pick({
    min_rating: true,
    min_spice_level: true,
    max_spice_level: true,
    limit: true,
  })
  .extend({ query: searchLabel, cuisine: searchLabel });
const observation = z.strictObject({
  turn: label,
  quote: z
    .string()
    .min(1)
    .max(1200)
    .refine((s) => !!s.trim()),
  kind: z.enum([
    "diet",
    "allergy",
    "budget",
    "delivery",
    "negation",
    "unknown",
  ]),
  value: z.union([
    diet,
    allergens,
    budget,
    delivery,
    z.literal("negated"),
    z.literal("unresolved"),
  ]),
});
// A newly noticed concern is a question, never a source of permission.
const concern = observation.omit({ value: true });
const unresolved = (entry: z.output<typeof concern>) => ({
  ...entry,
  value: "unresolved" as const,
});

// Both accepted and rejected actions must point to customer words.
export function allergyQuote(text: string, quote: string) {
  const word = /[\p{L}\p{M}\p{N}]/u;
  if (!word.test(quote)) return;
  for (
    let start = text.indexOf(quote);
    start >= 0;
    start = text.indexOf(quote, start + 1)
  ) {
    const end = start + quote.length;
    if (word.test(text[start - 1] ?? "") || word.test(text[end] ?? ""))
      continue;
    const complete =
      text.indexOf(quote) === text.lastIndexOf(quote) &&
      /(?:^|[.,;!?])\s*$/.test(text.slice(0, start)) &&
      /^\s*(?:$|[.,;!?])/.test(text.slice(end));
    return { start, end, complete };
  }
}
// A failed action can still contain an independently checkable warning.
// Never return an action, refs, or unchecked fields from this path.
const rejectedAllergy = z.strictObject({
  kind: z.literal("allergy"),
  ref: label.optional(),
  turn: label.optional(),
  quote: observation.shape.quote,
  value: z.union([label, allergens]),
});
export function reportedWarnings(raw: unknown, text: string) {
  if (!raw || typeof raw !== "object") return [];
  const reports: unknown[] =
    "rule_observations" in raw && Array.isArray(raw.rule_observations)
      ? [...raw.rule_observations]
      : [];
  if ("new_concerns" in raw && Array.isArray(raw.new_concerns)) {
    for (const item of raw.new_concerns) {
      const parsed = concern.strip().safeParse(item);
      if (parsed.success) reports.push(unresolved(parsed.data));
    }
  }
  return reports.flatMap<z.output<typeof observation>>((entry) => {
    const result = observation.safeParse(entry);
    if (result.success) {
      if (result.data.kind === "allergy") return [result.data];
      return result.data.turn === "current" && text.includes(result.data.quote)
        ? [result.data]
        : [];
    }
    // A failed tool can carry a full customer quote beside an invented
    // reference. Keep a typed list only for comparison with a verified rule.
    const warning = rejectedAllergy.safeParse(entry);
    if (!warning.success) return [];
    const { turn, quote } = warning.data;
    if (!turn && !allergyQuote(text, quote)?.complete) return [];
    return [
      {
        turn: turn ?? "current",
        kind: "allergy",
        quote,
        value: Array.isArray(warning.data.value)
          ? warning.data.value
          : "unresolved",
      },
    ];
  });
}
const common = {
  new_concerns: z.array(concern).max(24).optional(),
  // Older callers can still supply observations. Validate rather than discard them.
  rule_observations: z
    .array(z.union([z.strictObject({ ref: label }), observation]))
    .max(24)
    .default([]),
};
const candidate = z.strictObject({
  ref: label,
  quantity: z.int().min(1).max(100),
  rules: z.array(label).max(24).optional(),
  reasons: z
    .array(
      z.enum([
        "price",
        "budget",
        "delivery",
        "spice",
        "milder",
        "name",
        "open",
      ]),
    )
    .min(1)
    .max(7),
});
// A one-dish proposal carries every write field explicitly, without a ranking list.
const pick = z.strictObject({
  ...common,
  mode: z.literal("add"),
  ...candidate.omit({ reasons: true }).shape,
  reason: candidate.shape.reasons.element,
});
export const singleProposal = {
  add: pick,
  swap: pick.extend({ mode: z.literal("swap"), line: label }),
};
export function singleEffect(scope: unknown) {
  if (!scope || typeof scope !== "object" || !("effect" in scope)) return;
  if (scope.effect === "swap") return "swap";
  if (
    scope.effect === "add" &&
    "delegated" in scope &&
    scope.delegated === true
  )
    return "add";
}
export const decision = z
  .discriminatedUnion("action", [
    z.strictObject({
      ...common,
      action: z.literal("search"),
      args: search,
      missing,
    }),
    z.strictObject({
      ...common,
      action: z.literal("menu"),
      restaurant: label,
      missing,
    }),
    z.strictObject({
      ...common,
      action: z.literal("propose"),
      mode: z.enum(["show", "recommend", "compare", "add", "swap"]),
      line: label.optional(),
      candidates: z.array(candidate).min(1).max(3),
    }),
    z.strictObject({
      ...common,
      action: z.literal("clarify"),
      field,
      context: z.string().regex(/^(current|line[1-9][0-9]*)$/),
    }),
    z.strictObject({
      ...common,
      action: z.literal("stop"),
      reason: z.enum([
        "insufficient_evidence",
        "unsupported_request",
        "proven_absence",
      ]),
    }),
  ])
  .refine(
    (d) =>
      d.action !== "propose" ||
      ((d.mode === "swap") === (d.line !== undefined) &&
        (!(d.mode === "swap" || d.mode === "add") ||
          d.candidates.length === 1) &&
        (d.mode !== "compare" || d.candidates.length >= 2) &&
        new Set(d.candidates.map((c) => c.ref)).size === d.candidates.length),
  );
// Legacy citations remain validated on input. Neither adapter requests them.
export function modelParameters(schema: z.ZodType, reuse = false) {
  return z.toJSONSchema(schema, {
    io: "input",
    target: "draft-7",
    reused: reuse ? "ref" : "inline",
    override({ jsonSchema }) {
      if (!jsonSchema.properties) return;
      delete jsonSchema.properties.rules;
      delete jsonSchema.properties.rule_observations;
    },
  });
}
export type Decision = z.output<typeof decision>;

export function availableActions(input: Record<string, unknown>) {
  const { remaining, restaurants, candidates, scope, coverage, cart } = input;
  // A complete restaurant list can still have partial menus.
  const request = scope as {
    targetChecked?: boolean;
    maxOptions?: number;
    effect?: string;
    target?: string;
    restaurant?: string;
    preferences?: unknown;
  } | undefined;
  const searched =
    request?.targetChecked &&
    Array.isArray(candidates) &&
    candidates.length >= (request.maxOptions ?? 3) &&
    Array.isArray(coverage) &&
    coverage.some((row) => row.kind === "search" && row.has_more === false);
  // A named browse can rank a full spread of eligible kitchens now.
  // This neither proves menu completeness nor authorizes a substitution.
  const readyToRank =
    searched &&
    request.effect === "read" &&
    request.target &&
    !request.restaurant &&
    !request.preferences &&
    !(
      cart &&
      typeof cart === "object" &&
      "restaurant" in cart &&
      cart.restaurant
    ) &&
    new Set(candidates.map((c) => c.restaurant).filter(Boolean)).size >=
      (request.maxOptions ?? 3);
  // A swap keeps the current kitchen. Search samples cannot price the retained lines.
  const swap = singleEffect(scope) === "swap";
  const menuChecked =
    swap &&
    cart &&
    typeof cart === "object" &&
    "restaurant" in cart &&
    Array.isArray(coverage) &&
    coverage.some(
      (row) => row.kind === "menu" && row.restaurants.includes(cart.restaurant),
    );
  const read = !(
    remaining &&
    typeof remaining === "object" &&
    "reads" in remaining &&
    remaining.reads === 0
  );
  const available = decision.options.map(({ shape: { action } }) => {
    switch (action.value) {
      case "search":
        return read && !swap && !searched;
      case "menu":
        return (
          read &&
          !readyToRank &&
          !menuChecked &&
          (!Array.isArray(restaurants) || restaurants.length > 0)
        );
      case "propose":
        return !Array.isArray(candidates) || candidates.length > 0;
      default:
        return true;
    }
  });
  return available;
}
export type DecisionContext = {
  input: Record<string, unknown>;
  // Per-attempt buffer. Never serialize into the next request or trace.
  reviewBuffer?: { args: string };
  remainingMs?: () => number;
  usage: (u: Usage) => void;
};
// Only these constants can reach a correction. Never forward Zod issues,
// provider exception messages, unknown property names or rejected values.
const corrections = {
  decision: [
    "invalid_decision",
    "decision",
    "Return one supported decision with its required fields or stop.",
  ],
  action: [
    "extra_action",
    "action",
    "Omit action when using a named function. Select one function only.",
  ],
  args: [
    "invalid_container",
    "args",
    "Use a native object for args, without JSON string encoding.",
  ],
  candidates: [
    "invalid_candidates",
    "candidates",
    "Choose 1 to scope.maxOptions distinct visible candidate refs with the displayed quantities. Never exceed 3.",
  ],
  reasons: [
    "invalid_reasons",
    "candidates.reasons",
    "In reasons choose one verified fact such as price, delivery or spice. Use milder only for a verified less spicy swap.",
  ],
  context: [
    "invalid_context",
    "context",
    "Set context to current or a visible cart line ref, never a sentence.",
  ],
  rules: [
    "invalid_rules",
    "candidates.rules",
    "Omit rules. The server applies the verified limits.",
  ],
  observations: [
    "invalid_container",
    "new_concerns",
    "Omit new_concerns unless a restriction is missing or disputed. Use an array of {turn, quote, kind} with current or a visible prior turn.",
  ],
  nested: [
    "misplaced_missing",
    "args.missing",
    "Put one missing category beside args. Remove args.missing.",
  ],
  missing: [
    "invalid_missing",
    "missing",
    "Choose one category from dish, restaurant, price, timing or alternatives.",
  ],
  owned: [
    "server_owned",
    "args",
    "Omit profile, city, price and restriction fields. The server applies trusted limits.",
  ],
  unsupported: [
    "unsupported_field",
    "args",
    "Use only supported search filters. Omit unknown fields.",
  ],
  query: [
    "invalid_filter",
    "args.query",
    "Use a nonempty dish or venue name or omit query.",
  ],
  cuisine: [
    "invalid_filter",
    "args.cuisine",
    "Use a nonempty cuisine name or omit cuisine.",
  ],
  min_rating: [
    "invalid_filter",
    "args.min_rating",
    "Use a numeric rating from 0 to 5 or omit it.",
  ],
  min_spice_level: [
    "invalid_filter",
    "args.min_spice_level",
    "Use an integer from 0 to 5 or omit it.",
  ],
  max_spice_level: [
    "invalid_filter",
    "args.max_spice_level",
    "Use an integer from 0 to 5 or omit it.",
  ],
  limit: [
    "invalid_filter",
    "args.limit",
    "Use an integer from 1 to 20 or omit limit.",
  ],
} as const;
export class InvalidDecision extends Error {
  readonly diagnostic;
  constructor(key: keyof typeof corrections = "decision") {
    super("Invalid decision");
    const [category, path, hint] = corrections[key];
    this.diagnostic = { category, path, hint };
  }
}

const ownedFilters = new Set([
  "diet",
  "exclude_allergens",
  "city",
  "max_price",
  "constraints",
  "profile",
  "owner",
  "budget",
  "delivery",
  "allergens",
  "user_id",
  "identity",
]);
const filterKeys = modelSearch.keyof().options;

// Classify only issues from the selected schema. A valid generic filter
// must not be blamed for a failure in a sibling field.
export function invalidArguments(error: z.ZodError): InvalidDecision {
  for (const issue of error.issues) {
    const [root, field] = issue.path;
    if (root !== "args") continue;
    if (issue.code === "unrecognized_keys" && issue.path.length === 1) {
      if (issue.keys.includes("missing")) return new InvalidDecision("nested");
      if (issue.keys.some((key) => ownedFilters.has(key)))
        return new InvalidDecision("owned");
      return new InvalidDecision("unsupported");
    }
    if (field === undefined) return new InvalidDecision("args");
    if (typeof field === "string" && ownedFilters.has(field))
      return new InvalidDecision("owned");
    const known = filterKeys.find((key) => key === field);
    if (known) return new InvalidDecision(known);
  }
  for (const issue of error.issues) {
    if (issue.path[0] === "candidates") {
      if (issue.path[2] === "reasons") return new InvalidDecision("reasons");
      if (issue.path[2] === "rules") return new InvalidDecision("rules");
      return new InvalidDecision("candidates");
    }
    if (issue.path[0] === "context") return new InvalidDecision("context");
    if (
      issue.path[0] === "rule_observations" ||
      issue.path[0] === "new_concerns"
    )
      return new InvalidDecision("observations");
    if (issue.path.length !== 1) continue;
    if (issue.path[0] === "missing") return new InvalidDecision("missing");
  }
  return new InvalidDecision();
}

export function parseDecision(input: unknown): Decision {
  const parsed = decision.safeParse(input);
  if (!parsed.success) throw invalidArguments(parsed.error);
  const { new_concerns, ...action } = parsed.data;
  if (new_concerns)
    action.rule_observations.push(...new_concerns.map(unresolved));
  return action;
}
export class Limit extends Error {}
export class TurnBudget {
  attempts = 0;
  reads = 0;
  calls = 0;
  corrections = 0;
  private readonly start: number;
  constructor(private readonly now = () => performance.now()) {
    this.start = now();
  }
  get elapsed() {
    return Math.max(0, Math.ceil(this.now() - this.start));
  }
  get remaining() {
    return 45_000 - this.elapsed;
  }
  ensure() {
    if (this.remaining <= 0) throw new Limit("timeout");
  }
  attempt() {
    this.ensure();
    if (this.attempts >= 4) throw new Limit("attempt_limit");
    this.attempts++;
  }
  correct() {
    if (this.corrections || this.attempts >= 4)
      throw new Limit("invalid_decision");
    this.corrections++;
  }
  read() {
    this.ensure();
    if (this.reads >= 3 || this.attempts >= 4) throw new Limit("read_limit");
    this.reads++;
  }
  mcp() {
    if (this.calls >= 10) throw new Limit("call_limit");
    this.calls++;
  }
  async bounded<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> {
    this.ensure();
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => {
          reject(new Limit("timeout"));
          controller.abort();
        },
        Math.max(1, this.remaining),
      );
    });
    try {
      const result = await Promise.race([run(controller.signal), timeout]);
      this.ensure();
      return result;
    } finally {
      clearTimeout(timer);
    }
  }
}
