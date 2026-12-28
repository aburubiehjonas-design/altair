import { expect, it } from "vitest";
import { extractInventoryRows } from "@/lib/imports/inventory-file";
import { extractPriceRows } from "@/lib/imports/price-list";

const column = (...heads: string[]) =>
  extractInventoryRows([
    ["Produit", ...heads, "Unité"],
    ["Farine", ...heads.map((_, i) => String(i + 1)), "kg"],
  ]);

it("C03-377 : une colonne de comptage datée est lue, la plus récente s'il y en a plusieurs", () => {
  const cases: [string[], string][] = [
    [["Stock au 31/12/2026"], "Stock au 31/12/2026"],
    [["Inventaire décembre 2026"], "Inventaire décembre 2026"],
    [["Qté 31/12"], "Qté 31/12"],
    [["Inventaire du 31 décembre"], "Inventaire du 31 décembre"],
    [["Stock 30/11/2026", "Stock 31/12/2026"], "Stock 31/12/2026"],
    [["Stock 30/11/26", "Stock 31/12/26"], "Stock 31/12/26"],
    [["Quantité 2027", "Quantité 2026"], "Quantité 2027"],
    [["Stock 31/12/2026", "Compté"], "Compté"],
    [["Stock mini", "Stock"], "Stock"],
  ];
  for (const [heads, best] of cases) {
    const f = column(...heads);
    expect(f.columns.quantity, heads.join(" | ")).toBe(best);
    expect(f.rows[0]).toMatchObject({ quantity: String(heads.indexOf(best) + 1), unit: "kg" });
  }
  expect(() => column("Qté par colis")).toThrow();
  expect(() => column("Stock mini")).toThrow();
  expect(
    extractPriceRows([
      ["Produit", "Prix 01/11/26", "Prix 01/12/26"],
      ["Tomate", "1,50", "2,50"],
    ]).columns.price,
  ).toBe("Prix 01/12/26");
});
