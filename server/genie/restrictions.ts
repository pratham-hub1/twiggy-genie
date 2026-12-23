import { constraints, normalize, type Limits } from "../catalogue/service.js";
import { tags } from "../catalogue/seed.js";
import { money } from "../values.js";

type Span = { start: number; end: number; quote: string };
type Fields = {
  budget: { amount: number; operator?: "lt" | "lte" } | null;
  delivery: NonNullable<Limits["delivery"]>;
  diet: NonNullable<Limits["diet"]>;
  exclude_allergens: string[];
};

// Evidence about this utterance only. Even an explicit value is not a grant.
type Detail = {
  scope: "basket" | "item" | "request" | "unknown";
  relationship:
    | "additional"
    | "preference"
    | "provisional"
    | "correction"
    | "negation"
    | "unresolved";
} & { [K in keyof Fields]: { field: K; value: Fields[K] } }[keyof Fields];
export type Observation = Span & { turn: "current" } & Detail;

type Rule = {
  span: Span & { kind: keyof Limits };
  limits: Limits;
  unknowns: string[];
  valid: boolean;
};

// Keep the established command grammar and its match order separate from
// evidence-only phrases. Only the former can remove words from a command.
export function scanRestrictions(text: string, now: number) {
  const rules: Rule[] = [];
  let remaining = text.replace(/[.!]+\s*$/, "");
  let unknowns: string[] = [];
  function consume(pattern: RegExp, convert: (m: RegExpExecArray) => Limits) {
    for (const m of remaining.matchAll(pattern)) {
      unknowns = [];
      const limits = convert(m);
      const start = m.index,
        end = start + m[0].length;
      const valid = constraints.safeParse(limits).success;
      rules.push({
        span: {
          start,
          end,
          quote: m[0],
          kind: Object.keys(limits)[0] as keyof Limits,
        },
        limits,
        unknowns,
        valid,
      });
      if (valid)
        remaining =
          remaining.slice(0, start) +
          " ".repeat(end - start) +
          remaining.slice(end);
    }
  }
  consume(
    /\b(?:(under|less than|within|in|delivery to)\s+)?(\d{1,4})\s*min(?:ute)?s?\b( from now)?/gi,
    (m) => {
      const operator = /under|less/i.test(m[1]) ? "lt" : "lte";
      const minutes = Number(m[2]);
      return {
        delivery: m[3]
          ? {
              kind: "arrive_by",
              operator,
              at: new Date(now + minutes * 60000).toISOString(),
            }
          : { kind: "max_duration", operator, minutes },
      };
    },
  );
  consume(
    /\b(by|before)\s+(0?[1-9]|1[0-2])(?::([0-5]\d))?\s*(am|pm)\b/gi,
    (m) => {
      const day = new Date(now + 19800000).toISOString().slice(0, 10);
      const hour = String(
        (Number(m[2]) % 12) + (m[4].toLowerCase() === "pm" ? 12 : 0),
      ).padStart(2, "0");
      let time = Date.parse(
        day + "T" + hour + ":" + (m[3] ?? "00") + ":00+05:30",
      );
      if (time < now) time += 86400000;
      return {
        delivery: {
          kind: "arrive_by",
          operator: m[1].toLowerCase() === "before" ? "lt" : "lte",
          at: new Date(time).toISOString(),
        },
      };
    },
  );
  consume(
    /\b(under|less than|up to|within|below|(?:my )?(?:budget|maximum|max)(?: is| to| of)?)\s*₹?\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)(?![\d.]|,\d)(?:\s*rupees)?\b/gi,
    (m) => ({
      budget: {
        amount: Number(m[2].replaceAll(",", "")),
        operator: /^(under|less than|below)$/i.test(m[1]) ? "lt" : "lte",
      },
    }),
  );
  const excluded = (word: string) => {
    const tag = normalize(word);
    if (!tags.some((t) => t === tag)) {
      unknowns.push(tag);
      return { exclude_allergens: [] };
    }
    return { exclude_allergens: [tag] };
  };
  consume(
    /\b(?:i (?:cannot|can't|can’t) have|no|without|(?:i am )?allergic to|exclude)\s+(tree[ _-]nuts?|[a-z]+)\b((?:(?:,\s*(?:and )?| (?:and|or) )(?!(?:i|my|no|without|order|add|please|under|within|before|exclude|make|in|by|for|cancel|remove|clear|change|show|compare|delivery|budget)\b)(?:tree[ _-]nuts?|[a-z]+)\b)*)/gi,
    (m) => {
      const parts = [
        m[1],
        ...m[2].split(/,\s*(?:and )?| (?:and|or) /i).filter(Boolean),
      ];
      return {
        exclude_allergens: parts.flatMap((p) => excluded(p).exclude_allergens),
      };
    },
  );
  consume(/\b(tree[ _-]nuts?|[a-z]+)[ -]free\b/gi, (m) => excluded(m[1]));
  consume(
    /\b(?:i am )?(non[ -]?veg(?:etarian)?|veg(?:etarian)?|jain|eggetarian)\b/gi,
    (m) => {
      const d = m[1].toLowerCase();
      return {
        diet: d.startsWith("non")
          ? "nonveg"
          : d.startsWith("veg")
            ? "veg"
            : d === "jain"
              ? "jain"
              : "eggetarian",
      };
    },
  );

  const observations = collect(text, rules);
  return { rules, remaining, observations };
}

export function extractObservations(text: string, now: number): Observation[] {
  return scanRestrictions(text, now).observations;
}

const hundreds = [
  "ek",
  "do",
  "teen",
  "chaar",
  "paanch",
  "chhe",
  "saat",
  "aath",
  "nau",
];
const numeral = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?(?!\d|[.,]\d)`;
const rupees = new RegExp(
  String.raw`₹\s*(${numeral})\b|(?<![\w.,₹])(${numeral})\s*(?:rs|rupees)\b`,
  "gi",
);
const hindi = new RegExp(
  String.raw`\b(${hundreds.join("|")})\s+sau\s+se\s+(?:zyada|jyada)\s+nahi\b`,
  "gi",
);

function collect(text: string, rules: Rule[]) {
  const found: Observation[] = [];
  function add(start: number, end: number, details: Detail) {
    if (details.field === "budget") {
      const qualifier = text
        .slice(end)
        .match(/^\s+(each|per item|total|preferred)\b/i);
      if (qualifier) {
        end += qualifier[0].length;
        switch (qualifier[1].toLowerCase()) {
          case "preferred":
            details.relationship = "preference";
            break;
          case "total":
            details.scope = "basket";
            break;
          default:
            details.scope = "item";
        }
      }
    }
    const prefix = text.slice(0, start).match(/\b(actually|instead|not)\s+$/i);
    if (prefix) {
      start -= prefix[0].length;
      if (details.relationship !== "unresolved")
        details.relationship =
          prefix[1].toLowerCase() === "not" ? "negation" : "correction";
    }
    found.push({
      ...details,
      turn: "current",
      start,
      end,
      quote: text.slice(start, end),
    });
  }
  for (const {
    span: { start, end, quote },
    limits,
    unknowns,
    valid,
  } of rules) {
    // A legacy match can bridge an earlier blanked span. Do not cite
    // synthetic whitespace as an original phrase.
    if (!valid || text.slice(start, end) !== quote) continue;
    if (limits.budget)
      add(start, end, {
        field: "budget",
        value: limits.budget,
        scope: "basket",
        relationship: "additional",
      });
    if (limits.delivery)
      add(start, end, {
        field: "delivery",
        value: limits.delivery,
        scope: "basket",
        relationship: "additional",
      });
    if (limits.diet)
      add(start, end, {
        field: "diet",
        value: limits.diet,
        scope: "request",
        relationship: "additional",
      });
    if (limits.exclude_allergens)
      add(start, end, {
        field: "exclude_allergens",
        value: limits.exclude_allergens,
        scope: "request",
        relationship: unknowns.length ? "unresolved" : "additional",
      });
  }

  for (const m of text.matchAll(rupees)) {
    let start = m.index,
      end = start + m[0].length;
    if (found.some((o) => start < o.end && end > o.start)) continue;
    const amount = Number((m[1] ?? m[2]).replaceAll(",", ""));
    if (!money.safeParse(amount).success) continue;
    const prefix = text
      .slice(0, start)
      .match(/\b(around|about|preferably|under|up to|maximum)\s+$/i);
    const suffix = text.slice(end).match(/^\s+(me|mein|tak)\b/i);
    const before = prefix?.[1].toLowerCase(),
      after = suffix?.[1].toLowerCase();
    start -= prefix?.[0].length ?? 0;
    end += suffix?.[0].length ?? 0;
    const preference =
      before === "around" || before === "about" || before === "preferably";
    const operator =
      before === "under"
        ? "lt"
        : before === "up to" || before === "maximum" || after
          ? "lte"
          : undefined;
    add(start, end, {
      field: "budget",
      value: operator ? { amount, operator } : { amount },
      scope: "unknown",
      relationship: preference ? "preference" : "provisional",
    });
  }
  for (const m of text.matchAll(hindi)) {
    const amount = (hundreds.indexOf(m[1].toLowerCase()) + 1) * 100;
    add(m.index, m.index + m[0].length, {
      field: "budget",
      value: { amount, operator: "lte" },
      scope: "unknown",
      relationship: "provisional",
    });
  }
  for (const m of text.matchAll(/\baffordable\b/gi)) {
    add(m.index, m.index + m[0].length, {
      field: "budget",
      value: null,
      scope: "request",
      relationship: "preference",
    });
  }
  // tighten() may retain a normalized object by reference. Review evidence
  // must never be a mutable handle to the effective policy.
  return structuredClone(found.sort((a, b) => a.start - b.start));
}

// Review-only remainder. Never feed this into command authorization.
export function residualText(text: string, observations: Observation[]) {
  let end = 0;
  const parts: string[] = [];
  const unresolved = observations.filter(
    (o) => o.relationship === "unresolved",
  );
  for (const o of observations) {
    // Preserve the whole contested phrase, even when a second reading
    // extends beyond the unresolved span.
    if (unresolved.some((u) => o.start < u.end && u.start < o.end)) continue;
    if (o.start > end) parts.push(text.slice(end, o.start));
    end = Math.max(end, o.end);
  }
  parts.push(text.slice(end));
  return parts.join(" ").replace(/\s+/g, " ").trim();
}
