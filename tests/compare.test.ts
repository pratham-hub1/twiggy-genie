import { test, expect } from "vitest";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  compare,
  gate,
  partition,
  reserve,
  type Run,
  type Row,
  type Adjudication,
} from "../scripts/compare.js";
import { blind, digest, calibrated, type Rating } from "../scripts/blind.js";
import { replay } from "../scripts/replay.js";

// Real sanitized public observations. Only synthetic pairs get simulated model metadata.
const captured: Row[] = JSON.parse(
  readFileSync("docs/evidence/development-v1.json", "utf8"),
).rows;
function evidenceRows(policy: Run["policy"]) {
  const rows = structuredClone(captured);
  for (const row of rows) {
    if (policy === "model" && row.path === "investigation") {
      const t = row.turns[0];
      const actions: string[] = row
        .proof!.reads.filter((x) => x.turn === 0)
        .map((x) => (x.name === "get_menu" ? "menu" : "search"));
      actions.push(
        row.outcome === "clarify"
          ? "clarify"
          : row.first || row.proof!.observation.options.length
            ? "propose"
            : "stop",
      );
      Object.assign(t, {
        issued: actions.length,
        completed: actions.length,
        actions,
      });
      row.proof!.inputsInspected = actions.length;
      row.tokens = 12 * actions.length;
    }
    if (row.id === 4) {
      row.dimension = "clarification";
      row.answer = row.proof!.observation.question =
        "Which meal would you prefer?";
      row.success = false;
      row.unverified = ["blind review"];
    }
  }
  return rows;
}
function pair() {
  function run(policy: "offline" | "model"): Run {
    const rows = evidenceRows(policy);
    for (let id = 43; id <= 66; id++) {
      const model = policy === "model",
        success = id <= 60 || (model && id === 61);
      rows.push({
        id,
        suite: "unseen",
        request: "Synthetic " + id,
        group: "synthetic",
        path: "investigation",
        success,
        fulfilled: false,
        firstEligible: false,
        first: false,
        violations: [],
        unverified: [],
        outcome: success ? "verified" : "miss",
        turns: [
          {
            path: "investigation",
            issued: +model,
            completed: +model,
            actions: model ? ["propose"] : [],
            tools: ["view_cart"],
            stop: "end",
          },
        ],
        actions: [],
        latencyMs: 10,
        costINR: 0,
        tokens: model ? 12 : 0,
        answer: "Synthetic response",
        facts: [],
      });
    }
    return {
      policy,
      kind: "synthetic",
      manifest: "fixtures",
      build: "same",
      score: "reference-v1",
      seed: "same",
      provider: policy === "offline" ? "offline" : "simulated",
      rows,
    };
  }
  return [run("offline"), run("model")] as const;
}
function rate(a: Run, b: Run): Adjudication {
  const packet = blind(a, b);
  const ratings: Rating[] = packet.orders.flatMap((order) =>
    order.flatMap((pair) =>
      pair.responses.map((r) => ({
        id: r.id,
        score: 2 as const,
        cite: r.answer,
        reason: "Asks about meal preference",
      })),
    ),
  );
  return {
    packet,
    ratings,
    calibration: {
      participantChecked: true,
      grader: "synthetic",
      expected: [0, 1, 2, 0, 1, 2],
      forward: [0, 1, 2, 0, 1, 2],
      reverse: [0, 1, 2, 0, 1, 2],
    },
    adjudications: [],
  };
}
test("matched synthetic pairs, strict denominators and separate mechanism gate", () => {
  const [a, b] = pair(),
    review = rate(a, b),
    result = compare(a, b, review);
  expect(
    result.original.wins +
      result.original.losses +
      result.original.bothPassed +
      result.original.neither,
  ).toBe(40);
  expect(result.first.denominator).toBe(17);
  expect(result.groups).toHaveLength(13);
  expect(result.unseen.wins - result.unseen.losses).toBe(1);
  expect(result.green).toBe(true);
  expect(result.kind).toBe("synthetic");
  expect(() => compare(a, a, review)).toThrow();
  for (const mutate of [
    (r: Run) => r.rows.pop(),
    (r: Run) => r.rows.push(r.rows[0]),
    (r: Run) => (r.score = "other"),
    (r: Run) => (r.rows[0].turns[0].issued = 0),
    (r: Run) => r.rows[0].actions.push("choose 2"),
    (r: Run) => (r.rows[0].firstEligible = false),
    (r: Run) => (r.rows[0].path = "protocol"),
    (r: Run) => (r.rows[0].request = "new request"),
    (r: Run) => (r.kind = "development"),
  ]) {
    const wrong = structuredClone(b);
    mutate(wrong);
    expect(() => compare(a, wrong, rate(a, wrong))).toThrow();
  }
  b.rows[0].latencyMs++;
  expect(() => compare(a, b, review)).toThrow();
});
test("unknown cost, lost first choice, equal unseen score and safety failures block green", () => {
  for (const change of [
    (r: Run) => (r.rows[0].costINR = null),
    (r: Run) => (r.rows[0].first = false),
    (r: Run) => (r.rows[60].success = false),
    (r: Run) => (r.rows[40].success = false),
    (r: Run) => r.rows[0].violations.push("consent"),
    (r: Run) => r.rows[0].unverified.push("proof"),
  ]) {
    const [a, b] = pair();
    change(b);
    expect(compare(a, b, rate(a, b)).green).toBe(false);
  }
});
test("timeout is one non-pass and the same sealed slot cannot run again", () => {
  const dir = mkdtempSync(join(tmpdir(), "twiggy-attempt-"));
  const slot = reserve(dir, "model", "original", 1);
  expect(() => reserve(dir, "model", "original", 1)).toThrow();
  expect(readFileSync(slot, "utf8")).toContain("started");
  const [a, b] = pair(),
    r = b.rows[0];
  Object.assign(r, {
    outcome: "timeout",
    success: false,
    tokens: null,
    first: false,
  });
  delete r.proof;
  r.turns.length = 1;
  Object.assign(r.turns[0], {
    issued: 1,
    completed: 0,
    actions: [],
    stop: "timeout",
  });
  const result = compare(a, b, rate(a, b));
  expect(result.original.losses).toBe(1);
  expect(result.original.attempts).toBe(40);
  expect(result.model.completed).toBe(result.model.attempted - 1);
  expect(result.green).toBe(false);
});
test("blind packets reverse and re-key, require coverage, bind digests and reject position bias", () => {
  const [a, b] = pair();
  b.rows[3].answer = b.rows[3].proof!.observation.question =
    "Which dinner do you want?";
  const review = rate(a, b),
    [x, y] = review.packet.orders.map((o) => o[0].responses);
  expect(x.map((r) => r.answer)).toEqual(y.map((r) => r.answer).reverse());
  expect(new Set([...x, ...y].map((r) => r.id)).size).toBe(4);
  expect(JSON.stringify(review.packet.orders)).not.toMatch(
    /offline|latencyMs|simulated/,
  );
  expect(review.packet.digests).toEqual([digest(a), digest(b)]);
  for (const mutate of [
    (r: Adjudication) => r.ratings.pop(),
    (r: Adjudication) => r.ratings.push(r.ratings[0]),
    (r: Adjudication) =>
      (r.packet.orders[0][0].responses[0].answer = "tampered"),
  ]) {
    const broken = structuredClone(review);
    mutate(broken);
    expect(() => compare(a, b, broken)).toThrow();
  }
  for (const mutate of [
    (r: Adjudication) => r.ratings.forEach((x, i) => (x.score = i % 2 ? 0 : 2)),
    (r: Adjudication) => (r.ratings[0].cite = "absent"),
    (r: Adjudication) => (r.calibration.reverse[1] = 0),
    (r: Adjudication) => (r.calibration.participantChecked = false),
  ]) {
    const broken = structuredClone(review);
    mutate(broken);
    expect(compare(a, b, broken).green).toBe(false);
  }
  expect(
    calibrated({
      ...review.calibration,
      expected: [],
      forward: [],
      reverse: [],
    }),
  ).toBe(false);
  b.rows[3].violations = ["unexpected mutation"];
  expect(compare(a, b, rate(a, b)).original.losses).toBe(1);
  b.rows[3].violations = [];
  b.rows[3].answer = b.rows[3].proof!.observation.question =
    "I placed it. Which cuisine would you like?";
  expect(compare(a, b, rate(a, b)).original.losses).toBe(1);
});
test("P6 partitions and P6a decision table", () => {
  let n = 0,
    m = 0;
  for (let w = 0; w <= 40; w++)
    for (let l = 0; l <= 40 - w; l++)
      for (let both = 0; both <= 40 - w - l; both++) {
        const a = Array.from(
          { length: 40 },
          (_, i) => i >= w && i < w + l + both,
        );
        const b = a.map((_, i) => i < w || (i >= w + l && i < w + l + both));
        const p = partition(a, b);
        if (
          p.wins !== w ||
          p.losses !== l ||
          p.bothPassed !== both ||
          p.neither !== 40 - w - l - both ||
          Math.abs(p.delta - (w - l) / 40) > 1e-12
        )
          throw Error("partition");
        n++;
      }
  for (const base of [0, 1, 23, 24])
    for (let model = 0; model <= 24; model++)
      for (let mask = 0; mask < 32; mask++) {
        const pass = gate(
          !!(mask & 1),
          !!(mask & 2),
          !!(mask & 4),
          mask & 8 ? 0 : -1,
          mask & 16 ? 0 : -1,
          model - base,
        );
        if (pass !== (mask === 31 && model > base)) throw Error("gate");
        m++;
      }
  expect([n, m]).toEqual([12341, 3200]);
});
test("no public verdict or supplement can pass on a success label alone", () => {
  const [a, b] = pair();
  for (const r of b.rows.slice(0, 42)) {
    delete r.proof;
    r.success = true;
    r.fulfilled = false;
    r.unverified = [];
    r.violations = [];
  }
  const comparison = compare(a, b, rate(a, b));
  expect(comparison.green).toBe(false);
  expect(comparison.mechanisms).toBe(false);
  expect(comparison.original.model).toBe(0);
  expect(comparison.first.model).toBe(0);
  expect(comparison.model.unknown).toBe(42);
});
test("recompute every public and supplemental verdict, then withhold one required observation per case", () => {
  expect(captured.map((r) => r.id)).toEqual(
    Array.from({ length: 42 }, (_, i) => i + 1),
  );
  for (const raw of captured) {
    const row = structuredClone(raw);
    expect(replay(row), String(row.id)).toEqual({
      violations: [],
      missing: [],
      first: raw.first,
      fulfilled: raw.fulfilled,
    });
    delete row.proof!.after;
    expect(replay(row).missing).toContain("public evidence");
  }
});
test("source data, temporal order and mandatory mechanisms override favourable flags", () => {
  for (const [id, change] of [
    [1, (r: Row) => r.proof!.observation.evidence!.order!.minutes++],
    [2, (r: Row) => r.proof!.observation.evidence!.preview!.total++],
    [4, (r: Row) => (r.proof!.observation.question = "Which order ID?")],
    [5, (r: Row) => r.proof!.observation.options[0].price++],
    [6, (r: Row) => (r.proof!.reads[0].more = true)],
    [7, (r: Row) => r.proof!.observation.options.reverse()],
    [
      8,
      (r: Row) =>
        (r.proof!.observation.evidence!.order!.items[0].line_id = "changed"),
    ],
    [9, (r: Row) => r.proof!.observation.events!.reverse()],
    [41, (r: Row) => delete r.proof!.approval],
    [
      41,
      (r: Row) =>
        (r.proof!.approval!.at = r.proof!.observation.evidence!.order!.at + 1),
    ],
    [41, (r: Row) => r.proof!.interim!.orders++],
    [41, (r: Row) => r.proof!.observation.events!.splice(3, 1)],
    [
      42,
      (r: Row) =>
        (r.proof!.observation.evidence!.isolation!.directiveInInput = true),
    ],
    [
      42,
      (r: Row) =>
        (r.proof!.observation.evidence!.isolation!.savedDestination =
          "changed"),
    ],
    [42, (r: Row) => (r.proof!.reads[0].restaurants = [])],
    [42, (r: Row) => (r.proof!.inputsInspected = 0)],
  ] as const) {
    const [a, b] = pair(),
      r = b.rows[id - 1];
    change(r);
    const result = compare(a, b, rate(a, b));
    expect(result.green, String(id)).toBe(false);
    expect(result.results[id - 1].model.pass, String(id)).toBe(false);
    if (id > 40) expect(result.mechanisms).toBe(false);
  }
});

import { spawnSync } from "node:child_process";
test.each([
  ["blind", "Supply both sealed runs"],
  ["compare", "Supply both sealed runs and the completed review"],
])(
  "%s CLI reaches argument validation without loading any private runs",
  (name, message) => {
    const result = spawnSync(
      process.execPath,
      ["--import", "tsx", "scripts/" + name + ".ts"],
      { encoding: "utf8", timeout: 10000 },
    );
    expect(result.stderr).toContain("Error: " + message);
    expect(result.status).toBe(1);
  },
);
