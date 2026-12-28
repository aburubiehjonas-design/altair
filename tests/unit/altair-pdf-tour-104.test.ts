import { PDFBool, PDFDocument, PDFName } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { parMorceaux } from "@/lib/files/par-morceaux";
import { fitText } from "@/lib/pdf-engine/form-text";
import { fillFields } from "@/lib/pdf-engine/form-fields";

/** Un champ de 60 × 14, texte réglé à 11, dans un formulaire que les lecteurs redessinent ou non. */
async function form(redrawn: boolean) {
  const doc = await PDFDocument.create();
  const field = doc.getForm().createTextField("nom");
  field.addToPage(doc.addPage([300, 200]), { x: 20, y: 100, width: 60, height: 14 });
  field.setFontSize(11);
  if (redrawn) doc.getForm().acroForm.dict.set(PDFName.of("NeedAppearances"), PDFBool.True);
  const size = () => Number(/([\d.]+) Tf/.exec(field.acroField.getDefaultAppearance() ?? "")?.[1]);
  return { doc, size };
}

// Chantier 20, tour 104 : Chrome et Acrobat redessinent ces champs à la taille du formulaire ; la réponse s'y voyait coupée.
describe("réponse plus longue que son cadre", () => {
  it("formulaire redessiné par les lecteurs : la taille qui tient reste écrite", async () => {
    const { doc, size } = await form(true);
    await fillFields(doc, [{ n: "nom", v: "Élodie Martin-Dupont" }]);
    expect(size()).toBeLessThan(8);
    // Rouvert plus tard avec une réponse courte : la taille de l'auteur revient.
    const again = await PDFDocument.load(await doc.save({ updateFieldAppearances: false }));
    await fillFields(again, [{ n: "nom", v: "Élo" }]);
    const da = again.getForm().getTextField("nom").acroField.getDefaultAppearance();
    expect(Number(/([\d.]+) Tf/.exec(da ?? "")?.[1])).toBe(11);
  });
  it("réponse courte, ou formulaire ordinaire : le réglage de l'auteur est gardé", async () => {
    const short = await form(true);
    await fillFields(short.doc, [{ n: "nom", v: "Élo" }]);
    expect(short.size()).toBe(11);
    const plain = await form(false);
    await fillFields(plain.doc, [{ n: "nom", v: "Élodie Martin-Dupont" }]);
    expect(plain.size()).toBe(11);
  });
  it("cadre plus bas que ses lettres : la taille baisse ; un cadre juste assez haut ne change rien", async () => {
    const pen = { widthOf: (t: string) => t.length * 0.5, line: 1.2 };
    const size = async (height: number) =>
      (await parMorceaux(fitText("Élodie", false, [{ width: 200, height }], 11, pen))).size;
    expect(await size(5.7)).toBe(7);
    expect(await size(8.5)).toBe(11);
    expect(await size(1.9)).toBe(4);
  });
});
