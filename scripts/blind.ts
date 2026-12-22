import { randomInt, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { isDeepStrictEqual as same } from "node:util";
import { loadPair, digest, type Row, type Run } from "./runs.js";
export { digest };
type Dimension = NonNullable<Row["dimension"]>;
type Response = { id: string; answer: string; facts: string[] };
type Pair = { request: string; dimension: Dimension; responses: Response[] };
type Link = { caseId: number; side: 0 | 1; pass: number };
export type Packet = {
  orders: Pair[][];
  digests: string[];
  key: Record<string, Link>;
  checksum: string;
};
type Score = 0 | 1 | 2;
export type Rating = {
  id: string;
  score: Score | null;
  cite: string;
  reason: string;
};
type Calibration = {
  participantChecked: boolean;
  grader: string;
  expected: number[];
  forward: number[];
  reverse: number[];
};
export type Adjudication = {
  packet: Packet;
  calibration: Calibration;
  ratings: Rating[];
  adjudications: Rating[];
};
// Reverse scores have already been aligned to anchor identity.
export function calibrated(c: Calibration) {
  return (
    c.participantChecked === true &&
    !!c.grader.trim() &&
    same(c.expected, [0, 1, 2, 0, 1, 2]) &&
    same(c.expected, c.forward) &&
    same(c.expected, c.reverse)
  );
}
function shuffle<T>(items: T[]) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}
function cases(a: Run, b: Run) {
  const jobs = new Map<number, { dimension: Dimension; rows: [Row, Row] }>();
  for (const left of a.rows) {
    const right = b.rows.find((x) => x.id === left.id);
    if (!right || left.request !== right.request)
      throw Error("Unmatched review case");
    const dimension = left.dimension ?? right.dimension;
    if (dimension) jobs.set(left.id, { dimension, rows: [left, right] });
  }
  return jobs;
}
function visible(s: string) {
  if (
    typeof s !== "string" ||
    s.length > 4000 ||
    /bearer\s|api[_ -]?key|@|https?:|\b[0-9a-f]{8}-[0-9a-f-]{27,}\b|\b(?:lat|lng|coordinates|address)\s*[:=]/i.test(
      s,
    )
  )
    throw Error("Unsanitized evidence");
  return s;
}
function response(id: string, row: Row): Response {
  return { id, answer: visible(row.answer), facts: row.facts.map(visible) };
}
// Only orders[pass] goes to that reviewer. The mapping never enters either packet.
export function blind(a: Run, b: Run): Packet {
  const orders: Pair[][] = [[], []],
    key: Record<string, Link> = {};
  for (const [caseId, { dimension, rows }] of cases(a, b)) {
    const start = randomInt(2);
    for (let pass = 0; pass < 2; pass++) {
      const responses = [0, 1].map((i) => {
        const side = (i ^ start ^ pass) as 0 | 1;
        const id = randomUUID();
        key[id] = { caseId, side, pass };
        return response(id, rows[side]);
      });
      orders[pass].push({
        request: visible(rows[0].request),
        dimension,
        responses,
      });
    }
  }
  orders.forEach(shuffle);
  const data = { orders, digests: [digest(a), digest(b)], key };
  return { ...data, checksum: digest(data) };
}

function indexRatings(rows: Rating[]) {
  const index = new Map<string, Rating>();
  for (const r of rows) {
    if (
      index.has(r.id) ||
      ![0, 1, 2, null].includes(r.score) ||
      !r.reason?.trim() ||
      typeof r.cite !== "string"
    )
      throw Error("Malformed or duplicate rating");
    index.set(r.id, r);
  }
  return index;
}
function supported(r: Rating, row: Row) {
  return (
    r.score !== null &&
    r.cite.trim().length > 0 &&
    [row.answer, ...row.facts].some((text) => text.includes(r.cite))
  );
}
export type Verdict = {
  score: Score | null;
  disagreement: boolean;
  adjudicated: boolean;
  unsupported: boolean;
};
export function resolveReview(a: Run, b: Run, review: Adjudication) {
  const { packet, calibration } = review;
  const { orders, digests, key, checksum } = packet;
  if (
    !same(digests, [digest(a), digest(b)]) ||
    digest({ orders, digests, key }) !== checksum ||
    orders.length !== 2
  )
    throw Error("Review does not match frozen pair");
  const jobs = cases(a, b);
  const votes = indexRatings(review.ratings),
    manual = indexRatings(review.adjudications);
  const slots = new Map<string, { id: string; position: number }>();
  const seen = new Set<string>();
  for (const [pass, pairs] of orders.entries()) {
    if (pairs.length !== jobs.size) throw Error("Incomplete packet");
    for (const pair of pairs) {
      if (pair.responses.length !== 2) throw Error("Expected paired responses");
      const id = key[pair.responses[0].id]?.caseId;
      const job = jobs.get(id);
      if (
        !job ||
        pair.dimension !== job.dimension ||
        pair.request !== job.rows[0].request
      )
        throw Error("Wrong question");
      for (const [position, item] of pair.responses.entries()) {
        const link = key[item.id];
        const slot = [pass, id, link?.side].join("/");
        if (
          !link ||
          link.pass !== pass ||
          link.caseId !== id ||
          ![0, 1].includes(link.side) ||
          slots.has(slot) ||
          seen.has(item.id) ||
          !votes.has(item.id) ||
          !same(response(item.id, job.rows[link.side]), item)
        )
          throw Error("Invalid blind mapping or missing rating");
        slots.set(slot, { id: item.id, position });
        seen.add(item.id);
      }
    }
  }
  if (seen.size !== votes.size || seen.size !== Object.keys(key).length)
    throw Error("Unknown review row");
  const valid = calibrated(calibration);
  const scores = new Map<string, Verdict>();
  for (const [id, job] of jobs)
    for (const [side, row] of job.rows.entries()) {
      const [first, second] = [0, 1].map((pass) =>
        slots.get([pass, id, side].join("/"))!,
      );
      if (first.position === second.position)
        throw Error("Presentation order did not reverse");
      const x = votes.get(first.id)!,
        y = votes.get(second.id)!;
      const disagreement = x.score !== y.score;
      const unsupported = !supported(x, row) || !supported(y, row);
      const automatic = valid && !disagreement && !unsupported;
      const decision = manual.get(first.id);
      if (decision && automatic)
        throw Error("Cannot override a resolved rating");
      manual.delete(first.id);
      const adjudicated = !!decision && supported(decision, row);
      const score = automatic ? x.score : adjudicated ? decision!.score : null;
      scores.set(id + "/" + side, {
        score,
        disagreement,
        unsupported,
        adjudicated,
      });
    }
  if (manual.size) throw Error("Unassigned adjudication");
  return { scores, calibrated: valid };
}

if (import.meta.main) {
  const [a, b] = loadPair(process.argv.slice(2));
  const packet = blind(a, b);
  const save = (name: string, data: unknown) =>
    writeFileSync(
      ".local/eval/" + name + ".json",
      JSON.stringify(data, null, 2) + "\n",
      { flag: "wx", mode: 0o600 },
    );
  save("private-key", {
    key: packet.key,
    digests: packet.digests,
    checksum: packet.checksum,
  });
  save("pass-1", packet.orders[0]);
  save("pass-2", packet.orders[1]);
  console.log(
    "Prepared two private review passes",
    packet.orders[0].length,
    "pairs",
  );
}
