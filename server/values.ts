import { z } from "zod";
export const diet = z.enum(["veg", "nonveg", "eggetarian", "jain"]);
export const label = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[^\x00]+$/);
export const allergens = z.array(label).max(50);
export const money = z
  .number()
  .min(0)
  .max(1000000000)
  .refine((n) => Math.round(n * 100) / 100 === n);
export const paise = (n: number) => Math.round(money.parse(n) * 100);
export const sameCuisine = (a: string, b: string) =>
  a.toLowerCase() === b.toLowerCase();
export const point = z.strictObject({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});
export const city = z.enum([
  "Bengaluru",
  "Mumbai",
  "Chennai",
  "Hyderabad",
  "Delhi",
  "Pune",
]);
export const evaluation = z.strictObject({
  diet,
  allergens,
  city,
  budget: money,
});
export const profile = evaluation.extend({
  address: z.string().trim().min(1).max(500),
  coordinates: point.nullable().optional(),
});
export type Profile = z.infer<typeof profile>;
export const origin = process.env.APP_ORIGIN || "http://127.0.0.1:3000";
export class Problem extends Error {
  constructor(
    readonly code: string,
    readonly details?: Record<string, unknown>,
    readonly status = 400,
  ) {
    super(code.replaceAll("_", " ").toLowerCase());
  }
}
export function fail(code: string, details?: Record<string, unknown>): never {
  throw new Problem(code, details);
}
