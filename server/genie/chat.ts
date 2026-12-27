import { Router } from "express";
import { protect, correction, safetyReview } from "./safety.js";
import { randomUUID } from "node:crypto";
import type { EditResult } from "../cart/operations.js";
import {
  type SelectionBinding,
  type RevisionBinding,
} from "../cart/selection.js";
import { destinationRevision, lockProfile } from "../identity/service.js";
import {
  acknowledge,
  displayedChoices,
  actionReady,
  selectable,
  turn,
  type Turn,
  claimTurn,
  claimRevision,
  checkVersion,
  dispatchEdit,
  markOrder,
  placementState,
  receipt,
  resolveEdit,
  saveTurn,
  restoreConversation,
} from "./turns.js";
import {
  discoveryRequest,
  answerDiner,
  dinerQuestion,
  holdConcern,
  rememberExclusions,
  requestLimits,
  requestSafety,
  type RequestState,
} from "./request-state.js";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { db, clock } from "../db/client.js";
import { web } from "../identity/routes.js";
import { type WebPrincipal } from "../identity/service.js";
import { money, origin, Problem, sameCuisine } from "../values.js";
import { readReview, recordApproval, winningOrderId } from "../checkout/service.js";
import { connect, type Call, type Emit } from "./client.js";
import { interpret, nextDecision } from "./provider.js";
import { TurnBudget } from "./decisions.js";
import { EvidenceLedger } from "./evidence.js";
import { investigate, type Resolution } from "./investigate.js";
import {
  compareRead,
  find,
  projectOffer,
  projectRevision,
  type Option,
} from "./options.js";
import {
  comparisonFact,
  describeComparison,
  exploration,
  prepareBrowse,
  priceComparison,
  browseWording,
} from "./comparison.js";
import {
  admit,
  executionRoute,
  kitchenFor,
  kitchenNamed,
  namedLookup,
  cheapestDish,
  type Scope,
} from "./permission.js";
import {
  resolveReview,
  residualText,
  supportsSharedConcern,
} from "./restrictions.js";
import { tighten, IncompatibleLimits } from "../cart/limits.js";
import { isDeepStrictEqual } from "node:util";
import { normalize, safety } from "../catalogue/service.js";
import { tags } from "../catalogue/seed.js";
import { matchesDish, relevance, targetFor } from "./relevance.js";
import type { Limits } from "../catalogue/service.js";
import type { Cart } from "../cart/policy.js";
import {
  classifyReply,
  affirmative,
  describeRevision,
  revisionChanges,
  type RevisionOffer,
  type RevisionTerms,
  type LivePrompt,
  type OfferTerms,
  type OfferPrompt,
} from "./consent.js";
const refresh = {
  outcome: "stale",
  text: "The offer expired or changed. Please refresh the options and choose again.",
};
type State = {
  request?: RequestState;
  events: string[];
  history: string[];
  limits: Limits;
  unresolved?: string;
  reviewConcerns?: string[];
  missingAllergens?: string[];
  heldLimits?: Limits;
  countPrompt?: { text: string; at: number };
  pricePrompt?: {
    event: string;
    kind: "compare" | "cheaper";
    prices?: number[];
    version: string;
    destination: string;
    expires: number;
  };
  pending?: LivePrompt;
  revisionOffer?: RevisionOffer;
  lastOrder?: string;
  placing?: string;
};
const version = (c: Cart | null) => (c ? c.cart_id + "/" + c.revision : "");
const expected = (c: Cart) => ({ cart_id: c.cart_id, revision: c.revision });
function basketQuote(
  o: Pick<
    Option,
    | "restaurant_id"
    | "restaurant"
    | "dish_id"
    | "name"
    | "quantity"
    | "price"
    | "lines"
    | "basket_total"
    | "minutes"
    | "location_basis"
  >,
  offer_id: string,
  expires_at: string,
) {
  return {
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
    offer_id,
    expires_at,
  };
}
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
  SAFETY_REVIEW_REQUIRED:
    "Please review the allergy concern in your live cart before continuing.",
  DRAFT_ALREADY_FINALIZED:
    "This order was already placed. Check its status before continuing.",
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
    maxSpice: target.maxSpice ?? filters?.max_spice_level,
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
  revisions: boolean,
  approval?: RevisionBinding,
) {
  const pending = state.pending;
  const pricePrompt = state.pricePrompt;
  delete state.pricePrompt;
  const editCart = (
    method: "add_to_cart" | "update_cart",
    args: Record<string, unknown>,
    binding?: SelectionBinding,
  ) => dispatchEdit(p.owner, event, state, call, method, args, binding);
  async function review(c: Cart | null) {
    if (!actionReady(state)) return clarify;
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
    if (!actionReady(state)) throw new Problem("STALE_OFFER");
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
    if (!actionReady(state)) return clarify;
    if (
      cart?.items.length &&
      o.restaurant_id !== cart.restaurant_id &&
      shown?.kind !== "switch"
    )
      return switchPrompt(o, limits, terms, shown);
    const guard = shown
      ? {
          expected_selection: {
            ...basketQuote(
              o,
              shown.offer_id,
              new Date(shown.expires!).toISOString(),
            ),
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
    delete state.request;
    return review(next);
  }
  function reprice(
    t: OfferTerms,
    o: Option,
    menu: import("./options.js").Menu,
    limits: Limits,
  ) {
    const r = menu.restaurant;
    const dish = menu.dishes.find((d) => d.dish_id === o.dish_id);
    if (
      !dish ||
      r.restaurant_id !== o.restaurant_id ||
      dish.name !== o.name ||
      r.name !== o.restaurant ||
      (t.cuisine && !sameCuisine(t.cuisine, r.cuisine)) ||
      r.rating < (t.minRating ?? 0) ||
      dish.spice_level < (t.minSpice ?? 0) ||
      dish.spice_level > (t.maxSpice ?? 5)
    )
      return;
    return projectOffer(r, dish, o.quantity, limits, cart, menu);
  }
  async function accept(shown: OfferPrompt, o: Option) {
    const menu = await call("get_menu", { restaurant_id: o.restaurant_id });
    const t = shown.terms;
    const limits = tighten(cart?.constraints ?? {}, shown.limits);
    const quote = reprice(shown.terms, o, menu, limits);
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
  async function proposeRevision(
    menu: import("./options.js").Menu,
    dish_id: string,
    quantity: number,
    limits: Limits,
  ) {
    if (
      revisions &&
      cart?.restaurant_id &&
      cart.items.length &&
      actionReady(state)
    ) {
      // Explore only price and delivery. Keep the complete safety policy.
      const projection = projectRevision(
        menu,
        dish_id,
        quantity,
        cart,
        requestSafety(limits),
      );
      if (!projection)
        return {
          outcome: "unavailable",
          text: "I couldn't verify this basket. Your cart is unchanged.",
        };
      const now = await db.transaction(clock);
      const quote = basketQuote(
        projection,
        randomUUID(),
        new Date(now + 300000).toISOString(),
      );
      const { budget, delivery } = cart.constraints;
      const before = {
        ...(budget && { budget }),
        ...(delivery && { delivery }),
      };
      const changes = revisionChanges(before, scope.limits, quote, now);
      if (changes && "kind" in changes) {
        const fields = changes.fields.map((field) =>
          field === "budget"
            ? "basket maximum"
            : delivery?.kind === "arrive_by"
              ? "arrival deadline"
              : "delivery duration",
        );
        return {
          outcome: "clarify",
          text:
            "Please repeat the add with the new " +
            fields.join(" and ") +
            ". Your cart is unchanged.",
        };
      }
      if (changes) {
        if (
          !isDeepStrictEqual(limits, cart.constraints) ||
          scope.limits.diet ||
          scope.limits.exclude_allergens
        )
          return {
            outcome: "clarify",
            text: "Please resolve the other restrictions separately before changing these limits.",
          };
        if (revision !== (await destinationRevision(p.owner))) return refresh;
        const terms: RevisionTerms = {
          before,
          changes,
          quote,
          cart: { ...expected(cart), restaurant_id: cart.restaurant_id },
          destinationRevision: revision,
        };
        state.request = {
          origin: event.event_id,
          event: event.event_id,
          subject: { dish: dish_id },
          units: quantity,
          limits: cart.constraints,
          preferences: {},
          concerns: [],
        };
        state.revisionOffer = {
          spice: projection.spice_level,
          displayed: false,
          question: {
            kind: "revision",
            owner: p.owner,
            id: randomUUID(),
            request: event.event_id,
            issued: now,
            acknowledged: 0,
            expires: now + 300000,
            terms,
          },
        };
        return describeRevision(state.revisionOffer);
      }
    }
  }
  async function add(dish_id: string, quantity: number, limits: Limits) {
    const restaurant_id = kitchenFor(dish_id);
    if (!restaurant_id) throw new Problem("DISH_NOT_FOUND");
    const menu = await call("get_menu", { restaurant_id });
    const dish = menu.dishes.find((d) => d.dish_id === dish_id);
    if (!dish) throw new Problem("DISH_NOT_FOUND");
    const proposal = await proposeRevision(menu, dish_id, quantity, limits);
    if (proposal) return proposal;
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
  async function existingConflict(limits: Limits) {
    if (
      !cart?.restaurant_id ||
      !cart.items.length ||
      !limits.exclude_allergens?.length
    )
      return;
    const restaurant_id = cart.restaurant_id;
    budget.read();
    const menu = await budget.bounded((signal) =>
      call("get_menu", { restaurant_id }, signal),
    );
    if (menu.restaurant.restaurant_id !== restaurant_id) return;
    for (const item of cart.items) {
      const dish = menu.dishes.find(
        (d) => d.dish_id === item.dish_id && d.name === item.name,
      );
      const conflict = dish?.allergens.find((tag) =>
        limits.exclude_allergens?.includes(tag),
      );
      if (dish && conflict)
        return {
          outcome: "clarify",
          text: `The menu lists ${conflict.replaceAll("_", " ")} for ${dish.name} in your cart. I kept your items and blocked checkout. Remove the item or review the restriction in your live cart.`,
        };
    }
  }
  const text = event.text.toLowerCase().trim();
  const staged = state.revisionOffer;
  if (staged) {
    const { question: q, spice } = staged;
    if (event.prompt_id && event.prompt_id !== q.id) return stale;
    delete state.revisionOffer;
    if (event.prompt_id && /^(no|no thanks)[.!]?$/.test(text))
      return {
        outcome: "declined",
        text: "I discarded the proposed changes. Your cart is unchanged.",
      };
    if (approval) {
      const { terms } = approval;
      const o = terms.quote;
      if (
        !cart ||
        !actionReady(state) ||
        !isDeepStrictEqual(terms, q.terms) ||
        cart.cart_id !== terms.cart.cart_id ||
        cart.revision !== terms.cart.revision ||
        cart.restaurant_id !== terms.cart.restaurant_id ||
        revision !== terms.destinationRevision
      )
        return refresh;
      const menu = await call("get_menu", { restaurant_id: o.restaurant_id });
      const fresh = projectRevision(menu, o.dish_id, o.quantity, cart, {
        ...cart.constraints,
        ...terms.changes,
      });
      if (
        !fresh ||
        fresh.spice_level !== spice ||
        !isDeepStrictEqual(basketQuote(fresh, o.offer_id, o.expires_at), o) ||
        revision !== (await destinationRevision(p.owner)) ||
        (await db.transaction(clock)) >= q.expires
      )
        return refresh;
      const cross = cart.restaurant_id !== o.restaurant_id;
      if (cross && !approval.switch) {
        state.revisionOffer = {
          spice,
          displayed: false,
          question: {
            ...q,
            kind: "revision_switch",
            id: randomUUID(),
            prior: {
              kind: "revision",
              owner: p.owner,
              request: approval.request,
              event_id: approval.event_id,
              prompt_id: approval.prompt_id,
              terms,
            },
          },
        };
        return describeRevision(state.revisionOffer);
      }
      const binding: SelectionBinding = {
        revision: approval,
        prompt: q.id,
        offer: o.offer_id,
        destinationRevision: revision,
        spice,
        dish_id: o.dish_id,
        name: o.dish_name,
        restaurant_id: o.restaurant_id,
        restaurant: o.restaurant_name,
      };
      const item = { dish_id: o.dish_id, quantity: o.quantity };
      const result = cross
        ? await editCart(
            "update_cart",
            {
              cart_id: cart.cart_id,
              expected_revision: cart.revision,
              change: { kind: "switch_restaurant", ...item },
              expected_selection: o,
            },
            binding,
          )
        : await editCart(
            "add_to_cart",
            {
              ...item,
              expected_cart: expected(cart),
              request_id: event.event_id,
              expected_selection: o,
            },
            binding,
          );
      delete state.request;
      state.limits = {};
      return review(result.cart);
    }
    if (event.prompt_id && (affirmative(text) || /^place it[.!]?$/.test(text)))
      return refresh;
  }
  // Review a superseding message without changing its event fingerprint.
  const diner = state.request?.diner;
  if (diner && event.prompt_id && event.prompt_id !== diner.id) return stale;
  if (
    diner &&
    state.request &&
    /^(?:yes(?: please)?|no(?: thanks)?|they are not eating this order)[.!]?$/.test(
      text,
    )
  ) {
    if (
      state.reviewConcerns?.length ||
      state.missingAllergens?.length ||
      state.unresolved !== "allergy" ||
      pending ||
      staged
    )
      return stale;
    if (
      cart?.blockers.includes("SAFETY_REVIEW_REQUIRED") &&
      /^they are not eating/.test(text)
    )
      return {
        outcome: "clarify",
        text: "Please confirm who is eating in the allergy review in your live cart.",
      };
    const response = answerDiner(state.request, event);
    if (!state.request.diner) {
      if (cart && /^yes/.test(text))
        await protect(p, cart.cart_id, {
          confirmDiner: diner.tag,
          exclude: [diner.tag],
        });
      delete state.unresolved;
      return (await existingConflict(state.request.limits)) ?? response;
    }
    return response;
  }
  const reply = classifyReply(
    staged || diner ? { ...event, prompt_id: undefined } : event,
    pending,
  );
  if (reply.kind === "stale") return stale;
  const profile = await db.transaction((tx) => lockProfile(tx, p.owner));
  const unverified = safety(profile, []).includes("ALLERGEN_UNVERIFIED");
  const profileReminder =
    "I can’t verify an allergy in your profile. Please review your profile exclusions.";
  if (reply.kind !== "message") {
    if (!pending || !actionReady(state)) return stale;
    if (reply.kind === "decline") {
      delete state.pending;
      return { outcome: "declined", text: "Okay, I left your cart as it was." };
    }
    if (unverified) {
      delete state.pending;
      return { outcome: "clarify", text: profileReminder };
    }
    if (pending.kind === "choice" || pending.kind === "switch") {
      if (!pending.offer_id || !selectable(pending) || !pending.terms) {
        delete state.pending;
        return refresh;
      }
      const option =
        reply.kind === "switch"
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
    if (
      reply.kind !== pending.kind ||
      !("preview" in pending) ||
      !actionReady(state)
    )
      return stale;
    delete state.pending;
    const preview = pending.preview;
    const confirmation_id = preview.confirmation_id;
    if (version(cart) !== version(preview.cart)) {
      // A second client may have completed this exact preview. Link the
      // event for durable recovery without dispatching another placement.
      const order_id = await winningOrderId(p, confirmation_id);
      if (!order_id) throw new Problem("STALE_CART");
      await markOrder(p.owner, event, state, "placing", confirmation_id);
      throw new Problem("ALREADY_PLACED", { order_id });
    }
    if (pending.kind === "confirm" && preview.requires_additional_approval) {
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
    if (pending.kind === "extra") {
      await markOrder(
        p.owner,
        event,
        state,
        "approving",
        confirmation_id,
        pending.firstEvent,
      );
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
    delete state.request;
    state.history = [];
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
  const browse = prepareBrowse(event.text, admittedAt);
  let scope =
    browse && browse !== "clarify"
      ? browse.scope
      : admit(event.text, cart, admittedAt);
  const incoming = event;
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
  if (
    !unverified &&
    !state.unresolved &&
    scope.unresolved === "allergy" &&
    !scope.unknownAllergens?.length &&
    /^(?:my|our) (?:friend|partner|child|son|daughter|guest|wife|husband) is allergic to (?:tree[ _-]nuts?|[a-z]+)[.!]?$/.test(
      text,
    )
  ) {
    const tag = tags.find((tag) =>
      scope.limits.exclude_allergens?.includes(tag),
    );
    if (tag) {
      if (cart)
        await protect(p, cart.cart_id, { pending: "diner", dinerTag: tag });
      state.request = holdConcern(state.request, event, ["allergy"]);
      state.unresolved = "allergy";
      return dinerQuestion(state.request, tag, event.text.length);
    }
  }
  const exclusions = scope.limits.exclude_allergens;
  const declaration =
    exclusions?.length &&
    scope.spans.some(
      (s) =>
        s.kind === "exclude_allergens" &&
        (!/^(?:without |exclude |\S+[ -]free)/i.test(s.quote) ||
          !/^\s*(?:show|find|list|browse|suggest|compare)\b/i.test(event.text)),
    );
  if (cart && (declaration || scope.unresolved === "allergy")) {
    const changed = await protect(p, cart.cart_id, {
      exclude: declaration ? exclusions : undefined,
      pending: scope.unresolved === "allergy" ? "unknown" : undefined,
    });
    if (changed) {
      delete state.revisionOffer;
      cart = (await call("view_cart")).cart;
      if (!cart) throw new Problem("STALE_CART");
    }
    if (declaration && !scope.unresolved) {
      const conflict = await existingConflict(cart.constraints);
      if (conflict) return conflict;
    }
  }
  if (
    diner &&
    state.request &&
    !scope.unresolved &&
    !["track", "cancel"].includes(scope.effect)
  ) {
    if (scope.limits.exclude_allergens?.length) {
      state.request.limits = tighten(
        state.request.limits,
        requestSafety(scope.limits),
      );
      rememberExclusions(state.request, event, scope);
    }
    return dinerQuestion(state.request, diner.tag, diner.end);
  }
  if (scope.unresolved) {
    if (diner && state.request) {
      state.request.limits = tighten(state.request.limits, {
        exclude_allergens: [diner.tag],
      });
      delete state.request.diner;
    }
    state.request = holdConcern(
      state.request,
      event,
      [scope.unresolved],
      scope.limits,
    );
    state.unresolved = state.reviewConcerns?.includes("allergy")
      ? "allergy"
      : scope.unresolved;
    state.missingAllergens = [
      ...new Set([
        ...(state.missingAllergens ?? []),
        ...(scope.unknownAllergens ?? []),
      ]),
    ];
    state.heldLimits = tighten(
      tighten(state.heldLimits ?? {}, requestSafety(state.request.limits)),
      scope.limits,
    );
  }
  if (
    (state.unresolved || unverified) &&
    scope.effect !== "track" &&
    scope.effect !== "cancel"
  ) {
    const missing = state.missingAllergens ?? [];
    const correction = text.match(/^i meant (tree[ _-]nuts?|[a-z]+)[.!]?$/);
    if (
      !unverified &&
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
        delete state.request;
        delete state.unresolved;
        delete state.missingAllergens;
        delete state.heldLimits;
        return {
          outcome: "clarify",
          text: "I’ll keep those exclusions. Which dish would you like to check?",
        };
      }
    }
    const reminder = unverified
      ? profileReminder
      : "I cannot verify " +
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
      text: unverified
        ? reminder
        : reminder +
          " Can you clarify the restriction or say “abandon this request”?",
    };
  }
  if (
    cart?.blockers.includes("SAFETY_REVIEW_REQUIRED") &&
    !["track", "cancel", "clear"].includes(scope.effect)
  )
    return { outcome: "clarify", text: explain.SAFETY_REVIEW_REQUIRED };
  // A question or a residual command can justify a menu read only.
  // Never execute a command reconstructed by stripping a safety clause.
  const ingredient = text.match(
    /^does (.+?) from (.+?) (?:contain|have) (tree[ _-]nuts?|[a-z]+)[?.!]?$/,
  );
  async function namedDish(name: string, venue: string) {
    const restaurant_id = kitchenNamed(venue);
    if (!restaurant_id) return;
    budget.read();
    const menu = await budget.bounded((signal) =>
      call("get_menu", { restaurant_id }, signal),
    );
    const matches = menu.dishes.filter((d) => d.name.toLowerCase() === name);
    if (
      menu.restaurant.restaurant_id === restaurant_id &&
      menu.restaurant.name.toLowerCase() === venue &&
      matches.length === 1
    )
      return { menu, dish: matches[0] };
  }
  if (ingredient) {
    const fact = await namedDish(ingredient[1], ingredient[2]);
    const tag = normalize(ingredient[3]);
    if (!fact) return clarify;
    return {
      outcome: "browse",
      text: fact.dish.allergens.includes(tag)
        ? "The menu lists " +
          tag.replaceAll("_", " ") +
          " for " +
          fact.dish.name +
          " at " +
          fact.menu.restaurant.name +
          "."
        : "I can’t verify that " +
          fact.dish.name +
          " is free of that ingredient. Please check with the restaurant.",
    };
  }
  // Keep a declared allergy across clarifications, even without a dish or
  // an available provider. Protection never edits the customer's lines.
  if (scope.effect === "read" && scope.limits.exclude_allergens?.length) {
    const safety = { exclude_allergens: scope.limits.exclude_allergens };
    state.request = state.request
      ? { ...state.request, limits: tighten(state.request.limits, safety) }
      : holdConcern(undefined, event, [], safety);
    if (incoming === event) rememberExclusions(state.request, event, scope);
    const residual = residualText(event.text, scope.observations)
      .toLowerCase()
      .match(/^[.!;,\s]*(?:add|order) (.+?) from (.+?)[.!;,\s]*$/);
    if (residual) {
      const fact = await namedDish(residual[1], residual[2]);
      const conflict = fact?.dish.allergens.find((t) =>
        state.request?.limits.exclude_allergens?.includes(t),
      );
      if (fact && conflict)
        return {
          outcome: "unavailable",
          text:
            "The menu lists " +
            conflict.replaceAll("_", " ") +
            " for " +
            fact.dish.name +
            " at " +
            fact.menu.restaurant.name +
            ". I didn’t add it. Would you like another dish?",
        };
    }
    if (
      scope.spans.every((s) => s.kind === "exclude_allergens") &&
      /^[\s.,!]*$/.test(resolveReview(scope, [], {}).uncovered)
    ) {
      const conflict =
        !declaration && (await existingConflict(state.request.limits));
      if (conflict) return conflict;
      return {
        outcome: "clarify",
        text: `I’ll exclude ${state.request.limits.exclude_allergens!.map((tag) => tag.replaceAll("_", " ")).join(", ")} for ${cart && declaration ? "this cart" : "this request"}. What would you like to eat?`,
      };
    }
  }
  const clarifyBounds = {
    outcome: "clarify",
    text: "What limits should I use for the whole basket and delivery time? Please give any wider comparison limits separately.",
  };
  if (browse === "clarify") return clarifyBounds;
  let goals =
    browse && Object.keys(browse.goals).length ? browse.goals : undefined;
  function displayGoals(options: Option[]) {
    const target = goals?.minutes;
    if (target === undefined) return options;
    return options.map((o) => {
      const delta = o.minutes - target;
      const difference = delta
        ? `${Math.abs(delta)} min ${delta > 0 ? "over" : "under"} your ${target} min target`
        : `Matches your ${target} min target`;
      return { ...o, reasons: [...o.reasons, difference] };
    });
  }
  const grant = browse?.comparison;
  if (grant) {
    const limits = tighten(
      tighten(cart?.constraints ?? {}, state.limits),
      scope.limits,
    );
    if (
      !exploration(limits, grant) &&
      !(grant.minutes !== undefined && limits.delivery?.kind === "arrive_by")
    )
      return clarifyBounds;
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
  let primary = browse?.primary ?? event.text;
  const priceReply =
    pricePrompt &&
    /^(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d{1,2})?)[.!]?$/i.exec(
      pricePrompt.kind === "compare" ? text.replace(/^up to /i, "") : text,
    );
  let priceAnswer: number | undefined;
  let comparison = priceComparison(event.text);
  if (pricePrompt && priceReply) {
    if (
      pricePrompt.event !== state.request?.event ||
      pricePrompt.version !== version(cart) ||
      pricePrompt.destination !== revision ||
      !Number.isSafeInteger(pricePrompt.expires) ||
      pricePrompt.expires <= (await db.transaction(clock)) ||
      !actionReady(state) ||
      scope.effect !== "read"
    )
      return refresh;
    const amount = money.safeParse(Number(priceReply[1]));
    if (!amount.success || amount.data <= 0) return clarifyBounds;
    if (pricePrompt.kind === "compare")
      comparison = { kind: "compare", amount: amount.data };
    else if (
      pricePrompt.kind === "cheaper" &&
      Array.isArray(pricePrompt.prices) &&
      pricePrompt.prices.includes(amount.data)
    )
      priceAnswer = amount.data;
    else
      return {
        outcome: "clarify",
        text: "Please specify the basket price you want me to beat.",
      };
  }
  if (comparison && scope.effect === "read") {
    const prior = state.request;
    if (!prior || !actionReady(state) || !prior.limits.budget)
      return {
        outcome: "clarify",
        text: "Which dish and original budget should I compare?",
      };
    const limits = tighten(
      tighten(cart?.constraints ?? {}, state.limits),
      prior.limits,
    );
    const subject =
      prior.subject.dish ?? prior.subject.venue ?? prior.subject.cuisine;
    if (!subject || !limits.budget) return clarifyBounds;
    const b = limits.budget;
    const lead = `For ${subject}, your basket limit is ${b.operator === "lt" ? "under" : "up to"} ₹${b.amount}.`;
    if (comparison.kind === "ask") {
      state.pricePrompt = {
        kind: "compare",
        event: prior.event,
        version: version(cart),
        destination: revision,
        expires: (await db.transaction(clock)) + 300000,
      };
      return {
        outcome: "clarify",
        text:
          lead +
          " What maximum should I compare up to without changing that limit?",
      };
    }
    const wider = { amount: comparison.amount };
    if (!exploration(limits, wider)) return clarifyBounds;
    const facts = await compareRead(
      call,
      budget,
      { ...scope, discovery: prior.subject, units: prior.units },
      limits,
      cart,
      wider,
      [],
      [],
    );
    facts.sort((a, b) => a.basket_total - b.basket_total);
    if (revision !== (await destinationRevision(p.owner))) return refresh;
    return {
      outcome: facts.length ? "browse" : "unavailable",
      comparisons: facts,
      comparison_intro: facts.length ? lead : undefined,
      text:
        lead +
        " " +
        (facts.length
          ? "For comparison only. " + facts.map(describeComparison).join(" ")
          : "I couldn’t verify a nearby option in the results checked.") +
        " Your limits are unchanged.",
    };
  }
  const discovery = discoveryRequest(state.request, event, {
    scope,
    priceAnswer,
    primary,
    goals,
    now: admittedAt,
    hasCart: !!cart,
    singleDish: cart?.items.length === 1 ? cart.items[0].dish_id : undefined,
  });
  if (discovery === "clarify")
    return {
      outcome: "clarify",
      text:
        scope.effect === "quantity"
          ? "Do you mean the cart item or portions to search for?"
          : "Which dish and basket limits should I use?",
    };
  let readLimits = state.limits;
  let choicesOnly = false;
  if (!discovery && scope.effect !== "track" && scope.effect !== "cancel") {
    const current = resolveReview(
      scope,
      [],
      tighten(cart?.constraints ?? {}, state.limits),
    );
    if (current.concerns.includes("allergy")) {
      state.request = holdConcern(
        state.request,
        event,
        current.concerns,
        scope.limits,
      );
      state.reviewConcerns = current.concerns;
      state.unresolved = "allergy";
      return { outcome: "clarify", text: question("allergy") };
    }
    const route = executionRoute(scope, current);
    if (route === "ask") {
      if (scope.effect === "add" && /\bfor\b/i.test(current.uncovered))
        return {
          outcome: "clarify",
          text: "How many portions should I add? Please include the dish and any limits.",
        };
      if (scope.effect === "quantity" && !cart)
        return {
          outcome: "clarify",
          text:
            "Which item would you like " +
            (scope.units === 2 ? "two" : scope.units) +
            " of?",
        };
      if (scope.effect === "remove" || scope.effect === "swap")
        return { outcome: "clarify", text: question("line") };
      return {
        outcome: "clarify",
        text: "Please restate the exact change, including the dish and any restrictions.",
      };
    }
    choicesOnly = route === "choices";
  }
  if (discovery) {
    const { request } = discovery;
    if (request.origin === event.event_id) state.history = [];
    state.request = request;
    if (request.concerns.length) {
      state.reviewConcerns = request.concerns;
      state.unresolved = request.concerns.includes("allergy")
        ? "allergy"
        : request.concerns[0];
      return { outcome: "clarify", text: question(state.unresolved) };
    }
    if (discovery.missingSubject)
      return { outcome: "clarify", text: question("dish") };
    scope = discovery.scope;
    primary = discovery.primary;
    goals = Object.keys(request.preferences).length
      ? request.preferences
      : undefined;
    readLimits = tighten(state.limits, requestLimits(request));
    const refine = discovery.refine;
    if (refine) {
      const shown = displayedChoices(
        pending,
        version(cart),
        revision,
        await db.transaction(clock),
      );
      if (!shown && (pending || refine.kind === "subset" || !refine.amount))
        return refresh;
      if (shown) {
        scope.previous = shown.options.map(
          ({ dish_id, basket_total, minutes }) => ({
            dish_id,
            basket_total,
            minutes,
          }),
        );
        readLimits = tighten(readLimits, shown.limits);
      }
      if (refine.kind === "subset" && shown) {
        // Preserve the prior ranking. Re-read each kitchen once and issue
        // fresh choices only for surviving dishes, never a catalogue expansion.
        const limits = tighten(cart?.constraints ?? {}, readLimits);
        const menus = new Map<string, import("./options.js").Menu>();
        const options: Option[] = [];
        for (const o of shown.options) {
          const id = o.restaurant_id;
          let menu = menus.get(id);
          if (!menu) {
            budget.read();
            menu = await budget.bounded((signal) =>
              call("get_menu", { restaurant_id: id }, signal),
            );
            menus.set(id, menu);
          }
          const quote = reprice(shown.terms, o, menu, limits);
          if (quote)
            options.push({
              ...quote,
              reference: randomUUID(),
              alternative: o.alternative,
              reasons: ["From your previous choices"],
            });
        }
        if (!shown.expires || (await db.transaction(clock)) >= shown.expires)
          return refresh;
        if (!options.length)
          return {
            outcome: "unavailable",
            text: "None of the previous choices match those limits now. Would you like a fresh search?",
          };
        await stage(displayGoals(options), limits, shown.terms);
        return {
          outcome: "choice",
          text: "These previous choices still match. Which would you like?",
        };
      }
      if (refine.kind === "cheaper") {
        const prices = [...new Set(scope.previous?.map((o) => o.basket_total))];
        if (!refine.amount && prices.length !== 1 && shown?.expires) {
          state.pricePrompt = {
            kind: "cheaper",
            event: request.event,
            prices,
            version: shown.version,
            destination: shown.destinationRevision,
            expires: shown.expires,
          };
          return {
            outcome: "clarify",
            text: `Which basket price should I beat, ${prices.map((v) => "₹" + v).join(" or ")}?`,
          };
        }
        scope.belowTotal = refine.amount ?? prices[0];
      }
    }
  } else if (
    scope.effect !== "read" &&
    !["track", "cancel"].includes(scope.effect)
  ) {
    if (
      state.request?.provisional &&
      !["remove", "clear"].includes(scope.effect)
    )
      return {
        outcome: "clarify",
        text: "Please confirm the basket limit and exact change before editing.",
      };
    if (state.request && scope.effect !== "clear") {
      const retained = tighten(
        state.limits,
        requestSafety(state.request.limits),
      );
      if (
        cart &&
        !isDeepStrictEqual(
          tighten(cart.constraints, retained),
          tighten(cart.constraints, state.limits),
        )
      )
        return {
          outcome: "clarify",
          text: "Should the dietary restrictions from your search apply to this cart? Please restate them with the change or abandon this request.",
        };
      state.limits = retained;
      readLimits = retained;
    }
    delete state.request;
  }
  const assumed = discovery?.request.provisional;
  // A relative price is a filter for this read only. Stage the original
  // request limits so it cannot silently change the customer's cart policy.
  function searchLimits(limits: Limits) {
    return scope.belowTotal === undefined
      ? limits
      : tighten(limits, {
          budget: { amount: scope.belowTotal, operator: "lt" },
        });
  }
  const illustration = scope.diners
    ? `Illustration for ${scope.diners} diner${scope.diners === 1 ? "" : "s"}: ${scope.units} portion${scope.units === 1 ? "" : "s"} per option. `
    : "";
  const askPortions = {
    outcome: "clarify",
    text: "I couldn’t verify that quantity within your limits. How many portions should I check?",
  };
  function describeChoice(text: string) {
    return illustration
      ? illustration + "Choosing an option confirms that quantity. " + text
      : text;
  }
  function provisionalFacts(
    options: Pick<
      Option,
      | "name"
      | "quantity"
      | "restaurant"
      | "basket_total"
      | "minutes"
      | "approximate"
      | "alternative"
    >[],
    limits: Limits,
  ) {
    const cap = limits.budget!;
    const explanation =
      illustration +
      "Assuming a basket total " +
      (cap.operator === "lt" ? "under " : "up to ") +
      "₹" +
      cap.amount +
      ". ";
    return {
      outcome: "browse",
      text:
        explanation +
        (options.length
          ? options
              .map(
                (o) =>
                  (o.alternative ? "Alternative · " : "") +
                  o.quantity +
                  " × " +
                  o.name +
                  " at " +
                  o.restaurant +
                  ", basket ₹" +
                  o.basket_total +
                  ", " +
                  (o.approximate ? "approx. " : "") +
                  o.minutes +
                  " min.",
              )
              .join(" ")
          : "I couldn’t verify a match in the results checked.") +
        " Please confirm the limit before any cart change.",
    };
  }
  const command = scope.effect;
  const nextSearch = (limits: Limits) =>
    command === "read" &&
    (limits.delivery?.kind === "max_duration" || limits.budget)
      ? "Would you like to compare other options? Include the dish, original limits and a separate comparison maximum."
      : "Would you like to try a different dish?";
  const history = state.history;
  state.history = [...history.slice(-5), grant ? primary : event.text];
  const provider = process.env.GENIE_PROVIDER || "offline";
  function withComparisons(
    reply: { outcome: string; text: string },
    hasOffers: boolean,
    comparisons: import("./evidence.js").ComparisonFact[],
  ) {
    const lead = hasOffers
      ? reply.text
      : "I couldn’t verify a match within your original limits.";
    return {
      outcome: hasOffers
        ? reply.outcome
        : comparisons.length
          ? "browse"
          : "unavailable",
      comparisons,
      comparison_intro: comparisons.length ? lead : undefined,
      text:
        lead +
        " " +
        (comparisons.length
          ? "For comparison only. " +
            comparisons.map(describeComparison).join(" ") +
            " Your limits are unchanged."
          : "I couldn’t verify further comparisons in the results checked."),
    };
  }
  async function present(
    offers: Option[],
    limits: Limits,
    reply: { outcome: string; text: string },
    trace?: Resolution["trace"],
    eligibleCount = offers.length,
  ) {
    if (illustration && offers.length)
      reply = { ...reply, text: describeChoice(reply.text) };
    if (!grant) return reply;
    const tools = trace?.tools ?? [];
    let comparisons: import("./evidence.js").ComparisonFact[] = [];
    if (
      Math.max(offers.length, eligibleCount) >=
      Math.min(3, scope.optionCount ?? 3)
    )
      return reply;
    try {
      comparisons = await compareRead(
        call,
        budget,
        scope,
        limits,
        cart,
        grant,
        offers,
        tools,
        eligibleCount,
      );
    } catch {
      // A failed optional read cannot certify absence or change the primary quote.
    }
    if (trace)
      report({ ...trace, reads: budget.reads, duration: budget.elapsed });
    if (revision !== (await destinationRevision(p.owner)))
      throw new Problem("QUOTE_CHANGED");
    return withComparisons(reply, !!offers.length, comparisons);
  }
  const exact = scope.target && /^D\d{4}$/.test(scope.target);
  const checkRevision =
    revisions &&
    cart?.items.length &&
    (cart.constraints.budget || cart.constraints.delivery);
  const checkExclusions =
    readLimits.exclude_allergens?.length ||
    scope.limits.exclude_allergens?.length ||
    cart?.constraints.exclude_allergens?.length;
  if (
    (checkRevision || checkExclusions || profile.allergens.length) &&
    command === "add" &&
    scope.restaurant &&
    scope.target &&
    !scope.delegated &&
    !choicesOnly &&
    !discovery
  ) {
    const fact = await namedDish(scope.target, scope.restaurant);
    if (!fact && (checkRevision || checkExclusions)) return clarify;
    if (fact) {
      const { menu, dish } = fact;
      const limits = tighten(
        tighten(cart?.constraints ?? {}, readLimits),
        scope.limits,
      );
      // A filtered search cannot explain why a dish was omitted. Only a
      // verified unique menu entry can support the specific conflict.
      // Profile exclusions stay local to this turn, never in request limits.
      const saved = profile.allergens.map(normalize);
      const conflicts = dish.allergens.filter(
        (tag) =>
          limits.exclude_allergens?.includes(tag) ||
          (dish.blockers.includes("ALLERGEN_CONFLICT") && saved.includes(tag)),
      );
      if (conflicts.length) {
        if (!cart) state.limits = limits;
        return {
          outcome: "unavailable",
          text: `The menu lists ${conflicts.map((tag) => tag.replaceAll("_", " ")).join(", ")} for ${dish.name} at ${menu.restaurant.name}. I didn’t add it. Would you like another dish?`,
        };
      }
      if (checkRevision) {
        const proposal = await proposeRevision(
          menu,
          dish.dish_id,
          scope.units,
          limits,
        );
        if (proposal) return proposal;
      }
    }
  }
  if ((command === "read" || command === "add") && exact && scope.target) {
    const limits = tighten(
      tighten(cart?.constraints ?? {}, readLimits),
      scope.limits,
    );
    if (command === "add") return add(scope.target, scope.units, limits);
    const restaurant_id = kitchenFor(scope.target);
    if (!restaurant_id) return clarify;
    if (grant) budget.read();
    const menu = grant
      ? await budget.bounded((signal) =>
          call("get_menu", { restaurant_id }, signal),
        )
      : await call("get_menu", { restaurant_id });
    const dish = menu.dishes.find((d) => d.dish_id === scope.target);
    if (
      browse &&
      dish &&
      relevance(targetFor(scope), menu.restaurant, dish)?.alternative !== false
    )
      return clarify;
    const projected =
      dish &&
      projectOffer(menu.restaurant, dish, scope.units, limits, cart, menu);
    if (assumed)
      return provisionalFacts(
        projected ? [{ ...projected, alternative: false }] : [],
        limits,
      );
    if (!projected && grant) {
      if (revision !== (await destinationRevision(p.owner)))
        throw new Problem("QUOTE_CHANGED");
      const exploratory = exploration(limits, grant);
      const quote =
        exploratory &&
        dish &&
        menu.restaurant.restaurant_id === restaurant_id &&
        projectOffer(
          menu.restaurant,
          dish,
          scope.units,
          exploratory,
          cart,
          menu,
        );
      const fact = quote && comparisonFact(quote, limits);
      return withComparisons(
        { outcome: "unavailable", text: "" },
        false,
        fact ? [fact] : [],
      );
    }
    if (!projected && illustration) return askPortions;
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
    return {
      outcome: "choice",
      text: describeChoice("Would you like to choose this dish?"),
    };
  }
  if (provider !== "offline" && ["read", "add", "swap"].includes(command)) {
    const limits = tighten(
      tighten(cart?.constraints ?? {}, readLimits),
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
      cheapest:
        !cart && !grant && !goals && !assumed ? cheapestDish(scope, profile.city) : undefined,
      initialDish:
        !cart && !grant && !goals && !assumed ? namedLookup(scope) : undefined,
      cart,
      text: primary,
      goals,
      history,
      limits:
        assumed && discovery
          ? tighten(state.limits, discovery.request.limits)
          : searchLimits(readLimits),
      assumedBudget: assumed,
      call,
      budget,
      ledger: new EvidenceLedger(binding),
      provider: nextDecision,
    });
    report(result.trace);
    if (
      result.correctedDish &&
      discovery &&
      state.request === discovery.request
    )
      state.request.subject = {
        ...state.request.subject,
        dish: result.correctedDish,
      };
    // Keep the failure reason for diagnostics while asking about the user
    // restriction. A later correction to a different ingredient cannot clear it.
    if (result.concerns.length) {
      state.request = holdConcern(
        state.request,
        event,
        result.concerns,
        scope.limits,
      );
      if (
        result.warningSpan &&
        incoming === event &&
        event.text.startsWith(browseWording(scope) ?? primary)
      ) {
        state.request.warning = {
          event: event.event_id,
          ...result.warningSpan,
        };
        const { start, end } = result.warningSpan;
        if (cart && supportsSharedConcern(event.text.slice(start, end)))
          await protect(p, cart.cart_id, { pending: "unknown" });
      }
      state.reviewConcerns = result.concerns;
      state.unresolved = result.concerns.includes("allergy")
        ? "allergy"
        : result.concerns[0];
      // Keep the unresolved hold even when the original dish search was empty.
      if (
        result.kind === "clarify" &&
        result.emptyDish &&
        result.concerns.length === 1
      )
        return {
          outcome: "clarify",
          text: "I couldn't find an eligible match for that dish under your current limits. What restriction should I check before looking for alternatives?",
        };
      return { outcome: "clarify", text: question(state.unresolved) };
    }
    if (revision !== (await destinationRevision(p.owner)))
      throw new Problem("QUOTE_CHANGED");
    if (result.kind === "stop") {
      if (
        result.matches &&
        !grant &&
        !assumed &&
        actionReady(state) &&
        (!pending || pending.kind === "choice")
      ) {
        // Trusted quote checks only, never additional discovery or a default selection.
        const terms = conditions(scope);
        const verified: Option[] = [];
        for (const match of result.matches) {
          const menu = await call("get_menu", {
            restaurant_id: match.restaurant_id,
          });
          const quote = reprice(terms, match, menu, limits);
          if (
            quote &&
            quote.basket_total === match.basket_total &&
            quote.minutes === match.minutes
          )
            verified.push({ ...match, ...quote });
        }
        if (verified.length) {
          if (version((await call("view_cart")).cart) !== version(cart))
            return refresh;
          await stage(displayGoals(verified), limits, terms);
          report({
            ...result.trace,
            recovered: true,
            duration: budget.elapsed,
          });
          return {
            outcome: "choice",
            text: describeChoice(
              "Available matches from the results I checked. Which would you like?",
            ),
          };
        }
      }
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
        result.reason === "proven_absence" ||
        result.reason === "budget" ||
        (result.emptySearch &&
          ["no_progress", "read_limit", "insufficient_evidence"].includes(
            result.reason,
          ));
      if (
        illustration &&
        !grant &&
        !assumed &&
        (absence || result.reason === "insufficient_evidence")
      )
        return askPortions;
      if (assumed && (absence || result.reason === "insufficient_evidence"))
        return provisionalFacts([], limits);
      if (
        browse?.comparison &&
        result.trace.reads &&
        (absence || result.reason === "insufficient_evidence")
      )
        return present(
          [],
          limits,
          { outcome: "unavailable", text: "" },
          result.trace,
        );
      return {
        outcome: absence ? "unavailable" : "error",
        stop: result.reason,
        text: absence
          ? "No eligible match was verified within your limits." +
            (scope.discovery?.exactOnly ? "" : " " + nextSearch(limits))
          : "I couldn't verify a selection. Your cart is unchanged.",
      };
    }
    if (result.kind === "clarify") {
      return { outcome: "clarify", text: question(result.field) };
    }
    const option = result.offers[0];
    if (assumed) return provisionalFacts(result.offers, limits);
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
    if (result.mode === "add" && !choicesOnly)
      return select(option, limits, conditions(scope));
    await stage(displayGoals(result.offers), limits, conditions(scope));
    return present(
      result.offers,
      limits,
      option.alternative
        ? {
            outcome: "unavailable",
            text: result.preferredCuisine
              ? `I couldn’t find a matching ${result.preferredCuisine} option. Which alternative would you like?`
              : "I couldn’t verify the original request. Which alternative would you like?",
          }
        : { outcome: "choice", text: "Which of these dishes would you like?" },
      result.trace,
      result.eligibleCount,
    );
  }
  let plan: import("./provider.js").Intent;
  if (command === "read" || command === "add") {
    plan =
      discovery && discovery.request.origin !== event.event_id
        ? { action: "find" }
        : interpret(primary, cart);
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
    if (!hint || (hint !== line_id && !matchesDish(matches[0], hint)))
      return clarify;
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
          (!named || matchesDish(d, named)) &&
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
    tighten(cart?.constraints ?? {}, readLimits),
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
  const found = await find(
    call,
    plan,
    searchLimits(limits),
    cart,
    {
      owner: p.owner,
      turn: event.event_id,
      version: version(cart),
      scope,
    },
    goals,
    grant ? budget : undefined,
  );
  const { match } = found;
  const options = (found.matches ?? found.options)?.slice(
    0,
    Math.min(3, scope.optionCount ?? 3),
  );
  if (
    match &&
    command === "add" &&
    !choicesOnly &&
    (scope.delegated ||
      (!found.more &&
        options?.length === 1 &&
        match.name.toLowerCase() === scope.target))
  )
    return select(match, limits, conditions(scope, plan.filters));
  if (assumed) return provisionalFacts(options ?? [], limits);
  if (illustration && !grant && !match) return askPortions;
  if (options?.length)
    await stage(displayGoals(options), limits, conditions(scope, plan.filters));
  if (match)
    return present(options ?? [], limits, {
      outcome: "choice",
      text: "Which of these dishes would you like?",
    });
  return present(options ?? [], limits, {
    outcome: "unavailable",
    text:
      (found.complete
        ? "No eligible match came back for those filters. "
        : "I couldn’t verify a match in the results I checked. ") +
      (options?.length
        ? "Which alternative would you like?"
        : nextSearch(limits)),
  });
}
type Receipt = NonNullable<Awaited<ReturnType<typeof receipt>>>;
type HistoricalEdit = EditResult & { changes?: RevisionTerms["changes"] };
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
  resolved?: Awaited<ReturnType<typeof resolveEdit>>,
) {
  let settled = true;
  let reply: Record<string, unknown> & { text: string } = uncertain;
  if (row.operation) {
    const proof = resolved ?? (await resolveEdit(owner, row.operation));
    settled = proof.status !== "unresolved";
    if (proof.status === "committed") {
      const { revision } = proof;
      if (
        live &&
        revision &&
        state.request?.origin === revision.request &&
        actionReady(state)
      ) {
        delete state.request;
        state.limits = {};
      }
      reply = {
        outcome: "recovered",
        text: "I verified the earlier cart edit. The current cart may have changed.",
        historicalEdit: {
          ...proof.result,
          ...(revision && { changes: revision.changes }),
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
async function handle(
  p: WebPrincipal,
  event: Turn,
  emit: Emit,
  revisions: boolean,
) {
  const [row] = (
    await db.execute<{ state: Partial<State> }>(
      sql`select state from conversations where owner=${p.owner}`,
    )
  ).rows;
  const state: State = restoreConversation<State>({
    events: [],
    history: [],
    limits: {},
    ...row?.state,
  });
  const pending = await receipt(p.owner);
  // Even an event used solely to observe an earlier outcome is spent. A transport
  // replay after recovery must not reinterpret it against a newly editable cart.
  let approval: RevisionBinding | undefined;
  if (
    revisions &&
    !pending &&
    !state.placing &&
    state.revisionOffer?.question.id === event.prompt_id &&
    event.prompt_id &&
    affirmative(event.text)
  ) {
    try {
      approval = await claimRevision(p.owner, event);
    } catch (err) {
      if (!(err instanceof Problem)) throw err;
    }
  }
  const claimed =
    approval || (await claimTurn(p.owner, event, !!pending || !!state.placing));
  const budget = new TurnBudget();
  const tools: string[] = [];
  const session = await connect(p.owner, (row) => {
    if (row.type === "tool" && typeof row.name === "string") tools.push(row.name);
    emit(row);
  }, budget);
  let trace: Resolution["trace"] | undefined;
  try {
    const send = async <
      T extends {
        text: string;
        outcome?: string;
        historicalEdit?: HistoricalEdit;
      },
    >(
      reply: T,
      show = false,
    ) => {
      const cart = (await session.call("view_cart")).cart;
      // One observation supplies both the recovery panel and the cart.
      const { historicalEdit: previous, ...message } = reply;
      const recovery = previous && {
        previous,
        current: {
          id: cart?.cart_id ?? null,
          revision: cart?.revision ?? null,
          quantity:
            cart?.items.find((l) => l.dish_id === previous.dish_id)?.quantity ??
            null,
          total: cart?.total ?? null,
        },
      };
      const pending = show ? state.pending : undefined;
      const staged =
        show && revisions ? state.revisionOffer?.question : undefined;
      const prompt =
        show && state.request?.diner && reply.outcome === "clarify"
          ? { kind: "exclusion", id: state.request.diner.id }
          : staged
            ? { kind: staged.kind, id: staged.id }
            : pending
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
        ...message,
        recovery,
        cart,
        preview,
        prompt,
        options,
        usage,
        ...terms,
        ...(staged && {
          offer_id: staged.terms.quote.offer_id,
          activation: state.revisionOffer?.displayed ? "active" : "pending",
          revision_terms: {
            cart: staged.terms.cart,
            before: staged.terms.before,
            changes: staged.terms.changes,
            quote: publicQuote(staged.terms.quote),
          },
        }),
        investigation: {
          ...investigation,
          reads: budget.reads,
          calls: budget.calls,
        },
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
        revisions,
        approval,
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
          // A later preview can fail after the exact revision committed.
          // Never confuse that with a rejected edit or retry the mutation.
          if (proof.status === "committed" && proof.revision)
            return await send(
              await recover(p.owner, state, session.call, action, true, proof),
            );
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
    await saveTurn(p.owner, event.event_id, state, {
      user: event.text, text: reply.text, trace: tools,
      order: "order" in reply ? reply.order : undefined,
    });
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
chat.get("/history", async (req, res) => {
  const p = await web(req);
  const messages = await serialized(p.owner, async () => {
    const [row] = (await db.execute<{
      state: State;
      transcript: { question?: string; summary?: string[]; text: string }[];
    }>(sql`select state, transcript from conversations where owner=${p.owner}`)).rows;
    if (!row) return [];
    const state = restoreConversation(row.state);
    const rows = row.transcript.map(({question, ...message}) => message);
    const last = rows.at(-1);
    const id = row.transcript.at(-1)?.question;
    if (!last || !id || state.placing) return rows;
    // Prior turns are inert. Only the current server prompt can supply
    // actionable data. Never recreate an offer or extend its expiry here.
    const pending = state.pending;
    const staged = state.revisionOffer?.question;
    if (staged?.id === id) {
      const {cart, before, changes, quote} = staged.terms;
      Object.assign(last, {
        prompt: {id, kind: staged.kind}, offer_id: quote.offer_id,
        revision_terms: {cart, before, changes, quote: publicQuote(quote)},
      });
    } else if (pending?.id === id) {
      const prompt = {id, kind: pending.kind};
      if ("options" in pending) {
        Object.assign(last, {prompt, options: pending.options, limits: pending.limits,
          offer_id: pending.offer_id, summary: undefined});
      } else if (Date.parse(pending.preview.expires_at) > Date.now()) {
        const review = await readReview(p, pending.preview.confirmation_id);
        Object.assign(last, {prompt, preview: pending.preview, address: review.address + ", " + review.city});
      } else {
        last.text = "This checkout preview expired. Review your cart again.";
      }
    } else if (state.request?.diner?.id === id) {
      Object.assign(last, {prompt: {id, kind: "exclusion"}});
    }
    return rows;
  });
  res.json({messages});
});
chat.get("/safety/:id", async (req, res) => {
  const p = await web(req);
  res.json(await serialized(p.owner, () => safetyReview(p, req.params.id)));
});
chat.post("/safety/:id", async (req, res) => {
  if (req.headers.origin !== origin) return res.sendStatus(403);
  const p = await web(req);
  const answer = correction.parse(req.body);
  res.json(
    await serialized(p.owner, () => safetyReview(p, req.params.id, answer)),
  );
});
function publicQuote({ expires_at, ...quote }: RevisionTerms["quote"]) {
  return quote;
}
function supportsRevisions(req: import("express").Request) {
  return (
    req.get("X-Genie-Version") === "2" && req.get("X-Genie-Revisions") === "1"
  );
}
const display = z.strictObject({ offer_id: z.uuid(), prompt_id: z.uuid() });
chat.post("/offers/display", async (req, res) => {
  if (req.headers.origin !== origin) return res.sendStatus(403);
  const p = await web(req);
  const { offer_id, prompt_id } = display.parse(req.body);
  res.json(
    await serialized(p.owner, () =>
      acknowledge(p.owner, offer_id, prompt_id, supportsRevisions(req)),
    ),
  );
});
chat.post("/", async (req, res) => {
  if (req.headers.origin !== origin) return res.sendStatus(403);
  const p = await web(req),
    event = turn.parse(req.body);
  await checkVersion(p.owner, req.get("X-Genie-Version"));
  res.type("application/x-ndjson");
  const emit: Emit = (data) => res.write(JSON.stringify(data) + "\n");
  await serialized(p.owner, () =>
    handle(p, event, emit, supportsRevisions(req)),
  ).catch(() => {
    emit({
      type: "done",
      outcome: "error",
      text: "Please refresh to check the latest state.",
    });
  });
  res.end();
});
