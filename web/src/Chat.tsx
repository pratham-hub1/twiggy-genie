import { useEffect, useRef, useState } from "react";
import type { Cart as Draft } from "../../server/cart/policy.js";
import type { Order } from "../../server/orders/lifecycle.js";
import type { Option } from "../../server/genie/options.js";
import type { EditResult } from "../../server/cart/operations.js";
import { Cart, deliveryLimit } from "./Cart.js";
import { api, chatHeaders } from "./api.js";
import { inProgress, Orders, OrderStatus, useOrders } from "./Orders.js";
import {
  Revision,
  disclosed,
  revisionLabel,
  type Disclosure,
} from "./Revision.js";
import type { ComparisonFact } from "../../server/genie/evidence.js";
import type { Limits } from "../../server/catalogue/service.js";
function restrictions(l: Limits) {
  const d = l.delivery;
  return [
    l.diet,
    l.exclude_allergens?.length
      ? "Excludes " + l.exclude_allergens.join(", ")
      : undefined,
    l.budget &&
      "Budget " +
        (l.budget.operator === "lt" ? "under" : "up to") +
        " ₹" +
        l.budget.amount,
    d && deliveryLimit(d),
  ]
    .filter(Boolean)
    .join(" · ");
}
type Reply = {
  summary?: string[];
  revision_terms?: Disclosure;
  comparisons?: ComparisonFact[];
  comparison_intro?: string;
  offer_id?: string;
  limits?: Limits;
  text: string;
  trace: string[];
  user: string;
  cart?: Draft | null;
  options?: Option[];
  prompt?: { id: string; kind: string };
  preview?: {
    cart: Draft;
    confirmation_id: string;
    expires_at: string;
    requires_additional_approval: boolean;
  };
  recovery?: {
    previous: EditResult & { changes?: Disclosure["changes"] };
    current: {
      revision: number | null;
      quantity: number | null;
      total: number | null;
    };
  };
  address?: string;
  order?: Order;
};
// Never infer a purchase action from a missing or unfamiliar prompt shape.
function supported(m: Reply) {
  if (!m.prompt?.id) return false;
  switch (m.prompt.kind) {
    case "exclusion":
      return !m.offer_id && !m.preview && !m.options && !m.revision_terms;
    case "choice":
    case "switch":
      return (
        !!m.offer_id &&
        !m.preview &&
        !m.revision_terms &&
        !!m.options?.length &&
        (m.prompt.kind === "choice" || m.options.length === 1) &&
        m.options.every(
          (o) =>
            !!o.reference &&
            !!o.dish_id &&
            !!o.restaurant_id &&
            !!o.lines?.length &&
            !("changes" in o),
        )
      );
    case "revision":
    case "revision_switch":
      return (
        !m.options &&
        !m.preview &&
        disclosed(m.revision_terms, m.offer_id) &&
        (m.prompt.kind === "revision" ||
          m.revision_terms!.cart.restaurant_id !==
            m.revision_terms!.quote.restaurant_id)
      );
    case "confirm":
    case "extra":
      return (
        !m.offer_id &&
        !m.revision_terms &&
        !m.options &&
        !!m.preview?.confirmation_id &&
        !!m.address &&
        (m.prompt.kind === "confirm" || m.preview.requires_additional_approval)
      );
    default:
      return false;
  }
}
type ChoiceFacts = Pick<
  Option,
  "spice_level" | "basket_total" | "minutes" | "reasons"
>;

export function choiceDetails(o: ChoiceFacts, shown: ChoiceFacts[]) {
  // Compare displayed baskets only. Tied leaders share the label.
  const best = (field: "basket_total" | "minutes") =>
    shown.every((other) => o[field] <= other[field]) &&
    shown.some((other) => o[field] < other[field]);
  return [
    "Spice " + o.spice_level + "/5",
    best("basket_total") && "Lowest total shown",
    best("minutes") && "Fastest shown",
    ...o.reasons.filter(
      (reason) =>
        reason !== "Basket ₹" + o.basket_total &&
        reason !== "Spice " + o.spice_level &&
        reason !== o.minutes + " min for the basket" &&
        reason !== "Approx. " + o.minutes + " min for the basket",
    ),
  ]
    .filter(Boolean)
    .join(" · ");
}

function Comparisons({ rows }: { rows: ComparisonFact[] }) {
  return (
    <section className="comparisons">
      <b>For comparison only</b>
      {rows.map((o, i) => (
        <div key={i}>
          <strong>
            {o.quantity} × {o.name} · {o.restaurant}
          </strong>
          <small>
            Basket ₹{o.basket_total} · {o.approximate ? "Approx. " : ""}
            {o.minutes} min ·{" "}
            {o.location_basis === "address"
              ? "Delivery address"
              : "City reference"}
          </small>
          {o.changes.map((c) => (
            <small key={c.field}>
              {c.field === "budget" ? "Budget" : "Delivery"} ·{" "}
              {c.operator === "lt" ? "under " : "up to "}
              {c.field === "budget" ? "₹" + c.bound : c.bound + " min"} ·{" "}
              {c.delta
                ? "+" +
                  (c.field === "budget" ? "₹" + c.delta : c.delta + " min")
                : "at the excluded boundary"}
            </small>
          ))}
        </div>
      ))}
      <small>
        Your limits are unchanged. Ask for a fresh quote to add an item.
      </small>
    </section>
  );
}
function Receipt({ previous, current }: NonNullable<Reply["recovery"]>) {
  function snapshot(
    revision: number | undefined | null,
    quantity: number | undefined | null,
    total: number | null,
  ) {
    if (revision == null) return "No active basket";
    return [
      "Revision " + revision,
      previous.dish_id &&
        quantity != null &&
        quantity + " × " + previous.dish_id,
      total != null && "₹" + total,
    ]
      .filter(Boolean)
      .join(" · ");
  }
  return (
    <section className="receipt">
      <b>Earlier edit · {previous.effect.replaceAll("_", " ")}</b>
      <span>
        {snapshot(previous.after?.revision, previous.quantity, previous.total)}
      </span>
      {previous.changes && (
        <span>Approved limits · {restrictions(previous.changes)}</span>
      )}
      <b>At recovery</b>
      <span>{snapshot(current.revision, current.quantity, current.total)}</span>
    </section>
  );
}
function matchesPreview(quote: Draft, current: Draft | null) {
  return (
    current?.cart_id === quote.cart_id &&
    current.revision === quote.revision &&
    current.checkout_eligible &&
    current.total === quote.total &&
    current.eta &&
    quote.eta &&
    current.eta.location_basis === quote.eta.location_basis &&
    current.eta.minutes <= quote.eta.minutes &&
    current.items.length === quote.items.length &&
    current.items.every((line, i) => {
      const old = quote.items[i];
      return (
        old.line_id === line.line_id &&
        old.dish_id === line.dish_id &&
        old.name === line.name &&
        old.quantity === line.quantity &&
        old.unit_price === line.unit_price
      );
    })
  );
}
export function Chat() {
  const [loading, setLoading] = useState(true);
  const [historyError, setHistoryError] = useState(false);
  const [showOrders, setShowOrders] = useState(false);
  const tracking = useOrders();
  const activeOrders = tracking.orders.filter(inProgress);
  const [messages, setMessages] = useState<Reply[]>([]),
    [input, setInput] = useState(""),
    [busy, setBusy] = useState(false);
  const [cart, setCart] = useState<Draft | null>(null),
    [error, show] = useState("");
  const serial = useRef(0),
    sending = useRef(false),
    feed = useRef<HTMLDivElement>(null),
    pending = messages.at(-1);
  const [display, setDisplay] = useState<{ id: string; until: number }>();
  const [superseded, setSuperseded] = useState<string>();
  useEffect(() => {
    let live = true;
    void api<{ messages: Reply[] }>("chat/history")
      .then(({messages}) => { if (live) setMessages(messages); })
      .catch(() => { if (live) setHistoryError(true); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, []);
  const channel = useRef<BroadcastChannel | null>(null);
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const sync = new BroadcastChannel("genie-chat");
    channel.current = sync;
    sync.onmessage = () => setSuperseded(pending?.prompt?.id);
    return () => {
      sync.close();
      channel.current = null;
    };
  }, [pending?.prompt?.id]);
  const unsupported = !!pending?.prompt && !supported(pending);
  const base = pending?.revision_terms?.cart;
  const staleQuestion =
    !!pending?.prompt &&
    (unsupported ||
      superseded === pending.prompt.id ||
      (!!base &&
        (!!error ||
          base.cart_id !== cart?.cart_id ||
          base.restaurant_id !== cart?.restaurant_id ||
          base.revision !== cart?.revision)));
  const [expiredPreview, setExpiredPreview] = useState<string>();
  const preview = pending?.preview;
  useEffect(() => {
    if (!preview) return;
    const timer = window.setTimeout(
      () => setExpiredPreview(preview.confirmation_id),
      Math.max(0, Date.parse(preview.expires_at) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [preview]);
  const stalePreview =
    !!preview &&
    (expiredPreview === preview.confirmation_id ||
      !(Date.now() < Date.parse(preview.expires_at)) ||
      !!error ||
      !matchesPreview(preview.cart, cart));
  useEffect(() => {
    if (showOrders || busy || !pending?.offer_id || !pending.prompt || staleQuestion) return;
    const id = pending.prompt.id,
      offer_id = pending.offer_id;
    let live = true;
    let timer: number | undefined;
    let frame: number;
    const acknowledge = () => {
      if (document.visibilityState !== "visible") {
        document.addEventListener("visibilitychange", acknowledge, {
          once: true,
        });
        return;
      }
      void api<{ expires_at: string }>("chat/offers/display", {
        offer_id,
        prompt_id: id,
      })
        .then(({ expires_at }) => {
          if (!live) return;
          const left = Date.parse(expires_at) - Date.now();
          setDisplay({ id, until: Date.parse(expires_at) });
          if (left > 0)
            timer = window.setTimeout(() => setDisplay({ id, until: 0 }), left);
        })
        .catch(() => {
          if (live) setDisplay({ id, until: 0 });
        });
    };
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(acknowledge);
    });
    return () => {
      live = false;
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", acknowledge);
      clearTimeout(timer);
    };
  }, [pending, busy, staleQuestion, showOrders]);
  const locked =
    staleQuestion ||
    (!!pending?.offer_id &&
      !(
        display &&
        display.id === pending.prompt?.id &&
        display.until > Date.now()
      ));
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
    const list = feed.current;
    if (!list) return;
    const reveal = () => {
      const question = list.querySelector("article:last-child .revision");
      if (question) {
        const gap =
          question.getBoundingClientRect().top -
          list.getBoundingClientRect().top;
        list.scrollTop += gap - 6;
      } else list.scrollTop = list.scrollHeight;
    };
    reveal();
    if (!pending?.revision_terms) return;
    const observer = new ResizeObserver(reveal);
    observer.observe(list);
    return () => observer.disconnect();
  }, [messages, pending, busy, display, showOrders]);
  async function send(text: string) {
    if (loading || busy || sending.current || !text.trim()) return;
    if (
      (locked ||
        stalePreview ||
        (pending?.offer_id && !(display && display.until > Date.now())) ||
        (preview && !(Date.now() < Date.parse(preview.expires_at)))) &&
      /^(?:yes|confirm|place it|choose|option|pick)\b/i.test(text.trim())
    )
      return;
    sending.current = true;
    channel.current?.postMessage("new turn");
    serial.current++;
    setBusy(true);
    setInput("");
    const current: Reply = { text: "", trace: [], user: text };
    const redraw = () => setMessages([...messages, { ...current }]);
    redraw();
    try {
      const r = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...chatHeaders },
        body: JSON.stringify({
          event_id: crypto.randomUUID(),
          text,
          prompt_id: staleQuestion ? undefined : pending?.prompt?.id,
        }),
      });
      if (!r.ok || !r.body) throw Error();
      let buffer = "";
      let done: Partial<Reply> | undefined;
      const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        const lines = (buffer + chunk.value).split("\n");
        buffer = lines.pop()!;
        for (const line of lines) {
          const event = JSON.parse(line);
          if (done) throw Error();
          if (event.type === "text") current.text += event.text;
          if (event.type === "tool")
            current.trace = [...current.trace, event.name];
          if (event.type === "done") {
            done = event;
            continue;
          }
          redraw();
        }
      }
      if (!done || buffer.trim()) throw Error();
      if (done.cart !== undefined) setCart(done.cart);
      if (done.preview) {
        const review = await api<{ address: string; city: string }>(
          "approval/" + done.preview.confirmation_id,
        );
        current.address = review.address + ", " + review.city;
      }
      Object.assign(current, done);
      if (done.order) tracking.reload();
      redraw();
    } catch {
      tracking.reload();
      current.prompt = undefined;
      current.text =
        "I lost the response. Check your live cart and order status before making a new request.";
      redraw();
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  return (
    <main className="workspace">
      <section className="chat card">
        <div className="chat-nav">
          <button aria-pressed={!showOrders} onClick={() => setShowOrders(false)}>Chat</button>
          <button aria-pressed={showOrders} onClick={() => {
            setShowOrders(true);
            tracking.reload();
          }}>My Orders</button>
          {activeOrders.length > 0 && <small role="status">
            {activeOrders.length} live · {activeOrders[0].status.replaceAll("_"," ")}
          </small>}
        </div>
        {tracking.error && <small role="alert">Order updates paused. Reconnecting…</small>}
        {showOrders && <Orders orders={tracking.orders} disabled={busy || loading || tracking.error}
          onCancel={(id) => {setShowOrders(false); void send("cancel order " + id);}} />}
        <div ref={feed} className="feed" hidden={showOrders} aria-live="polite">
          {loading && <p role="status">Loading your conversation…</p>}
          {historyError && <p role="alert">History couldn’t load. Refresh to try again.</p>}
          {!loading && !messages.length && (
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
            const recognized = supported(m);
            const order = tracking.orders.find(o => o.order_id === m.order?.order_id) ?? m.order;
            const proposal = recognized && m.revision_terms;
            const switching = m.prompt?.kind === "revision_switch";
            const comparisonRows =
              m.comparisons ??
              (m.options?.filter((o) => "changes" in o) as unknown as
                ComparisonFact[] | undefined);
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
                {proposal ? (
                  <Revision
                    terms={proposal}
                    switching={switching}
                    id={"revision-" + i}
                  />
                ) : (
                  <div className="reply">
                    {m.comparison_intro || m.text || "Checking your request…"}
                  </div>
                )}
                {m.summary?.map((line,n) => <small key={n}>{line}</small>)}
                {!!m.options?.length && recognized && (
                  <section className="suggestions">
                    <b>
                      {m.prompt?.kind === "switch"
                        ? "Proposed replacement"
                        : m.options.every((o) => o.alternative)
                          ? "Alternatives"
                          : "Suggestions"}
                    </b>
                    {m.limits && <small>{restrictions(m.limits)}</small>}
                    {m.options.map((o, n) => (
                      <div key={o.dish_id} className="option">
                        <div id={"quote-" + i + "-" + n}>
                          <b>
                            {o.quantity} × {o.name} · ₹{o.total}
                          </b>
                          <small>
                            {o.restaurant} · ₹{o.price} each
                          </small>
                          <strong>
                            Basket ₹{o.basket_total} ·{" "}
                            {o.approximate ? "approx. " : ""}
                            {o.minutes} min
                          </strong>
                          <small>
                            {o.location_basis === "city_reference"
                              ? "City reference"
                              : "Delivery address"}{" "}
                            · Dish alone {o.dish_minutes} min
                          </small>
                          <small>
                            {o.alternative && "Alternative · "}
                            {choiceDetails(o, m.options!)}
                          </small>
                        </div>
                        {m.prompt?.kind === "choice" && (
                          <button
                            aria-describedby={"quote-" + i + "-" + n}
                            disabled={!active || locked}
                            onClick={() => send("choose " + (n + 1))}
                          >
                            Choose {n + 1}
                          </button>
                        )}
                      </div>
                    ))}
                    {active && m.prompt?.kind === "choice" && (
                      <button
                        disabled={staleQuestion}
                        className="quiet"
                        onClick={() => send("no")}
                      >
                        No thanks
                      </button>
                    )}
                  </section>
                )}
                {!!comparisonRows?.length && (
                  <Comparisons rows={comparisonRows} />
                )}
                {m.recovery && <Receipt {...m.recovery} />}
                {active && locked && (
                  <small role="status">
                    {unsupported
                      ? "This question isn’t supported. Ask again for a fresh quote."
                      : staleQuestion
                        ? "This question is out of date. Ask again to review the current cart."
                        : display?.id === m.prompt?.id
                          ? "Offer unavailable. Ask again to refresh the options."
                          : "Checking this offer…"}
                  </small>
                )}
                {m.preview && m.address && (
                  <section className="review">
                    <Cart cart={m.preview.cart} />
                    <strong>{m.address}</strong>
                  </section>
                )}
                {active && stalePreview && (
                  <p role="status">
                    This preview is unavailable. Review your cart again.
                  </p>
                )}
                {active && recognized && m.prompt?.kind === "exclusion" && (
                  <div className="actions">
                    <button
                      disabled={staleQuestion}
                      onClick={() => send("yes")}
                    >
                      Yes, exclude it
                    </button>
                    <button
                      disabled={staleQuestion}
                      className="quiet"
                      onClick={() => send("They are not eating this order")}
                    >
                      They’re not eating this order
                    </button>
                  </div>
                )}
                {active &&
                  recognized &&
                  !stalePreview &&
                  m.prompt &&
                  m.prompt.kind !== "choice" &&
                  m.prompt.kind !== "exclusion" &&
                  (!m.preview || m.address) && (
                    <div
                      className={
                        proposal ? "actions revision-actions" : "actions"
                      }
                    >
                      <button
                        aria-describedby={
                          proposal ? "revision-" + i : undefined
                        }
                        disabled={locked}
                        onClick={() => send("yes")}
                      >
                        {proposal
                          ? revisionLabel(proposal, switching)
                          : m.prompt.kind === "switch"
                            ? "Yes, replace cart"
                            : m.prompt.kind === "extra"
                              ? "Confirm ₹" + m.preview?.cart.total
                              : m.preview?.requires_additional_approval
                                ? "Yes, continue"
                                : "Yes, place order"}
                      </button>
                      <button
                        disabled={staleQuestion}
                        className="quiet"
                        onClick={() => send("no")}
                      >
                        {proposal ? "Keep current cart" : "No thanks"}
                      </button>
                    </div>
                  )}
                {order && (
                  <div className="review">
                    <OrderStatus order={order} />
                    <small>Simulated · {order.order_id}</small>
                    {active && (
                      <div className="actions">
                        <button
                          onClick={() =>
                            send("track order " + order.order_id)
                          }
                        >
                          Track order
                        </button>
                        {order.cancellable && !tracking.error && (
                          <button
                            className="quiet"
                            onClick={() =>
                              send("cancel order " + order.order_id)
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
        </div>
        <form
          className="composer"
          hidden={showOrders}
          aria-busy={busy}
          onSubmit={(e) => {
            e.preventDefault();
            void send(input);
          }}
        >
          <input
            disabled={loading}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            aria-label="Message Genie"
            placeholder="Ask Genie for a dish or edit your cart…"
            autoComplete="off"
          />
          <button disabled={loading || busy || !input.trim()} aria-label="Send">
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
        {cart?.safety_review_url && (
          <p>
            <a href={cart.safety_review_url}>
              Review cart allergy restrictions
            </a>
          </p>
        )}
        {!!cart?.items.length && (
          <div className="actions">
            <button disabled={busy} onClick={() => send("preview cart")}>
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
