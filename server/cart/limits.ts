import { normalize, type Limits } from "../catalogue/service.js";

export class IncompatibleLimits extends Error {
  constructor(readonly field: "delivery" | "allergens") {
    super("Clarify " + field + " before editing this cart");
  }
}
const diets = ["nonveg", "eggetarian", "veg", "jain"] as const;
type Upper = { operator: "lt" | "lte" };
function stricter<T extends Upper>(a: T, b: T, value: (t: T) => number): T {
  const delta = value(a) - value(b);
  return delta < 0 || (delta === 0 && a.operator === "lt") ? a : b;
}

// Omission preserves active constraints. Only an explicit field revision may relax them.
export function tighten(active: Limits, incoming: Limits): Limits {
  const result = { ...active };
  const { budget, delivery, diet, exclude_allergens } = incoming;
  if (budget)
    result.budget = active.budget
      ? stricter(active.budget, budget, (b) => b.amount)
      : budget;
  if (delivery) {
    const prev = active.delivery;
    if (prev && prev.kind !== delivery.kind)
      throw new IncompatibleLimits("delivery");
    result.delivery = prev
      ? stricter(prev, delivery, (d) =>
          d.kind === "arrive_by" ? Date.parse(d.at) : d.minutes,
        )
      : delivery;
  }
  if (
    diet &&
    (!active.diet || diets.indexOf(active.diet) < diets.indexOf(diet))
  )
    result.diet = diet;
  if (exclude_allergens) {
    result.exclude_allergens = [
      ...new Set(
        [...(active.exclude_allergens ?? []), ...exclude_allergens].map(
          normalize,
        ),
      ),
    ];
    if (result.exclude_allergens.length > 50)
      throw new IncompatibleLimits("allergens");
  }
  return result;
}
