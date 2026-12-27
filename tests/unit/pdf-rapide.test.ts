import "@/lib/documents/pdf-rapide";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { PDFDict, PDFDocument, PDFName, StandardFontEmbedder, StandardFonts, type PDFFont } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { souffleur } from "@/lib/web/souffleur";

const nbPolices = (page: ReturnType<PDFDocument["getPage"]>) => page.node.normalizedEntries().Font.keys().length;

describe("PDF : polices déclarées une fois par page (C10-035)", () => {
  it("cent textes en deux polices : deux entrées par page, chaque texte dans la bonne police", async () => {
    const doc = await PDFDocument.create();
    const reg = await doc.embedFont(StandardFonts.Helvetica),
      bold = await doc.embedFont(StandardFonts.HelveticaBold);
    const a = doc.addPage(),
      b = doc.addPage();
    for (let i = 0; i < 100; i++) {
      a.drawText(`Ligne ${i}`, { x: 10, y: 10 + i * 5, size: 8, font: i % 2 ? bold : reg });
      b.drawText(`Ligne ${i}`, { x: 10, y: 10 + i * 5, size: 8, font: reg });
    }
    expect([nbPolices(a), nbPolices(b)]).toEqual([2, 1]);
    const lu = await PDFDocument.load(await doc.save());
    const fonts = lu.getPage(0).node.normalizedEntries().Font;
    const noms = fonts
      .keys()
      .map((k) => lu.context.lookup(fonts.get(k), PDFDict).get(PDFName.of("BaseFont"))?.toString());
    expect(noms.sort()).toEqual(["/Helvetica", "/Helvetica-Bold"]);
  });

  it("une police retirée de la page est déclarée de nouveau", async () => {
    const doc = await PDFDocument.create();
    const reg = await doc.embedFont(StandardFonts.Helvetica);
    const p = doc.addPage();
    p.drawText("Avant", { font: reg });
    const fonts = p.node.normalizedEntries().Font;
    for (const k of fonts.keys()) fonts.delete(k);
    p.drawText("Après", { font: reg });
    expect(nbPolices(p)).toBe(1);
  });

  it("tout fichier qui fabrique un document texte charge ce réglage", () => {
    const files = execFileSync("grep", ["-rl", "drawText(", "src/lib", "--include=*.ts"], { encoding: "utf8" })
      .trim()
      .split("\n")
      // Outils d'AltairPDF : ils retouchent le PDF d'une personne, quelques textes par page. Pennylane : pièce d'essai.
      .filter((f) => !f.startsWith("src/lib/pdf-engine/") && !f.endsWith("/pennylane-synchro.ts"));
    expect(files.length).toBeGreaterThan(10);
    expect(files.filter((f) => !readFileSync(f, "utf8").includes("@/lib/documents/pdf-rapide"))).toEqual([]);
  });

  it("rend la main au serveur pendant une longue fabrication", async () => {
    const souffler = souffleur();
    let autres = 0;
    const id = setInterval(() => autres++, 1);
    for (let i = 0; i < 6; i++) {
      const t = performance.now();
      while (performance.now() - t < 12);
      await souffler();
    }
    clearInterval(id);
    expect(autres).toBeGreaterThan(1);
  });
});

/** Calcul d'origine de pdf-lib, recopié : lettre par lettre, sans rien garder. */
function largeurOrigine(font: PDFFont, text: string, size: number) {
  const e = (font as unknown as { embedder: unknown }).embedder as {
    font: { getXAxisKerningForPair(a: string, b?: string): number | undefined; getWidthOfGlyph(n: string): number };
    encoding: { encodeUnicodeCodePoint(c: number): { name: string } };
  };
  const noms = Array.from(text, (c) => e.encoding.encodeUnicodeCodePoint(c.codePointAt(0)!).name);
  let total = 0;
  noms.forEach((n, i) => {
    total += (e.font.getWidthOfGlyph(n) || 250) + (e.font.getXAxisKerningForPair(n, noms[i + 1]) || 0);
  });
  return total * (size / 1000);
}

describe("PDF : largeur des textes gardée par couple de lettres (C10-116)", () => {
  const lettres = [..." AVTWYaeiourtnsl.,;:'-éèàçÉœ€0123456789/()«»fi"];

  it("exactement la largeur de pdf-lib, au premier passage comme aux suivants", async () => {
    const doc = await PDFDocument.create();
    let n = 7;
    const hasard = (max: number) => (n = (n * 48271) % 2147483647) % max;
    for (const nom of [
      StandardFonts.Helvetica,
      StandardFonts.HelveticaBold,
      StandardFonts.TimesRoman,
      StandardFonts.Courier,
    ]) {
      const font = await doc.embedFont(nom);
      expect((font as unknown as { embedder: unknown }).embedder).toBeInstanceOf(StandardFontEmbedder);
      const textes = [
        "",
        "A",
        "AV",
        "VA",
        ...Array.from({ length: 300 }, () =>
          Array.from({ length: hasard(40) }, () => lettres[hasard(lettres.length)]).join(""),
        ),
      ];
      for (let passage = 0; passage < 2; passage++)
        for (const t of textes)
          for (const size of [7.5, 11, 23.4])
            expect(font.widthOfTextAtSize(t, size)).toBe(largeurOrigine(font, t, size));
    }
  });

  it("une lettre que la police n'a pas reste refusée, où qu'elle soit", async () => {
    const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
    for (const t of ["中", "ab中", "a中b", "中a"])
      for (let i = 0; i < 2; i++) expect(() => font.widthOfTextAtSize(t, 10)).toThrow(/WinAnsi cannot encode/);
  });

  it("deux tailles de police proches et deux polices ne se mélangent pas", async () => {
    const doc = await PDFDocument.create();
    const a = await doc.embedFont(StandardFonts.Helvetica),
      b = await doc.embedFont(StandardFonts.HelveticaBold);
    expect(a.widthOfTextAtSize("Tarif", 10)).not.toBe(b.widthOfTextAtSize("Tarif", 10));
    expect(a.widthOfTextAtSize("Tarif", 20)).toBeCloseTo(2 * a.widthOfTextAtSize("Tarif", 10), 10);
  });
});
