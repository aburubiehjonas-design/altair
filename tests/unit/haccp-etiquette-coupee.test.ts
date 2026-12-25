import { PDFPage } from "pdf-lib";
import { describe, expect, it, vi } from "vitest";
import { ALLERGENS, allergenLabel } from "@/lib/recipes/allergens";
import { renderKitchenLabelsPdf, type LabelPrint } from "@/lib/haccp/label-pdf";

/** Appli HACCP, tour 52 : l'étiquette imprimée ne coupe ni le lot fournisseur ni la conservation, et rien ne sort du papier. */
const LOT = "LOT-2026-ABCDEF-0123456789-PARIS-ENTREPOT-NORD-QUAI-12-A";
const CONSERVATION = "Conserver entre 0 et 3 °C au bas de la chambre froide positive, consommer après cuisson à cœur";
const base: LabelPrint = {
  kind: "decongelation",
  productLabel: "Sauce tomate basilic",
  lotNumber: "L261225-02",
  supplierLot: LOT,
  producedAt: "25/12/2026 14:05",
  dlc: "2026-12-28",
  service: "midi",
  quantity: null,
  allergens: [],
  allergenTraces: [],
  ingredients: [],
  storageNote: CONSERVATION,
  establishment: "Brasserie",
  printedBy: "Max F.",
  copies: 1,
  qrUrl: null,
};

/** Textes posés, dans l'ordre, et ceux qui dépassent le bord droit ou le bas de la page. */
async function poser(format: string, label: Partial<LabelPrint>) {
  const poses: string[] = [];
  const dehors: string[] = [];
  const dessiner = PDFPage.prototype.drawText;
  const espion = vi.spyOn(PDFPage.prototype, "drawText").mockImplementation(function (this: PDFPage, t, o) {
    poses.push(t);
    if (o!.x! + o!.font!.widthOfTextAtSize(t, o!.size!) > this.getWidth() - 5 || o!.y! < 2) dehors.push(t);
    return dessiner.call(this, t, o);
  });
  await renderKitchenLabelsPdf([{ ...base, ...label }], format);
  espion.mockRestore();
  return { texte: poses.join("").replace(/\s/g, ""), dehors };
}
const colle = (t: string) => t.replace(/\s/g, "");

describe("étiquette imprimée", () => {
  it.each(["62x100", "102x152"])("%s : lot fournisseur et conservation en entier", async (format) => {
    const { texte, dehors } = await poser(format, {});
    expect(texte).toContain(LOT);
    expect(texte).toContain(colle(CONSERVATION));
    expect(texte).not.toContain("...");
    expect(dehors).toEqual([]);
  });

  it.each(["62x29", "62x100", "102x152"])("%s : un nom très long reste sur le papier", async (format) => {
    for (const productLabel of ["Chambre_froide_positive_".repeat(6), "Épaule d'agneau confite sept heures ".repeat(4)])
      expect((await poser(format, { productLabel })).dehors).toEqual([]);
  });

  it.each(["62x100", "102x152"])(
    "%s : les 14 allergènes tiennent encore avec un lot et une consigne longs",
    async (f) => {
      const codes = ALLERGENS.map((a) => a.code);
      const { texte, dehors } = await poser(f, {
        kind: "production",
        allergens: codes,
        ingredients: Array.from({ length: 25 }, (_, i) => ({ name: `Ingrédient numéro ${i}`, allergens: [] })),
        quantity: "3 bacs de 2,5 kg",
        productLabel: "Épaule d'agneau confite sept heures au romarin et son jus",
      });
      for (const c of codes) expect(texte.toLowerCase()).toContain(colle(allergenLabel(c)).toLowerCase());
      expect(dehors).toEqual([]);
    },
  );
});
