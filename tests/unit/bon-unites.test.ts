import { describe, expect, it } from "vitest";
import { matchDocument, toStock, type ExpectedLine } from "@/lib/finance/document-match";
import { D } from "@/lib/finance/decimal";
import { parseDeliveryNoteText, parseProductLine } from "@/lib/ocr/delivery-note-text";

// Jonas, 15/12/2026 : « il lit mal le bon, il différencie pas les unités de mesure » ; « 90 litres pour 3 fûts ».
const e = (
  name: string,
  unit: string,
  quantity: string,
  price: string,
  extra: Partial<ExpectedLine> = {},
): ExpectedLine => ({ lineId: name, itemId: name, name, unit, quantity, unitPriceHt: price, ...extra });
const q = (r: { q: D | null }) => r.q?.toString() ?? null;

describe("Bon de livraison : unités lues et converties", () => {
  it("lit l'unité collée ou non au nombre, et garde la contenance dans le libellé", () => {
    expect(parseProductLine("FUT BIERE BLONDE 30L 3 51,00 153,00")).toMatchObject({
      label: "FUT BIERE BLONDE 30L",
      quantity: "3",
      unit: null,
      unitPriceHt: "51",
      lineHt: "153",
    });
    expect(parseProductLine("Bière pression 90L 1,70 153,00")).toMatchObject({
      label: "Bière pression",
      quantity: "90",
      unit: "L",
    });
    expect(parseProductLine("Fût bière 3 fûts 153,00")).toMatchObject({
      label: "Fût bière",
      quantity: "3",
      unit: "fûts",
    });
    expect(parseProductLine("Farine T55 25KG 2 sacs")).toMatchObject({
      label: "Farine T55 25KG",
      quantity: "2",
      unit: "sacs",
    });
    expect(parseProductLine("Lait demi-écrémé 1L 12 0,95 11,40")).toMatchObject({
      label: "Lait demi-écrémé 1L",
      quantity: "12",
    });
    expect(parseProductLine("Beurre doux 500 g 4,10")).toMatchObject({
      label: "Beurre doux",
      quantity: "500",
      unit: "g",
    });
  });

  it("conversions : g → kg, cl → L, colis × conditionnement, contenance du libellé", () => {
    expect(q(toStock({ unit: "kg" }, new D(500), "g"))).toBe("0.5");
    expect(q(toStock({ unit: "L" }, new D(50), "cl"))).toBe("0.5");
    expect(q(toStock({ unit: "bouteille", packSize: "6" }, new D(1), "carton"))).toBe("6");
    expect(q(toStock({ unit: "kg" }, new D(1), "sac", "Farine T55 25KG"))).toBe("25");
    expect(q(toStock({ unit: "bouteille" }, new D(10), "pce"))).toBe("10");
    expect(toStock({ unit: "kg" }, new D(2), "L").q).toBeNull(); // poids ↔ volume : jamais deviné
  });

  it("fûts : 3 fûts de 30 L = 90 L en stock, et 90 L = 3 fûts pour un produit compté au fût", () => {
    const enLitres = { unit: "L", packSize: "30", quantity: "90" };
    expect(q(toStock(enLitres, new D(3), "fûts"))).toBe("90");
    expect(q(toStock(enLitres, new D(3), null, "FUT BIERE 30L"))).toBe("90"); // sans unité écrite : 3 ne colle qu'en fûts
    expect(q(toStock(enLitres, new D(90), "L"))).toBe("90");
    const auFut = { unit: "fût", content: { quantity: "30", unit: "L" }, quantity: "3" };
    expect(q(toStock(auFut, new D(90), "L"))).toBe("3");
    expect(q(toStock(auFut, new D(3), "fûts"))).toBe("3");
  });

  it("bon complet : plus de faux écart d'unité sur la bière et la farine", () => {
    const note = parseDeliveryNoteText(
      "BL N° 2024-118\nFUT BIERE BLONDE 30L 3 51,00 153,00\nFarine T55 25KG 2 sacs 18,00 36,00\nBeurre doux 500 g 4,10",
      ["Bière blonde fût 30L", "Farine T55", "Beurre doux"],
    );
    const m = matchDocument(
      [
        e("Bière blonde fût 30L", "L", "90", "1.70", { packSize: "30" }),
        e("Farine T55", "kg", "50", "0.72"),
        e("Beurre doux", "kg", "0.5", "8.20"),
      ],
      note.lines,
    );
    expect(m.lines.map((l) => [l.expected?.name, l.docQuantity?.toString() ?? null, l.gaps])).toEqual([
      ["Bière blonde fût 30L", "90", []],
      ["Farine T55", "50", []],
      ["Beurre doux", "0.5", []],
    ]);
    expect(m.status).toBe("ok");
  });
});
