import { strToU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { zipHorsDuFil } from "@/lib/files/zip-hors-du-fil";
import { docx, longDocx, type Para, type Table } from "@/lib/pdf-engine/docx";

/** Audit 360°, chantier 13, tour 88 : un long document Word rangé sans arrêter le serveur (C13-198). */
describe("archive compressée hors du fil principal", () => {
  const texte = strToU8("<w:p>Un paragraphe du document</w:p>".repeat(50_000));
  const image = Uint8Array.from({ length: 5_000 }, (_, i) => (i * 7919) % 251);

  it("rend les mêmes fichiers, l'image rangée telle quelle et le texte compressé", async () => {
    const zip = await zipHorsDuFil({ "word/document.xml": texte, "word/media/image1.png": [image, { level: 0 }] });
    const lu = unzipSync(zip);
    expect(Object.keys(lu)).toEqual(["word/document.xml", "word/media/image1.png"]);
    expect(Buffer.compare(lu["word/document.xml"]!, texte)).toBe(0);
    expect(Buffer.compare(lu["word/media/image1.png"]!, image)).toBe(0);
    expect(Buffer.from(zip).includes(Buffer.from(image))).toBe(true);
    expect(zip.length).toBeLessThan(image.length + 20_000);
  });

  it("laisse le serveur répondre pendant la compression", async () => {
    let tours = 0;
    let fini = false;
    const compter = () => {
      tours++;
      if (!fini) setImmediate(compter);
    };
    setImmediate(compter);
    await zipHorsDuFil({ a: texte, b: texte, c: texte });
    fini = true;
    expect(tours).toBeGreaterThanOrEqual(3);
  });

  it("un long document Word est écrit page par page, identique à celui écrit d'une traite", async () => {
    const para = (text: string): Para => ({
      ...{ kind: "para", align: "left", line: 12, before: 0, left: 0, right: 0, first: 0, title: 0, shade: null },
      runs: [{ text, bold: false, italic: false, size: 10, font: "Arial", color: "000000" }],
    });
    const pages = Array.from({ length: 40 }, (_, n) => (n % 7 ? [para(`Page ${n}`), para("suite")] : []));
    // Des pages réunies en un seul très long paragraphe, puis en un seul tableau : écrits par morceaux eux aussi.
    const mots = para("mot").runs[0]!;
    const long: Para = { ...para(""), runs: Array.from({ length: 100_000 }, () => mots) };
    const rows = Array.from({ length: 10_000 }, () => ({
      height: 12,
      cells: [{ span: 1, down: null, shade: null, content: [para("case")] }],
    }));
    const table: Table = { kind: "table", left: 0, cols: [200], rows, borders: true, before: 0, head: 1 };
    const section = {
      ...{ w: 595, h: 842, margin: { top: 30, right: 30, bottom: 30, left: 30 } },
      pages: [...pages, [long, table]],
    };
    let tours = 0;
    let fini = false;
    const compter = () => {
      tours++;
      if (!fini) setImmediate(compter);
    };
    setImmediate(compter);
    const produit = unzipSync(await longDocx([section], "Essai", "fdf3e0"));
    fini = true;
    expect(tours).toBeGreaterThanOrEqual(pages.length + 8);
    const attendu = unzipSync(docx([section], "Essai", "fdf3e0"));
    expect(Object.keys(produit)).toEqual(Object.keys(attendu));
    for (const [nom, f] of Object.entries(attendu)) expect(Buffer.compare(produit[nom]!, f)).toBe(0);
  });
});
