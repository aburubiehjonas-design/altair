import "@/lib/documents/pdf-rapide";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { PDFDict, PDFDocument, PDFName, StandardFonts } from "pdf-lib";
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
