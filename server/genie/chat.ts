import { Router } from "express";
import { randomUUID } from "node:crypto";
import { type SelectionBinding } from "../cart/selection.js";
import { destinationRevision } from "../identity/service.js";
import {
  acknowledge,
  turn,
  type Turn,
  claimTurn,
  checkVersion,
  dispatchEdit,
  markOrder,
  placementState,
  receipt,
  replyTo,
  resolveEdit,
  saveTurn,
} from "./turns.js";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { db, clock } from "../db/client.js";
import { web } from "../identity/routes.js";
import { type WebPrincipal } from "../identity/service.js";
import { origin, Problem, sameCuisine } from "../values.js";
import { recordApproval } from "../checkout/service.js";
import { connect, type Call, type Emit } from "./client.js";
import { interpret, nextDecision } from "./provider.js";
import { TurnBudget } from "./decisions.js";
import { EvidenceLedger } from "./evidence.js";
import { investigate, type Resolution } from "./investigate.js";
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
type OfferTerms = Pick<
  SelectionBinding,
  "minSpice" | "maxSpice" | "cuisine" | "minRating"
>;
type OfferPrompt = {
  id: string;
  kind: "choice" | "switch";
  options: Option[];
  terms: OfferTerms;
  limits: Limits;
  version: string;
  destinationRevision: string;
  offer_id: string;
  issued?: number;
  expires?: number;
};
type Pending =
  | OfferPrompt
  | { id: string; kind: "confirm"; preview: Preview }
  | { id: string; kind: "extra"; firstEvent: string; preview: Preview };
const refresh = {
  outcome: "stale",
  text: "The offer expired or changed. Please refresh the options and choose again.",
};
type State = {
  events: string[];
  history: string[];
  limits: Limits;
  unresolved?: string;
  reviewConcerns?: string[];
  missingAllergens?: string[];
  heldLimits?: Limits;
  countPrompt?: { text: string; at: number };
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
function conditions(
  scope: Scope,
  filters?: import("./provider.js").Intent["filters"],
): OfferTerms {
  const target = targetFor(scope);
  return {
    minSpice: target.minSpice ?? filters?.min_spice_level,
    maxSpice: filters?.max_spice_level,
    cuisine: target.cuisine ?? filters?.cuisine,
    minRating: filters?.min_rating,
  };
}
function question(field: string) {
  switch (field) {
    case "preference":
      return "What kind of food would you like?";
    case "dish":
      return "Which dish would you like?";
    case "restaurant":
      return "Which restaurant do you mean?";
    case "line":
      return "Which cart item should I change?";
    case "quantity":
      return "How many portions would you like?";
    case "budget":
      return "What budget should I use for the whole cart?";
    case "delivery":
      return "What delivery limit should I use?";
    case "diet":
      return "Which diet should I apply?";
    case "allergy":
      return "Which ingredients must I exclude?";
    case "negation":
      return "What would you like me to leave out?";
    default:
      return "Which preference should I use to narrow the options?";
  }
}
async function respond(
  p: WebPrincipal,
  event: Turn,
  state: State,
  call: Call,
  cart: Cart | null,
  revision: string,
  budget: TurnBudget,
  report: (trace: Resolution["trace"]) => void,
) {
  const pending = state.pending;
  const editCart = (
    method: "add_to_cart" | "update_cart",
    args: Record<string, unknown>,
    binding?: SelectionBinding,
  ) => dispatchEdit(p.owner, event, state, call, method, args, binding);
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
  async function update(
    change: Record<string, unknown>,
    binding?: SelectionBinding,
  ) {
    if (!cart) return clarify;
    const { cart: next } = await editCart(
      "update_cart",
      {
        cart_id: cart.cart_id,
        expected_revision: cart.revision,
        change,
      },
      binding,
    );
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
    const { cart: next } = await editCart("update_cart", {
      cart_id: cart.cart_id,
      expected_revision: cart.revision,
      change: { kind: "set_constraints", constraints: patch },
    });
    cart = next;
    state.limits = {};
  }
  async function stage(
    options: Option[],
    limits: Limits,
    terms: OfferTerms,
    kind: "choice" | "switch" = "choice",
    parent?: OfferPrompt,
  ) {
    if (
      revision !== (await destinationRevision(p.owner)) ||
      (parent && revision !== parent.destinationRevision)
    )
      throw new Problem("QUOTE_CHANGED");
    state.pending = {
      id: randomUUID(),
      kind,
      options,
      limits,
      terms,
      version: version(cart),
      destinationRevision: revision,
      offer_id: parent?.offer_id ?? randomUUID(),
      issued: parent?.issued,
      expires: parent?.expires,
    };
  }
  async function switchPrompt(
    o: Option,
    limits: Limits,
    terms: OfferTerms,
    parent?: OfferPrompt,
  ) {
    if (!cart?.restaurant_id) return stale;
    const current = await call("get_menu", {
      restaurant_id: cart.restaurant_id,
    });
    await stage([o], limits, terms, "switch", parent);
    return {
      outcome: "switch",
      text:
        "Replace your cart from " +
        current.restaurant.name +
        " with " +
        o.quantity +
        " × " +
        o.name +
        " from " +
        o.restaurant +
        "?",
    };
  }
  function bind(
    o: Option,
    terms: OfferTerms,
    shown?: OfferPrompt,
  ): SelectionBinding {
    return {
      destinationRevision: shown?.destinationRevision ?? revision,
      prompt: shown?.id ?? event.event_id,
      offer: shown?.offer_id,
      dish_id: o.dish_id,
      name: o.name,
      restaurant_id: o.restaurant_id,
      restaurant: o.restaurant,
      spice: o.spice_level,
      ...terms,
    };
  }
  async function select(
    o: Option,
    limits: Limits,
    terms: OfferTerms,
    shown?: OfferPrompt,
  ) {
    if (
      cart?.items.length &&
      o.restaurant_id !== cart.restaurant_id &&
      shown?.kind !== "switch"
    )
      return switchPrompt(o, limits, terms, shown);
    const guard = shown
      ? {
          expected_selection: {
            restaurant_id: o.restaurant_id,
            restaurant_name: o.restaurant,
            dish_id: o.dish_id,
            dish_name: o.name,
            quantity: o.quantity,
            unit_price: o.price,
            lines: o.lines,
            basket_total: o.basket_total,
            basket_minutes: o.minutes,
            location_basis: o.location_basis,
            offer_id: shown.offer_id,
            expires_at: new Date(shown.expires!).toISOString(),
            pending_constraints: limits,
          },
        }
      : {};
    const binding = bind(o, terms, shown);
    if (!shown) await applyLimits(limits);
    const item = { dish_id: o.dish_id, quantity: o.quantity };
    const { cart: next } =
      shown?.kind === "switch" && cart
        ? await editCart(
            "update_cart",
            {
              cart_id: cart.cart_id,
              expected_revision: cart.revision,
              change: { kind: "switch_restaurant", ...item },
              ...guard,
            },
            binding,
          )
        : await editCart(
            "add_to_cart",
            {
              ...item,
              expected_cart: cart ? expected(cart) : null,
              request_id: event.event_id,
              ...(!cart && { initial_constraints: limits }),
              ...guard,
            },
            binding,
          );
    state.limits = {};
    return review(next);
  }
  async function accept(shown: OfferPrompt, o: Option) {
    const menu = await call("get_menu", { restaurant_id: o.restaurant_id });
    const r = menu.restaurant;
    const dish = menu.dishes.find((d) => d.dish_id === o.dish_id);
    const t = shown.terms;
    const limits = tighten(cart?.constraints ?? {}, shown.limits);
    if (
      !dish ||
      dish.name !== o.name ||
      r.name !== o.restaurant ||
      (t.cuisine && !sameCuisine(t.cuisine, r.cuisine)) ||
      r.rating < (t.minRating ?? 0) ||
      dish.spice_level < (t.minSpice ?? 0) ||
      dish.spice_level > (t.maxSpice ?? 5)
    )
      return { ...refresh, code: "QUOTE_CHANGED" };
    const quote = projectOffer(r, dish, o.quantity, limits, cart, menu);
    if (!quote || revision !== (await destinationRevision(p.owner)))
      return { ...refresh, code: "QUOTE_CHANGED" };
    if (
      shown.version !== version(cart) ||
      revision !== shown.destinationRevision ||
      !shown.expires ||
      (await db.transaction(clock)) >= shown.expires ||
      quote.price !== o.price ||
      quote.spice_level !== o.spice_level ||
      quote.location_basis !== o.location_basis ||
      quote.basket_total !== o.basket_total ||
      quote.minutes > o.minutes ||
      !isDeepStrictEqual(quote.lines, o.lines)
    ) {
      await stage(
        [
          {
            ...quote,
            alternative: o.alternative,
            reasons: ["Updated basket terms"],
            reference: randomUUID(),
          },
        ],
        limits,
        t,
      );
      return {
        outcome: "stale",
        code: "QUOTE_CHANGED",
        text: "The offer expired or changed. Please check the fresh terms and choose again.",
      };
    }
    return select(o, limits, t, shown);
  }
  async function add(dish_id: string, quantity: number, limits: Limits) {
    const restaurant_id = kitchenFor(dish_id);
    if (!restaurant_id) throw new Problem("DISH_NOT_FOUND");
    const menu = await call("get_menu", { restaurant_id });
    const dish = menu.dishes.find((d) => d.dish_id === dish_id);
    if (!dish) throw new Problem("DISH_NOT_FOUND");
    if (cart?.items.length && restaurant_id !== cart.restaurant_id) {
      const quote = projectOffer(
        menu.restaurant,
        dish,
        quantity,
        limits,
        cart,
        menu,
      );
      if (!quote)
        return {
          outcome: "unavailable",
          text: "I couldn't verify a replacement within your limits. Your cart is unchanged.",
        };
      return switchPrompt(
        {
          ...quote,
          alternative: false,
          reference: randomUUID(),
          reasons: ["Requested dish"],
        },
        limits,
        {},
      );
    }
    if (!cart) state.limits = tighten(state.limits, limits);
    await applyLimits(limits);
    const { cart: next } = await editCart(
      "add_to_cart",
      {
        dish_id,
        quantity,
        expected_cart: cart ? expected(cart) : null,
        request_id: event.event_id,
        ...(!cart && { initial_constraints: state.limits }),
      },
      {
        prompt: event.event_id,
        destinationRevision: revision,
        dish_id,
        name: dish.name,
        restaurant_id,
        restaurant: menu.restaurant.name,
        spice: dish.spice_level,
      },
    );
    state.limits = {};
    return review(next);
  }
  const text = event.text.toLowerCase().trim();
  const reply = replyTo(text);
  if (reply) {
    const yes = reply.kind === "yes",
      choose = reply.kind === "choice";
    if (!pending || pending.id !== event.prompt_id) return stale;
    if (!yes && !choose) {
      delete state.pending;
      return { outcome: "declined", text: "Okay, I left your cart as it was." };
    }
    if (pending.kind === "choice" || pending.kind === "switch") {
      if (!pending.offer_id || !pending.options || !pending.terms) {
        delete state.pending;
        return refresh;
      }
      if (pending.kind === "switch" && !yes) return stale;
      const option =
        pending.kind === "switch"
          ? pending.options[0]
          : reply.kind === "choice" && pending.options[reply.index];
      if (!option)
        return {
          outcome: "clarify",
          text: "Which numbered option would you like?",
        };
      delete state.pending;
      return accept(pending, option);
    }
    if (!yes || !("preview" in pending)) return stale;
    delete state.pending;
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
    if (pending.kind === "extra") {
      await markOrder(p.owner, event, state, "approving", confirmation_id);
      await recordApproval(p, confirmation_id, "genie");
    }
    state.placing = confirmation_id;
    await markOrder(p.owner, event, state, "placing", confirmation_id);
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
      throw e;
    }
  }
  delete state.pending;
  const countPrompt = state.countPrompt;
  delete state.countPrompt;
  if (/^(abandon|forget) (this |the )?request$/.test(text)) {
    delete state.unresolved;
    delete state.reviewConcerns;
    delete state.missingAllergens;
    delete state.heldLimits;
    state.limits = {};
    return {
      outcome: "declined",
      text: "I’ve dropped this request. Your cart is unchanged.",
    };
  }
  const admittedAt = Date.now();
  let scope = admit(event.text, cart, admittedAt);
  if (
    countPrompt &&
    /^(?:portions?|servings?|options?|choices?)[.!]?$/.test(text)
  ) {
    // Rebuild the source binding at the original clock after persistence.
    if (!Number.isSafeInteger(countPrompt.at))
      return {
        outcome: "clarify",
        text: "Please repeat the dish, count and any restrictions.",
      };
    scope = admit(countPrompt.text, cart, countPrompt.at);
    if (!scope.ambiguousCount || scope.effect !== "read")
      return {
        outcome: "clarify",
        text: "Please repeat the dish, count and any restrictions.",
      };
    const count = scope.ambiguousCount!;
    if (/^(options?|choices?)/.test(text)) scope.optionCount = count;
    else scope.units = count;
    delete scope.ambiguousCount;
    event = { ...event, text: countPrompt.text };
  }
  if (scope.unresolved) {
    state.unresolved = state.reviewConcerns?.includes("allergy")
      ? "allergy"
      : scope.unresolved;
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
    if (
      !state.reviewConcerns?.length &&
      state.unresolved === "allergy" &&
      missing.length === 1 &&
      correction
    ) {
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
    state.countPrompt = { text: event.text, at: admittedAt };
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
  const history = state.history;
  state.history = [...history.slice(-5), event.text];
  const provider = process.env.GENIE_PROVIDER || "offline";
  const exact = scope.target && /^D\d{4}$/.test(scope.target);
  if ((command === "read" || command === "add") && exact && scope.target) {
    const limits = tighten(
      tighten(cart?.constraints ?? {}, state.limits),
      scope.limits,
    );
    if (command === "add") return add(scope.target, scope.units, limits);
    const restaurant_id = kitchenFor(scope.target);
    if (!restaurant_id) return clarify;
    const menu = await call("get_menu", { restaurant_id });
    const dish = menu.dishes.find((d) => d.dish_id === scope.target);
    const projected =
      dish &&
      projectOffer(menu.restaurant, dish, scope.units, limits, cart, menu);
    if (!projected)
      return {
        outcome: "unavailable",
        text: "I couldn’t verify this dish within your limits.",
      };
    await stage(
      [
        {
          ...projected,
          reference: randomUUID(),
          alternative: false,
          reasons: ["Requested dish"],
        },
      ],
      limits,
      conditions(scope),
    );
    return { outcome: "choice", text: "Would you like to choose this dish?" };
  }
  if (provider !== "offline" && ["read", "add", "swap"].includes(command)) {
    const limits = tighten(
      tighten(cart?.constraints ?? {}, state.limits),
      scope.limits,
    );
    if (!cart && command === "add") state.limits = limits;
    const binding = {
      owner: p.owner,
      turn: event.event_id,
      version: version(cart),
      scope,
      destinationRevision: revision,
    };
    const result = await investigate({
      binding,
      cart,
      text: event.text,
      history,
      limits: state.limits,
      call,
      budget,
      ledger: new EvidenceLedger(binding),
      provider: nextDecision,
    });
    report(result.trace);
    // Keep the failure reason for diagnostics while asking about the user
    // restriction. A later correction to a different ingredient cannot clear it.
    if (result.concerns.length) {
      state.reviewConcerns = result.concerns;
      state.unresolved = result.concerns.includes("allergy")
        ? "allergy"
        : result.concerns[0];
      return { outcome: "clarify", text: question(state.unresolved) };
    }
    if (revision !== (await destinationRevision(p.owner)))
      throw new Problem("QUOTE_CHANGED");
    if (result.kind === "stop") {
      if (result.reason === "rate_limit" || result.reason === "timeout") {
        return {
          outcome: "error",
          stop: result.reason,
          text:
            result.reason === "rate_limit"
              ? "The recommendation service is busy. Please try again later. Your cart is unchanged."
              : "The search took too long. Your cart is unchanged. Please try again.",
        };
      }
      const absence =
        result.reason === "proven_absence" || result.reason === "budget";
      return {
        outcome: absence ? "unavailable" : "error",
        stop: result.reason,
        text: absence
          ? "No eligible match was verified within your limits. Would you like to try another search?"
          : "I couldn't verify a selection. Your cart is unchanged.",
      };
    }
    if (result.kind === "clarify") {
      return { outcome: "clarify", text: question(result.field) };
    }
    const option = result.offers[0];
    if (result.mode === "swap") {
      const original = cart?.items.find((i) => i.line_id === result.target);
      if (
        !original ||
        !result.target ||
        (scope.milder && result.originalSpice === undefined)
      )
        return clarify;
      await applyLimits(scope.limits);
      return update(
        { kind: "swap_item", line_id: result.target, dish_id: option.dish_id },
        {
          ...bind(option, conditions(scope)),
          ...(scope.milder && {
            milderThan: {
              dish_id: original.dish_id,
              spice: result.originalSpice!,
            },
          }),
        },
      );
    }
    if (result.mode === "add") return select(option, limits, conditions(scope));
    await stage(result.offers, limits, conditions(scope));
    return option.alternative
      ? {
          outcome: "unavailable",
          text: "I couldn’t verify the original request. Which alternative would you like?",
        }
      : { outcome: "choice", text: "Which of these dishes would you like?" };
  }
  let plan: import("./provider.js").Intent;
  if (command === "read" || command === "add") {
    plan = interpret(event.text, cart);
    const target = targetFor(scope);
    if (
      plan.action === "clarify" &&
      (target.dish || target.venue || target.cuisine || target.minSpice)
    )
      plan = { action: "find" };
    if (!["find", "clarify", "refuse"].includes(plan.action)) return clarify;
    plan = { ...plan, quantity: scope.units, limits: scope.limits };
  } else {
    plan = {
      action: command,
      limits: scope.limits,
      target: scope.target,
      quantity: scope.units,
    };
  }
  if (plan.action === "clarify")
    return { outcome: "clarify", text: question("preference") };
  if (plan.action === "refuse")
    return {
      outcome: "refused",
      text: "I cannot verify a safe match for that request.",
    };
  if (plan.action === "track" || plan.action === "cancel") {
    const order_id = text.match(/[\da-f-]{36}/)?.[0] ?? state.lastOrder;
    if (!order_id)
      return { outcome: "clarify", text: "Which order ID should I use?" };
    if (plan.action === "cancel" && !/^cancel\b/i.test(text)) return clarify;
    if (plan.action === "cancel")
      await markOrder(p.owner, event, state, "cancelling", order_id);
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
    if (!cart || matches?.length !== 1) {
      if (plan.action === "quantity" && plan.quantity) {
        const count = plan.quantity === 2 ? "two" : String(plan.quantity);
        return {
          outcome: "clarify",
          text: "Which item would you like " + count + " of?",
        };
      }
      return clarify;
    }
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
    return update(
      { kind: "swap_item", line_id, dish_id: replacement.dish_id },
      {
        destinationRevision: revision,
        prompt: event.event_id,
        dish_id: replacement.dish_id,
        name: replacement.name,
        restaurant: menu.restaurant.name,
        restaurant_id: menu.restaurant.restaurant_id,
        spice: replacement.spice_level,
        ...(milder && { milderThan: { dish_id, spice: current.spice_level } }),
      },
    );
  }
  const limits = tighten(
    tighten(cart?.constraints ?? {}, state.limits),
    scope.limits,
  );
  if (!cart && command === "add") state.limits = limits;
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
    return select(match, limits, conditions(scope, plan.filters));
  if (options?.length)
    await stage(options, limits, conditions(scope, plan.filters));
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
type Receipt = NonNullable<Awaited<ReturnType<typeof receipt>>>;
const uncertain = {
  outcome: "uncertain",
  text: "I can’t verify the earlier action. Check the current cart and order status before making a new request.",
};
async function recover(
  owner: string,
  state: State,
  call: Call,
  row: Receipt,
  live: boolean,
) {
  let settled = true;
  let reply: Record<string, unknown> & { text: string } = uncertain;
  if (row.operation) {
    const proof = await resolveEdit(owner, row.operation);
    settled = proof.status !== "unresolved";
    if (proof.status === "committed") {
      const previous = proof.result;
      const current = (await call("view_cart")).cart;
      const line = current?.items.find((l) => l.dish_id === previous.dish_id);
      reply = {
        outcome: "recovered",
        text: "I verified the earlier cart edit. The current cart may have changed.",
        recovery: {
          previous,
          current: {
            id: current?.cart_id ?? null,
            revision: current?.revision ?? null,
            quantity: line?.quantity ?? null,
            total: current?.total ?? null,
          },
        },
      };
    }
  } else if (row.confirmation && row.phase !== "approving") {
    const status = await placementState(owner, row.confirmation);
    settled = status.kind !== "unknown";
    if (status.kind === "won") {
      const { order } = await call("track_order", { order_id: status.id });
      if (live) state.lastOrder = status.id;
      reply = {
        outcome: "recovered",
        order,
        text: "I found the order for that confirmation.",
      };
    } else if (status.kind === "closed") {
      reply = {
        outcome: "stale",
        text: "That preview can no longer place an order. Review your current cart before continuing.",
      };
    }
    if (live && settled) delete state.placing;
  } else if (row.cancellation) {
    const { order } = await call("track_order", { order_id: row.cancellation });
    settled = !order.cancellable;
    reply = {
      outcome: settled ? "status" : "uncertain",
      order,
      text: "Current order status: " + order.status.replaceAll("_", " "),
    };
  } else if (!live) return stale;
  if (live && settled) await saveTurn(owner, row.event_id, state);
  return reply;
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
  const pending = await receipt(p.owner);
  // Even an event used solely to observe an earlier outcome is spent. A transport
  // replay after recovery must not reinterpret it against a newly editable cart.
  const claimed = await claimTurn(p.owner, event, !!pending || !!state.placing);
  const budget = new TurnBudget();
  const session = await connect(p.owner, emit, budget);
  let trace: Resolution["trace"] | undefined;
  try {
    const send = async <T extends { text: string }>(reply: T, show = false) => {
      const cart = (await session.call("view_cart")).cart;
      const pending = show ? state.pending : undefined;
      const prompt = pending
        ? { kind: pending.kind, id: pending.id }
        : undefined;
      const preview =
        pending && "preview" in pending ? pending.preview : undefined;
      const offer = pending && "offer_id" in pending ? pending : undefined;
      const options = offer?.options;
      const terms = offer && {
        offer_id: offer.offer_id,
        limits: offer.limits,
        activation: offer.expires ? "active" : "pending",
        expires_at: offer.expires
          ? new Date(offer.expires).toISOString()
          : undefined,
      };
      for (const word of reply.text.match(/\S+\s*/g) ?? [])
        emit({ type: "text", text: word });
      const { usage, ...investigation } = trace ?? {
        usage: null,
        attempts: 0,
        reads: 0,
        corrections: 0,
      };
      emit({
        type: "done",
        ...reply,
        cart,
        preview,
        prompt,
        options,
        usage,
        ...terms,
        investigation: { ...investigation, calls: budget.calls },
      });
    };
    if (pending)
      return await send(
        await recover(p.owner, state, session.call, pending, true),
      );
    if (state.placing) {
      // A previous installation could have saved an interrupted placement without an event row.
      const status = await placementState(p.owner, state.placing);
      if (status.kind === "unknown") return await send(uncertain);
      delete state.placing;
      if (status.kind === "won") state.lastOrder = status.id;
      await db.execute(
        sql`update conversations set state=${JSON.stringify(state)} where owner=${p.owner}`,
      );
      return await send(
        status.kind === "won"
          ? {
              outcome: "recovered",
              order: (
                await session.call("track_order", { order_id: status.id })
              ).order,
              text: "I found the earlier order.",
            }
          : stale,
      );
    }
    if (!claimed) {
      const prior = await receipt(p.owner, event);
      return await send(
        prior
          ? await recover(p.owner, state, session.call, prior, false)
          : stale,
      );
    }
    const revision = await destinationRevision(p.owner);
    const cart = (await session.call("view_cart")).cart;
    let reply;
    try {
      reply = await respond(
        p,
        event,
        state,
        session.call,
        cart,
        revision,
        budget,
        (t) => {
          trace = t;
        },
      );
    } catch (err) {
      const action = await receipt(p.owner, event);
      if (action && action.phase !== "claimed") {
        if (!(err instanceof Problem) || err.code === "ALREADY_PLACED")
          return await send(
            await recover(p.owner, state, session.call, action, true),
          );
        if (action.operation) {
          const proof = await resolveEdit(p.owner, action.operation);
          if (proof.status === "unresolved") return await send(uncertain);
        }
      }
      reply =
        err instanceof Problem &&
        err.code === "QUOTE_CHANGED" &&
        !action?.confirmation
          ? { ...refresh, code: err.code }
          : err instanceof IncompatibleLimits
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
    await saveTurn(p.owner, event.event_id, state);
    await send(reply, true);
  } finally {
    await session.close();
  }
}
async function serialized<T>(owner: string, fn: () => Promise<T>) {
  const work = (queues.get(owner) ?? Promise.resolve()).then(fn);
  const tail = work.then(
    () => {},
    () => {},
  );
  queues.set(owner, tail);
  try {
    return await work;
  } finally {
    if (queues.get(owner) === tail) queues.delete(owner);
  }
}
export const chat = Router();
const display = z.strictObject({ offer_id: z.uuid(), prompt_id: z.uuid() });
chat.post("/offers/display", async (req, res) => {
  if (req.headers.origin !== origin) return res.sendStatus(403);
  const p = await web(req);
  const { offer_id, prompt_id } = display.parse(req.body);
  res.json(
    await serialized(p.owner, () => acknowledge(p.owner, offer_id, prompt_id)),
  );
});
chat.post("/", async (req, res) => {
  if (req.headers.origin !== origin) return res.sendStatus(403);
  const p = await web(req),
    event = turn.parse(req.body);
  await checkVersion(p.owner, req.get("X-Genie-Version"));
  res.type("application/x-ndjson");
  const emit: Emit = (data) => res.write(JSON.stringify(data) + "\n");
  await serialized(p.owner, () => handle(p, event, emit)).catch(() => {
    emit({
      type: "done",
      outcome: "error",
      text: "Please refresh to check the latest state.",
    });
  });
  res.end();
});
