import { useEffect, useRef, useState } from "react";
import type { Cart as Draft } from "../../server/cart/policy.js";
import type { Order } from "../../server/orders/lifecycle.js";
import type { Option } from "../../server/genie/options.js";
import { Cart } from "./Cart.js";
import { api } from "./api.js";
type Reply = {
  text: string;
  trace: string[];
  user: string;
  cart?: Draft | null;
  options?: Option[];
  prompt?: { id: string; kind: string };
  preview?: {
    cart: Draft;
    confirmation_id: string;
    requires_additional_approval: boolean;
  };
  address?: string;
  order?: Order;
};
export function Chat() {
  const [messages, setMessages] = useState<Reply[]>([]),
    [input, setInput] = useState(""),
    [busy, setBusy] = useState(false);
  const [cart, setCart] = useState<Draft | null>(null),
    [error, show] = useState("");
  const serial = useRef(0),
    bottom = useRef<HTMLDivElement>(null),
    pending = messages.at(-1);
  useEffect(() => {
    if (busy) return;
    async function refresh() {
      const ticket = ++serial.current;
      try {
        const { data } = await api<{ data: { cart: Draft | null } }>(
          "commerce/view_cart",
          {},
        );
        if (ticket === serial.current) {
          setCart(data.cart);
          show("");
        }
      } catch {
        if (ticket === serial.current)
          show("Cart refresh failed. Check your connection or sign in again.");
      }
    }
    void refresh();
    const timer = setInterval(refresh, 5000);
    return () => {
      clearInterval(timer);
      serial.current++;
    };
  }, [busy]);
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "nearest" });
  }, [messages]);
  async function send(text: string) {
    if (busy || !text.trim()) return;
    serial.current++;
    setBusy(true);
    setInput("");
    const current: Reply = { text: "", trace: [], user: text };
    const redraw = () => setMessages([...messages, { ...current }]);
    redraw();
    try {
      const r = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          event_id: crypto.randomUUID(),
          text,
          prompt_id: pending?.prompt?.id,
        }),
      });
      if (!r.ok || !r.body) throw Error();
      let buffer = "",
        done = false;
      const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        const lines = (buffer + chunk.value).split("\n");
        buffer = lines.pop()!;
        for (const line of lines) {
          const event = JSON.parse(line);
          if (event.type === "text") current.text += event.text;
          if (event.type === "tool")
            current.trace = [...current.trace, event.name];
          if (event.type === "done") {
            done = true;
            Object.assign(current, event);
            if (event.cart !== undefined) setCart(event.cart);
            if (current.preview) {
              const review = await api<{ address: string; city: string }>(
                "approval/" + current.preview.confirmation_id,
              );
              current.address = review.address + ", " + review.city;
            }
          }
          redraw();
        }
      }
      if (!done) throw Error();
    } catch {
      current.prompt = undefined;
      current.text =
        "I lost the response. Refresh to check your cart before retrying.";
      redraw();
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="workspace">
      <section className="chat card">
        <div className="feed" aria-live="polite">
          {!messages.length && (
            <div className="welcome">
              <div className="spark">✦</div>
              <h1>What sounds good?</h1>
              <p>
                Give me a dish, a budget or a delivery time.
                <br />
                I’ll check the menu and show you the total first.
              </p>
              <div className="chips">
                {[
                  "Spicy veg under ₹300 within 30 minutes",
                  "Order a masala dosa",
                  "Dessert under ₹150",
                ].map((s) => (
                  <button key={s} onClick={() => send(s)}>
                    {s} ↗
                  </button>
                ))}
              </div>
            </div>
          )}
          {messages.map((m, i) => {
            const active = i === messages.length - 1 && !busy;
            return (
              <article key={i}>
                <div className="mine">{m.user}</div>
                <small className="trace">
                  ✦ GENIE
                  {m.trace.length
                    ? "  ·  " +
                      m.trace.map((s) => s.replaceAll("_", " ")).join(" → ")
                    : ""}
                </small>
                <div className="reply">
                  {m.text || "Checking your request…"}
                </div>
                {m.options?.map((o, n) => (
                  <button
                    key={o.dish_id}
                    disabled={!active}
                    className="option"
                    onClick={() => send("choose " + (n + 1))}
                  >
                    <b>
                      {n + 1}. {o.quantity} × {o.name} · ₹{o.total}
                    </b>
                    <small>
                      {o.restaurant} · {o.approximate ? "approx. " : ""}
                      {o.minutes} min · ₹{o.price} each
                    </small>
                  </button>
                ))}
                {m.preview && m.address && (
                  <section className="review">
                    <Cart cart={m.preview.cart} />
                    <strong>{m.address}</strong>
                  </section>
                )}
                {active &&
                  m.prompt &&
                  m.prompt.kind !== "choice" &&
                  (!m.preview || m.address) && (
                    <div className="actions">
                      <button onClick={() => send("yes")}>
                        {m.prompt.kind === "switch"
                          ? "Yes, replace cart"
                          : m.prompt.kind === "extra"
                            ? "Confirm ₹" + m.preview?.cart.total
                            : m.preview?.requires_additional_approval
                              ? "Yes, continue"
                              : "Yes, place order"}
                      </button>
                      <button className="quiet" onClick={() => send("no")}>
                        No thanks
                      </button>
                    </div>
                  )}
                {m.order && (
                  <div className="review">
                    <strong>{m.order.status}</strong>
                    <small>Simulated · {m.order.order_id}</small>
                    {active && (
                      <div className="actions">
                        <button
                          onClick={() =>
                            send("track order " + m.order!.order_id)
                          }
                        >
                          Track order
                        </button>
                        {m.order.cancellable && (
                          <button
                            className="quiet"
                            onClick={() =>
                              send("cancel order " + m.order!.order_id)
                            }
                          >
                            Cancel order
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
          <div ref={bottom} />
        </div>
        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault();
            void send(input);
          }}
        >
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            aria-label="Message Genie"
            placeholder="Ask Genie for a dish or edit your cart…"
            autoComplete="off"
          />
          <button disabled={busy || !input.trim()} aria-label="Send">
            ↑
          </button>
        </form>
      </section>
      <aside className="card">
        <div className="total">
          <h2>Live cart</h2>
          <span className="tag">
            {cart?.items.reduce((n, l) => n + l.quantity, 0) ?? 0}
          </span>
        </div>
        {error && <p role="alert">{error}</p>}
        <Cart cart={cart} />
        {!!cart?.items.length && (
          <div className="actions">
            <button disabled={busy} onClick={() => send("preview order")}>
              Review cart
            </button>
            <button
              className="quiet"
              disabled={busy}
              onClick={() => send("clear cart")}
            >
              Clear
            </button>
          </div>
        )}
      </aside>
    </main>
  );
}
