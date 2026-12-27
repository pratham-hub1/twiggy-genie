import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { db, clock, type Tx } from "../db/client.js";
import { lockProfile, type Principal } from "../identity/service.js";
import {
  constraints,
  budget,
  normalize,
  type Limits,
} from "../catalogue/service.js";
import { delivery } from "../catalogue/eta.js";
import { allergens, diet, fail, label } from "../values.js";
import { active, held, reviewUrl, type Draft } from "./draft.js";
import { evaluateCart, loadKitchen } from "./policy.js";
import {
  expectedSelection,
  checkSelection,
  guardedLimits,
  revisedLimits,
} from "./selection.js";
import { acquireOperation, settleOperation } from "./operations.js";
const guardedFields = {
  expected_selection: expectedSelection.optional(),
  operation_id: z.uuid().optional(),
};
export const version = z.strictObject({
  cart_id: label,
  revision: z.int().nonnegative(),
});
const quantity = z.int().min(1).max(100),
  line_id = label,
  dish_id = label;
export const add = z.strictObject({
  ...guardedFields,
  dish_id,
  quantity: quantity.default(1),
  expected_cart: version.nullable().optional(),
  request_id: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,128}$/)
    .optional(),
  initial_constraints: constraints.optional(),
});
const patch = z
  .strictObject({
    diet: diet.nullish(),
    budget: budget.nullish(),
    delivery: delivery.nullish(),
    exclude_allergens: allergens.nullish(),
  })
  .refine((x) => Object.keys(x).length > 0);
export const update = z.strictObject({
  ...guardedFields,
  cart_id: label,
  expected_revision: z.int().nonnegative(),
  change: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("set_quantity"), line_id, quantity }),
    z.strictObject({ kind: z.literal("remove_item"), line_id }),
    z.strictObject({
      kind: z.literal("swap_item"),
      line_id,
      dish_id,
      quantity: quantity.optional(),
    }),
    z.strictObject({ kind: z.literal("set_constraints"), constraints: patch }),
    z.strictObject({
      kind: z.literal("switch_restaurant"),
      dish_id,
      quantity: quantity.default(1),
    }),
    z.strictObject({ kind: z.literal("clear_cart") }),
  ]),
});
function append(d: Draft, id: string, quantity: number) {
  const existing = d.lines.find((l) => l.dish_id === id);
  if (existing) existing.quantity += quantity;
  else d.lines.push({ line_id: randomUUID(), dish_id: id, quantity });
}
// Genie sends the effective basket limits with its guarded edits. Keep a
// protected tag out of ordinary filters unless it already had that source.
function separateProtection(d: Draft, before: Limits, operation?: string) {
  if (!operation || !d.safety?.length || !d.limits.exclude_allergens) return;
  const ordinary = d.limits.exclude_allergens.filter(
    (tag) =>
      before.exclude_allergens?.includes(tag) ||
      !d.safety?.some((c) => c.kind === "exclude" && c.tag === tag),
  );
  d.limits = { ...d.limits, exclude_allergens: ordinary };
  if (!ordinary.length && !before.exclude_allergens)
    delete d.limits.exclude_allergens;
}
async function save(tx: Tx, d: Draft) {
  const lines = JSON.stringify(d.lines),
    limits = JSON.stringify(d.limits);
  await tx.execute(
    sql`insert into drafts(id,owner,revision,lines,limits) values(${d.id},${d.owner},${d.revision},${lines},${limits}) on conflict(id) do update set revision=excluded.revision,lines=excluded.lines,limits=excluded.limits`,
  );
}
export async function viewCart({ owner }: Principal) {
  return db.transaction(async (tx) => {
    const p = await lockProfile(tx, owner),
      d = await active(tx, owner);
    return d
      ? evaluateCart(d, p, await loadKitchen(tx, d), await clock(tx)).cart
      : null;
  });
}
export async function addToCart(
  { owner }: Principal,
  input: z.input<typeof add>,
) {
  const cmd = add.parse(input),
    key = cmd.request_id,
    expected = cmd.expected_cart;
  if ((cmd.expected_selection || cmd.operation_id) && expected === undefined)
    fail("INVALID_ARGUMENT");
  return db.transaction(async (tx) => {
    const p = await lockProfile(tx, owner),
      binding = await acquireOperation(tx, owner, "add_to_cart", cmd),
      old = await active(tx, owner);
    if (key) {
      const [receipt] = (
        await tx.execute(
          sql`select draft,command from receipts where owner=${owner} and key=${key} and expires>clock_timestamp()`,
        )
      ).rows;
      if (receipt) {
        if (cmd.operation_id || !isDeepStrictEqual(receipt.command, cmd))
          fail("REQUEST_ID_CONFLICT");
        if (!old || old.id !== receipt.draft) fail("STALE_CART");
        return evaluateCart(old, p, await loadKitchen(tx, old), await clock(tx))
          .cart;
      }
    }
    if (
      expected === null
        ? !!old
        : expected &&
          (expected.cart_id !== old?.id || expected.revision !== old.revision)
    )
      fail("STALE_CART");
    if (old && cmd.initial_constraints) fail("CONSTRAINTS_ALREADY_SET");
    const before = old ? { id: old.id, revision: old.revision } : null;
    const d: Draft = old ?? {
      id: randomUUID(),
      owner,
      revision: 0,
      lines: [],
      limits: cmd.initial_constraints ?? {},
    };
    const original = d.limits;
    d.limits = binding?.revision
      ? revisedLimits(d.limits, binding)
      : guardedLimits(d.limits, cmd.expected_selection);
    separateProtection(d, original, cmd.operation_id);
    append(d, cmd.dish_id, cmd.quantity);
    d.revision++;
    const kitchen = await loadKitchen(tx, d),
      now = await clock(tx);
    const cart = evaluateCart(d, p, kitchen, now).requireEligible();
    checkSelection(
      cmd.expected_selection,
      binding,
      kitchen,
      cart,
      now,
      cmd.dish_id,
      cmd.quantity,
    );
    await save(tx, d);
    await settleOperation(
      tx,
      owner,
      cmd.operation_id,
      before,
      cart,
      "add",
      now,
      d.lines.find((l) => l.dish_id === cmd.dish_id),
    );
    if (key) {
      const expires =
        cmd.operation_id || cmd.expected_selection
          ? sql`to_timestamp(${now + 86400000}::double precision / 1000)`
          : sql`clock_timestamp()+interval '24 hours'`;
      await tx.execute(
        sql`insert into receipts values(${owner},${key},${JSON.stringify(cmd.operation_id ? { operation_id: cmd.operation_id } : cmd)},${d.id},${expires}) on conflict(owner,key) do update set draft=excluded.draft,command=excluded.command,expires=excluded.expires`,
      );
    }
    return cart;
  });
}
export async function updateCart(
  { owner }: Principal,
  input: z.input<typeof update>,
) {
  const cmd = update.parse(input);
  const { change: c, cart_id, expected_revision } = cmd;
  if (
    cmd.expected_selection &&
    c.kind !== "swap_item" &&
    c.kind !== "switch_restaurant"
  )
    fail("INVALID_ARGUMENT");
  return db.transaction(async (tx) => {
    const p = await lockProfile(tx, owner),
      binding = await acquireOperation(tx, owner, "update_cart", cmd),
      d = await active(tx, owner);
    if (!d || cart_id !== d.id) fail("CART_NOT_FOUND");
    if (expected_revision !== d.revision) fail("STALE_CART");
    const versionBefore = { id: d.id, revision: d.revision };
    if (c.kind === "clear_cart") {
      const at = await clock(tx);
      await tx.execute(
        sql`update drafts set active=false,revision=revision+1 where id=${d.id}`,
      );
      await settleOperation(
        tx,
        owner,
        cmd.operation_id,
        versionBefore,
        null,
        c.kind,
        at,
      );
      return null;
    }
    if (held(d))
      fail("SAFETY_REVIEW_REQUIRED", { safety_review_url: reviewUrl(d) });
    const k = await loadKitchen(tx, d, "dish_id" in c ? c.dish_id : undefined);
    const before = structuredClone(d);
    d.limits = binding?.revision
      ? revisedLimits(d.limits, binding)
      : guardedLimits(d.limits, cmd.expected_selection);
    let check = false;
    if (c.kind === "set_constraints") {
      const merged = { ...d.limits, ...c.constraints };
      d.limits = constraints.parse(
        Object.fromEntries(
          Object.entries(merged).filter(([, v]) => v !== null),
        ),
      );
      if (d.limits.exclude_allergens)
        d.limits.exclude_allergens = d.limits.exclude_allergens.map(normalize);
    } else if (c.kind === "switch_restaurant") {
      if (
        binding?.revision &&
        (!d.lines.length ||
          k.dish(d.lines[0].dish_id).restaurant_id !==
            binding.revision.terms.cart.restaurant_id)
      )
        fail("QUOTE_CHANGED");
      if (
        !d.lines.length ||
        k.dish(d.lines[0].dish_id).restaurant_id ===
          k.dish(c.dish_id).restaurant_id
      )
        fail("INVALID_ARGUMENT");
      d.lines = [];
      append(d, c.dish_id, c.quantity);
      check = true;
    } else {
      const line =
        d.lines.find((l) => l.line_id === c.line_id) ??
        fail("CART_LINE_NOT_FOUND");
      if (c.kind === "set_quantity") {
        check = c.quantity > line.quantity;
        line.quantity = c.quantity;
      } else if (c.kind === "remove_item")
        d.lines.splice(d.lines.indexOf(line), 1);
      else {
        const current = k.dish(line.dish_id).restaurant_id,
          requested = k.dish(c.dish_id).restaurant_id;
        if (current !== requested)
          fail("RESTAURANT_SWITCH_REQUIRED", {
            current_restaurant_id: current,
            requested_restaurant_id: requested,
          });
        const other = d.lines.find(
          (l) => l !== line && l.dish_id === c.dish_id,
        );
        if (other) {
          other.quantity += c.quantity ?? line.quantity;
          d.lines.splice(d.lines.indexOf(line), 1);
        } else {
          line.dish_id = c.dish_id;
          line.quantity = c.quantity ?? line.quantity;
        }
        check = true;
      }
    }
    separateProtection(d, before.limits, cmd.operation_id);
    const changed = !isDeepStrictEqual(before, d);
    if (changed) d.revision++;
    const now = await clock(tx);
    const result = evaluateCart(d, p, k, now);
    if (check) result.requireEligible();
    const oldLine =
      "line_id" in c
        ? before.lines.find((l) => l.line_id === c.line_id)
        : undefined;
    if ("dish_id" in c)
      checkSelection(
        cmd.expected_selection,
        binding,
        k,
        result.cart,
        now,
        c.dish_id,
        c.quantity ?? oldLine!.quantity,
        oldLine?.dish_id,
      );
    if (changed) await save(tx, d);
    const target = "dish_id" in c ? c.dish_id : oldLine?.dish_id;
    await settleOperation(
      tx,
      owner,
      cmd.operation_id,
      versionBefore,
      result.cart,
      c.kind,
      now,
      d.lines.find((l) => l.dish_id === target),
    );
    return result.cart;
  });
}
