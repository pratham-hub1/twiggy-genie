import type { Cart } from "../cart/policy.js";
const stages = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
] as const;
export type Order = Pick<Cart, "items" | "currency" | "total" | "eta"> & {
  restaurant_id: string;
  order_id: string;
  placed_at: string;
  status: (typeof stages)[number] | "CANCELLED";
  status_updated_at: string;
  cancellable: boolean;
  simulated: true;
};
export const schedule = (process.env.SCHEDULE_SECONDS ?? "0,10,30,55,85")
  .split(",")
  .map((n) => Number(n) * 1000);
if (
  schedule.length !== 5 ||
  schedule[0] !== 0 ||
  schedule.some(
    (t, i) =>
      !Number.isInteger(t) || t > 2147483647 || (i > 0 && t <= schedule[i - 1]),
  )
)
  throw Error("Invalid simulator schedule");
export function reconcile(
  o: Order,
  pinned: number[],
  now: number,
  cancel: boolean,
): Order {
  if (o.status === "CANCELLED" || o.status === "DELIVERED")
    return { ...o, cancellable: false };
  const start = Date.parse(o.placed_at);
  const i = Math.max(
    stages.indexOf(o.status),
    pinned.findLastIndex((ms) => start + ms <= now),
  );
  const cancelled = cancel && i < 2;
  return {
    ...o,
    status: cancelled ? "CANCELLED" : stages[i],
    cancellable: !cancelled && i < 2,
    status_updated_at: new Date(
      cancelled ? now : start + pinned[i],
    ).toISOString(),
  };
}
