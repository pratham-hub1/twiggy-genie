import { source } from "./seed.js";
import { z } from "zod";
import { city } from "../values.js";
export const operator = z.enum(["lt", "lte"]);
export const delivery = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("max_duration"),
    minutes: z.int().nonnegative(),
    operator: operator.default("lte"),
  }),
  z.strictObject({
    kind: z.literal("arrive_by"),
    at: z.iso.datetime({ offset: true }),
    operator: operator.default("lte"),
  }),
]);
type Point = { lat: number; lng: number };
const restaurants = source().restaurants;
export const references: Record<string, Point> = Object.fromEntries(
  city.options.map((c) => {
    const rows = restaurants.filter((r) => r.city === c);
    const mean = (key: keyof Point) =>
      Number((rows.reduce((s, r) => s + r[key], 0) / rows.length).toFixed(5));
    return [c, { lat: mean("lat"), lng: mean("lng") }];
  }),
);
const factor = z.coerce
  .number()
  .positive()
  .max(100)
  .parse(process.env.MINUTES_PER_KM ?? 3);
export function estimateEta(
  r: Point,
  to: { city: string; coordinates?: Point | null },
  prep: number[],
  now: number,
) {
  const dest = to.coordinates ?? references[to.city];
  if (!dest || !prep.length) return null;
  const rad = Math.PI / 180;
  const h =
    Math.sin(((dest.lat - r.lat) * rad) / 2) ** 2 +
    Math.cos(r.lat * rad) *
      Math.cos(dest.lat * rad) *
      Math.sin(((dest.lng - r.lng) * rad) / 2) ** 2;
  const minutes = Math.ceil(
    Math.max(...prep) + factor * 12742 * Math.asin(Math.sqrt(Math.min(1, h))),
  );
  return {
    minutes,
    estimated_arrival_at: new Date(now + minutes * 60000).toISOString(),
    approximate: !to.coordinates,
    location_basis: to.coordinates
      ? ("address" as const)
      : ("city_reference" as const),
  };
}
export type Eta = ReturnType<typeof estimateEta>;
export const compare = (a: number, b: number, op: "lt" | "lte") =>
  op === "lt" ? a < b : a <= b;
export function passesDelivery(eta: Eta, limit?: z.infer<typeof delivery>) {
  if (!limit) return true;
  if (!eta) return false;
  return limit.kind === "max_duration"
    ? compare(eta.minutes, limit.minutes, limit.operator)
    : compare(
        Date.parse(eta.estimated_arrival_at),
        Date.parse(limit.at),
        limit.operator,
      );
}
