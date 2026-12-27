import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import {
  decision,
  InvalidDecision,
  Limit,
  modelSearch,
  modelParameters,
  singleProposal,
  singleEffect,
  invalidArguments,
  parseDecision,
} from "./decisions.js";

export const lightning = "nvidia/nemotron-3.5-lightning-30b-a3b";
export const superVL = "nvidia/nemotron-3.5-super-vl-120b-a12b";

export function nimSettings(model: string) {
  switch (model) {
    case lightning:
      return { reasoning_budget: 256 };
    case superVL:
      return { reasoning_effort: "none", parallel_tool_calls: false };
  }
}

export const nimEndpoint =
  "https://integrate.api.nvidia.com/v1/chat/completions";

// Give the provider direct property types. The dispatcher still receives
// exactly the same discriminated union and validates every argument.
const descriptions = {
  search:
    "Read eligible restaurants and partial dish samples. Put missing beside args. Use args.query for a dish or venue. Omit unused filters. The server applies profile and basket limits.",
  menu: "Inspect a full menu using an observed restaurant reference.",
  propose:
    "Rank up to scope.maxOptions visible refs with their quantities. Pick one factual reason per dish, such as price or delivery. Only swaps use line.",
  clarify:
    "Ask for one missing preference or permission. Set context to current or a visible cart line ref.",
  stop: "Stop when the request is unsupported or evidence is insufficient or proves absence.",
};
const functions = decision.options.map((option) => {
  const { action, ...fields } = option.shape;
  const schema: z.ZodObject = z.strictObject(
    action.value === "search" ? { ...fields, args: modelSearch } : fields,
  );
  return { action: action.value, name: "twiggy_" + action.value, schema };
});
function toolsFor(
  effect?: "add" | "swap",
  refs: string[] = [],
  alternatives = false,
) {
  const proposal =
    effect === "swap" && refs.length
      ? singleProposal.swap.extend({ ref: z.enum(refs) })
      : effect && singleProposal[effect];
  return functions.map(({ action, name, schema }) => {
    // The dispatcher rejects both absence and insufficient evidence when
    // verified alternatives are visible. Unsupported requests may still stop.
    const rankingStop = alternatives && action === "stop";
    return {
      type: "function",
      function: {
        name,
        description: rankingStop
          ? "Stop only for an unsupported request. An unavailable dish does not make a food search unsupported."
          : effect && action === "propose"
            ? "Propose one dish. Copy its ref and quantity and give one factual reason."
            : descriptions[action],
        parameters: modelParameters(
          rankingStop
            ? schema.extend({ reason: z.literal("unsupported_request") })
            : proposal && action === "propose"
              ? proposal
              : schema,
        ),
      },
    };
  });
}
const regular = toolsFor(),
  related = toolsFor(undefined, [], true),
  single = { add: toolsFor("add"), swap: toolsFor("swap") };
export function nimTools(effect: "add" | "swap" | undefined, refs: string[]) {
  if (effect === "swap" && refs.length) return toolsFor(effect, refs);
  // Only alternative rankings use short handles outside single-dish mode.
  return effect ? single[effect] : refs.length ? related : regular;
}
// Lightning sometimes echoes a complete server rule instead of just its ref.
// Accept only exact copies from this turn on a read. The dispatcher still
// checks references, warnings and mandatory limits against its own ledger.
function readInput(action: string, raw: unknown, scope: unknown) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const fields = { ...raw } as Record<string, unknown>;
  const ranking =
    action === "propose" &&
    (fields.mode === "show" ||
      fields.mode === "recommend" ||
      fields.mode === "compare");
  if (action !== "search" && action !== "menu" && !ranking) return raw;
  const args = fields.args;
  if (
    action === "search" &&
    args &&
    typeof args === "object" &&
    !Array.isArray(args)
  ) {
    const filters = { ...args } as Record<string, unknown>;
    // Lightning sometimes sends unused text filters as empty strings.
    for (const key of ["query", "cuisine"]) {
      const value = filters[key];
      if (value === null || (typeof value === "string" && !value.trim()))
        delete filters[key];
    }
    for (const key of ["min_rating", "min_spice_level", "max_spice_level"])
      if (filters[key] === null) delete filters[key];
    fields.args = filters;
  }
  if (
    scope &&
    typeof scope === "object" &&
    "rules" in scope &&
    Array.isArray(scope.rules) &&
    Array.isArray(fields.rule_observations)
  ) {
    const known = scope.rules;
    fields.rule_observations = fields.rule_observations.map(
      (report: unknown) => {
        if (!report || typeof report !== "object" || !("ref" in report))
          return report;
        const rule = known.find((r) => r?.ref === report.ref);
        if (
          rule &&
          (isDeepStrictEqual(report, rule) ||
            isDeepStrictEqual(report, { ...rule, turn: "current" }))
        )
          return { ref: rule.ref };
        return report;
      },
    );
  }
  return fields;
}

export function parseNimCall(name: string, args: unknown, scope?: unknown) {
  const selected = functions.find((f) => f.name === name);
  if (!selected) throw new InvalidDecision();
  if (args && typeof args === "object" && Object.hasOwn(args, "action"))
    throw new InvalidDecision("action");
  const effect = singleEffect(scope);
  if (effect && selected.action === "propose") {
    const parsed = singleProposal[effect].safeParse(args);
    if (!parsed.success) throw invalidArguments(parsed.error);
    const { rule_observations, mode, reason, quantity, ref, rules } =
      parsed.data;
    return parseDecision({
      action: "propose",
      mode,
      new_concerns: parsed.data.new_concerns,
      rule_observations,
      ...(parsed.data.mode === "swap" && { line: parsed.data.line }),
      candidates: [{ ref, quantity, rules, reasons: [reason] }],
    });
  }
  const parsed = selected.schema.safeParse(
    readInput(selected.action, args, scope),
  );
  if (!parsed.success) throw invalidArguments(parsed.error);
  return parseDecision({ ...parsed.data, action: selected.action });
}

// Local single-process policy, not a quota guaranteed by NVIDIA.
const startGap = 3000;
const fallbackCooldown = 60_000;

function retryDelay(header: string | null) {
  if (!header) return fallbackCooldown;
  if (/^\d+$/.test(header)) return Number(header) * 1000;
  const when = Date.parse(header);
  return Number.isFinite(when) && when > Date.now()
    ? when - Date.now()
    : fallbackCooldown;
}

function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, Math.ceil(ms));
    function abort() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener("abort", abort, { once: true });
  });
}

// One shared queue for all owners. Hold the slot until the stream is consumed.
// TurnBudget aborts queueing and I/O together. A rejected call never resubmits.
let tail: Promise<void> = Promise.resolve();
let nextStart = 0,
  blockedUntil = 0;
export function withNimSlot<T>(
  signal: AbortSignal,
  run: () => Promise<T>,
): Promise<T> {
  const task = tail.then(async () => {
    signal.throwIfAborted();
    if (performance.now() < blockedUntil) throw new Limit("rate_limit");
    while (performance.now() < nextStart) {
      await pause(nextStart - performance.now(), signal);
      signal.throwIfAborted();
    }
    nextStart = performance.now() + startGap;
    return run();
  });
  tail = task.then(
    () => {},
    () => {},
  );
  return task;
}

export function observeNimResponse(response: Response) {
  const retry = response.headers.get("retry-after");
  if (response.status === 429 || (response.status === 503 && retry !== null)) {
    blockedUntil = performance.now() + Math.max(startGap, retryDelay(retry));
    return true;
  }
  return false;
}
