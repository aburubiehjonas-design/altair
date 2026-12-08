import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import {
  POSTER_FORMATS, POSTER_TEMPLATES, eventLabel, fitText, initialPoster, layoutPoster, parseFields, parseStyle, photoDpi, placeholdersLeft,
  posterFileName, printable, sheetLayout, splitPrice, textWidth, trimSize, type PosterOp,
} from "@/lib/affichage/rules";
import { posterPdf } from "@/lib/affichage/pdf";

const texts = (ops: PosterOp[]) => ops.filter((o): o is Extract<PosterOp, { k: "text" }> => o.k === "text");

describe("Affichage : règles", () => {
  it("date d'événement en clair, sans fuseau", () => {
    expect(eventLabel("2026-12-10", "21:00")).toBe("Jeudi 10 décembre · 21 h");
    expect(eventLabel("2027-02-01", "19:30")).toBe("Lundi 1er février · 19 h 30");
    expect(eventLabel("2026-12-10")).toBe("Jeudi 10 décembre");
    expect(eventLabel("n'importe quoi")).toBe("");
  });

  it("texte imprimable avec les polices du PDF : accents et euro gardés, émojis retirés", () => {
    expect(printable("Café crème · 2,50 € 🎉 œuf")).toBe("Café crème · 2,50 € œuf");
    expect(printable("★★★")).toBe("***");
  });

  it("le texte ajusté tient toujours dans sa boîte", () => {
    const face = { family: "moderne" as const, bold: true };
    const r = fitText("SOIRÉE MATCH EXCEPTIONNELLE AU RESTAURANT", face, { w: 80, h: 30 }, 40, 3);
    expect(r.size).toBeLessThan(40);
    expect(r.lines.length).toBeLessThanOrEqual(3);
    for (const l of r.lines) expect(textWidth(l, r.size, face)).toBeLessThanOrEqual(80.01);
    expect(r.lines.length * r.size * 1.18).toBeLessThanOrEqual(30.01);
  });

  it("chaque modèle, dans chaque format et orientation : aucun texte ne sort de l'affiche", () => {
    for (const t of POSTER_TEMPLATES) for (const f of POSTER_FORMATS) for (const o of ["portrait", "paysage"] as const) for (const hasPhoto of [true, false]) {
      const { fields, style } = initialPoster(t, { date: "2026-12-10", footer: "Le Restaurant · 1 rue de la Paix, Paris" });
      const size = trimSize(f.code, o);
      const ops = layoutPoster(fields, style, size, { bleed: 3, hasPhoto });
      for (const x of texts(ops)) {
        const w = textWidth(x.text, x.size, x.face);
        const x0 = x.align === "center" ? x.x - w / 2 : x.align === "right" ? x.x - w : x.x;
        expect(x0, `${t.code} ${f.code} ${o}`).toBeGreaterThanOrEqual(-0.01);
        expect(x0 + w, `${t.code} ${f.code} ${o} « ${x.text} »`).toBeLessThanOrEqual(size.w + 0.01);
        expect(x.y, `${t.code} ${f.code} ${o}`).toBeLessThanOrEqual(size.h);
        expect(x.y - x.size).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it("le fond déborde dans le fond perdu", () => {
    const { fields, style } = initialPoster(POSTER_TEMPLATES[0]!);
    const [bg] = layoutPoster(fields, style, { w: 297, h: 420 }, { bleed: 5, hasPhoto: false });
    expect(bg).toMatchObject({ k: "rect", x: -5, y: -5, w: 307, h: 430 });
  });

  it("sans photo, aucun cadre photo vide", () => {
    const { fields, style } = initialPoster(POSTER_TEMPLATES[0]!);
    expect(layoutPoster(fields, style, { w: 210, h: 297 }, { bleed: 0, hasPhoto: false }).some((o) => o.k === "photo")).toBe(false);
    expect(layoutPoster(fields, style, { w: 210, h: 297 }, { bleed: 0, hasPhoto: true }).some((o) => o.k === "photo")).toBe(true);
  });

  it("taille réglée par l'utilisateur : un titre plus grand reste dans l'affiche", () => {
    const { fields, style } = initialPoster(POSTER_TEMPLATES[0]!);
    const big = parseStyle({ ...style, sizes: { ...style.sizes, titre: 1.6 } });
    const a = texts(layoutPoster(fields, style, { w: 210, h: 297 }, { bleed: 0, hasPhoto: false })).find((x) => x.text.startsWith("SOIR"))!;
    const b = texts(layoutPoster(fields, big, { w: 210, h: 297 }, { bleed: 0, hasPhoto: false })).find((x) => x.text.startsWith("SOIR"))!;
    expect(b.size).toBeGreaterThan(a.size);
  });

  it("lignes « Nom | prix », repères à remplacer, champs trop longs refusés", () => {
    expect(splitPrice("Croissant | 2,50 €")).toEqual(["Croissant", "2,50 €"]);
    expect(splitPrice("Entrée libre")).toEqual(["Entrée libre", null]);
    const { fields } = initialPoster(POSTER_TEMPLATES[0]!);
    expect(placeholdersLeft(fields)).toContain("[Équipe A]");
    expect(() => parseFields({ titre: "x".repeat(61) })).toThrow();
  });

  it("planche à découper : 4 A6 ou 2 A5 sur une feuille A4", () => {
    expect(sheetLayout("a6", "portrait")).toMatchObject({ cols: 2, rows: 2 });
    expect(sheetLayout("a5", "portrait")?.cols! * sheetLayout("a5", "portrait")?.rows!).toBe(2);
    expect(sheetLayout("a3", "portrait")).toBeNull();
  });

  it("résolution de la photo et nom de fichier", () => {
    expect(photoDpi({ w: 2480, h: 3508 }, { w: 210, h: 297 })).toBe(300);
    expect(photoDpi({ w: 800, h: 600 }, { w: 297, h: 420 })).toBeLessThan(150);
    expect(posterFileName("Soirée match !", "a3", "pdf")).toBe("affiche-soiree-match-a3.pdf");
  });
});

describe("Affichage : PDF", () => {
  it("PDF imprimeur : taille avec fond perdu et traits de coupe, TrimBox à la taille finie", async () => {
    const { fields, style } = initialPoster(POSTER_TEMPLATES[0]!, { date: "2026-12-10" });
    const bytes = await posterPdf(fields, style, null, { format: "a3", orientation: "portrait", bleed: 3, marks: true, title: "Soirée match" });
    const doc = await PDFDocument.load(bytes);
    const page = doc.getPage(0);
    const mm = (pt: number) => Math.round((pt * 25.4) / 72);
    expect(mm(page.getWidth())).toBe(297 + 2 * 3 + 2 * 10);
    expect(mm(page.getTrimBox().width)).toBe(297);
    expect(mm(page.getBleedBox().width)).toBe(303);
  });

  it("sans fond perdu ni traits : exactement la taille finie", async () => {
    const { fields, style } = initialPoster(POSTER_TEMPLATES[1]!);
    const doc = await PDFDocument.load(await posterPdf(fields, style, null, { format: "a4", orientation: "paysage", bleed: 0, marks: false, title: "x" }));
    expect(Math.round((doc.getPage(0).getWidth() * 25.4) / 72)).toBe(297);
  });

  it("planche A4 de 4 chevalets A6", async () => {
    const { fields, style } = initialPoster(POSTER_TEMPLATES[8]!);
    const doc = await PDFDocument.load(await posterPdf(fields, style, null, { format: "a6", orientation: "portrait", bleed: 3, marks: true, sheet: true, title: "x" }));
    expect(Math.round((doc.getPage(0).getWidth() * 25.4) / 72)).toBe(210);
  });
});
