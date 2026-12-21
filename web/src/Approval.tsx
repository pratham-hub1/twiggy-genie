import { useEffect, useState } from "react";
import { Cart } from "./Cart.js";
import { api } from "./api.js";
import type { readReview } from "../../server/checkout/service.js";
type Review = Awaited<ReturnType<typeof readReview>>;
export function Approval({ id }: { id: string }) {
  const [review, set] = useState<Review>(),
    [message, show] = useState("");
  const path = "approval/" + encodeURIComponent(id);
  useEffect(() => {
    api<Review>(path)
      .then(set)
      .catch((e) => show(e.message));
  }, [path]);
  return (
    <section className="card approval">
      <small>INDEPENDENT APPROVAL</small>
      <h2>Review delivery</h2>
      {review && (
        <>
          <Cart cart={review.cart} />
          <b>
            {review.address}, {review.city}
          </b>
          <p>
            Preview expires at{" "}
            {new Date(review.expires_at).toLocaleTimeString()}. Approving lets
            your assistant place this exact order.
          </p>
          {!message && review.requires_additional_approval && (
            <button
              onClick={async () => {
                try {
                  await api(path, { approve: true });
                  show(
                    "Approval recorded. Return to your assistant to place the order.",
                  );
                } catch (e) {
                  show((e as Error).message);
                }
              }}
            >
              Approve ₹{review.cart.total}
            </button>
          )}
        </>
      )}
      <p role="status">{message}</p>
      <a href="/">Back to Genie</a>
    </section>
  );
}
