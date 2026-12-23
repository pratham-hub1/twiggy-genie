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
// A failed action can still contain an independently checkable warning.
// Never return an action, refs, or unchecked fields from this path.
export function reportedWarnings(raw: unknown, text: string) {
  if (
    !raw ||
    typeof raw !== "object" ||
    !("rule_observations" in raw) ||
    !Array.isArray(raw.rule_observations)
  )
    return [];
  return raw.rule_observations.flatMap((entry) => {
    const result = observation.safeParse(entry);
    if (
      !result.success ||
      result.data.turn !== "current" ||
      !text.includes(result.data.quote)
    )
      return [];
    return [result.data];
  });
}
const common = {
  rule_observations: z
    .array(z.union([z.strictObject({ ref: label }), observation]))
    .max(24),
};
const candidate = z.strictObject({
  ref: label,
  quantity: z.int().min(1).max(100),
  rules: z.array(label).max(24),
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
      context: label,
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
export type Decision = z.output<typeof decision>;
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
  observations: [
    "invalid_container",
    "rule_observations",
    "Use a native array for rule_observations with exact current-turn evidence.",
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
    if (issue.path.length !== 1) continue;
    if (issue.path[0] === "missing") return new InvalidDecision("missing");
    if (issue.path[0] === "rule_observations" && issue.code === "invalid_type")
      return new InvalidDecision("observations");
  }
  return new InvalidDecision();
}

export function parseDecision(input: unknown): Decision {
  const parsed = decision.safeParse(input);
  if (!parsed.success) throw invalidArguments(parsed.error);
  return parsed.data;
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
    return 30000 - this.elapsed;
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
