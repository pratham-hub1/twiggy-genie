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
const common = { rule_observations: z.array(observation).max(24) };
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
  remainingMs?: () => number;
  usage: (u: Usage) => void;
};
export class InvalidDecision extends Error {}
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
