/** Tour 77 : endroits « non lus » d'une page où il n'y a que du vrai texte. */
import { describe, expect, it } from "vitest";
import { emptyAt, honestText } from "@/lib/pdf-engine/ocr-native";

const TEXT = "Facture du fournisseur, livraison de farine pour la semaine, paiement sous trente jours";
const seen = (s: string) => new Set(s.toLowerCase().split(/[ ,]+/));

describe("texte du fichier comparé à ce que l'OCR voit", () => {
  it("fidèle, trompeur, ou trop court pour en juger", () => {
    expect(honestText(TEXT, seen(TEXT))).toBe(true);
    expect(honestText(TEXT, seen("Gbduvsf ev gpvsojttfvs"))).toBe(false);
    expect(honestText("Facture du mois", seen("Facture du mois"))).toBe(false);
    expect(honestText("", new Set())).toBe(false);
  });
});

describe("cadre vide une fois le texte retiré", () => {
  const [width, height] = [40, 20];
  const all = { x0: 0, y0: 0, x1: 1, y1: 1 };
  const page = (ink: (x: number, y: number) => number) => ({
    width,
    height,
    data: Uint8Array.from({ length: width * height }, (_, i) => ink(i % width, Math.floor(i / width))),
  });
  it("papier, filets de tableau et changement de fond : vide", () => {
    expect(
      emptyAt(
        page(() => 255),
        all,
      ),
    ).toBe(true);
    expect(
      emptyAt(
        page((x, y) => (x === 5 || y === 9 ? 0 : 255)),
        all,
      ),
    ).toBe(true);
    expect(
      emptyAt(
        page((_, y) => (y < 8 ? 200 : 255)),
        all,
      ),
    ).toBe(true);
  });
  it("écriture tracée ou image : pas vide, même très pâle", () => {
    const strokes = page((x, y) => (y > 5 && y < 14 && x % 4 === 0 ? 235 : 255));
    expect(emptyAt(strokes, all)).toBe(false);
    expect(emptyAt(strokes, { x0: 0, y0: 0, x1: 1, y1: 0.2 })).toBe(true);
    expect(emptyAt(strokes, { x0: 2, y0: 2, x1: 3, y1: 3 })).toBe(true);
  });
});
