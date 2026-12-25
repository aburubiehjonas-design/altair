import { expect, it } from "vitest";
import { unitCount } from "@/lib/format/quantite";
import { formatQuantity } from "@/lib/finance";

const plain = (s: string) => s.replace(/\s/g, " ");

it("quantité affichée : milliers séparés, vrai signe moins, unité accordée (tour 87)", () => {
  expect(plain(unitCount("1000000", "kg"))).toBe("1 000 000 kg");
  expect(plain(unitCount("1234.5", "bouteille"))).toBe("1 234,5 bouteilles");
  expect(unitCount("-2", "bouteille")).toBe("−2 bouteilles");
  expect(unitCount("-1", "bouteille")).toBe("−1 bouteille");
  expect(unitCount("0", "bouteille")).toBe("0 bouteille");
});
it("dans une case à remplir, la quantité reste celle qu'ALTAIR relit", () => {
  expect(formatQuantity("1234.5")).toBe("1234,5");
});
