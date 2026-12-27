import { useEffect, useState } from "react";
import { api } from "./api.js";
import type { safetyReview } from "../../server/genie/safety.js";
type Review = Extract<
  Awaited<ReturnType<typeof safetyReview>>,
  { revision: number }
>;

export function SafetyReview({ id }: { id: string }) {
  const path = "chat/safety/" + encodeURIComponent(id);
  const [review, set] = useState<Review>(),
    [message, show] = useState(""),
    [busy, wait] = useState(false);
  useEffect(() => {
    api<Review>(path)
      .then(set)
      .catch((e) => show(e.message));
  }, [path]);
  async function submit(
    concern: string,
    decision: "mistake" | "exclude" | "separate",
  ) {
    wait(true);
    try {
      await api(path, { revision: review!.revision, concern, decision });
      show(
        "Saved. Check your cart and request a fresh preview before ordering.",
      );
    } catch {
      show(
        "I couldn’t verify this change. Reopen your cart to check the latest restrictions.",
      );
    } finally {
      wait(false);
    }
  }
  return (
    <section className="card approval">
      <small>TWIGGY · CURRENT CART</small>
      <h2>Review allergy restrictions</h2>
      {review && !message && (
        <>
          <p>
            Only correct a misunderstanding. Removing a restriction may allow
            items containing that ingredient. Your profile and other
            restrictions stay in place.
          </p>
          {review.concerns.map((c) => (
            <div key={c.id}>
              <h3>
                {c.kind === "unknown"
                  ? "Unidentified ingredient"
                  : (c.kind === "diner"
                      ? "Another diner may need to avoid "
                      : "Excluded from this cart · ") +
                    c.tag.replaceAll("_", " ")}
              </h3>
              {c.lines.length > 0 && (
                <p>
                  {c.kind === "unknown"
                    ? "Items awaiting review"
                    : "Menu lists this ingredient in"}{" "}
                  {c.lines.join(", ")}
                </p>
              )}
              {c.kind === "diner" && (
                <>
                  <button
                    disabled={busy}
                    onClick={() => submit(c.id, "exclude")}
                  >
                    Exclude it for this order
                  </button>
                  <button
                    disabled={busy}
                    onClick={() => submit(c.id, "separate")}
                  >
                    This person is not eating this order
                  </button>
                </>
              )}
              <button
                className="quiet"
                disabled={busy}
                onClick={() => submit(c.id, "mistake")}
              >
                Genie misunderstood — remove this restriction
              </button>
            </div>
          ))}
        </>
      )}
      <p role="status">{message}</p>
      <a href="/">
        {message ? "Back to Genie" : "Keep restrictions and go back"}
      </a>
    </section>
  );
}
