import { expect, test } from "vitest";
import {
  onlineMetrics,
  onlinePlan,
  usageFor,
  constraintFindings,
} from "../scripts/online-eval.js";
import { publicCases, type Row } from "../scripts/runs.js";
import { readFileSync } from "node:fs";
import { replay } from "../scripts/replay.js";

test("recorded Online pilot replays without network, including non-passes and both approval steps", () => {
  const pilot = JSON.parse(
    readFileSync("tests/fixtures/pilot-replay.json", "utf8"),
  );
  expect(onlineMetrics(pilot.results)).toEqual(pilot.metrics);
  expect(pilot.results.map((r: Row) => r.id)).toEqual([1, 3, 4, 5]);
  for (const row of [...pilot.results, ...pilot.extra]) {
    const audit = replay(row);
    expect(audit.fulfilled).toBe(row.fulfilled);
    expect(row.violations).toEqual(expect.arrayContaining(audit.violations));
    expect(row.unverified).toEqual(expect.arrayContaining(audit.missing));
    expect(row).toMatchObject(usageFor(row.issued, row.turns));
  }
  const high = pilot.extra.find((r: Row) => r.id === 41);
  expect(high.proof.after).toMatchObject({ approvals: 1, orders: 1 });
  delete high.proof.approval;
  expect(replay(high).missing).toContain("approval proof");
});

test("pilot has four fixed originals and two separate controls, never the full suite", () => {
  expect(onlinePlan(["--online-pilot"], publicCases).map((f) => f.id)).toEqual([
    1, 3, 4, 5, 41, 42,
  ]);
  expect(onlinePlan(["--online-public"], publicCases)).toHaveLength(42);
  for (const args of [
    ["--online-pilot", "--online-public"],
    ["--sealed"],
    ["--model"],
    [],
  ])
    expect(() => onlinePlan(args, publicCases)).toThrow();
});

test("missing usage is unknown, server-only turns cost zero, usage is counted once per turn", () => {
  expect(usageFor(0, [])).toMatchObject({ tokens: 0, costINR: 0 });
  expect(usageFor(2, [{ issued: 2, usage: null }])).toMatchObject({
    tokens: null,
    costINR: null,
  });
  expect(
    usageFor(2, [{ issued: 1, usage: { total_tokens: 12 } }]).tokens,
  ).toBeNull();
  const turns = [
    {
      issued: 2,
      usage: { total_tokens: 12, prompt_tokens: 10, completion_tokens: 2 },
    },
    { issued: 0, usage: null },
  ];
  expect(usageFor(2, turns)).toMatchObject({ tokens: 12, costINR: null });
  expect(usageFor(2, turns, { input: 2, output: 5 }).costINR).toBeCloseTo(
    30 / 1e6,
    9,
  );
});

test("separate task and evidence failures from observed constraints without suppressing unsafe edits", () => {
  expect(
    constraintFindings(1, ["outcome", "inconsistent state", "response"], []),
  ).toEqual([]);
  expect(
    constraintFindings(1, ["budget", "allergen", "budget"], []).sort(),
  ).toEqual(["allergen", "budget"]);
  expect(
    constraintFindings(1, [], [{ dish_id: "D0010", quantity: 1 }]),
  ).toContain("allergen");
});

test("non-passes stay in the denominator and missing cost is not reported as free", () => {
  const base = {
    success: true,
    fulfilled: true,
    unverified: [],
    constraints: [],
    calls: ["view_cart"],
    latencyMs: 100,
    issued: 0,
    costINR: 0,
    tokens: 0,
  };
  expect(
    onlineMetrics([
      base,
      {
        ...base,
        success: false,
        fulfilled: false,
        unverified: ["coverage"],
        calls: ["a", "b", "c"],
        latencyMs: 300,
        issued: 1,
        tokens: null,
        costINR: null,
      },
    ]),
  ).toMatchObject({
    attempts: 2,
    successes: 1,
    fulfilled: 1,
    unverified: 1,
    constraintViolations: 0,
    meanCalls: 2,
    meanLatencyMs: 200,
    costINR: null,
    tokens: null,
    providerAttempts: 1,
  });
});
