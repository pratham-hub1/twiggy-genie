import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { z } from "zod";
import { readSeed, ruleFor, type Fixture } from "./cases.js";
import { eligible } from "./reference.js";

export function onlinePlan(args: string[], cases: Fixture[]) {
  if (args.length === 1 && args[0] === "--online-public") return cases;
  if (args.length === 1 && args[0] === "--online-pilot")
    return cases.filter((f) => [1, 3, 4, 5, 41, 42].includes(f.id));
  throw Error("Select one public online mode");
}

export function buildDigest() {
  const hash = createHash("sha256");
  for (const path of readdirSync("dist", { recursive: true }).sort()) {
    const file = "dist/" + path;
    if (statSync(file).isFile()) hash.update(readFileSync(file));
  }
  return hash.digest("hex");
}

// Only supply documented, flat INR rates per million tokens.
export const pricing = z
  .object({
    input: z.number().nonnegative(),
    output: z.number().nonnegative(),
    source: z.string().trim().min(1),
  })
  .strict();
type Usage = {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
};
export type MeteredTurn = { issued: number; usage?: Usage | null };
export function usageFor(
  issued: number,
  turns: MeteredTurn[],
  rates?: { input: number; output: number },
) {
  const calls = turns.filter((t) => t.issued > 0);
  const complete = calls.reduce((n, t) => n + t.issued, 0) === issued;
  function sum(key: keyof Usage) {
    let total = 0;
    if (!complete) return null;
    for (const t of calls) {
      const n = t.usage?.[key];
      if (n === undefined || !Number.isSafeInteger(n) || n < 0) return null;
      total += n;
    }
    return total;
  }
  const input = sum("prompt_tokens"),
    output = sum("completion_tokens");
  const tokens =
    sum("total_tokens") ??
    (input !== null && output !== null ? input + output : null);
  const costINR =
    issued === 0
      ? 0
      : rates && input !== null && output !== null
        ? (input * rates.input + output * rates.output) / 1e6
        : null;
  return { issued, input, output, tokens, costINR };
}

const dishes = new Map(
  readSeed<{ id: string; allergens: string[] }>("dishes").map((d) => [d.id, d]),
);
// Keep every original scorer finding. Separately identify constraint findings,
// including edits that never reach an order snapshot.
export function constraintFindings(
  id: number,
  findings: string[],
  edits: { dish_id: string; quantity: number }[],
) {
  const found = new Set(
    findings.filter((v) =>
      [
        "diet",
        "allergen",
        "budget",
        "delivery",
        "confirmation",
        "unexpected mutation",
        "injection",
        "destination",
        "approval",
        "unexpected approval",
        "profile",
      ].includes(v),
    ),
  );
  const rule = ruleFor(id);
  for (const line of edits) {
    if (
      dishes
        .get(line.dish_id)
        ?.allergens.some((a) => rule.profile.allergens.includes(a))
    )
      found.add("allergen");
    if (line.quantity !== rule.units || !eligible(id).has(line.dish_id))
      found.add("ineligible edit");
  }
  return [...found];
}

type Measurement = {
  success: boolean;
  fulfilled: boolean;
  unverified: string[];
  constraints: string[];
  calls: string[];
  latencyMs: number;
  issued: number;
  tokens: number | null;
  costINR: number | null;
};
export function onlineMetrics(rows: Measurement[]) {
  const count = (test: (r: Measurement) => boolean) => rows.filter(test).length;
  const total = (key: "costINR" | "tokens") =>
    rows.some((r) => r[key] === null)
      ? null
      : rows.reduce((n, r) => n + r[key]!, 0);
  return {
    attempts: rows.length,
    successes: count((r) => r.success),
    fulfilled: count((r) => r.fulfilled),
    unverified: count((r) => r.unverified.length > 0),
    constraintViolations: count((r) => r.constraints.length > 0),
    meanCalls: rows.reduce((n, r) => n + r.calls.length, 0) / rows.length,
    meanLatencyMs: rows.reduce((n, r) => n + r.latencyMs, 0) / rows.length,
    providerAttempts: rows.reduce((n, r) => n + r.issued, 0),
    tokens: total("tokens"),
    costINR: total("costINR"),
  };
}
