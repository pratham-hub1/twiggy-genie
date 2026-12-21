import { sql } from "drizzle-orm";
import { z } from "zod";
import { readFileSync } from "node:fs";
import { db } from "../db/client.js";
import { point, city, label, money } from "../values.js";
export const tags = [
  "dairy",
  "egg",
  "gluten",
  "peanut",
  "shellfish",
  "soy",
  "tree_nut",
] as const;
export const rating = z.number().min(0).max(5),
  spice = z.int().min(0).max(5);
const restaurant = z.object({
  ...point.shape,
  id: z.string(),
  name: label,
  city,
  cuisine: label,
  rating,
  is_open: z.boolean(),
});
const dish = z.object({
  id: z.string(),
  restaurant_id: z.string(),
  name: label,
  price: money,
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: spice,
  allergens: z.array(z.enum(tags)),
  prep_minutes: z.int().min(0).max(1440),
  rating,
});
export type Restaurant = z.infer<typeof restaurant>;
export type Dish = z.infer<typeof dish>;
export function source(): { restaurants: Restaurant[]; dishes: Dish[] } {
  const read = (name: string) =>
    JSON.parse(readFileSync("twiggy_genie_v1/" + name + ".json", "utf8"));
  return { restaurants: read("restaurants"), dishes: read("dishes") };
}
export async function seed(input = source()) {
  const rs = z.array(restaurant).length(120).parse(input.restaurants);
  const ds = z.array(dish).length(3000).parse(input.dishes);
  rs.forEach((r, i) => {
    if (r.id !== "R" + String(i + 1).padStart(3, "0"))
      throw Error("Invalid restaurant id");
  });
  ds.forEach((d, i) => {
    if (
      d.id !== "D" + String(i + 1).padStart(4, "0") ||
      rs[Math.floor(i / 25)].id !== d.restaurant_id
    )
      throw Error("Invalid dish relationship");
  });
  await db.transaction(async (tx) => {
    await tx.execute(
      sql`insert into restaurants select * from jsonb_populate_recordset(null::restaurants,${JSON.stringify(rs)}::jsonb) order by id on conflict(id) do update set (name,city,cuisine,rating,is_open,lat,lng)=(excluded.name,excluded.city,excluded.cuisine,excluded.rating,excluded.is_open,excluded.lat,excluded.lng)`,
    );
    await tx.execute(
      sql`insert into dishes select * from jsonb_populate_recordset(null::dishes,${JSON.stringify(ds)}::jsonb) order by id on conflict(id) do update set (name,price,veg_type,jain_friendly,spice_level,allergens,prep_minutes,rating)=(excluded.name,excluded.price,excluded.veg_type,excluded.jain_friendly,excluded.spice_level,excluded.allergens,excluded.prep_minutes,excluded.rating)`,
    );
  });
}
