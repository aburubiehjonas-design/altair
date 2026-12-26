import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { filterStock, isFiltered, stockFilter } from "@/lib/purchasing/stock-filter";
import { xlsxDoc } from "@/lib/reports/xlsx";
import { matchInventoryRows } from "@/lib/services/purchasing/inventory-import";

describe("Fichiers exportés (C03-303)", () => {
  it("Excel : un prix à quatre décimales s'affiche en entier, un prix au centime reste à deux", async () => {
    const z = unzipSync(
      await xlsxDoc(
        "Mercuriale",
        ["Produit", "Prix HT"],
        [
          ["Œuf", "0,2436"],
          ["Beurre", "9,1"],
          ["Sel", "0,2400"],
        ],
        {
          moneyColumns: ["Prix HT"],
        },
      ),
    );
    const sheet = strFromU8(z["xl/worksheets/sheet1.xml"]!);
    expect(sheet).toContain('<c r="B2" s="8"><v>0.2436</v></c>');
    expect(sheet).toContain('<c r="B3" s="2"><v>9.1</v></c>');
    expect(sheet).toContain('<c r="B4" s="2"><v>0.2400</v></c>');
    const styles = strFromU8(z["xl/styles.xml"]!);
    expect(styles).toContain('<numFmt numFmtId="167" formatCode="#,##0.00##\\ &quot;€&quot;"/>');
    // Le style 8 existe : neuf formats, le dernier est celui du prix précis.
    const xfs = /<cellXfs count="9">(.*?)<\/cellXfs>/.exec(styles)![1]!.match(/<xf /g)!;
    expect(xfs).toHaveLength(9);
    expect(styles).toMatch(/<xf numFmtId="167"[^>]*\/><\/cellXfs>/);
  });

  const row = (
    name: string,
    o: { status?: "ok" | "rupture"; last?: string | null; family?: string; zone?: string },
  ) => ({
    status: o.status ?? ("ok" as const),
    lastMovement: o.last ?? null,
    item: { name, supplierRef: null, barcode: null, family: o.family ?? null, storageZone: o.zone ?? null },
  });
  const all = [
    row("Beurre doux", { status: "rupture", last: "2026-12-20", family: "Crèmerie", zone: "Chambre froide" }),
    row("Crème liquide", { last: "2026-12-20", family: "Crèmerie" }),
    row("Vin rouge", { last: "2026-01-02", family: "Cave" }),
  ];
  const names = (query: string) =>
    filterStock(
      all,
      stockFilter((k) => new URLSearchParams(query).get(k)),
      "2026-12-26",
    ).rows.map((r) => r.item.name);

  it("le stock exporté suit les filtres de la page", () => {
    expect(names("")).toHaveLength(3);
    expect(names("vue=alertes")).toEqual(["Beurre doux"]);
    expect(names("vue=sans-mouvement")).toEqual(["Vin rouge"]);
    expect(names("famille=Crèmerie")).toEqual(["Beurre doux", "Crème liquide"]);
    expect(names("zone=Chambre froide&q=beurre")).toEqual(["Beurre doux"]);
    expect(names("q=beure")).toEqual(["Beurre doux"]);
    expect(isFiltered(stockFilter(() => null))).toBe(false);
    expect(isFiltered(stockFilter((k) => (k === "vue" ? "alertes" : null)))).toBe(true);
  });

  it("inventaire importé : une case vide n'est pas une erreur, « abc » en est une", () => {
    const status = (rawQuantity: string) =>
      matchInventoryRows(
        [{ line: 2, ref: null, name: "Sel", rawQuantity, quantity: null, unit: "kg", category: null, price: null }],
        [{ id: "1", name: "Sel", unit: "kg", packSize: null, supplierRef: null, barcode: null }],
      )[0]!.status;
    for (const empty of ["", "-", "—", "Donnée manquante", "non compté"]) expect(status(empty)).toBe("non_compte");
    for (const wrong of ["abc", "?", "12 ou 13", "1//2"]) expect(status(wrong)).toBe("quantite_illisible");
  });
});
