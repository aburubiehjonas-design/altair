/** Tour 66 : remplir de nouveau un formulaire déjà rempli, sans toucher aux autres champs. Moteurs réels, documents fictifs. */
import { PDFDict, PDFDocument, PDFName } from "pdf-lib";
import { expect, it } from "vitest";
import { renderPage } from "@/lib/pdf-engine/preview";
import { runPdfTool } from "@/lib/pdf-engine/run";
import { readResult } from "@/lib/pdf-engine/results";

const owner = { organizationId: "org-66", userId: "u-66" };

it("réponses remplacées : le document sort, et les champs voisins gardent leur aspect", async () => {
  const d = await PDFDocument.create();
  const page = d.addPage([400, 400]);
  page.drawText("Fiche de renseignements du personnel", { x: 40, y: 360, size: 12 });
  const form = d.getForm();
  const old = { nom: "Martin Exemple Dupont", rue: "12 rue des Lilas Fleuris", ville: "Villeneuve la Belle" };
  Object.entries(old).forEach(([n, v], i) => {
    const t = form.createTextField(n);
    t.setText(v);
    t.addToPage(page, { x: 40, y: 300 - i * 40, width: 240, height: 24 });
  });
  // Case décochée sans aspect « Off » : très courant, elle était redessinée à chaque remplissage.
  const box = form.createCheckBox("accord");
  box.addToPage(page, { x: 40, y: 100, width: 16, height: 16 });
  const normal = (c: PDFDocument) =>
    c.getForm().getCheckBox("accord").acroField.getWidgets()[0]!.getAppearances()!.normal as PDFDict;
  normal(d).delete(PDFName.of("Off"));
  const modifs = Object.keys(old).map((n) => ({ t: "champ", p: 1, n, v: "Zoé" }));
  const bytes = await d.save({ updateFieldAppearances: false });
  const r = await runPdfTool(owner, "modifier", [{ name: "a.pdf", bytes }], { modifs: JSON.stringify(modifs) });
  expect(r.rejected).toEqual([]);
  expect(r.files[0]!.checks.find((c) => c.label === "Texte conservé")?.status).toBe("ok");
  const out = await PDFDocument.load((await readResult(owner, r.token!, 0))!.data);
  expect(out.getForm().getTextField("rue").getText()).toBe("Zoé");
  expect(normal(out).has(PDFName.of("Off"))).toBe(false);
});

it("champs rangés en boucle : la page s'ouvre quand même dans « Modifier »", async () => {
  const d = await PDFDocument.create();
  d.addPage([300, 300]).drawText("Document à corriger", { x: 40, y: 200, size: 12 });
  const a = d.context.obj({ T: "a" }) as PDFDict;
  const ref = d.context.register(a);
  a.set(PDFName.of("Kids"), d.context.obj([ref]));
  d.catalog.set(PDFName.of("AcroForm"), d.context.obj({ Fields: [ref] }));
  const r = await renderPage({ name: "a.pdf", bytes: await d.save() }, 1);
  expect(r.fields).toEqual([]);
  expect(r.lines[0]!.text).toBe("Document à corriger");
});
