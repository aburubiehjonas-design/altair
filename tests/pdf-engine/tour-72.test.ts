/** Tours 72 à 74 : outils enchaînés, documents fermés par un mot de passe. Moteurs réels, documents fictifs. */
import { PDFDocument, PDFName, PDFOperator, PDFOperatorNames } from "pdf-lib";
import { expect, it } from "vitest";
import { runPdfTool } from "@/lib/pdf-engine/run";
import { readResult } from "@/lib/pdf-engine/results";

const owner = { organizationId: "org-72", userId: "u-72" };
const make = async (text: string) => {
  const d = await PDFDocument.create();
  d.addPage([400, 400]).drawText(text, { x: 40, y: 200, size: 12 });
  return d.save();
};

it.each(["reparer", "signatures"])("« %s » : document fermé, la clé manquante est demandée", async (tool) => {
  const bytes = await make("Bail commercial du local");
  const p = await runPdfTool(owner, "proteger", [{ name: "a.pdf", bytes }], { ouverture: "Ouverture-2468!" });
  const closed = { name: "a.pdf", bytes: new Uint8Array((await readResult(owner, p.token!, 0))!.data) };
  await expect(runPdfTool(owner, tool, [closed], {})).rejects.toThrow("protégé par un mot de passe");
  await expect(runPdfTool(owner, tool, [{ ...closed, password: "Autre-1357!" }], {})).rejects.toThrow("incorrect");
  const ok = await runPdfTool(owner, tool, [{ ...closed, password: "Ouverture-2468!" }], {});
  expect(ok.rejected).toEqual([]);
});

it("« Fusionner » : un calque que le document ne déclare pas ne cache rien", async () => {
  const d = await PDFDocument.create();
  const page = d.addPage([400, 400]);
  const layer = d.context.register(d.context.obj({ Type: "OCG", Name: "Texte" }));
  const rule = d.context.register(d.context.obj({ Type: "OCMD", OCGs: [layer], P: "AllOff" }));
  page.node.normalize();
  page.node.Resources()!.set(PDFName.of("Properties"), d.context.obj({ MC0: rule }));
  page.pushOperators(
    PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence, [PDFName.of("OC"), PDFName.of("MC0")]),
  );
  page.drawText("Prix du plateau 24,50", { x: 40, y: 200, size: 12 });
  page.pushOperators(PDFOperator.of(PDFOperatorNames.EndMarkedContent));
  const files = [
    { name: "a.pdf", bytes: await d.save() },
    { name: "b.pdf", bytes: await make("Autre page") },
  ];
  const r = await runPdfTool(owner, "fusionner", files, {});
  const out = await PDFDocument.load((await readResult(owner, r.token!, 0))!.data);
  expect(out.catalog.has(PDFName.of("OCProperties"))).toBe(false);
  expect(out.context.enumerateIndirectObjects().some(([, o]) => o.toString().includes("Altair"))).toBe(false);
});

it("« Fusionner » : un fichier abîmé parmi d'autres est nommé", async () => {
  const files = [
    { name: "bail.pdf", bytes: await make("Bail") },
    { name: "facture-juin.pdf", bytes: new TextEncoder().encode("%PDF-1.7\nrien de lisible\n%%EOF") },
  ];
  await expect(runPdfTool(owner, "fusionner", files, {})).rejects.toThrow("facture-juin.pdf");
});
