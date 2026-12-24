/** Tour 19 : rien de perdu sans le dire (liens internes, signature numérique). */
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFString } from "pdf-lib";
import { expect, it } from "vitest";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";
import { signedPdf, textPdf } from "./corpus";

const owner = { organizationId: "org-tour-19", userId: "user-tour-19" };
const N = PDFName.of;
const run = (tool: string, files: Uint8Array[], options: Record<string, string> = {}) =>
  runPdfTool(
    owner,
    tool,
    files.map((bytes, i) => ({ name: `f${i}.pdf`, bytes })),
    options,
  );

/** Page 1 : lien web, lien direct vers la page 3 (comme un sommaire Word), action « aller à » la page 2. */
async function withLinks() {
  const d = await PDFDocument.create();
  const pages = [1, 2, 3].map(() => d.addPage([595, 842]));
  const link = (o: Record<string, unknown>) =>
    d.context.register(d.context.obj({ Type: "Annot", Subtype: "Link", Rect: [50, 500, 200, 520], ...o } as never));
  pages.forEach((p, i) => p.drawText(`Chapitre ${i + 1}`, { x: 50, y: 700 }));
  pages[0]!.node.set(
    N("Annots"),
    d.context.obj([
      link({ A: { S: "URI", URI: PDFString.of("https://example.org/") } }),
      link({ Dest: [pages[2]!.ref, "XYZ", 0, 700, null] }),
      link({ A: { S: "GoTo", D: [pages[1]!.ref, "Fit"] } }),
    ]),
  );
  return d.save();
}
/** Page visée (1..n) par chaque lien de la page `page` ; null : lien web ou sans cible. */
async function targets(pdf: Uint8Array, page: number) {
  const d = await PDFDocument.load(pdf);
  const refs = d.getPages().map((p) => p.ref.toString());
  const annots = d.getPage(page - 1).node.lookup(N("Annots"), PDFArray);
  return Array.from({ length: annots.size() }, (_, i) => {
    const dest = annots.lookup(i, PDFDict).lookup(N("Dest"));
    return dest instanceof PDFArray ? refs.indexOf(String(dest.get(0))) + 1 : null;
  });
}
const result = async (r: Awaited<ReturnType<typeof run>>, i = 0) =>
  new Uint8Array((await readResult(owner, r.token!, i))!.data);

it("les liens d'un sommaire mènent encore à la bonne page après une fusion ou un tri", async () => {
  const merged = await result(await run("fusionner", [await withLinks(), await withLinks()]));
  expect(await targets(merged, 1)).toEqual([null, 3, 2]);
  expect(await targets(merged, 4)).toEqual([null, 6, 5]);
  const turned = await result(await run("organiser", [await withLinks()], { ordre: "3,2,1" }));
  expect(await targets(turned, 3)).toEqual([null, 1, 2]);
  const fewer = await result(await run("supprimer", [await withLinks()], { pages: "2" }));
  expect(await targets(fewer, 1)).toEqual([null, 2, null]);
});

it("dit qu'une copie modifiée d'un PDF signé n'est plus signée", async () => {
  const signed = new Uint8Array(await signedPdf());
  const said = async (tool: string, files: Uint8Array[], options = {}) =>
    (await run(tool, files, options)).notes.join(" ");
  expect(await said("numeroter", [signed])).toContain("Gardez aussi l'original signé");
  expect(await said("fusionner", [await textPdf(1), signed])).toContain("Gardez aussi l'original signé");
  expect(await said("assainir", [signed])).toContain("Gardez aussi l'original signé");
  expect(await said("pdf-vers-texte", [signed])).not.toContain("original signé");
  expect(await said("signatures", [signed])).not.toContain("original signé");
  expect(await said("numeroter", [await textPdf(1)])).not.toContain("original signé");
});
