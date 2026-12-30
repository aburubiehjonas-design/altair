import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { nouvelleFeuille } from "@/lib/documents/pdf-feuille";

/** C01-601 : le dossier HACCP finissait des lignes par « liste « », le nom de la liste au début de la suivante. */
describe("coupure des lignes dans les PDF", () => {
  const texte =
    "Sanitaires › Toilettes clients, liste « Contrôles cuisine » : 6 997 relevés, 12 °C au plus, 26 % de composés polaires, 1 250,00 € HT ; à vérifier !";
  const phrase = (lignes: string[]) => lignes.join(" ").replace(/\s+/g, " ");

  it("ni guillemet, ni deux-points, ni unité seuls en bout ou en début de ligne, à toutes les largeurs", async () => {
    const f = await nouvelleFeuille(await PDFDocument.create(), [], { title: "Essai", footer: "Essai" } as never);
    for (let w = 90; w <= 470; w += 7) {
      const lignes = f.wrap(texte, f.reg, 9, w);
      expect(phrase(lignes), `largeur ${w}`).toBe(phrase([texte]));
      for (const l of lignes) {
        expect(l, `largeur ${w}`).not.toMatch(/[«›]$|^[»:;!%€°]|^997/);
        expect(f.pen.width(l, f.reg, 9)).toBeLessThanOrEqual(w);
      }
    }
  });

  it("un nom plus large que la colonne se coupe à ses espaces, sans déborder", async () => {
    const f = await nouvelleFeuille(await PDFDocument.create(), [], { title: "Essai", footer: "Essai" } as never);
    const lignes = f.wrap("liste « Contrôles »", f.reg, 9, 45);
    expect(phrase(lignes)).toBe("liste « Contrôles »");
    for (const l of lignes) expect(f.pen.width(l, f.reg, 9)).toBeLessThanOrEqual(45);
  });
});
