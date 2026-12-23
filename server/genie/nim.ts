import { z } from "zod";
import {
  decision,
  InvalidDecision,
  Limit,
  modelSearch,
  invalidArguments,
  parseDecision,
} from "./decisions.js";

export const lightning = "nvidia/nemotron-3.5-lightning-30b-a3b";
export const nimEndpoint =
  "https://integrate.api.nvidia.com/v1/chat/completions";

// Give the provider direct property types. The dispatcher still receives
// exactly the same discriminated union and validates every argument.
const descriptions = {
  search:
    "Read eligible restaurants and partial dish samples. Put missing beside args. Use args.query for a dish or venue. Omit unused filters. The server applies profile and basket limits. Cite known rules by ref only. Report missed restrictions separately.",
  menu: "Inspect a full menu using an observed restaurant reference.",
  propose:
    "Propose real candidate refs and their quantities. Include all scope.rules refs exactly once in each rules array. Only swaps use line.",
  clarify:
    "Ask for one user preference or permission that browsing cannot resolve.",
  stop: "Stop when the request is unsupported or evidence is insufficient or proves absence.",
};
const functions = decision.options.map((option) => {
  const { action, ...fields } = option.shape;
  const schema = z.strictObject(
    action.value === "search" ? { ...fields, args: modelSearch } : fields,
  );
  return { action: action.value, name: "twiggy_" + action.value, schema };
});
export const nimTools = functions.map(({ action, name, schema }) => {
  return {
    type: "function",
    function: {
      name,
      description: descriptions[action],
      parameters: z.toJSONSchema(schema, {
        io: "input",
        target: "draft-7",
      }),
    },
  };
});
export function parseNimCall(name: string, args: unknown) {
  const selected = functions.find((f) => f.name === name);
  if (!selected) throw new InvalidDecision();
  if (args && typeof args === "object" && Object.hasOwn(args, "action"))
    throw new InvalidDecision("action");
  const parsed = selected.schema.safeParse(args);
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
