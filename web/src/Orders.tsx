import { useEffect, useState } from "react";
import type { Order } from "../../server/orders/lifecycle.js";
import { api } from "./api.js";

const stages = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];
const labels: Record<Order["status"], string> = {
  PLACED: "Order placed",
  ACCEPTED: "Accepted",
  PREPARING: "Preparing",
  OUT_FOR_DELIVERY: "Out for delivery",
  DELIVERED: "Delivered",
  CANCELLED: "CANCELLED",
};
export const inProgress = (order: Order) =>
  order.status !== "DELIVERED" && order.status !== "CANCELLED";

export function useOrders(watchNew = false) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [error, setError] = useState(false);
  const [revision, refresh] = useState(0);
  useEffect(() => {
    let closed = false;
    let stream: EventSource | undefined;
    let retry: number | undefined;
    function receive(rows: Order[]) {
      if (closed) return;
      setOrders(rows);
      setError(false);
      if (stream && !rows.some(inProgress)) {
        stream.close();
        if (watchNew) refresh((n) => n + 1);
      }
    }
    function reconnect() {
      stream?.close();
      if (closed) return;
      setError(true);
      retry = window.setTimeout(() => refresh((n) => n + 1), 5000);
    }
    async function load() {
      try {
        const { orders } = await api<{ orders: Order[] }>("orders");
        if (closed) return;
        receive(orders);
        if (!orders.some(inProgress)) {
          if (watchNew)
            retry = window.setTimeout(() => {
              if (!document.hidden) refresh((n) => n + 1);
            }, 5000);
          return;
        }
        stream = new EventSource("/api/orders/live");
        stream.onmessage = (event) => receive(JSON.parse(event.data));
        stream.onerror = reconnect;
        stream.addEventListener("signed-out", () => {
          stream?.close();
          if (!closed) location.reload();
        });
      } catch {
        reconnect();
      }
    }
    void load();
    const focus = () => refresh((n) => n + 1);
    window.addEventListener("focus", focus);
    if (watchNew) document.addEventListener("visibilitychange", focus);
    return () => {
      closed = true;
      clearTimeout(retry);
      stream?.close();
      window.removeEventListener("focus", focus);
      document.removeEventListener("visibilitychange", focus);
    };
  }, [revision, watchNew]);
  return { orders, error, reload: () => refresh((n) => n + 1) };
}

export function OrderStatus({ order }: { order: Order }) {
  return (
    <div className="order-status" role="status">
      <strong>{labels[order.status]}</strong>
      <span>₹{order.total}</span>
      {order.status !== "CANCELLED" && (
        <div className="progress-rail" aria-hidden="true">
          {stages.map((stage, i) => (
            <i
              key={stage}
              className={i <= stages.indexOf(order.status) ? "reached" : ""}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function Orders({
  orders,
  onCancel,
  disabled,
}: {
  orders: Order[];
  onCancel: (id: string) => void;
  disabled: boolean;
}) {
  return (
    <section className="order-list" aria-label="My orders">
      <small>Last 30 orders · Simulated delivery</small>
      {!orders.length && <p>Your orders will appear here after checkout.</p>}
      {orders.map((order) => (
        <section className="order-card" key={order.order_id}>
          <small>
            {new Date(order.placed_at).toLocaleString("en-IN", {
              dateStyle: "medium",
              timeStyle: "short",
            })}{" "}
            · {order.restaurant_id}
          </small>
          <OrderStatus order={order} />
          {order.items.map((item) => (
            <div className="item" key={item.line_id}>
              <span>
                {item.quantity} × {item.name}
              </span>
              <b>₹{item.line_total}</b>
            </div>
          ))}
          <small>Order ID · {order.order_id}</small>
          {order.cancellable && (
            <button
              className="quiet"
              disabled={disabled}
              onClick={() => onCancel(order.order_id)}
            >
              Cancel order
            </button>
          )}
        </section>
      ))}
    </section>
  );
}
