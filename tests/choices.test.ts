import { expect, test } from "vitest";
import { choiceDetails } from "../web/src/Chat.js";

const first = {
  spice_level: 4,
  basket_total: 272,
  minutes: 30,
  reasons: ["Basket ₹272", "Spice 4", "Within your basket budget"],
};
const second = { ...first, spice_level: 3, reasons: ["Basket ₹272"] };
const third = {
  ...second,
  basket_total: 184,
  minutes: 49,
  reasons: ["Basket ₹184"],
};

test("DR8 equal baskets show the actual spice even with price-only reasons", () => {
  const rows = [first, second];
  expect(choiceDetails(first, rows)).toBe(
    "Spice 4/5 · Within your basket budget",
  );
  expect(choiceDetails(second, rows)).toBe("Spice 3/5");
});
test("DR8 compare only the shown baskets, including ties and zero spice, without reordering", () => {
  const mild = { ...third, spice_level: 0 };
  const rows = [second, mild, first];
  expect(choiceDetails(mild, rows)).toBe("Spice 0/5 · Lowest total shown");
  expect(choiceDetails(first, rows)).toContain("Fastest shown");
  expect(choiceDetails(second, rows)).toContain("Fastest shown");
  expect(rows).toEqual([second, mild, first]);
  expect(choiceDetails(mild, [mild])).toBe("Spice 0/5");
});
