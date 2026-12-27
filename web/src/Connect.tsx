import { useEffect, useState } from "react";
import type { Cart as Draft } from "../../server/cart/policy.js";
import { api } from "./api.js";
import { Cart } from "./Cart.js";
import { Orders, useOrders } from "./Orders.js";

function Icon({ name }: { name: "plug" | "chat" | "arrow" | "copy" | "bag" }) {
  const paths = {
    plug: "M9 8l5-5m2 7 5-5M7 6l11 11M8 7l-3 3a6 6 0 0 0 9 9l3-3M3 21l3-3",
    chat: "M9 19l-6 2 2-5a9 9 0 1 1 4 3ZM12 7v8m-4-4h8",
    arrow: "M4 12h16m-6-6 6 6-6 6",
    copy: "M9 9h11v12H9zM5 15H3V3h11v2",
    bag: "M5 8h14l2 13H3L5 8ZM8 9V6a4 4 0 0 1 8 0v3",
  };
  return (
    <svg
      aria-hidden="true"
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}

export function Choose({ go }: { go: (mode: "mcp" | "genie") => void }) {
  return (
    <main className="choose enter">
      <h1>
        How would you like to <em>order?</em>
      </h1>
      <p>One account, one cart. Switch anytime.</p>
      <div className="paths">
        <button
          className="path external"
          aria-label="Connect via MCP"
          onClick={() => go("mcp")}
        >
          <span className="path-icon">
            <Icon name="plug" />
          </span>
          <strong>Connect an assistant</strong>
          <span>
            Use your favourite AI assistant to search menus and order with your
            Twiggy account.
          </span>
          <b>
            Connect via MCP <Icon name="arrow" />
          </b>
        </button>
        <button
          className="path native"
          aria-label="Open Genie"
          onClick={() => go("genie")}
        >
          <span className="path-icon">
            <Icon name="chat" />
          </span>
          <strong>Chat with Genie</strong>
          <span>
            Tell Genie what you’re craving. Compare dishes and review your order
            right here.
          </span>
          <b>
            Open Genie <Icon name="arrow" />
          </b>
        </button>
      </div>
    </main>
  );
}

const endpoint = location.origin + "/mcp";
function Connection() {
  const [key, setKey] = useState<{ token: string; until: number }>();
  const [busy, setBusy] = useState(false);
  const [feedback, tell] = useState("");
  const [manual, reveal] = useState("");
  const [visible, setVisible] = useState(false);
  const [compact, collapse] = useState(false);
  useEffect(() => {
    if (!key) return;
    const timer = setTimeout(
      () => {
        setKey(undefined);
        reveal("");
        tell("Token expired. Generate a new one.");
      },
      Math.max(0, key.until - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [key]);
  async function generate() {
    setBusy(true);
    tell("");
    reveal("");
    try {
      const until = Date.now() + 86400000;
      const { token } = await api<{ token: string }>("auth/mcp-token", {});
      setKey({ token, until });
    } catch {
      tell(
        "Couldn’t generate a token. Check your connection or sign in again.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function copy(label: string, value: string) {
    reveal("");
    if (key && Date.now() >= key.until) {
      tell("Token expired. Generate a new one.");
      return;
    }
    try {
      await navigator.clipboard.writeText(value);
      tell(label + " copied");
    } catch {
      setVisible(false);
      tell("Clipboard unavailable. Keep your details private.");
      reveal(value);
    }
  }
  const config = key
    ? JSON.stringify(
        {
          mcpServers: {
            "twiggy-genie": {
              serverUrl: endpoint,
              headers: { Authorization: "Bearer " + key.token },
            },
          },
        },
        null,
        2,
      )
    : "";
  return (
    <section className="card connection">
      <div className="row">
        <h2>
          <Icon name="plug" /> MCP setup
        </h2>
        <button
          className="quiet"
          aria-expanded={!compact}
          onClick={() => {
            collapse(!compact);
            reveal("");
            tell("");
          }}
        >
          {compact ? "Show setup" : "Hide setup"}
        </button>
      </div>
      {!compact && (
        <>
          <p>
            Connect a trusted assistant to this account. It can read your cart
            and place simulated orders on your behalf.
          </p>
          <div className="endpoint">
            <small>twiggy-genie · Streamable HTTP</small>
            <div className="row">
              <code>{endpoint}</code>
              <button
                aria-label="Copy server URL"
                title="Copy server URL"
                className="quiet"
                onClick={() => copy("URL", endpoint)}
              >
                <Icon name="copy" />
              </button>
            </div>
          </div>
          {!key ? (
            <>
              <button className="primary" disabled={busy} onClick={generate}>
                {busy ? "Generating…" : "Generate private token"}
                <Icon name="arrow" />
              </button>
              <small>
                Valid for 24 hours. Only generate a token for your own client.
              </small>
            </>
          ) : (
            <div className="credentials enter">
              <div className="row">
                <strong>Token ready</strong>
                <small>
                  Expires{" "}
                  {new Date(key.until).toLocaleString("en-IN", {
                    day: "numeric",
                    month: "short",
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                </small>
              </div>
              <button
                className="primary"
                onClick={() => copy("Configuration", config)}
              >
                <Icon name="copy" />
                Copy configuration
              </button>
              <p>
                Paste into your client’s private MCP settings if it supports{" "}
                <code>mcpServers</code> with <code>serverUrl</code>.
              </p>
              <div className="copy-actions">
                <button onClick={() => copy("Token", key.token)}>
                  Copy token
                </button>
                <button
                  onClick={() =>
                    copy(
                      "Details",
                      [
                        "Name: twiggy-genie",
                        "Transport: Streamable HTTP",
                        "URL: " + endpoint,
                        "Authorization: Bearer " + key.token,
                      ].join("\n"),
                    )
                  }
                >
                  Copy all details
                </button>
              </div>
              <small>
                For a form, use the server URL above and paste the token into
                the bearer field. Keep it out of chats and public files.
              </small>
              <button
                className="quiet"
                onClick={() => {
                  setKey(undefined);
                  tell(
                    "Hidden from this page. The token stays valid until expiry.",
                  );
                  reveal("");
                }}
              >
                Clear from screen
              </button>
            </div>
          )}
          <div role="status">{feedback}</div>
          {manual &&
            (!visible ? (
              <button className="quiet" onClick={() => setVisible(true)}>
                Show for manual copy
              </button>
            ) : (
              <>
                <textarea
                  aria-label="Manual copy"
                  readOnly
                  value={manual}
                  onFocus={(e) => e.target.select()}
                />
                <button className="quiet" onClick={() => reveal("")}>
                  Hide details
                </button>
              </>
            ))}
          <div className="check-help">
            <strong>Check the connection</strong>
            <p>
              Ask your assistant “What’s in my Twiggy cart?” Compare its answer
              with your live cart here.
            </p>
          </div>
        </>
      )}
    </section>
  );
}

export function McpDashboard() {
  const [cart, setCart] = useState<Draft | null>();
  const [error, show] = useState("");
  const [notice, notify] = useState("");
  const [busy, setBusy] = useState(false);
  const tracking = useOrders(true);
  useEffect(() => {
    let live = true,
      loading = false;
    async function load() {
      if (loading || document.hidden) return;
      loading = true;
      try {
        const { data } = await api<{ data: { cart: Draft | null } }>(
          "commerce/view_cart",
          {},
        );
        if (live) {
          setCart(data.cart);
          show("");
        }
      } catch {
        if (live) show("Cart updates paused. Check your connection.");
      } finally {
        loading = false;
      }
    }
    void load();
    const interval = setInterval(load, 5000);
    document.addEventListener("visibilitychange", load);
    return () => {
      live = false;
      clearInterval(interval);
      document.removeEventListener("visibilitychange", load);
    };
  }, []);
  async function cancel(order_id: string) {
    setBusy(true);
    notify("");
    try {
      await api("commerce/cancel_order", { order_id });
      notify("Order cancelled.");
    } catch {
      notify("Couldn’t confirm cancellation. Check the latest order status.");
    } finally {
      tracking.reload();
      setBusy(false);
    }
  }
  return (
    <main className="dashboard enter">
      <h1>
        Your <em>assistant</em>
      </h1>
      <div className="dashboard-grid">
        <Connection />
        <div className="activity">
          <aside className="card">
            <div className="row">
              <h2>
                <Icon name="bag" /> Live cart
              </h2>
              <span className="tag">
                {cart?.items.reduce((sum, i) => sum + i.quantity, 0) ?? 0}
              </span>
            </div>
            {error && <p role="alert">{error}</p>}
            {cart === undefined ? (
              <p>Loading cart…</p>
            ) : cart?.items.length ? (
              <Cart cart={cart} />
            ) : (
              <p>Items your assistant adds will appear here.</p>
            )}
            {cart?.safety_review_url && (
              <a href={cart.safety_review_url}>
                Review cart allergy restrictions
              </a>
            )}
          </aside>
          <section className="card">
            <h2>My Orders</h2>
            {tracking.error && (
              <p role="alert">Order updates paused. Reconnecting…</p>
            )}
            {notice && <p role="status">{notice}</p>}
            <Orders
              orders={tracking.orders}
              onCancel={cancel}
              disabled={busy || tracking.error}
            />
          </section>
        </div>
      </div>
    </main>
  );
}
