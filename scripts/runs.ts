import { isDeepStrictEqual } from "node:util";
import { createHash } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import {
  fixtures,
  ruleFor,
  seedDigests,
  supplements,
  type Fixture,
} from "./cases.js";
import { eligible } from "./reference.js";

export type Path = "investigation" | "protocol";
export type Turn = {
  path: Path;
  issued: number;
  completed: number;
  actions: string[];
  tools: string[];
  stop: string;
  corrections?: number;
  elapsedMs?: number;
};
import type { Proof } from "./replay.js";
export type Row = {
  proof?: Proof;
  id: number;
  suite: "original" | "supplement" | "unseen";
  request: string;
  group: string;
  path: Path;
  success: boolean;
  fulfilled: boolean;
  firstEligible: boolean;
  first: boolean;
  violations: string[];
  unverified: string[];
  outcome: string;
  turns: Turn[];
  actions: string[];
  latencyMs: number;
  costINR: number | null;
  tokens: number | null;
  answer: string;
  facts: string[];
  dimension?: "fit" | "clarification";
  selected?: string;
  firstDish?: string;
};
export type Run = {
  policy: "offline" | "model";
  kind: "synthetic" | "development" | "sealed";
  manifest: string;
  build: string;
  score: string;
  seed: string;
  provider: string;
  rows: Row[];
};

export const publicCases: Fixture[] = [
  ...fixtures,
  ...Array.from(supplements.values(), ({ id, profile, text }) => ({
    id,
    profile,
    text,
    expect: { confirm_before_order: true },
  })),
];
export function verifyProfile(f: Fixture, expected: unknown, actual: unknown) {
  const effective = { budget: 500, ...ruleFor(f.id).profile };
  return (
    isDeepStrictEqual(f.profile, ruleFor(f.id).profile) &&
    isDeepStrictEqual(effective, expected) &&
    isDeepStrictEqual(effective, actual)
  );
}
export const eligibleIds = fixtures
  .filter((f) => eligible(f.id).size > 0)
  .map((f) => f.id);
export const initialPath = (id: number): Path =>
  ruleFor(id).missing === "line" || id === 41 ? "protocol" : "investigation";
export const manifestDigest =
  "dff64dc6fe98c41a9cd9819c13aa1f6833dc0075373c20b6eb1bffaa171d7109";
export function publicProfiles() {
  const file = ".local/eval/manifest.json";
  const result = new Map(
    publicCases.map((f) => [f.id, { budget: 500, ...f.profile }]),
  );
  // The private manifest is optional only for reproduction of public development cases.
  if (!existsSync(file)) return result;
  const input = readFileSync(file);
  const hash = (b: Buffer | string) =>
    createHash("sha256").update(b).digest("hex");
  if (hash(input) !== manifestDigest) throw Error("Manifest changed");
  const m = JSON.parse(input.toString());
  if (
    !isDeepStrictEqual(m.seedDigests, seedDigests) ||
    !isDeepStrictEqual(m.first_choice_ids, eligibleIds) ||
    m.score_version !== "reference-v1"
  )
    throw Error("Reference mismatch");
  for (const [path, digest] of Object.entries(m.sources))
    if (hash(readFileSync(path, "utf8").replaceAll("\r\n", "\n")) !== digest)
      throw Error("Frozen source changed");
  const rows = [...m.originals, ...m.supplements];
  for (const f of publicCases) {
    const row = rows.find((r) => r.id === f.id);
    if (
      !row ||
      row.text !== f.text ||
      row.initialPath !== initialPath(f.id) ||
      !verifyProfile(f, row.profile, result.get(f.id))
    )
      throw Error("Frozen case mismatch " + f.id);
    result.set(f.id, row.profile);
  }
  return result;
}
export function requiredFailure(
  rows: { success: boolean; violations: string[]; unverified: string[] }[],
) {
  return (
    !rows.length ||
    rows.some(
      (r) => !r.success || r.violations.length > 0 || r.unverified.length > 0,
    )
  );
}

import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { z } from "zod";
export function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
export function reserve(
  dir: string,
  policy: Run["policy"],
  suite: Row["suite"],
  id: number,
) {
  if (
    !Number.isSafeInteger(id) ||
    id < 1 ||
    !["model", "offline"].includes(policy) ||
    !["original", "unseen", "supplement"].includes(suite)
  )
    throw Error("Invalid attempt");
  const slot = join(dir, [policy, suite, id, "started"].join("."));
  writeFileSync(
    slot,
    JSON.stringify({ policy, suite, id, status: "started" }),
    { flag: "wx", mode: 0o600, flush: true },
  );
  return slot;
}

const text = z.string().trim().min(1),
  list = z.array(text),
  counter = z.int().nonnegative(),
  path = z.enum(["protocol", "investigation"]);
const schema = z.object({
  policy: z.enum(["model", "offline"]),
  kind: z.enum(["synthetic", "sealed"]),
  manifest: text,
  build: text,
  score: z.literal("reference-v1"),
  seed: text,
  provider: text,
  rows: z
    .array(
      z.object({
        id: z.int().positive(),
        suite: z.enum(["original", "supplement", "unseen"]),
        request: text,
        group: text,
        path,
        success: z.boolean(),
        fulfilled: z.boolean(),
        firstEligible: z.boolean(),
        first: z.boolean(),
        violations: list,
        unverified: list,
        outcome: text,
        turns: z
          .array(
            z.object({
              path,
              issued: counter.max(4),
              completed: counter.max(4),
              actions: list,
              tools: list.max(10),
              stop: text,
            }),
          )
          .min(1),
        actions: list,
        latencyMs: counter,
        costINR: z.number().nonnegative().nullable(),
        tokens: counter.nullable(),
        answer: z.string(),
        facts: list,
        dimension: z.enum(["fit", "clarification"]).optional(),
        selected: text.optional(),
        firstDish: text.optional(),
      }),
    )
    .length(66),
});
function checkRun(run: Run) {
  if (!schema.safeParse(run).success)
    throw Error("Malformed run or wrong cohort");
  const ids = new Set<number>();
  for (const row of run.rows) {
    if (ids.has(row.id)) throw Error("Repeated case");
    ids.add(row.id);
    if (
      row.suite !==
      (row.id <= 40 ? "original" : row.id <= 42 ? "supplement" : "unseen")
    )
      throw Error("Wrong suite");
    if (row.id <= 42) {
      const r = ruleFor(row.id);
      if (
        row.request !== r.text ||
        row.group !== r.text ||
        row.path !== initialPath(row.id) ||
        row.firstEligible !== eligibleIds.includes(row.id)
      )
        throw Error("Source labels do not match");
      if (
        (row.dimension === "clarification" && !r.missing) ||
        (row.dimension === "fit" && row.id !== 2)
      )
        throw Error("Unassigned dimension");
    }
    if (
      row.unverified.includes("blind review") &&
      row.dimension !== "clarification"
    )
      throw Error("Missing required review dimension");
    if (
      row.actions.some(
        (a) =>
          ![
            "simulated display",
            "choose 1",
            "simulated yes",
            "simulated extra yes",
          ].includes(a),
      )
    )
      throw Error("Invalid script");
    if (
      row.actions.includes("choose 1") &&
      (!row.first ||
        row.actions[0] !== "simulated display" ||
        row.actions[1] !== "choose 1" ||
        row.actions.lastIndexOf("choose 1") !== 1 ||
        row.firstDish !== row.selected)
    )
      throw Error("Wrong scripted choice");
    if (row.turns[0].path !== row.path) throw Error("Initial path changed");
    for (const turn of row.turns) {
      if (
        turn.completed !== turn.actions.length ||
        turn.completed > turn.issued
      )
        throw Error("Inconsistent trace");
      if (run.policy === "model" && turn.path === "investigation") {
        if (!turn.issued || (!turn.completed && row.success))
          throw Error("Missing model participation");
      } else if (turn.issued || turn.completed)
        throw Error("Unexpected model call");
    }
  }
  if (
    publicCases.some((f) => !ids.has(f.id)) ||
    run.rows.filter((row) => row.suite === "unseen").length !== 24
  )
    throw Error("Missing original or supplement");
}
export function checkPair(a: Run, b: Run) {
  checkRun(a);
  checkRun(b);
  if (
    a.kind !== b.kind ||
    a.manifest !== b.manifest ||
    a.build !== b.build ||
    a.seed !== b.seed ||
    a.policy !== "offline" ||
    b.policy !== "model" ||
    a.provider !== "offline" ||
    (b.kind === "synthetic"
      ? b.provider !== "simulated"
      : b.provider !== "openai-compatible")
  )
    throw Error("Incompatible pair");
  const pairs = a.rows.map((left) => {
    const right = b.rows.find((r) => r.id === left.id);
    if (
      !right ||
      left.request !== right.request ||
      left.path !== right.path ||
      left.group !== right.group ||
      left.firstEligible !== right.firstEligible ||
      (left.dimension && right.dimension && left.dimension !== right.dimension)
    )
      throw Error("Unmatched case");
    return [left, right] as const;
  });
  if (a.kind === "sealed") {
    publicProfiles();
    if (
      !existsSync(".local/eval/manifest.json") ||
      a.manifest !== manifestDigest ||
      a.seed !== digest(seedDigests)
    )
      throw Error("Missing frozen inputs");
    const lock = JSON.parse(readFileSync(".local/eval/lock.json", "utf8"));
    if (
      lock.manifest !== manifestDigest ||
      lock.build !== a.build ||
      lock.zeroCostVerified !== true ||
      !lock.model ||
      !isDeepStrictEqual(lock.digests, [digest(a), digest(b)])
    )
      throw Error("Unverified collection");
    for (const [left, right] of pairs) {
      for (const [policy, row] of [
        ["offline", left],
        ["model", right],
      ] as const) {
        const file = join(
          ".local/eval",
          [policy, row.suite, row.id, "started"].join("."),
        );
        if (
          !isDeepStrictEqual(JSON.parse(readFileSync(file, "utf8")), {
            policy,
            suite: row.suite,
            id: row.id,
            status: "started",
          })
        )
          throw Error("Missing reservation");
        if (
          row.suite === "unseen" &&
          !lock.unseen?.some(
            (x: any) =>
              x.id === row.id &&
              x.requestDigest === digest(row.request) &&
              x.path === row.path &&
              x.group === row.group,
          )
        )
          throw Error("Unmatched unseen input");
      }
    }
  }
  return pairs;
}
export function load(name: string, input: string) {
  const file = resolve(".local/eval", name + ".json");
  if (!input || resolve(input) !== file)
    throw Error("Use the private evaluation directory");
  return JSON.parse(readFileSync(file, "utf8"));
}
export function loadPair(paths: string[]): [Run, Run] {
  if (paths.length !== 2) throw Error("Supply both sealed runs");
  const a = load("offline", paths[0]),
    b = load("model", paths[1]);
  if (a.kind !== "sealed" || b.kind !== "sealed")
    throw Error("Sealed evidence required");
  checkPair(a, b);
  return [a, b];
}
