import { Router } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { db } from "../db/client.js";
import { web } from "../identity/routes.js";
import { type WebPrincipal } from "../identity/service.js";
import { origin, Problem } from "../values.js";
import { recordApproval, winningOrderId } from "../checkout/service.js";
import { connect, type Call, type Emit } from "./client.js";
import { interpret, type Usage } from "./provider.js";
import { find, projectOffer, type Option } from "./options.js";
import { admit, kitchenFor, type Scope } from "./permission.js";
import { tighten, IncompatibleLimits } from "../cart/limits.js";
import { isDeepStrictEqual } from "node:util";
import { normalize } from "../catalogue/service.js";
import { tags } from "../catalogue/seed.js";
import { targetFor } from "./relevance.js";
import type { Limits } from "../catalogue/service.js";
import type { Cart } from "../cart/policy.js";
import type { tools } from "../mcp/tools.js";
type Preview = Extract<
  ReturnType<typeof tools.preview_order.output.parse>,
  { ok: true }
>["data"];
const turn = z.strictObject({
  event_id: z.uuid(),
  text: z.string().trim().min(1).max(1200),
  prompt_id: z.uuid().optional(),
});
type Turn = z.output<typeof turn>;
type Pending = { id: string } & (
  | { kind: "confirm"; preview: Preview }
  | { kind: "extra"; firstEvent: string; preview: Preview }
  | { kind: "switch"; dish_id: string; quantity: number; version: string }
  | { kind: "choice"; options: Option[]; version: string; limits: Limits }
);
type State = {
  events: string[];
  history: string[];
  limits: Limits;
  unresolved?: string;
  missingAllergens?: string[];
  heldLimits?: Limits;
  countPrompt?: { text: string; scope: Scope };
  pending?: Pending;
  lastOrder?: string;
  placing?: string;
};
const version = (c: Cart | null) => (c ? c.cart_id + "/" + c.revision : "");
const expected = (c: Cart) => ({ cart_id: c.cart_id, revision: c.revision });
const stale = {
  outcome: "stale",
  text: "That reply does not match the current question. Please check the latest cart.",
};
const clarify = {
  outcome: "clarify",
  text: "Which dish or cart item do you mean?",
};
const explain: Record<string, string> = {
  BUDGET_EXCEEDED:
    "That exceeds your budget. Which item should we remove or swap?",
  ETA_EXCEEDED:
    "That misses the delivery limit. Would you like another option or a new time limit?",
  ALLERGEN_UNVERIFIED:
    "The menu cannot verify that allergy. Which restriction should I check?",
  DIET_CONFLICT: "This dish conflicts with your dietary preferences.",
  ALLERGEN_CONFLICT: "This dish has an allergen you excluded.",
  STALE_CART: "Your cart has changed. Please request a new preview.",
  QUOTE_CHANGED:
    "The price, delivery estimate or destination changed. Please request a fresh preview.",
  CONFIRMATION_EXPIRED: "This preview expired. Please request a new one.",
  CANCELLATION_UNAVAILABLE:
    "Preparation has already started. Cancellation is unavailable.",
};
async function respond(
  p: WebPrincipal,
  event: Turn,
  state: State,
  call: Call,
  cart: Cart | null,
  usage: (u: Usage) => void,
) {
  const pending = state.pending;
  if (
    state.events.includes(event.event_id) ||
    (pending?.kind === "extra" && pending.firstEvent === event.event_id)
  )
    return stale;
  state.events = [...state.events.slice(-99), event.event_id];
  async function review(c: Cart | null) {
    if (!c?.items.length)
      return { outcome: "empty", text: "Your cart is empty." };
    const preview = await call("preview_order", { expected_cart: expected(c) });
    state.pending = { id: randomUUID(), kind: "confirm", preview };
    return {
      outcome: "preview",
      text:
        "Review your order for ₹" +
        preview.cart.total +
        ". Would you like to place it?",
    };
  }
  async function update(change: Record<string, unknown>) {
    if (!cart) return clarify;
    const { cart: next } = await call("update_cart", {
      cart_id: cart.cart_id,
      expected_revision: cart.revision,
      change,
    });
    if (next?.items.length && !next.checkout_eligible)
      throw new Problem(next.blockers[0]);
    return review(next);
  }
  // Persist explicitly stated draft limits before the guarded edit. Preserve the
  // draft and its new cap if the proposed quantity cannot be accepted.
  async function applyLimits(limits: Limits) {
    if (!cart) return;
    const patch = tighten(cart.constraints, tighten(state.limits, limits));
    if (isDeepStrictEqual(patch, cart.constraints)) return;
    const { cart: next } = await call("update_cart", {
      cart_id: cart.cart_id,
      expected_revision: cart.revision,
      change: { kind: "set_constraints", constraints: patch },
    });
    cart = next;
    state.limits = {};
  }
  async function add(dish_id: string, quantity: number, limits: Limits) {
    if (!cart) state.limits = tighten(state.limits, limits);
    if (
      cart?.items.length &&
      kitchenFor(dish_id) !== cart.restaurant_id &&
      !isDeepStrictEqual(tighten(cart.constraints, limits), cart.constraints)
    ) {
      return {
        outcome: "blocked",
        text: "I can’t apply those limits to a restaurant switch yet. Your current cart is unchanged.",
      };
    }
    await applyLimits(limits);
    try {
      const { cart: next } = await call("add_to_cart", {
        dish_id,
        quantity,
        expected_cart: cart ? expected(cart) : null,
        request_id: event.event_id,
        ...(!cart && { initial_constraints: state.limits }),
      });
      state.limits = {};
      return review(next);
    } catch (e) {
      if (!(e instanceof Problem && e.code === "RESTAURANT_SWITCH_REQUIRED"))
        throw e;
      state.pending = {
        id: randomUUID(),
        kind: "switch",
        dish_id,
        quantity,
        version: version(cart),
      };
      return {
        outcome: "switch",
        text:
          "This is from another restaurant. Replace your current cart with " +
          quantity +
          " × " +
          dish_id +
          "?",
      };
    }
  }
  const text = event.text.toLowerCase().trim();
  const choose = text.match(/^(?:choose|option|pick)\s+(\d+)$/);
  const yes = /^(yes|yes please|confirm|place it)[.!]?$/.test(text);
  if (yes || choose || /^(no|no thanks)[.!]?$/.test(text)) {
    if (!pending || pending.id !== event.prompt_id) return stale;
    if (!yes && !choose) {
      delete state.pending;
      return { outcome: "declined", text: "Okay, I left your cart as it was." };
    }
    if (pending.kind === "choice") {
      const option = choose && pending.options[Number(choose[1]) - 1];
      if (!option)
        return {
          outcome: "clarify",
          text: "Which numbered option would you like?",
        };
      delete state.pending;
      if (pending.version !== version(cart)) return stale;
      return add(option.dish_id, option.quantity, pending.limits);
    }
    if (!yes) return stale;
    delete state.pending;
    if (pending.kind === "switch") {
      if (pending.version !== version(cart)) return stale;
      return update({
        kind: "switch_restaurant",
        dish_id: pending.dish_id,
        quantity: pending.quantity,
      });
    }
    const preview = pending.preview;
    if (pending.kind === "confirm" && preview.requires_additional_approval) {
      if (version(cart) !== version(preview.cart)) return stale;
      state.pending = {
        id: randomUUID(),
        kind: "extra",
        firstEvent: event.event_id,
        preview,
      };
      return {
        outcome: "extra",
        text:
          "This order is above ₹2,000. Confirm ₹" +
          preview.cart.total +
          " once more to place it?",
      };
    }
    const confirmation_id = preview.confirmation_id;
    if (pending.kind === "extra")
      await recordApproval(p, confirmation_id, "genie");
    // Keep the authorized reference across process or transport interruption.
    state.placing = confirmation_id;
    await save(p, state);
    try {
      const { order } = await call("place_order", { confirmation_id });
      delete state.placing;
      state.lastOrder = order.order_id;
      return {
        outcome: "placed",
        text: "Order placed. You can track the accelerated delivery simulation below.",
        order,
      };
    } catch (e) {
      if (e instanceof Problem && e.code !== "ALREADY_PLACED") {
        delete state.placing;
        throw e;
      }
      const id = await winningOrderId(p, confirmation_id);
      if (!id) throw e;
      const { order } = await call("track_order", { order_id: id });
      delete state.placing;
      state.lastOrder = order.order_id;
      return {
        outcome: "recovered",
        text: "I found your existing order.",
        order,
      };
    }
  }
  delete state.pending;
  const countPrompt = state.countPrompt;
  delete state.countPrompt;
  if (/^(abandon|forget) (this |the )?request$/.test(text)) {
    delete state.unresolved;
    delete state.missingAllergens;
    delete state.heldLimits;
    state.limits = {};
    return {
      outcome: "declined",
      text: "I’ve dropped this request. Your cart is unchanged.",
    };
  }
  let scope = admit(event.text, cart);
  if (
    countPrompt?.scope.ambiguousCount &&
    /^(?:portions?|servings?|options?|choices?)[.!]?$/.test(text)
  ) {
    scope = countPrompt.scope;
    const count = scope.ambiguousCount!;
    if (/^(options?|choices?)/.test(text)) scope.optionCount = count;
    else scope.units = count;
    delete scope.ambiguousCount;
    event = { ...event, text: countPrompt.text };
  }
  if (scope.unresolved) {
    state.unresolved = scope.unresolved;
    state.missingAllergens = [
      ...new Set([
        ...(state.missingAllergens ?? []),
        ...(scope.unknownAllergens ?? []),
      ]),
    ];
    state.heldLimits = tighten(state.heldLimits ?? {}, scope.limits);
  }
  if (
    state.unresolved &&
    scope.effect !== "track" &&
    scope.effect !== "cancel"
  ) {
    const missing = state.missingAllergens ?? [];
    const correction = text.match(/^i meant (tree[ _-]nuts?|[a-z]+)[.!]?$/);
    if (state.unresolved === "allergy" && missing.length === 1 && correction) {
      const tag = normalize(correction[1]);
      if (tags.some((t) => t === tag)) {
        const held = tighten(state.heldLimits ?? {}, {
          exclude_allergens: [tag],
        });
        const next = tighten(state.limits, held);
        state.limits = next;
        delete state.unresolved;
        delete state.missingAllergens;
        delete state.heldLimits;
        return {
          outcome: "clarify",
          text: "I’ll keep those exclusions. Which dish would you like to check?",
        };
      }
    }
    const reminder =
      "I cannot verify " +
      (missing.join(", ") || "that " + state.unresolved) +
      ".";
    if (
      scope.effect === "read" &&
      !scope.unresolved &&
      /^(?:show|check|price|menu|describe)\b/.test(text)
    ) {
      const restaurant_id = scope.target && kitchenFor(scope.target);
      if (restaurant_id) {
        const { dishes } = await call("get_menu", { restaurant_id });
        const dish = dishes.find((d) => d.dish_id === scope.target);
        if (dish)
          return {
            outcome: "browse",
            text:
              dish.name + " costs ₹" + dish.price + " per item. " + reminder,
          };
      }
    }
    return {
      outcome: "clarify",
      text:
        reminder +
        " Can you clarify the restriction or say “abandon this request”?",
    };
  }
  if (scope.askQuantity)
    return {
      outcome: "clarify",
      text: "How many portions should I check for each option?",
    };
  if (scope.ambiguousCount) {
    state.countPrompt = { text: event.text, scope };
    return {
      outcome: "clarify",
      text:
        "Do you mean " +
        scope.ambiguousCount +
        " portions or " +
        scope.ambiguousCount +
        " options?",
    };
  }
  // This dispatcher owns command form, target and quantity. The provider can
  // propose reads, never upgrade its authority or rewrite a command.
  const command = scope.effect;
  let plan: import("./provider.js").Intent;
  if (command === "read" || command === "add") {
    plan = await interpret(event.text, cart, state.history, usage);
    const target = targetFor(scope);
    if (
      plan.action === "clarify" &&
      (process.env.GENIE_PROVIDER || "offline") === "offline" &&
      (target.dish || target.venue || target.cuisine || target.minSpice)
    )
      plan = { action: "find" };
    if (!["find", "add", "clarify", "refuse"].includes(plan.action))
      return clarify;
    const interpreted = tighten(
      plan.filters?.constraints ?? {},
      plan.limits ?? {},
    );
    const merged = tighten(scope.limits, interpreted);
    if (
      !isDeepStrictEqual(merged, scope.limits) &&
      process.env.GENIE_PROVIDER === "openai-compatible"
    ) {
      state.unresolved = "restriction";
      return {
        outcome: "clarify",
        text: "Which order restrictions should I apply?",
      };
    }
    plan = { ...plan, quantity: scope.units, limits: scope.limits };
  } else {
    plan = {
      action: command,
      limits: scope.limits,
      target: scope.target,
      quantity: scope.units,
    };
  }
  state.history = [...state.history.slice(-5), event.text];
  if (plan.action === "clarify") return clarify;
  if (plan.action === "refuse")
    return {
      outcome: "refused",
      text: "I cannot verify a safe match for that request.",
    };
  if (plan.action === "track" || plan.action === "cancel") {
    if (state.placing) {
      const id = await winningOrderId(p, state.placing);
      if (!id)
        return {
          outcome: "error",
          text: "I cannot verify that order yet. Please check again.",
        };
      state.lastOrder = id;
      delete state.placing;
    }
    const order_id = text.match(/[\da-f-]{36}/)?.[0] ?? state.lastOrder;
    if (!order_id)
      return { outcome: "clarify", text: "Which order ID should I use?" };
    if (plan.action === "cancel" && !/^cancel\b/i.test(text)) return clarify;
    const { order } = await call(
      plan.action === "track" ? "track_order" : "cancel_order",
      { order_id },
    );
    state.lastOrder = order.order_id;
    return {
      outcome: "status",
      order,
      text: "Accelerated simulation · " + order.status.replaceAll("_", " "),
    };
  }
  if (plan.action === "preview") {
    await applyLimits(plan.limits ?? {});
    return review(cart);
  }
  if (plan.action === "clear") {
    if (!/clear|empty/.test(text)) return clarify;
    state.limits = {};
    return update({ kind: "clear_cart" });
  }
  if (plan.action === "revise") {
    if (!plan.limits || !Object.keys(plan.limits).length) return clarify;
    const retained = { ...tighten(cart?.constraints ?? {}, state.limits) };
    for (const k of scope.revise ?? []) delete retained[k];
    const revised = tighten(retained, plan.limits);
    if (!cart) {
      state.limits = revised;
      return clarify;
    }
    const reply = await update({
      kind: "set_constraints",
      constraints: revised,
    });
    state.limits = {};
    return reply;
  }
  if (
    plan.action === "quantity" ||
    plan.action === "swap" ||
    plan.action === "remove"
  ) {
    const hint = scope.target?.toLowerCase();
    const matches = cart?.items.filter(
      (l) =>
        !hint ||
        l.name.toLowerCase().includes(hint) ||
        l.dish_id.toLowerCase() === hint ||
        l.line_id === hint,
    );
    if (!cart || matches?.length !== 1) return clarify;
    const { line_id, dish_id } = matches[0];
    if (plan.action === "quantity") {
      await applyLimits(plan.limits ?? {});
      return plan.quantity
        ? update({ kind: "set_quantity", line_id, quantity: plan.quantity })
        : clarify;
    }
    if (plan.action === "remove") {
      await applyLimits({});
      return update({ kind: "remove_item", line_id });
    }
    const menu = await call("get_menu", {
      restaurant_id: cart.restaurant_id,
    });
    const { dishes } = menu;
    const current = dishes.find((d) => d.dish_id === dish_id);
    if (!current) return stale;
    const swapLimits = tighten(
      tighten(cart.constraints, state.limits),
      scope.limits,
    );
    const milder = scope.milder;
    const named = scope.replacement;
    if (!milder && !named) return clarify;
    const replacement = dishes
      .filter(
        (d) =>
          !d.blockers.length &&
          d.dish_id !== dish_id &&
          (!named ||
            d.dish_id.toLowerCase() === named ||
            d.name.toLowerCase().includes(named)) &&
          (!milder || d.spice_level < current.spice_level) &&
          projectOffer(
            menu.restaurant,
            d,
            matches[0].quantity,
            swapLimits,
            cart,
            menu,
            dish_id,
          ),
      )
      .sort((a, b) => a.spice_level - b.spice_level || a.price - b.price)[0];
    if (!replacement)
      return {
        outcome: "unavailable",
        text: "I could not find a matching swap at this restaurant.",
      };
    await applyLimits(plan.limits ?? {});
    return update({ kind: "swap_item", line_id, dish_id: replacement.dish_id });
  }
  const limits = tighten(
    tighten(cart?.constraints ?? {}, state.limits),
    scope.limits,
  );
  if (!cart && command === "add") state.limits = limits;
  if (plan.action === "add") {
    if (!scope.target || plan.dish_id !== scope.target) return clarify;
    if (command === "add") return add(scope.target, scope.units, limits);
    const restaurant_id = kitchenFor(scope.target);
    if (!restaurant_id) return clarify;
    const { restaurant, dishes } = await call("get_menu", { restaurant_id });
    const dish = dishes.find((d) => d.dish_id === scope.target);
    if (!dish?.eta || dish.blockers.length) return clarify;
    return {
      outcome: "browse",
      text:
        dish.name +
        " at " +
        restaurant.name +
        " costs ₹" +
        dish.price +
        " per item.",
    };
  }
  if (plan.action !== "find") return clarify;
  if (scope.restaurant) plan.restaurant = scope.restaurant;
  if (scope.target) {
    if (/^D\d{4}$/.test(scope.target)) return clarify;
    plan.filters = {
      ...plan.filters,
      limit: 20,
      ...(scope.target === "spicy"
        ? { min_spice_level: 4 }
        : { query: scope.target }),
    };
  }
  const found = await find(call, plan, limits, cart, {
    owner: p.owner,
    turn: event.event_id,
    version: version(cart),
    scope,
  });
  const { match } = found;
  const options = (found.matches ?? found.options)?.slice(
    0,
    Math.min(3, scope.optionCount ?? 3),
  );
  if (
    match &&
    command === "add" &&
    (scope.delegated ||
      (!found.more &&
        options?.length === 1 &&
        match.name.toLowerCase() === scope.target))
  )
    return add(match.dish_id, match.quantity, limits);
  if (options?.length)
    state.pending = {
      kind: "choice",
      id: randomUUID(),
      options,
      limits,
      version: version(cart),
    };
  if (match)
    return { outcome: "choice", text: "Which of these dishes would you like?" };
  return {
    outcome: "unavailable",
    text:
      (found.complete
        ? "No eligible match came back for those filters. "
        : "I couldn’t verify a match in the results I checked. ") +
      (options?.length
        ? "Which alternative would you like?"
        : "Would you like to try a different dish?"),
  };
}
async function save(p: WebPrincipal, state: State) {
  await db.execute(
    sql`insert into conversations(owner,state) values(${p.owner},${JSON.stringify(state)}) on conflict(owner) do update set state=excluded.state,updated=now()`,
  );
}
// Serialize turns per owner in this single-process app. Commerce retains its own cross-client locks.
const queues = new Map<string, Promise<void>>();
async function handle(p: WebPrincipal, event: Turn, emit: Emit) {
  const [row] = (
    await db.execute<{ state: State }>(
      sql`select state from conversations where owner=${p.owner}`,
    )
  ).rows;
  const state: State = row?.state ?? { events: [], history: [], limits: {} };
  const session = await connect(p.owner, emit);
  let cart: Cart | null = null,
    usage: Usage | undefined;
  try {
    cart = (await session.call("view_cart")).cart;
    let reply;
    try {
      reply = await respond(
        p,
        event,
        state,
        session.call,
        cart,
        (u) => (usage = u),
      );
    } catch (err) {
      reply =
        err instanceof IncompatibleLimits
          ? {
              outcome: "clarify",
              text: "Which " + err.field + " limit should apply?",
            }
          : err instanceof Problem
            ? {
                outcome: "blocked",
                code: err.code,
                text: explain[err.code] ?? err.message,
              }
            : {
                outcome: "error",
                text: "I could not complete this request. Check your cart and order status before retrying.",
              };
    }
    cart = (await session.call("view_cart")).cart;
    await save(p, state);
    const pending = state.pending;
    const prompt = pending ? { kind: pending.kind, id: pending.id } : undefined;
    const preview =
      pending && "preview" in pending ? pending.preview : undefined;
    const options = pending?.kind === "choice" ? pending.options : undefined;
    for (const word of reply.text.match(/\S+\s*/g) ?? [])
      emit({ type: "text", text: word });
    emit({ type: "done", ...reply, cart, preview, prompt, options, usage });
  } finally {
    await session.close();
  }
}
export const chat = Router();
chat.post("/", async (req, res) => {
  if (req.headers.origin !== origin) return res.sendStatus(403);
  const p = await web(req),
    event = turn.parse(req.body);
  res.type("application/x-ndjson");
  const emit: Emit = (data) => res.write(JSON.stringify(data) + "\n");
  const prior = queues.get(p.owner) ?? Promise.resolve();
  const work = prior
    .then(() => handle(p, event, emit))
    .catch(() => {
      emit({
        type: "done",
        outcome: "error",
        text: "Please refresh to check the latest state.",
      });
    });
  queues.set(p.owner, work);
  await work;
  if (queues.get(p.owner) === work) queues.delete(p.owner);
  res.end();
});
