import { describe, expect, it } from "vitest";
import {
  linkKey,
  looksLikeProduct,
  matchInvoiceLine,
  priceInStockUnit,
  type ItemForMatch,
} from "@/lib/stock/invoice-line-pricing";

const item = (id: string, name: string, unit: string, over: Partial<ItemForMatch> = {}): ItemForMatch => ({
  id,
  name,
  unit,
  packSize: null,
  aliases: [],
  references: [],
  ...over,
});
const ITEMS = [
  item("ent", "Entrecôte de bœuf", "kg"),
  item("pdt", "Pommes de terre", "kg", { packSize: "10" }),
  item("poi", "Poivre noir moulu", "g", { references: ["POI-500"] }),
  item("cre", "Crème liquide 35%", "L"),
  item("cri", "Crème fraîche épaisse", "L"),
];

describe("Prix tirés des lignes de factures", () => {
  it("relie par référence, par libellé très ressemblant, ou laisse à confirmer", () => {
    expect(matchInvoiceLine({ label: "ENTRECOTE BOEUF", quantity: "4" }, "Boucherie", ITEMS, new Map())).toMatchObject({
      kind: "lie",
      itemId: "ent",
      method: "libelle",
    });
    expect(
      matchInvoiceLine({ label: "Poivre 500 g", reference: "poi-500", quantity: "1" }, "Épices", ITEMS, new Map()),
    ).toMatchObject({ kind: "lie", itemId: "poi", method: "reference" });
    const crème = matchInvoiceLine({ label: "Crème 35%", quantity: "1" }, "Laiterie", ITEMS, new Map());
    expect(crème.kind).toBe("a_confirmer");
    expect(crème.kind === "a_confirmer" && crème.suggestions[0]?.itemId).toBe("cre");
  });

  it("correspondance confirmée prioritaire (article ou ignoré) ; frais et remises jamais reliés", () => {
    const links = new Map<string, string | null>([
      [linkKey("Laiterie", "Crème 35%"), "cre"],
      [linkKey("Laiterie", "Palette bois"), null],
    ]);
    expect(matchInvoiceLine({ label: "CREME 35 %", quantity: "1" }, "LAITERIE", ITEMS, links)).toMatchObject({
      kind: "lie",
      itemId: "cre",
      method: "confirme",
    });
    expect(matchInvoiceLine({ label: "Palette bois", quantity: "1" }, "Laiterie", ITEMS, links)).toEqual({
      kind: "ignore",
    });
    expect([
      looksLikeProduct("Frais de port"),
      looksLikeProduct("Remise fidélité"),
      looksLikeProduct("Consigne fût"),
      looksLikeProduct("Entrecôte"),
    ]).toEqual([false, false, false, true]);
    expect(matchInvoiceLine({ label: "Frais de livraison", quantity: "1" }, "Boucherie", ITEMS, new Map())).toEqual({
      kind: "ignore",
    });
  });

  it("prix par unité de stock : kg, grammes, colis, sans unité ; montant prioritaire sur le prix unitaire", () => {
    expect(
      priceInStockUnit({ label: "x", quantity: "4,2", unit: "kg", unitPriceHt: "5", lineHt: "21" }, ITEMS[0]!),
    ).toEqual({ quantity: "4.2", unitPriceHt: "5" });
    expect(
      priceInStockUnit({ label: "x", quantity: "2500", unit: "g", unitPriceHt: "0,0048", lineHt: "12,00" }, ITEMS[0]!),
    ).toEqual({ quantity: "2.5", unitPriceHt: "4.8" });
    expect(
      priceInStockUnit({ label: "x", quantity: "2", unit: "colis", unitPriceHt: "9,50", lineHt: "19,00" }, ITEMS[1]!),
    ).toEqual({ quantity: "20", unitPriceHt: "0.95" });
    expect(
      priceInStockUnit({ label: "x", quantity: "3", unit: null, unitPriceHt: "1,10", lineHt: null }, ITEMS[1]!),
    ).toEqual({ quantity: "3", unitPriceHt: "1.1" });
    expect(
      priceInStockUnit({ label: "x", quantity: "1", unit: "kg", unitPriceHt: "38", lineHt: "38" }, ITEMS[2]!),
    ).toEqual({ quantity: "1000", unitPriceHt: "0.038" });
    expect(priceInStockUnit({ label: "x", quantity: null, unit: "kg", unitPriceHt: "5,20" }, ITEMS[0]!)).toEqual({
      quantity: "1",
      unitPriceHt: "5.2",
    });
    expect(
      priceInStockUnit({ label: "x", quantity: "2", unit: "colis", unitPriceHt: "9", lineHt: "18" }, ITEMS[0]!)
        .quantity,
    ).toBeNull();
    expect(priceInStockUnit({ label: "x", quantity: "2", unit: "kg" }, ITEMS[0]!)).toMatchObject({
      quantity: null,
      why: "montant illisible",
    });
  });
});
