import { describe, expect, it } from "vitest";
import { parseDeliveryNoteText, parseProductLine } from "@/lib/ocr/delivery-note-text";
import { labelSimilarity } from "@/lib/finance";

// Texte réellement produit par Tesseract 5 (fra+eng, --psm 6) sur une photo de bon de livraison inclinée et bruitée.
const OCR_PHOTO = `Crèmerie Martin
12 rue des Halles 75001 Paris - SIRET 123 456 789 00012
BON DE LIVRAISON N° BL-2026-0457
Date : 28/11/2026 Client : Le Soleil d'Or
Réf.         Désignation                          Qté      Unité     PU HT        Montant HT
BEUS2          Beurre doux AOP 82%                           5            kg            8,40               42,00
LAIOOL          Lait entier UHT                                      24           L              1,10                26,40
OEU30         Oeufs plein air                                 90          pce         0,25              22,50
CRE35           Crème fraiche 35%                                3             L              4,80                14,40
Total HT 105,30
TVA5,5% 5,79
Total TTC 111,09`;

describe("Lecture par règles du texte d'un bon de livraison", () => {
  it("en-tête et lignes d'un BL photographié : référence, libellé (avec « 82% »), quantité, unité, prix et montant cohérents", () => {
    const r = parseDeliveryNoteText(OCR_PHOTO, ["Beurre doux", "Lait entier", "Œufs", "Crème fraîche 35 %"]);
    expect([r.number, r.date, r.supplierName]).toEqual(["BL-2026-0457", "2026-11-28", "Crèmerie Martin"]);
    expect(r.lines.map((l) => [l.reference, l.label, l.quantity, l.unit, l.unitPriceHt, l.lineHt])).toEqual([
      ["BEUS2", "Beurre doux AOP 82%", "5", "kg", "8.4", "42"],
      ["LAIOOL", "Lait entier UHT", "24", "L", "1.1", "26.4"],
      ["OEU30", "Oeufs plein air", "90", "pce", "0.25", "22.5"],
      ["CRE35", "Crème fraiche 35%", "3", "L", "4.8", "14.4"],
    ]);
  });

  it("totaux, TVA, en-têtes et mentions légales écartés", () => {
    for (const l of [
      "Total HT 105,30",
      "TVA5,5% 5,79",
      "Total TTC 111,09",
      "Réf. Désignation Qté Unité PU HT Montant HT",
      "SIRET 123 456 789 00012",
      "Frais de port 15,00",
    ])
      expect(parseProductLine(l)).toBeNull();
  });

  it("colonnes dans un autre ordre, milliers, montant seul, quantité seule", () => {
    expect(parseProductLine("Huile tournesol 20 L x 2,15 = 43,00")).toMatchObject({
      quantity: "20",
      unit: "L",
      unitPriceHt: "2.15",
      lineHt: "43",
    });
    expect(parseProductLine("Farine T55 1 000 kg 1,05 1 050,00")).toMatchObject({
      label: "Farine T55",
      quantity: "1000",
      unit: "kg",
      unitPriceHt: "1.05",
      lineHt: "1050",
    });
    expect(parseProductLine("Saumon frais 3,5 kg 87,15")).toMatchObject({
      quantity: "3.5",
      unit: "kg",
      unitPriceHt: null,
      lineHt: "87.15",
    });
    expect(parseProductLine("Persil plat 2 bottes")).toMatchObject({
      quantity: "2",
      unit: "bottes",
      unitPriceHt: null,
      lineHt: null,
    });
  });

  it("produits attendus : le bruit sans prix cohérent n'est pas pris pour un produit en plus", () => {
    const r = parseDeliveryNoteText("Livré par Jean 2 palettes\nBeurre doux 5 kg\nTomates grappe 10 kg 2,90 29,00", [
      "Beurre doux",
    ]);
    expect(r.lines.map((l) => l.label)).toEqual(["Beurre doux", "Tomates grappe"]);
  });

  it("ligature Œ : « Œufs » reconnu dans « Oeufs plein air »", () => {
    expect(labelSimilarity("Œufs", "Oeufs plein air")).toBeGreaterThan(0.6);
  });
});
