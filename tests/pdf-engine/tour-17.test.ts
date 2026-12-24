/** Tour 17 : fichiers abîmés, vides ou aux formats de page inhabituels. */
import { createHash } from "node:crypto";
import { PDFDocument, PDFName, type PDFPage } from "pdf-lib";
import { expect, it } from "vitest";
import { readResult } from "@/lib/pdf-engine/results";
import { runPdfTool } from "@/lib/pdf-engine/run";

const owner = { organizationId: "org-tour-17", userId: "user-tour-17" };
const run = (tool: string, bytes: Uint8Array, options: Record<string, string> = {}, copies = 1) =>
  runPdfTool(
    owner,
    tool,
    Array.from({ length: copies }, () => ({ name: "a.pdf", bytes })),
    options,
  );
const page = async (change: (p: PDFPage, d: PDFDocument) => void, text = "Bonjour Martin") => {
  const d = await PDFDocument.create();
  const p = d.addPage([595, 842]);
  p.drawText(text, { x: 50, y: 700 });
  change(p, d);
  return d.save();
};
const withoutSize = () => page((p) => p.node.delete(PDFName.of("MediaBox")));
const upsideDown = () => page((p, d) => p.node.set(PDFName.of("MediaBox"), d.context.obj([595, 842, 0, 0])));
const NO_PAGE = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF",
);
const EDITS: [string, Record<string, string>][] = [
  ["numeroter", {}],
  ["filigrane", {}],
  ["pages-blanches", { pages: "1" }],
  ["recadrer", { marge: "5" }],
  ["caviarder", { termes: "Martin" }],
];

it.each(EDITS)("%s : page sans format écrit ou aux coins inversés", async (tool, options) => {
  for (const bytes of [await withoutSize(), await upsideDown()]) {
    const r = await run(tool, bytes, options);
    expect(r.rejected).toEqual([]);
    expect(r.files).toHaveLength(1);
    const out = await PDFDocument.load((await readResult(owner, r.token!, 0))!.data);
    for (const p of out.getPages()) {
      expect(p.getWidth()).toBeGreaterThan(400);
      expect(p.getHeight()).toBeGreaterThan(600);
    }
  }
});

it("un PDF sans aucune page est refusé avec un message clair, sans chemin du serveur", async () => {
  for (const [tool, copies] of [
    ["fusionner", 2],
    ["pivoter", 1],
    ["pdf-vers-word", 1],
  ] as const) {
    const said = await run(tool, NO_PAGE, {}, copies).catch((e: Error) => e.message);
    expect(said).toContain("aucune page");
    expect(said).not.toContain("/tmp");
  }
});

it("réparer : ne présente pas une page blanche comme un document retrouvé", async () => {
  // Octets quelconques mais toujours les mêmes d'un essai à l'autre.
  const noise = Array.from({ length: 160 }, (_, i) => createHash("sha256").update(`bruit ${i}`).digest());
  for (const lost of [NO_PAGE, Buffer.from("%PDF-1.4\n%%EOF"), Buffer.concat([Buffer.from("%PDF-1.7\n"), ...noise])])
    await expect(run("reparer", lost)).rejects.toThrow("aucun contenu");
  const blank = await PDFDocument.create();
  blank.addPage([595, 842]);
  expect((await run("reparer", await blank.save())).files).toHaveLength(1);
});

it("vérifier une facture : dit quand le document n'a rien d'une facture", async () => {
  expect((await run("verifier-facture", await page(() => {}))).notes[0]).toContain("rien n'a pu être vérifié");
  const bill = await page(() => {}, "Total TTC 120,00 EUR");
  expect((await run("verifier-facture", bill)).notes[0]).not.toContain("rien n'a pu être vérifié");
});
