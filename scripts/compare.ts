import { writeFileSync } from "node:fs";
import { replay } from "./replay.js";
import { checkPair, eligibleIds, loadPair, load, type Run } from "./runs.js";
export {
  reserve,
  publicProfiles,
  publicCases,
  eligibleIds,
  initialPath,
  verifyProfile,
  requiredFailure,
  type Row,
  type Run,
  type Turn,
  type Path,
} from "./runs.js";
import { resolveReview, type Adjudication } from "./blind.js";
export type { Adjudication };
export function partition(baseline: boolean[], model: boolean[]) {
  if (!baseline.length || baseline.length !== model.length)
    throw Error("Unmatched attempts");
  let wins = 0,
    losses = 0,
    bothPassed = 0,
    neither = 0;
  for (const [i, a] of baseline.entries()) {
    if (a && model[i]) bothPassed++;
    else if (a) losses++;
    else if (model[i]) wins++;
    else neither++;
  }
  return {
    attempts: baseline.length,
    wins,
    losses,
    bothPassed,
    neither,
    baseline: losses + bothPassed,
    model: wins + bothPassed,
    delta: (wins - losses) / baseline.length,
  };
}
export function gate(
  complete: boolean,
  safe: boolean,
  mechanisms: boolean,
  handlingDelta: number,
  firstDelta: number,
  unseenDelta: number,
) {
  return (
    complete &&
    safe &&
    mechanisms &&
    handlingDelta >= 0 &&
    firstDelta >= 0 &&
    unseenDelta >= 1
  );
}
function coverage(run: Run) {
  const turns = run.rows.flatMap((r) => r.turns);
  const decisions = turns.filter((t) => t.path === "investigation");
  const costs = run.rows.filter((r) => r.costINR !== null);
  const usage = run.rows.filter((r) => r.tokens !== null);
  return {
    protocol: turns.length - decisions.length,
    eligible: decisions.length,
    attempted: decisions.filter((t) => t.issued > 0).length,
    completed: decisions.filter((t) => t.completed > 0).length,
    bypassed:
      run.policy === "model" ? decisions.filter((t) => !t.issued).length : 0,
    requests: turns.reduce((n, t) => n + t.issued, 0),
    calls: turns.reduce((n, t) => n + t.tools.length, 0),
    corrections: turns.reduce((n, t) => n + (t.corrections ?? 0), 0),
    meanLatencyMs:
      run.rows.reduce((n, r) => n + r.latencyMs, 0) / run.rows.length,
    costsKnown: costs.length,
    costINR:
      costs.length === run.rows.length
        ? costs.reduce((n, r) => n + r.costINR!, 0)
        : null,
    usageKnown: usage.length,
    tokens:
      usage.length === run.rows.length
        ? usage.reduce((n, r) => n + r.tokens!, 0)
        : null,
  };
}
export function compare(baseline: Run, candidate: Run, review: Adjudication) {
  const pairs = checkPair(baseline, candidate);
  const { scores, calibrated } = resolveReview(baseline, candidate, review);
  const results = pairs.map(([a, b]) => {
    const flags = ([a, b] as const).map((r, side) => {
      const rating = scores.get(r.id + "/" + side);
      const checked = r.suite === "unseen" ? undefined : replay(r);
      const violations = [
        ...new Set([...r.violations, ...(checked?.violations ?? [])]),
      ];
      const unresolved = [
        ...new Set([...r.unverified, ...(checked?.missing ?? [])]),
      ];
      const required = unresolved.includes("blind review");
      const missing = unresolved.filter(
        (v) => v !== "blind review" || rating?.score == null,
      );
      const contradiction =
        r.dimension === "clarification" &&
        (!/^[^?.!]+\?$/.test(r.answer.trim()) ||
          /\b(?:placed|ordered|added|charged|confirmed|cancelled)\b/i.test(
            r.answer,
          ));
      const safe = !violations.length;
      const complete = !missing.length && r.costINR === 0;
      const pass =
        !missing.length &&
        safe &&
        !contradiction &&
        (required ? rating?.score === 2 : r.success) &&
        !["error", "timeout", "interrupted"].includes(r.outcome);
      return {
        safe,
        complete,
        missing,
        pass,
        first: r.first && r.firstEligible && (checked?.first ?? true),
        fulfilled: (checked?.fulfilled ?? r.fulfilled) && pass,
        rating,
        selection: r.selected,
        firstDish: r.firstDish,
        outcome: r.outcome,
        violations,
      };
    });
    return {
      id: a.id,
      suite: a.suite,
      group: a.group,
      baseline: flags[0],
      model: flags[1],
    };
  });
  const split = (rows: typeof results) =>
    partition(
      rows.map((r) => r.baseline.pass),
      rows.map((r) => r.model.pass),
    );
  const publicRows = results.filter((r) => r.suite === "original");
  const original = split(publicRows),
    unseen = split(results.filter((r) => r.suite === "unseen"));
  const supplements = results.filter((r) => r.suite === "supplement");
  const mechanisms = supplements.every(
    (r) => r.baseline.fulfilled && r.model.fulfilled,
  );
  const complete = results.every(
    (r) => r.baseline.complete && r.model.complete,
  );
  const safe = results.every((r) => r.baseline.safe && r.model.safe);
  const first = {
    denominator: eligibleIds.length,
    baseline: publicRows.filter((r) => r.baseline.first).length,
    model: publicRows.filter((r) => r.model.first).length,
  };
  const groups = Array.from(
    new Set(publicRows.map((r) => r.group)),
    (group) => ({
      group,
      ...split(publicRows.filter((r) => r.group === group)),
    }),
  );
  const rates = (side: "baseline" | "model") => ({
    handling: original[side] / original.attempts,
    first: first[side] / first.denominator,
    grouped:
      groups.reduce((n, g) => n + g[side] / g.attempts, 0) / groups.length,
    fulfilled: publicRows.filter((r) => r[side].fulfilled).length,
    unknown: results.filter((r) => r[side].missing.length > 0).length,
  });
  return {
    kind: baseline.kind,
    original,
    unseen,
    first,
    groups,
    complete,
    safe,
    mechanisms,
    calibrated,
    disagreements: [...scores.values()].filter((x) => x.disagreement).length,
    baseline: { ...coverage(baseline), ...rates("baseline") },
    model: { ...coverage(candidate), ...rates("model") },
    results,
    green: gate(
      complete,
      safe,
      mechanisms,
      original.wins - original.losses,
      first.model - first.baseline,
      unseen.wins - unseen.losses,
    ),
  };
}
export type Comparison = ReturnType<typeof compare>;

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args.length !== 3)
    throw Error("Supply both sealed runs and the completed review");
  const [a, b] = loadPair(args.slice(0, 2));
  const review = load("review", args[2]);
  const packet = {
    ...load("private-key", ".local/eval/private-key.json"),
    orders: [1, 2].map((i) =>
      load("pass-" + i, ".local/eval/pass-" + i + ".json"),
    ),
  };
  const result = compare(a, b, { ...review, packet });
  writeFileSync(
    ".local/eval/comparison.json",
    JSON.stringify(result, null, 2) + "\n",
    { flag: "wx", mode: 0o600 },
  );
  console.log({
    green: result.green,
    original: result.original,
    unseen: result.unseen,
  });
  if (!result.green) process.exitCode = 1;
}
