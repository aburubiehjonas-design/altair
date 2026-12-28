import { describe, expect, it } from "vitest";
import { packName } from "@/lib/purchasing/count-units";
import { lossUnits } from "@/lib/purchasing/loss-units";
import { buildMercurialeExport, type ExportOfferRow } from "@/lib/purchasing/mercuriale-export";
import { orderPack } from "@/lib/purchasing/pack-count";

describe("C03-372 : « Pack de 6 » ne devient jamais « Pack de 6 de 6 bouteilles »", () => {
  it("nom du colis sans son nombre", () => {
    expect(["Pack de 6", "pack x12", "Carton de 24", "Caisse", "Fût de 30 L", " ", null].map(packName)).toEqual([
      "Pack",
      "pack",
      "Carton",
      "Caisse",
      "Fût de 30 L",
      null,
      null,
    ]);
  });
  it("commande et pertes", () => {
    const eau = { name: "Eau", unit: "bouteille", packSize: "6.0000", packLabel: "Pack de 6" };
    expect(orderPack(eau)).toEqual({ size: "6.0000", label: "Pack" });
    expect(orderPack(eau, { packSize: "12", packLabel: "Carton de 12" }).label).toBe("Carton");
    expect(lossUnits(eau).at(-1)?.label).toBe("pack de 6");
  });
});

it("C03-373 : un prix à confirmer n'est pas exporté à 0 €", () => {
  const row = (id: string, priceHt: string): ExportOfferRow => ({
    offer: {
      id,
      itemId: id,
      supplierId: "s",
      supplierRef: null,
      label: null,
      priceHt,
      contentQuantity: "1",
      contentUnit: "kg",
      priceDate: null,
      hiddenAt: null,
    },
    supplierName: "Maraîcher",
    itemName: `Produit ${id}`,
    family: null,
    base: { unit: "kg", label: "par kg" },
    normalized: null,
  });
  for (const detail of ["references", "produits"] as const) {
    const t = buildMercurialeExport(
      [row("a", "0.0000"), row("b", "2.5000")],
      { scope: "tout", detail },
      { today: "2026-12-27", establishment: "Test" },
    )!;
    const col = t.head.indexOf("Prix HT");
    expect(t.rows.map((r) => r[col])).toEqual(["Donnée manquante", "2,5"]);
  }
});
