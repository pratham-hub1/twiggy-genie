import { constraints, normalize, type Limits } from "../catalogue/service.js";
import { tags } from "../catalogue/seed.js";
import { money } from "../values.js";
import { isDeepStrictEqual } from "node:util";
import { tighten, IncompatibleLimits } from "../cart/limits.js";
import type { Scope } from "./permission.js";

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

// Read the original amount in place. Rewriting the input would move the
// evidence offsets used to authorize a selection.
const numeral = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?(?!\d|[.,]\d)`;
const currency = String.raw`(?:₹|\b(?:rs\.?|inr|rupees))`;
const amountText = String.raw`(?:${currency}\s*)?(${numeral})(?:\s*(?:rupees|rs|inr))?\b`;
const bound = String.raw`\b(under|less than|up to|within|below|(?:my )?(?:budget|maximum|max)(?: is| to| of)?)`;
const cap = new RegExp(String.raw`${bound}\s*${amountText}`, "gi");
// Keep "for less than ₹350" in one evidence span. A separate "for two"
// still belongs to the diner/portion question.
const onlineCap = new RegExp(String.raw`(?:\bfor\s+)?${cap.source}`, "gi");
// These narrower grammars deliberately accept a whole clause only.
export const budgetCorrection = new RegExp(
  String.raw`^actually[ ,]+((?:under|up to|below|maximum) +${amountText})[.!]?$`,
  "i",
);
const comparisonPrice = new RegExp(String.raw`^up to ${amountText}$`, "i");
export function comparisonAmount(part: string) {
  // A unitless comparison could mean minutes. Require an explicit currency.
  if (!/₹|rs|rupees|inr/i.test(part)) return;
  const match = comparisonPrice.exec(part);
  if (!match) return;
  const value = Number(match[1].replaceAll(",", ""));
  if (money.safeParse(value).success) return value;
}
const andar = new RegExp(
  String.raw`(?<![\w.,₹])${amountText}\s+ke\s+andar\b`,
  "gi",
);

const hospitalReaction = String.raw`(?:(?:sends?|sent) me to|(?:lands?|landed) me in) (?:the )?(?:hospital|ER)\b`;
const swelling = String.raw`my (?:throat|mouth|lips?|tongue|face) swells?(?: up)? (?:when I eat|after eating)`;
const severeCue = new RegExp(
  String.raw`\b(?:${hospitalReaction}|${swelling})\b`,
  "i",
);
// A partial reaction can justify a question, never an inferred ingredient.
function severeReaction(text: string) {
  return text
    .split(/[.!?;,]/)
    .some(
      (part) =>
        !/^\s*(?:can|could|do|does|did|would)\b|\b(?:never|not|\w+n['’]t)\b/i.test(
          part,
        ) && severeCue.test(part),
    );
}

// Keep the established command grammar and its match order separate from
// evidence-only phrases. Only the former can remove words from a command.
export function scanRestrictions(text: string, now: number) {
  const rules: Rule[] = [];
  let remaining = text.replace(/[.!]+\s*$/, "");
  // Only complete choice instructions. Leave compound food phrases to the
  // exclusion scanner and retain offsets for every other restriction.
  let exactOnly: boolean | undefined;
  if (process.env.GENIE_PROVIDER === "openai-compatible")
    remaining = remaining.replace(
      /\bno\s+(alternatives?|substitutions?|preferences?)(?:\s+please)?(?=\s*(?:$|[.!?;]|,\s*(?:no|without|under|within|show|find|suggest|exclude)\b))/gi,
      (phrase, choice: string) => {
        exactOnly = exactOnly || !/^preference/i.test(choice);
        return " ".repeat(phrase.length);
      },
    );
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
    process.env.GENIE_PROVIDER === "openai-compatible" ? onlineCap : cap,
    (m) => ({
      budget: {
        amount: Number(m[2].replaceAll(",", "")),
        operator: /^(under|less than|below)$/i.test(m[1]) ? "lt" : "lte",
      },
    }),
  );
  consume(andar, (m) => ({
    budget: { amount: Number(m[1].replaceAll(",", "")), operator: "lte" },
  }));
  const excluded = (word: string) => {
    const tag = normalize(word);
    if (!tags.some((t) => t === tag)) {
      unknowns.push(tag);
      return { exclude_allergens: [] };
    }
    return { exclude_allergens: [tag] };
  };
  // Only standalone first-person denials are unambiguous. Keep the words
  // in the command so negation cannot expose an executable residual edit.
  const denial =
    /^i(?: am|['’]m) not allergic to (?:tree[ _-]nuts?|[a-z]+)$/i.test(
      remaining,
    );
  const otherDiner =
    /\b(?:my|our) (?:friend|partner|child|son|daughter|guest|wife|husband) (?:is |has |must |needs to )?(?:allerg|avoid\b)/i.test(
      text,
    );
  // Bind both directions of a personal reaction. Do not extract a tag
  // from inside an uncertain phrase such as "something in peanut butter".
  const ingredient = String.raw`(?:tree[ _-]nuts?|[a-z]+)`;
  const clause = (body: string) =>
    new RegExp(
      String.raw`(?:^|(?<=[.!;,]\s*))${body}(?=$|[.!;]|,\s*(?:show|find|suggest|please|add|order|no|under)\b)`,
      "gi",
    );
  const avoidance = String.raw`(?:i (?:(?:must|need to|have to) )?|please )?avoid`;
  const personalReaction = String.raw`i (?:react badly to|(?:cannot|can['’]t) eat|(?:get|break out in) hives (?:from|after eating))`;
  consume(
    clause(
      String.raw`(?:${avoidance}|${personalReaction}) (${ingredient}(?:(?:,\s*| and )${ingredient})*)`,
    ),
    (m) => ({
      exclude_allergens: m[1]
        .split(/,\s*| and /i)
        .flatMap((part) => excluded(part).exclude_allergens),
    }),
  );
  const reaction = String.raw`(?:disagrees? with me|makes? me (?:feel )?(?:sick|unwell|ill)|makes? my (?:throat|mouth|lips?|tongue|face|skin) (?:itch|itchy|swell|burn)|gives? me hives)`;
  for (const pattern of [
    clause(String.raw`(${ingredient}) ${reaction}`),
    clause(String.raw`(${ingredient}) ${hospitalReaction}`),
    clause(String.raw`${swelling} (${ingredient})`),
    clause(String.raw`(${ingredient}) (?:is|are) off the table for me`),
    clause(String.raw`mujhe (${ingredient}) se allergy hai`),
  ])
    consume(pattern, (m) => excluded(m[1]));
  // Consume the whole declaration so an excluded ingredient cannot become
  // a positive dish keyword. Keep unsupported ingredients for clarification.
  consume(
    /\bi have\s+(?:an?\s+)?(?:(?:severe|serious|mild)\s+)?(?!an?\b)((?:tree[ _-]nuts?|[a-z]+)(?:(?:,\s*(?:and )?| (?:and|or) )(?:tree[ _-]nuts?|[a-z]+))*)[ -]allerg(?:y|ies)\b(?!\s+to\b)/gi,
    (m) => ({
      exclude_allergens: m[1]
        .split(/,\s*(?:and )?| (?:and|or) /i)
        .flatMap((part) => excluded(part).exclude_allergens),
    }),
  );
  if (!denial)
    consume(
      /\b(?:i (?:cannot|can't|can’t) have|no|without|(?:i am )?allergic to|i have (?:an? )?(?:(?:severe|serious|mild) )?allerg(?:y|ies) to|exclude)\s+(tree[ _-]nuts?|[a-z]+)\b((?:(?:,\s*(?:and )?| (?:and|or) )(?!(?:veg(?:etarian)?|non[ -]?veg(?:etarian)?|jain|eggetarian|i|my|no|without|order|add|please|under|within|before|exclude|make|in|by|for|cancel|remove|clear|change|show|compare|delivery|budget)\b)(?:tree[ _-]nuts?|[a-z]+)\b)*)/gi,
      (m) => {
        const parts = [
          m[1],
          ...m[2].split(/,\s*(?:and )?| (?:and|or) /i).filter(Boolean),
        ];
        return {
          exclude_allergens: parts.flatMap(
            (p) => excluded(p).exclude_allergens,
          ),
        };
      },
    );
  consume(/\b(tree[ _-]nuts?|[a-z]+)[ -]free\b/gi, (m) => excluded(m[1]));
  consume(
    /\b(?:i(?: am|['’]m)\s+)?(non[ -]?veg(?:etarian)?|veg(?:etarian)?|jain|eggetarian)\b/gi,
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
  // A malformed amount or unresolved range cannot silently become an
  // unconstrained alternative. Keep a valid bound for subsequent review.
  const unresolvedBudget =
    [
      ...remaining.matchAll(
        new RegExp(String.raw`(?:${currency}|${bound})\s*\d`, "gi"),
      ),
    ].some(
      (m) =>
        !observations.some(
          (o) => o.field === "budget" && o.start <= m.index && m.index < o.end,
        ),
    ) ||
    observations.some(
      (o) =>
        o.field === "budget" &&
        /^\s*(?:[-–—]|to\b|or\b)\s*(?:₹|rs\.?|inr)?\s*\d/i.test(
          text.slice(o.end),
        ),
    );
  // An unmatched declaration may concern a different diner or a compound
  // ingredient. Do not guess a tag, grant an action or clear prior limits.
  const unresolvedAllergy =
    otherDiner ||
    severeReaction(remaining) ||
    new RegExp(personalReaction, "i").test(remaining) ||
    /\b(?:my|our) \w+ (?:gets?|breaks? out in) hives\b/i.test(remaining) ||
    new RegExp(String.raw`\b${reaction}\b`, "i").test(remaining) ||
    (!denial && /\ballerg(?:y|ies|ic)\b/i.test(remaining)) ||
    /\bavoid\s+(?!(?:(?:spicy|mild|cold|hot|fried|oily) (?:food|dishes)|(?:long|slow) deliver(?:y|ies)(?: times)?)(?:$|[.!;,]))/i.test(
      remaining,
    ) ||
    /\b(?:react badly to|makes? (?:me|my \w+) (?:feel )?(?:really )?(?:sick|unwell|ill)|gives? (?:me|my \w+) hives|i don['’]t think i can eat)\b/i.test(
      remaining,
    );
  return {
    rules,
    remaining,
    exactOnly,
    observations,
    unresolvedAllergy,
    unresolvedBudget,
  };
}

export function extractObservations(text: string, now: number): Observation[] {
  return scanRestrictions(text, now).observations;
}

// A verified quote can justify a Genie question. A cross-client hold also
// needs a risk cue in that same clause, independent of the model's label.
export function supportsSharedConcern(quote: string) {
  if (
    /^(?:does|do|is|are|can|what|which)\b|\b(?:not allergic|don['’]t (?:get|have)|no allergy)\b/i.test(
      quote.trim(),
    )
  )
    return false;
  if (severeReaction(quote)) return true;
  return /\b(?:allerg\w*|intoleran\w*|avoid|react\w*|hives|rash|swell\w*|itch\w*|sick|unwell|off the table|can(?:not|['’]t) (?:eat|have|tolerate)|bad (?:for|reaction)|sensitive to|break out|stay away from)\b/i.test(
    quote,
  );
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
const rupees = new RegExp(
  String.raw`${currency}\s*(${numeral})\b|(?<![\w.,₹])(${numeral})\s*(?:rs|rupees|inr)\b`,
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

type Concern =
  | "evidence"
  | "allergy"
  | "condition"
  | "delivery"
  | "budget"
  | "diet"
  | "restriction";
export type Review = {
  effective: Limits;
  preferences: Observation[];
  provisional: Observation[];
  concerns: Concern[];
  unknownAllergens: string[];
  uncovered: string;
};

// Bind the final command object. A JSON copy or a stored prompt cannot supply
// its own source text or clock. No text is added to serialized scope.
const sources = new WeakMap<Scope, { text: string; now: number }>();
const reviews = new WeakMap<Review, { scope: Scope; snapshot: Review }>();

// A result for a different admission, a copied result or a modified concern
// list must not serve as coverage for this command.
export function verifiedReviewSource(scope: Scope, review: Review) {
  const bound = reviews.get(review);
  const source = sources.get(scope);
  if (
    !source ||
    bound?.scope !== scope ||
    !isDeepStrictEqual(bound.snapshot, review)
  )
    return;
  return { ...source };
}
// Reconstruct individual facts at admission time, before tightening combines
// multiple spans into a single filter. Never mint citations from model text.
export function verifiedRules(scope: Scope, text: string) {
  const source = sources.get(scope);
  if (!source || source.text !== text) return;
  const { rules, observations } = scanRestrictions(text, source.now);
  let limits: Limits = {};
  for (const { span, limits: part, valid, unknowns } of rules) {
    if (
      !valid ||
      unknowns.length ||
      text.slice(span.start, span.end) !== span.quote
    )
      return;
    limits = tighten(limits, part);
  }
  if (
    !isDeepStrictEqual(
      scope.spans,
      rules.map((r) => r.span),
    ) ||
    !isDeepStrictEqual(scope.observations, observations) ||
    !isDeepStrictEqual(scope.limits, limits)
  )
    return;
  return rules.map(({ span, limits }) => ({
    ...span,
    value: limits[span.kind],
  }));
}

export function bindReviewSource(scope: Scope, text: string, now: number) {
  if (sources.has(scope)) throw Error("Review source already bound");
  sources.set(scope, { text, now });
}

// Review-only phrases. Preserve offsets by masking complete clauses before
// the ordinary grammar can consume a range endpoint or a number as money.
function reviewTiming(
  text: string,
  now: number,
  original: Observation[],
  flag: (c: Concern) => void,
) {
  const terms: Observation[] = [];
  const mask = (phrase: string) => ";".repeat(phrase.length);
  const unit = String.raw`min(?:ute)?s?\b`;
  const clock = String.raw`(?:0?[1-9]|1[0-2])(?::[0-5]\d)?\s*(?:am|pm)\b`;
  const earliest = String.raw`(?:no\s+earlier\s+than|not\s+before|at\s+least)\s+(?:\d{1,4}\s*${unit}|${clock})`;
  const range = String.raw`(?:between\s+\d{1,4}\s*(?:${unit})?\s+and|\d{1,4}\s*(?:${unit})?\s*(?:[-–—]|to))\s*\d{1,4}\s*${unit}`;
  // Deltas describe a possible change, never an independent maximum.
  const deltaPrefix = String.raw`(?:another|extra|additional|plus|give\s+or\s+take)\s+\d{1,4}\s*${unit}`;
  const deltaSuffix = String.raw`\d{1,4}\s*${unit}\s+(?:extra|more|later?|longer|flexibility|buffer|grace|upar\s+nee?che|upar\s+niche|aage\s+p(?:ee|i)che|(?:is\s+)?(?:fine|okay|ok)\s+too)\b`;
  const unitless = String.raw`(?:ETA|delivery(?:\s+in)?)\s+\d{1,4}\s*(?:[-–—]|then\s+actually\s+)\s*\d{1,4}\b(?!\s*${unit})`;
  const unsupported = new RegExp(
    String.raw`\b(?:${earliest}|${range}|${deltaPrefix}|${deltaSuffix}|${unitless})|±\s*\d{1,4}\s*${unit}`,
    "gi",
  );
  let masked = text.replace(unsupported, (phrase) => {
    flag("delivery");
    return mask(phrase);
  });
  function record(
    quote: string,
    start: number,
    minutes: number,
    anchored: boolean,
    preference = false,
    operator: "lt" | "lte" = "lte",
  ) {
    terms.push({
      quote,
      start,
      end: start + quote.length,
      turn: "current",
      scope: "basket",
      field: "delivery",
      relationship: preference ? "preference" : "additional",
      value: anchored
        ? {
            kind: "arrive_by",
            operator,
            at: new Date(now + minutes * 60000).toISOString(),
          }
        : { kind: "max_duration", operator, minutes },
    });
    return mask(quote);
  }
  masked = masked.replace(
    /\b(?:around|about|roughly)\s+(\d{1,4})\s*min(?:ute)?s?\b(\s+from now\b)?/gi,
    (phrase, n, anchor, start) =>
      record(phrase, start, Number(n), !!anchor, true),
  );
  masked = masked.replace(
    /\b(under|within)\s+(\d{1,4})\s+from now\b/gi,
    (phrase, op, n, start) =>
      record(
        phrase,
        start,
        Number(n),
        true,
        false,
        op.toLowerCase() === "under" ? "lt" : "lte",
      ),
  );
  masked = masked.replace(
    /(?<![\w₹.,])\d{1,4}\s+then\s+actually\s+(\d{1,4})\s*min(?:ute)?s?\b(?!\s+from now)/gi,
    (phrase, n, start) => {
      if (
        original.some(
          (o) => o.field === "budget" && o.start <= start && start < o.end,
        )
      ) {
        flag("delivery");
        return phrase;
      }
      return record(phrase, start, Number(n), false);
    },
  );
  // A range may start inside a currency phrase. Retain its independently
  // evidenced amount even when the rest requires clarification.
  for (const o of original) {
    if (
      o.field === "budget" &&
      /₹|\b(?:budget|rupees|inr)\b|rs\b/i.test(o.quote) &&
      masked.slice(o.start, o.end) !== o.quote
    )
      terms.push(o);
  }
  return { masked, terms };
}

function resolveCorrections(text: string, observations: Observation[]) {
  const superseded: Observation[] = [];
  const corrected = new Set<Observation>();
  // Replace only an adjacent, same-scope interpretation on this utterance.
  // Prior limits and other simultaneous bounds never enter this list.
  const terms: Observation[] = [];
  for (const o of observations) {
    if (
      (o.field === "budget" || o.field === "delivery") &&
      o.relationship === "correction"
    ) {
      const prior = terms.at(-1);
      if (
        prior?.field === o.field &&
        (prior.field === "budget" ||
          (o.field === "delivery" && prior.value.kind === o.value.kind)) &&
        prior.scope === o.scope &&
        (prior.relationship === "additional" ||
          prior.relationship === "provisional" ||
          corrected.has(prior)) &&
        (o.field === "delivery" ? /^[\s,]*(?:then\s+)?$/i : /^[\s,]*$/).test(
          text.slice(prior.end, o.start),
        )
      ) {
        terms.pop();
        superseded.push({
          ...prior,
          end: o.start,
          quote: text.slice(prior.start, o.start),
        });
        corrected.add(o);
      }
    }
    terms.push(o);
  }
  return { terms, corrected, superseded };
}

// Review is advisory. Reconstruct facts from the bound source even when
// external observations are incomplete or internally inconsistent.
export function resolveReview(
  scope: Scope,
  observations: Observation[],
  active: Limits,
): Review {
  const source = sources.get(scope);
  const result: Review = {
    effective: structuredClone(active),
    preferences: [],
    provisional: [],
    concerns: [],
    unknownAllergens: [],
    uncovered: "",
  };
  if (!source) {
    result.concerns.push("evidence");
    return result;
  }
  const { text, now } = source;
  const original = scanRestrictions(text, now);
  if (
    !observations.every((o) =>
      original.observations.some((r) => isDeepStrictEqual(o, r)),
    )
  )
    result.concerns.push("evidence");
  const flag = (c: Concern) => {
    if (!result.concerns.includes(c)) result.concerns.push(c);
  };
  const unknown = new Set(
    (active.exclude_allergens ?? [])
      .map(normalize)
      .filter((a) => !tags.some((t) => t === a)),
  );
  const disputed: Span[] = [];
  // Mask only complete, independent non-food clauses in the review scan.
  // A delimiter prevents the exclusion-list grammar from swallowing the
  // following clause. Keep the original offsets and the full condition.
  const timing = reviewTiming(text, now, original.observations, flag);
  const masked = timing.masked.replace(
    /\bunless\s+delivery\s+is\s+free\b(?!-|\s+(?:of|from)\b)/gi,
    (phrase: string) => {
      flag("condition");
      return ";".repeat(phrase.length);
    },
  );
  const scan = masked === text ? original : scanRestrictions(masked, now);
  for (const rule of scan.rules) {
    const synthetic =
      rule.span.quote !== text.slice(rule.span.start, rule.span.end);
    if (!rule.valid || synthetic) {
      disputed.push(rule.span);
      if (rule.span.kind === "exclude_allergens") {
        flag("allergy");
        if (rule.valid) merge(rule.limits);
      } else flag("restriction");
    }
    for (const word of rule.unknowns) unknown.add(word);
  }
  for (const m of text.matchAll(/\b([a-z]+)\s+suit\s+nahi\s+kart[ai]\b/gi)) {
    unknown.add(normalize(m[1]));
    disputed.push({ start: m.index, end: m.index + m[0].length, quote: m[0] });
  }
  if (unknown.size || scan.unresolvedAllergy) flag("allergy");
  if (original.unresolvedBudget) flag("budget");
  result.unknownAllergens = [...unknown];
  function merge(limits: Limits) {
    try {
      result.effective = tighten(result.effective, limits);
      return true;
    } catch (e) {
      if (!(e instanceof IncompatibleLimits)) throw e;
      flag(e.field === "delivery" ? "delivery" : "allergy");
      return false;
    }
  }

  for (const o of scan.observations) {
    if (o.field === "exclude_allergens" && o.relationship !== "additional") {
      disputed.push(o);
      flag("allergy");
    }
  }
  const overlapsDispute = (o: Observation) =>
    disputed.some((s) => o.start < s.end && s.start < o.end);
  const { terms, corrected, superseded } = resolveCorrections(
    text,
    [...scan.observations, ...timing.terms]
      .sort((a, b) => a.start - b.start)
      .filter((o) => o.field === "exclude_allergens" || !overlapsDispute(o)),
  );
  const covered = [...superseded];
  for (const o of terms) {
    if (
      o.field === "delivery" &&
      /\b(?:or|actually|instead|not)\s+$/i.test(text.slice(0, o.start))
    ) {
      flag("delivery");
      continue;
    }
    if (o.field === "exclude_allergens") {
      if (o.value.length && !merge({ exclude_allergens: o.value })) continue;
      if (overlapsDispute(o)) continue;
    } else if (
      o.relationship === "negation" ||
      (o.relationship === "correction" && !corrected.has(o))
    ) {
      flag(o.field);
      continue;
    } else if (o.relationship === "preference") {
      result.preferences.push(o);
    } else if (o.field === "delivery") {
      if (!merge({ delivery: o.value })) continue;
      if (
        active.delivery &&
        corrected.has(o) &&
        !isDeepStrictEqual(
          tighten({ delivery: active.delivery }, { delivery: o.value })
            .delivery,
          o.value,
        )
      ) {
        flag("delivery");
        continue;
      }
      if (
        /^[\s,]*(?:then\s+)?actually\s+\d+\s*[.!?]?$/i.test(text.slice(o.end))
      )
        flag("delivery");
    } else if (o.field === "diet") {
      merge({ diet: o.value });
    } else if (
      o.scope !== "basket" ||
      o.relationship === "provisional" ||
      !o.value?.operator
    ) {
      result.provisional.push(o);
    } else {
      const budget = { amount: o.value.amount, operator: o.value.operator };
      merge({ budget });
      if (
        active.budget &&
        corrected.has(o) &&
        (budget.amount > active.budget.amount ||
          (budget.amount === active.budget.amount &&
            budget.operator === "lte" &&
            active.budget.operator === "lt"))
      )
        flag("budget");
    }
    covered.push(o);
  }
  // Superseded amounts were collected before the other covered phrases.
  covered.sort((a, b) => a.start - b.start);
  result.uncovered = residualText(text, covered);
  reviews.set(result, { scope, snapshot: structuredClone(result) });
  return result;
}
