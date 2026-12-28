/** Tour 80 : « Diviser » garde l'état des calques, même tous allumés. Moteurs réels, documents fictifs. */
import { PDFDocument, PDFName, PDFOperator, PDFOperatorNames } from "pdf-lib";
import { expect, it } from "vitest";
import { runPdfTool } from "@/lib/pdf-engine/run";
import { readResult } from "@/lib/pdf-engine/results";

const owner = { organizationId: "org-80", userId: "u-80" };

/** Scan allégé : un remplacement en noir n'est prévu que si le calque « Texte », ici allumé, est éteint. */
async function source() {
  const d = await PDFDocument.create();
  const layer = d.context.register(d.context.obj({ Type: "OCG", Name: "Texte" }));
  const spare = d.context.register(d.context.obj({ Type: "OCMD", OCGs: [layer], P: "AllOff" }));
  d.catalog.set(PDFName.of("OCProperties"), d.context.obj({ OCGs: [layer], D: { ON: [layer], OFF: [] } }));
  for (const n of [1, 2]) {
    const page = d.addPage([400, 400]);
    page.node.normalize();
    page.node.Resources()!.set(PDFName.of("Properties"), d.context.obj({ MC0: spare }));
    page.drawText(`Page ${n}`, { x: 40, y: 300, size: 12 });
    const open = [PDFName.of("OC"), PDFName.of("MC0")];
    page.pushOperators(PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence, open));
    page.drawText("Remplacement", { x: 40, y: 200, size: 12 });
    page.pushOperators(PDFOperator.of(PDFOperatorNames.EndMarkedContent));
  }
  return d.save();
}

const WAYS: Record<string, string>[] = [
  { decoupe: "taille", taille: "1" },
  { decoupe: "plages", plages: "1 ; 2" },
];

it.each(WAYS)("%o", async (options) => {
  const r = await runPdfTool(owner, "diviser", [{ name: "a.pdf", bytes: await source() }], options);
  const parts = r.files.flatMap((f, i) => (f.name.endsWith(".pdf") ? [i] : []));
  expect(parts).toHaveLength(2);
  for (const i of parts) {
    const bytes = new Uint8Array((await readResult(owner, r.token!, i))!.data);
    const props = (await PDFDocument.load(bytes)).catalog.get(PDFName.of("OCProperties"));
    expect(props).toBeDefined();
    const text = await runPdfTool(owner, "pdf-vers-texte", [{ name: "b.pdf", bytes }], {});
    const seen = Buffer.from((await readResult(owner, text.token!, 0))!.data).toString("utf8");
    expect(seen).toContain("Page");
    expect(seen).not.toContain("Remplacement");
  }
});
