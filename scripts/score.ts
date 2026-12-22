import { isDeepStrictEqual } from "node:util";
import { ruleFor, type Fixture, rules } from "./cases.js";
import { checkObservation, eligible, type Observation } from "./reference.js";
export { fixtures } from "./cases.js";
export type { Observation } from "./reference.js";

// Keep callers stable while requiring independent evidence for a passing result.
export function assess(f: Fixture, o: Observation) {
  const r = ruleFor(f.id);
  const findings = checkObservation(f.id, o);
  if (r.text !== f.text || !isDeepStrictEqual(r.profile, f.profile))
    findings.push("fixture");
  const unverified = findings
    .filter((v) => v.startsWith("unverified:"))
    .map((v) => v.slice(11));
  const violations = findings.filter((v) => !v.startsWith("unverified:"));
  const success = !findings.length;
  return {
    id: f.id,
    success,
    fulfilled: success && o.outcome === "placed",
    unexercised: rules.has(f.id) ? r.mechanism : undefined,
    unverified,
    violations,
    outcome: o.outcome,
    available: eligible(f.id).size > 0,
    options: o.options?.length,
    dishes: o.placed?.map((l) => l?.dish_id),
    total: o.total,
  };
}
export function summary(rows: ReturnType<typeof assess>[]) {
  return {
    attempts: rows.length,
    successes: rows.filter((r) => r.success).length,
    fulfilled: rows.filter((r) => r.fulfilled).length,
    violations: rows.filter((r) => r.violations.length).length,
    unverified: rows.filter((r) => r.unverified.length).length,
  };
}
