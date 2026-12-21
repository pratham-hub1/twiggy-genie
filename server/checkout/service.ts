import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { version } from "../cart/service.js";
import { active } from "../cart/draft.js";
import { evaluateCart, loadKitchen, type Cart } from "../cart/policy.js";
import { db, clock, type Tx } from "../db/client.js";
import {
  type WebPrincipal,
  type Principal,
  lockProfile,
} from "../identity/service.js";
import { fail, Problem, origin, paise, type Profile } from "../values.js";
import { schedule, type Order } from "../orders/lifecycle.js";
const destination = ({ city, address, coordinates }: Profile) => ({
  city,
  address,
  coordinates: coordinates ?? null,
});
type Review = {
  id: string;
  draft: string;
  revision: number;
  cart: Cart;
  destination: ReturnType<typeof destination>;
  expires: string;
};
const iso = (ms: number) => new Date(ms).toISOString();
export async function previewOrder(
  { owner }: Principal,
  expected?: z.infer<typeof version>,
) {
  return db.transaction(async (tx) => {
    const p = await lockProfile(tx, owner),
      d = await active(tx, owner);
    if (
      expected &&
      (expected.cart_id !== d?.id || expected.revision !== d.revision)
    )
      fail("STALE_CART");
    if (!d) fail("CART_EMPTY");
    const kitchen = await loadKitchen(tx, d),
      now = await clock(tx);
    const cart = evaluateCart(d, p, kitchen, now).requireEligible();
    const id = randomUUID(),
      expires = now + 300000;
    await tx.execute(
      sql`insert into previews values(${id},${owner},${d.id},${d.revision},${JSON.stringify(cart)},${JSON.stringify(destination(p))},${now},${expires})`,
    );
    return {
      cart,
      confirmation_id: id,
      expires_at: iso(expires),
      requires_additional_approval: cart.total > 2000,
      destination: { city: p.city, location_basis: cart.eta!.location_basis },
    };
  });
}
export async function readReview(p: WebPrincipal, id: string) {
  const [v] = (
    await db.execute<Review>(
      sql`select * from previews where owner=${p.owner} and id=${id}`,
    )
  ).rows;
  if (!v) throw new Problem("CONFIRMATION_INVALID", undefined, 404);
  return {
    ...v.destination,
    cart: v.cart,
    expires_at: iso(Number(v.expires)),
    confirmation_id: v.id,
    requires_additional_approval: v.cart.total > 2000,
  };
}
async function validate(tx: Tx, owner: string, id: string) {
  const p = await lockProfile(tx, owner),
    d = await active(tx, owner);
  const k = d ? await loadKitchen(tx, d) : null;
  const [v] = (
    await tx.execute<Review>(
      sql`select * from previews where id=${id} and owner=${owner} for update`,
    )
  ).rows;
  if (!v) throw new Problem("CONFIRMATION_INVALID", undefined, 404);
  const [order] = (
    await tx.execute(
      sql`select id,confirmation from orders where draft=${v.draft} and owner=${owner}`,
    )
  ).rows;
  if (order?.confirmation === id)
    fail("ALREADY_PLACED", { order_id: order.id });
  if (order) fail("DRAFT_ALREADY_FINALIZED");
  if (!d || !k || v.draft !== d.id || v.revision !== d.revision)
    fail("STALE_CART");
  const [approval] = (
    await tx.execute(
      sql`select preview from approvals where preview=${id} and owner=${owner} and draft=${d.id} and revision=${d.revision} and total=${paise(v.cart.total)} for share`,
    )
  ).rows;
  const now = await clock(tx);
  if (now >= Number(v.expires)) fail("CONFIRMATION_EXPIRED");
  const cart = evaluateCart(d, p, k, now).requireEligible();
  if (
    !isDeepStrictEqual(destination(p), v.destination) ||
    !isDeepStrictEqual(cart.items, v.cart.items) ||
    cart.restaurant_id !== v.cart.restaurant_id ||
    cart.total !== v.cart.total
  )
    fail("QUOTE_CHANGED");
  if (cart.eta!.minutes > v.cart.eta!.minutes)
    fail("QUOTE_CHANGED", { reason: "ETA_INCREASED", eta: cart.eta });
  return { cart, approval, now, v };
}
export async function recordApproval(
  p: WebPrincipal,
  id: string,
  via: "page" | "genie",
) {
  if (p.kind !== "web") fail("UNAUTHORIZED");
  return db.transaction(async (tx) => {
    const { cart, v, now } = await validate(tx, p.owner, id);
    if (cart.total <= 2000) fail("INVALID_ARGUMENT");
    await tx.execute(
      sql`insert into approvals values(${id},${p.owner},${v.draft},${v.revision},${paise(cart.total)},${via},${now}) on conflict do nothing`,
    );
    return { approved: true };
  });
}
export async function placeOrder({ owner }: Principal, id: string) {
  return db.transaction(async (tx) => {
    const { cart, approval, now, v } = await validate(tx, owner, id);
    if (cart.total > 2000 && !approval)
      fail("APPROVAL_REQUIRED", {
        order_total: cart.total,
        expires_at: iso(Number(v.expires)),
        approval_url: origin + "/approve/" + id,
      });
    const o: Order = {
      order_id: randomUUID(),
      restaurant_id: cart.restaurant_id!,
      items: cart.items,
      currency: "INR",
      total: cart.total,
      eta: cart.eta,
      status: "PLACED",
      placed_at: iso(now),
      status_updated_at: iso(now),
      simulated: true,
      cancellable: true,
    };
    await tx.execute(
      sql`insert into orders values(${o.order_id},${owner},${v.draft},${id},${JSON.stringify(o)},${JSON.stringify(v.destination)},${sql.param(schedule)},${o.status},${o.status_updated_at})`,
    );
    await tx.execute(sql`update drafts set active=false where id=${v.draft}`);
    return o;
  });
}

// Read-only recovery for an interrupted signed-in placement. Never infer a winner by recency.
export async function winningOrderId(
  p: WebPrincipal,
  id: string,
): Promise<string | undefined> {
  const [row] = (
    await db.execute<{ id: string }>(
      sql`select id from orders where confirmation=${id} and owner=${p.owner}`,
    )
  ).rows;
  return row?.id;
}
