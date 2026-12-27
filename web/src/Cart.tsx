import type { Cart as Draft } from "../../server/cart/policy.js";
import type { Limits } from "../../server/catalogue/service.js";
export function deliveryLimit(d: NonNullable<Limits["delivery"]>) {
  return d.kind === "max_duration"
    ? (d.operator === "lt" ? "Under " : "Within ") + d.minutes + " min"
    : (d.operator === "lt" ? "Before " : "By ") +
        new Date(d.at).toLocaleString(undefined, {
          dateStyle: "medium",
          timeStyle: "long",
        });
}
export function Cart({ cart }: { cart: Draft | null }) {
  if (!cart?.items.length)
    return (
      <div className="empty">
        <span>＋</span>
        <strong>Nothing in the bag yet</strong>
        <p>Tell Genie what you’re craving to start an order.</p>
      </div>
    );
  return (
    <>
      {cart.items.map((i) => (
        <div key={i.line_id} className="item">
          <span className="count">{i.quantity}×</span>
          <span>
            {i.name}
            <small>
              {i.dish_id} · ₹{i.unit_price} each
            </small>
          </span>
          <b>₹{i.line_total}</b>
        </div>
      ))}
      <div className="total">
        <b>Order total</b>
        <strong>₹{cart.total}</strong>
      </div>
      {cart.eta && (
        <p>
          {cart.eta.approximate ? "Approx. " : ""}
          {cart.eta.minutes} min to deliver
        </p>
      )}
      {cart.constraints.budget && (
        <small>
          Budget {cart.constraints.budget.operator === "lt" ? "under" : "up to"}{" "}
          ₹{cart.constraints.budget.amount}
        </small>
      )}
      {cart.constraints.delivery && (
        <small>Delivery · {deliveryLimit(cart.constraints.delivery)}</small>
      )}
      {cart.blockers.map((b) => (
        <p role="alert" key={b}>
          {b.replaceAll("_", " ")}
        </p>
      ))}
    </>
  );
}
