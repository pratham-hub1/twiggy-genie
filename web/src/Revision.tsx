import type { RevisionTerms } from "../../server/genie/consent.js";
import { deliveryLimit } from "./Cart.js";

export type Disclosure = Pick<RevisionTerms, "before" | "changes" | "cart"> & {
  quote: Omit<RevisionTerms["quote"], "expires_at">;
};
type Bounds = RevisionTerms["before"];
const price = (b: NonNullable<Bounds["budget"]>) =>
  (b.operator === "lt" ? "Under " : "Up to ") + "₹" + b.amount;
const operator = (value: string) => value === "lt" || value === "lte";
function validBounds(bounds: Bounds) {
  if (
    !bounds ||
    Object.keys(bounds).some((key) => key !== "budget" && key !== "delivery")
  )
    return false;
  const { budget: b, delivery: d } = bounds;
  return (
    (b === undefined ||
      (!!b &&
        operator(b.operator) &&
        Number.isFinite(b.amount) &&
        b.amount >= 0)) &&
    (d === undefined ||
      (!!d &&
        operator(d.operator) &&
        (d.kind === "max_duration"
          ? Number.isInteger(d.minutes) && d.minutes >= 0
          : d.kind === "arrive_by" && Number.isFinite(Date.parse(d.at)))))
  );
}
export function disclosed(terms: Disclosure | undefined, offer?: string) {
  if (!terms || !offer) return false;
  const { quote: q, cart, before, changes } = terms;
  return (
    !!cart?.cart_id &&
    Number.isInteger(cart.revision) &&
    !!cart.restaurant_id &&
    q?.offer_id === offer &&
    !!q.dish_id &&
    !!q.dish_name &&
    !!q.restaurant_name &&
    !!q.restaurant_id &&
    Number.isInteger(q.quantity) &&
    q.quantity > 0 &&
    Number.isFinite(q.unit_price) &&
    q.unit_price >= 0 &&
    Number.isFinite(q.basket_total) &&
    q.basket_total >= 0 &&
    Number.isInteger(q.basket_minutes) &&
    q.basket_minutes >= 0 &&
    (q.location_basis === "address" || q.location_basis === "city_reference") &&
    validBounds(before) &&
    validBounds(changes) &&
    !!(changes.budget || changes.delivery) &&
    (!changes.budget || !!before.budget) &&
    (!changes.delivery || changes.delivery.kind === before.delivery?.kind)
  );
}
export function revisionLabel(t: Disclosure, switching: boolean) {
  if (switching) return "Replace cart and apply limits";
  if (t.cart.restaurant_id !== t.quote.restaurant_id)
    return "Approve limits for replacement";
  return "Apply limits and add";
}
export function Revision({
  terms,
  switching,
  id,
}: {
  terms: Disclosure;
  switching: boolean;
  id: string;
}) {
  const { quote: q, before, changes } = terms;
  const cross = terms.cart.restaurant_id !== q.restaurant_id;
  const city = q.location_basis === "city_reference";
  return (
    <section className="revision" id={id}>
      <div className="step">
        {switching
          ? "2 of 2 · Replace your cart"
          : cross
            ? "1 of 2 · Review new limits"
            : "Review your changes"}
      </div>
      <h3>
        {q.quantity} × {q.dish_name}
      </h3>
      <p>
        {q.restaurant_name} · ₹{q.unit_price} each · {q.dish_id}
      </p>
      <dl>
        {changes.budget && (
          <div>
            <dt>Basket budget</dt>
            <dd>
              {price(before.budget!)} <span>→</span>{" "}
              <b>{price(changes.budget)}</b>
            </dd>
          </div>
        )}
        {changes.delivery && (
          <div>
            <dt>Delivery limit</dt>
            <dd>
              {deliveryLimit(before.delivery!)} <span>→</span>{" "}
              <b>{deliveryLimit(changes.delivery)}</b>
            </dd>
          </div>
        )}
      </dl>
      <div className="basket">
        <span>New basket total</span>
        <strong>₹{q.basket_total}</strong>
      </div>
      <small>
        Estimated delivery · {city ? "Approx. " : ""}
        {q.basket_minutes} min · {city ? "City reference" : "Delivery address"}
      </small>
      <p className="effect">
        {switching
          ? "This replaces all current items and applies the new limits."
          : cross
            ? "Your cart stays unchanged until you confirm replacement."
            : "This updates your cart. Checkout is separate."}
      </p>
    </section>
  );
}
