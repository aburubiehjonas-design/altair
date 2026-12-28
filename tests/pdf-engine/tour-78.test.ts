/** Tour 78 : traces d'auteur laissées ailleurs que dans la fiche du document. Moteurs réels, documents fictifs. */
import { PDFDocument, PDFName, PDFString } from "pdf-lib";
import { expect, it } from "vitest";
import { runPdfTool } from "@/lib/pdf-engine/run";
import { readResult } from "@/lib/pdf-engine/results";

const owner = { organizationId: "org-78", userId: "u-78" };
const s = (v: string) => PDFString.of(v);

/** Facture où un en-tête inséré garde la fiche, le chemin et la vignette de son document d'origine. */
async function source() {
  const d = await PDFDocument.create();
  const page = d.addPage([400, 400]);
  page.drawText("Facture de septembre", { x: 40, y: 200, size: 12 });
  const { context: c } = d;
  const info = c.register(c.obj({ Author: s("Camille Lefebvre"), Producer: s("Atelier"), CreationDate: s("D:2026") }));
  const letterhead = (await PDFDocument.create()).addPage([100, 40]);
  letterhead.drawText("En-tete", { x: 5, y: 10, size: 10 });
  const head = await d.embedPage(letterhead);
  await head.embed();
  const dict = (c.lookup(head.ref) as unknown as { dict: import("pdf-lib").PDFDict }).dict;
  dict.set(PDFName.of("PTEX.InfoDict"), info);
  dict.set(PDFName.of("PTEX.FileName"), s("C:/Camille Lefebvre/en-tete.pdf"));
  page.drawPage(head, { x: 0, y: 360 });
  page.node.set(PDFName.of("LastModified"), s("D:20260914"));
  page.node.set(PDFName.of("Thumb"), c.register(c.stream("vignette", { Width: 8, Height: 1, BitsPerComponent: 8 })));
  page.node.set(PDFName.of("NumeriseurFiche"), c.register(c.obj({ Producer: s("Lefebvre"), Creator: s("Lefebvre") })));
  return d.save({ useObjectStreams: false });
}

const run = async (tool: string) => {
  const r = await runPdfTool(owner, tool, [{ name: "a.pdf", bytes: await source() }], {});
  expect(r.rejected).toEqual([]);
  const out = await PDFDocument.load((await readResult(owner, r.token!, 0))!.data, { updateMetadata: false });
  return out.context
    .enumerateIndirectObjects()
    .map(([, o]) => o.toString())
    .join("\n");
};

it.each(["assainir", "metadonnees"])("« %s » : auteur, chemin et dates d'un document inséré effacés", async (tool) => {
  const left = await run(tool);
  for (const k of ["Lefebvre", "LastModified", "PTEX", "Thumb", "D:2026"]) expect(left).not.toContain(k);
});

it("« Numéroter » : la vignette de l'ancienne page n'est pas gardée", async () => {
  expect(await run("numeroter")).not.toContain("Thumb");
});
