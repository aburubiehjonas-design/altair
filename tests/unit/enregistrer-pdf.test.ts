import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { enregistrerPdf } from "@/lib/documents/enregistrer-pdf";

/** Fois où le serveur a pu répondre à quelqu'un d'autre pendant `travail`. */
async function respirations(travail: () => Promise<unknown>): Promise<number> {
  let fois = 0;
  let fini = false;
  const tour = () => {
    if (fini) return;
    fois++;
    setTimeout(tour, 0);
  };
  setTimeout(tour, 0);
  await travail();
  fini = true;
  return fois;
}

async function grosDocument(contenus: number): Promise<PDFDocument> {
  const doc = await PDFDocument.create();
  doc.addPage();
  for (let i = 0; i < contenus; i++) doc.context.register(doc.context.flateStream("a"));
  for (let i = 0; i < 20_000; i++) doc.context.register(doc.context.obj({ A: i }));
  return doc;
}

describe("enregistrement d'un PDF (C13-237)", () => {
  it("un gros document rend la main au serveur, quel que soit son nombre d'images et de pages", async () => {
    // Sans le réglage, pdf-lib ne rendait la main que pour un nombre d'images et de contenus tombant juste.
    for (const contenus of [1, 2, 3, 7]) {
      const doc = await grosDocument(contenus);
      expect(await respirations(() => enregistrerPdf(doc)), `${contenus} contenus`).toBeGreaterThan(10);
    }
  });

  it("le document enregistré se rouvre entier", async () => {
    const doc = await grosDocument(3);
    const relu = await PDFDocument.load(await enregistrerPdf(doc, { useObjectStreams: true }));
    expect(relu.getPageCount()).toBe(1);
    expect(relu.context.enumerateIndirectObjects().length).toBeGreaterThanOrEqual(20_003);
  });

  it("n'emporte pas pdf-lib avec lui dans le navigateur : l'écran de dépôt le charge à la demande", () => {
    const s = readFileSync("src/lib/documents/enregistrer-pdf.ts", "utf8");
    expect(s.match(/^import .*$/gm)).toEqual(['import type { PDFDocument, SaveOptions } from "pdf-lib";']);
  });

  it("aucun autre fichier n'enregistre un PDF directement", () => {
    const ailleurs = readdirSync("src", { recursive: true, encoding: "utf8" })
      .filter((f) => /\.tsx?$/.test(f) && !f.endsWith("enregistrer-pdf.ts"))
      .filter((f) => {
        const s = readFileSync(join("src", f), "utf8");
        return /pdf-lib|PDFDocument/.test(s) && /\.save(AsBase64)?\((\)|\{)/.test(s);
      });
    expect(ailleurs).toEqual([]);
  });
});
