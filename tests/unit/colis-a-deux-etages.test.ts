import { expect, it } from "vitest";
import { packCountFromName } from "@/lib/purchasing/pack-count";

it("C03-371 : « 2x12x25g » fait 24 pièces, « (x500) » se lit entre parenthèses", () => {
  expect(packCountFromName("Biscuit 2x12x25g")).toBe(24);
  expect(packCountFromName("Paille 21cm (x500)")).toBe(500);
  expect(packCountFromName("Coca 6x33cl")).toBe(6);
  expect(packCountFromName("Serviettes 40x40 2 plis x100")).toBe(100);
  expect(packCountFromName("Gobelet inox (18/10)")).toBeNull();
  expect(packCountFromName("Boîte 20x30x10 cm")).toBeNull();
});
