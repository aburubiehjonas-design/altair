import { expect, it } from "vitest";
import { extractPriceRows } from "@/lib/imports/price-list";

const priceColumn = (...heads: string[]) =>
  extractPriceRows([
    ["Produit", ...heads],
    ["Tomate", ...heads.map((_, i) => `${i + 1},50`)],
  ]).columns.price;

it("C03-376 : entre deux colonnes de prix, le prix unitaire et le plus récent", () => {
  const cases: [string[], string][] = [
    [["Prix total HT", "Prix unitaire HT"], "Prix unitaire HT"],
    [["Prix N-1", "Prix N"], "Prix N"],
    [["Prix novembre", "Prix décembre"], "Prix décembre"],
    [["Prix décembre", "Prix novembre"], "Prix décembre"],
    [["Prix décembre", "Prix janvier"], "Prix janvier"],
    [["Prix 01/11/2026", "Prix 01/12/2026"], "Prix 01/12/2026"],
    [["Prix 15/12/2026", "Prix 01/12/2026"], "Prix 15/12/2026"],
    [["Prix déc. 2026", "Prix janv. 2027"], "Prix janv. 2027"],
    [["Tarif 2027", "Tarif 2026"], "Tarif 2027"],
    [["PU", "Prix colis"], "PU"],
    [["Prix client", "Prix maison"], "Prix client"],
    [["Prix 1-4 colis", "Prix 5-10 colis"], "Prix 1-4 colis"],
    [["Prix colis", "Prix 1/2 colis"], "Prix colis"],
    [["Prix 01/11", "Prix 01/12"], "Prix 01/12"],
    [["Prix total HT"], "Prix total HT"],
  ];
  for (const [heads, best] of cases) expect(priceColumn(...heads), heads.join(" | ")).toBe(best);
});
