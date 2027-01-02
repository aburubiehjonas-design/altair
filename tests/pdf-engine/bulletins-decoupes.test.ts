/** Bulletins en un seul PDF : ce qui est écrit dans des champs reste sur la page une fois découpée (C02-294). Fichiers fabriqués. */
import { PDFDocument, PDFName, StandardFonts } from "pdf-lib";
import { extractText, getDocumentProxy } from "../aides/texte-pdf";
import { expect, it } from "vitest";
import { copyablePdf } from "@/lib/pdf-engine/copyable";

/** Deux pages ; le net à payer et le cachet de l'employeur sont des champs. */
async function payslips(over: { fields?: boolean; look?: boolean } = {}) {
  const d = await PDFDocument.create(),
    font = await d.embedFont(StandardFonts.Helvetica);
  for (const name of ["ANA", "BOB"]) {
    const page = d.addPage([595, 842]);
    page.drawText(`BULLETIN DE PAIE ${name}`, { x: 50, y: 780, font });
    if (over.fields === false) continue;
    const field = d.getForm().createTextField(`cachet-${name}`);
    field.setText(`CACHET EMPLOYEUR ${name}`);
    field.addToPage(page, { x: 50, y: 700, width: 300, height: 24, font });
    if (over.look === false) for (const w of field.acroField.getWidgets()) w.dict.delete(PDFName.of("AP"));
  }
  return d.save({ updateFieldAppearances: false });
}
const pageOf = async (bytes: Uint8Array, i: number) => {
  const out = await PDFDocument.create();
  const [p] = await out.copyPages(await PDFDocument.load(bytes), [i]);
  out.addPage(p!);
  const { text } = await extractText(await getDocumentProxy(await out.save()), { mergePages: true });
  return { text, fields: p!.node.Annots()?.size() ?? 0 };
};

it("champ rempli : dessiné dans la page, il suit chaque bulletin, sans celui du voisin", async () => {
  const src = await payslips();
  // Sans préparation : le champ suit la page sans son formulaire, et Chrome ne le dessine plus.
  expect(await pageOf(src, 0)).toMatchObject({ fields: 1, text: expect.not.stringContaining("CACHET") });
  const ready = (await copyablePdf(src))!;
  const [ana, bob] = [await pageOf(ready, 0), await pageOf(ready, 1)];
  expect(ana.text).toMatch(/BULLETIN DE PAIE ANA[^]*CACHET EMPLOYEUR ANA/);
  expect(ana.text).not.toContain("BOB");
  expect(bob.text).toMatch(/CACHET EMPLOYEUR BOB/);
  expect([ana.fields, bob.fields]).toEqual([0, 0]);
});

it("PDF sans champ : le même fichier, octet pour octet", async () => {
  const src = await payslips({ fields: false });
  expect(await copyablePdf(src)).toBe(src);
});

it("réponse sans aspect enregistré : refusée, jamais perdue en silence", async () => {
  expect(await copyablePdf(await payslips({ look: false }))).toBeNull();
});

it("signature électronique invisible, ou case de signature vide : le fichier passe tel quel", async () => {
  for (const box of [
    [0, 0, 0, 0],
    [50, 100, 200, 150],
  ]) {
    const d = await PDFDocument.create(),
      page = d.addPage([595, 842]),
      c = d.context;
    const V = c.register(c.obj({ Type: "Sig", Filter: "Adobe.PPKLite" }));
    const field = c.register(c.obj({ Type: "Annot", Subtype: "Widget", FT: "Sig", Rect: box, F: 4, V }));
    page.node.set(PDFName.of("Annots"), c.obj([field]));
    d.catalog.set(PDFName.of("AcroForm"), c.obj({ Fields: [field], SigFlags: 3 }));
    const src = await d.save();
    expect(await copyablePdf(src)).toBe(src);
  }
});
