import { z } from "zod";
import {
  add,
  update,
  version,
  viewCart,
  addToCart,
  updateCart,
} from "../cart/service.js";
import {
  search,
  menu,
  searchRestaurants,
  getMenu,
  constraints,
  budget,
} from "../catalogue/service.js";
import { rating, spice } from "../catalogue/seed.js";
import { delivery } from "../catalogue/eta.js";
import { previewOrder, placeOrder } from "../checkout/service.js";
import { trackOrder, cancelOrder } from "../orders/service.js";
import { type Principal } from "../identity/service.js";
import { label, money, Problem } from "../values.js";
const str = z.string(),
  integer = z.int().nonnegative(),
  bool = z.boolean(),
  time = z.iso.datetime({ offset: true });
const basis = z.enum(["address", "city_reference"]);
const eta = z.strictObject({
  minutes: integer,
  estimated_arrival_at: time,
  approximate: bool,
  location_basis: basis,
});
const restaurant = z.strictObject({
  restaurant_id: str,
  name: str,
  city: str,
  cuisine: str,
  rating,
  is_open: bool,
});
const dish = z.strictObject({
  dish_id: str,
  restaurant_id: str,
  name: str,
  price: money,
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: bool,
  spice_level: spice,
  allergens: z.array(str),
  prep_minutes: integer,
  rating,
  eta: eta.nullable(),
  blockers: z.array(str),
});
const items = z.array(
  z.strictObject({
    line_id: str,
    dish_id: str,
    name: str,
    quantity: z.int().positive(),
    unit_price: money,
    line_total: money,
  }),
);
const common = {
  items,
  currency: z.literal("INR"),
  total: money,
  eta: eta.nullable(),
};
const cart = z.strictObject({
  ...common,
  cart_id: str,
  revision: integer,
  restaurant_id: str.nullable(),
  constraints,
  checkout_eligible: bool,
  safety_review_url: z.url().optional(),
  blockers: z.array(str),
});
const status = z.enum([
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
]);
const order = z.strictObject({
  order: z.strictObject({
    ...common,
    order_id: str,
    restaurant_id: str,
    status,
    placed_at: time,
    status_updated_at: time,
    cancellable: bool,
    simulated: z.literal(true),
  }),
});
const details = z.strictObject({
  field: str.optional(),
  dish_id: str.optional(),
  current_restaurant_id: str.optional(),
  requested_restaurant_id: str.optional(),
  total: money.optional(),
  budget: budget.optional(),
  eta: eta.optional(),
  delivery: delivery.optional(),
  reason: str.optional(),
  order_total: money.optional(),
  expires_at: time.optional(),
  approval_url: z.url().optional(),
  safety_review_url: z.url().optional(),
  order_id: str.optional(),
  status: status.optional(),
});
const failure = z.strictObject({
  ok: z.literal(false),
  error: z.strictObject({
    code: str,
    message: str,
    details: details.optional(),
  }),
});
const schema = (s: z.ZodType, io: "input" | "output") => {
  const { $schema, ...json } = z.toJSONSchema(s, { io, target: "draft-7" });
  return { ...json, type: "object" as const };
};
function tool<T extends z.ZodObject, D extends z.ZodObject>(
  description: string,
  input: T,
  data: D,
  run: (p: Principal, args: z.output<T>) => Promise<unknown>,
) {
  const output = z.union([
    z.strictObject({ ok: z.literal(true), data }),
    failure,
  ]);
  return {
    description,
    output,
    inputSchema: schema(input, "input"),
    outputSchema: schema(output, "output"),
    async execute(p: Principal, args: unknown) {
      const parsed = input.safeParse(args);
      if (!parsed.success)
        return failure.parse({
          ok: false,
          error: {
            code: "INVALID_ARGUMENT",
            message: "Check tool arguments",
            details: {
              field: String(parsed.error.issues[0].path[0] ?? "arguments"),
            },
          },
        });
      try {
        return output.parse({ ok: true, data: await run(p, parsed.data) });
      } catch (e) {
        if (!(e instanceof Problem)) throw e;
        return failure.parse({
          ok: false,
          error: {
            code: e.code,
            message: e.message,
            ...(e.details && { details: e.details }),
          },
        });
      }
    },
  };
}
const orderId = z.strictObject({ order_id: label });
const maybeCart = z.strictObject({ cart: cart.nullable() });
export const tools = {
  search_restaurants: tool(
    "Find open restaurants and matching single-unit dishes. Copy request constraints to the first add.",
    search,
    z.strictObject({
      restaurants: z.array(
        restaurant.extend({ matching_dishes: z.array(dish) }),
      ),
      has_more: bool,
    }),
    searchRestaurants,
  ),
  get_menu: tool(
    "Show menu with safety and availability blockers.",
    menu,
    z.strictObject({ restaurant, dishes: z.array(dish) }),
    getMenu,
  ),
  add_to_cart: tool(
    "Add dish units. Use initial_constraints only on a new draft. Retry a keyed add within 24 hours.",
    add,
    z.strictObject({ cart }),
    async (p, i) => ({ cart: await addToCart(p, i) }),
  ),
  view_cart: tool(
    "Read current draft or null.",
    z.strictObject({}),
    maybeCart,
    async (p) => ({ cart: await viewCart(p) }),
  ),
  update_cart: tool(
    "Edit the observed cart. Ask before switching restaurants. Only revise limits on explicit request.",
    update,
    maybeCart,
    async (p, i) => ({ cart: await updateCart(p, i) }),
  ),
  preview_order: tool(
    "Review the exact cart and ask for confirmation. Expires in five minutes.",
    z.strictObject({ expected_cart: version.optional() }),
    z.strictObject({
      cart,
      confirmation_id: str,
      expires_at: time,
      requires_additional_approval: bool,
      destination: z.strictObject({ city: str, location_basis: basis }),
    }),
    (p, i) => previewOrder(p, i.expected_cart),
  ),
  place_order: tool(
    "Only after explicit confirmation of the preview. Above INR 2000 also requires independent signed approval.",
    z.strictObject({ confirmation_id: label }),
    order,
    async (p, i) => ({ order: await placeOrder(p, i.confirmation_id) }),
  ),
  track_order: tool(
    "Read accelerated simulation status.",
    orderId,
    order,
    async (p, i) => ({ order: await trackOrder(p, i.order_id) }),
  ),
  cancel_order: tool(
    "Cancel before simulated preparation starts.",
    orderId,
    order,
    async (p, i) => ({ order: await cancelOrder(p, i.order_id) }),
  ),
};
export type ToolName = keyof typeof tools;
export const definitions = Object.entries(tools).map(
  ([name, { description, inputSchema, outputSchema }]) => ({
    name,
    description,
    inputSchema,
    outputSchema,
  }),
);
