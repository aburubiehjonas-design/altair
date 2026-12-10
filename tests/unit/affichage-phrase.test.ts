import { describe, expect, it } from "vitest";
import { PDFDict, PDFDocument, PDFName } from "pdf-lib";
import {
  ALIGNS, POSTER_TEMPLATES, blockBoxes, customSizeSchema, initialPoster, layoutPoster, parseCustomSize, parseStyle, posterFileName, sheetLayout, textWidth, trimSize, type PosterOp,
  SOCIAL_FORMATS, socialFormat, formatLabel, FONT_FACE_CSS, POSTER_FONTS, POSTER_FONT_GROUPS, cssWeight, familyOf, fontFile,
} from "@/lib/affichage/rules";
import { applyPrompt, readPrompt, type PosterDoc } from "@/lib/affichage/prompt";
import { posterPdf } from "@/lib/affichage/pdf";

const texts = (ops: PosterOp[]) => ops.filter((o): o is Extract<PosterOp, { k: "text" }> => o.k === "text");
const span = (x: Extract<PosterOp, { k: "text" }>) => {
  const w = textWidth(x.text, x.size, x.face);
  const x0 = x.align === "center" ? x.x - w / 2 : x.align === "right" ? x.x - w : x.x;
  return [x0, x0 + w] as const;
};
const TODAY = "2026-12-08"; // un mardi

describe("Affichage v0.268 : alignement", () => {
  it("chaque modèle, chaque alignement, portrait et paysage, taille libre : aucun texte ne sort", () => {
    const sizes = [trimSize("a4", "portrait"), trimSize("a3", "paysage"), trimSize("libre", "portrait", { w: 1080, h: 1920, unit: "px" }), trimSize("libre", "portrait", { w: 80, h: 30, unit: "cm" })];
    for (const t of POSTER_TEMPLATES) for (const align of ALIGNS) for (const size of sizes) {
      const p = initialPoster(t, { date: "2026-12-10", footer: "Le Restaurant · 1 rue de la Paix, Paris" });
      for (const x of texts(layoutPoster(p.fields, { ...p.style, align }, size, { bleed: 3, hasPhoto: true }))) {
        const [a, b] = span(x);
        expect(a, `${t.code} ${align}`).toBeGreaterThanOrEqual(-0.01);
        expect(b, `${t.code} ${align} « ${x.text} »`).toBeLessThanOrEqual(size.w + 0.01);
      }
    }
  });

  it("justifié : les lignes pleines vont d'un bord à l'autre, la dernière ligne du paragraphe reste à gauche", () => {
    const p = initialPoster(POSTER_TEMPLATES.find((t) => t.code === "evenement")!);
    const fields = { ...p.fields, sous_titre: "Une longue phrase de présentation qui tient forcément sur plusieurs lignes de l'affiche pour vérifier la justification du texte", lignes: "", titre: "Titre" };
    const ops = texts(layoutPoster(fields, { ...p.style, align: "justifie" }, { w: 210, h: 297 }, { bleed: 0, hasPhoto: false }));
    const words = ops.filter((o) => o.size === ops.find((x) => x.text === "Une")!.size && o.face.bold === false && o.text !== fields.pied);
    const rows = new Map<number, typeof words>();
    for (const w of words) rows.set(Math.round(w.y * 100), [...(rows.get(Math.round(w.y * 100)) ?? []), w]);
    const lines = [...rows.values()];
    expect(lines.length).toBeGreaterThan(1);
    const left = Math.min(...lines[0]!.map((w) => span(w)[0]));
    const right = Math.max(...lines[0]!.map((w) => span(w)[1]));
    const lastRight = Math.max(...lines.at(-1)!.map((w) => span(w)[1]));
    for (const l of lines.slice(0, -1)) expect(Math.max(...l.map((w) => span(w)[1]))).toBeCloseTo(right, 1);
    expect(Math.min(...lines.at(-1)!.map((w) => span(w)[0]))).toBeCloseTo(left, 1);
    expect(lastRight).toBeLessThan(right);
  });

  it("à droite : textes calés sur le bord droit ; ancien style « centre | gauche » toujours lu", () => {
    const p = initialPoster(POSTER_TEMPLATES[0]!);
    const ops = texts(layoutPoster(p.fields, { ...p.style, align: "droite" }, { w: 210, h: 297 }, { bleed: 0, hasPhoto: false }));
    const title = ops.find((o) => o.text.startsWith("SOIRÉE"))!;
    expect(title.align).toBe("right");
    expect(span(title)[1]).toBeGreaterThan(190);
    expect(parseStyle({ ...p.style, align: "gauche" }).align).toBe("gauche");
    expect(() => parseStyle({ ...p.style, align: "diagonale" })).toThrow();
  });
});

describe("Affichage v0.268 : taille libre", () => {
  it("cm, mm et pixels (300 points par pouce) ; bornes contrôlées", () => {
    expect(trimSize("libre", "paysage", { w: 30, h: 80, unit: "cm" })).toEqual({ w: 300, h: 800 });
    expect(trimSize("libre", "portrait", { w: 1080, h: 1350, unit: "px" })).toEqual({ w: 91.44, h: 114.3 });
    expect(parseCustomSize({ w: "21,0".replace(",", "."), h: 29.7, unit: "cm" })).toEqual({ w: 21, h: 29.7, unit: "cm" });
    expect(customSizeSchema.safeParse({ w: 1, h: 10, unit: "cm" }).success).toBe(false);
    expect(customSizeSchema.safeParse({ w: 300, h: 10, unit: "cm" }).success).toBe(false);
    expect(customSizeSchema.safeParse({ w: 100, h: 100, unit: "px" }).success).toBe(false);
    expect(customSizeSchema.safeParse({ w: 10, h: 10, unit: "km" }).success).toBe(false);
    expect(posterFileName("Brunch", "libre", "png", { w: 1080, h: 1350, unit: "px" })).toBe("affiche-brunch-1080x1350px.png");
    expect(sheetLayout("libre", "portrait", { w: 9, h: 5.5, unit: "cm" })?.cols).toBeGreaterThanOrEqual(2);
  });

  it("PDF en taille libre : la page fait la taille saisie", async () => {
    const { fields, style } = initialPoster(POSTER_TEMPLATES[0]!);
    const doc = await PDFDocument.load(await posterPdf(fields, style, null, { format: "libre", orientation: "portrait", custom: { w: 30, h: 80, unit: "cm" }, bleed: 0, marks: false, title: "x" }));
    const mm = (pt: number) => Math.round((pt * 25.4) / 72);
    expect([mm(doc.getPage(0).getWidth()), mm(doc.getPage(0).getHeight())]).toEqual([300, 800]);
  });
});

describe("Affichage v0.268 : décrire l'affiche en une phrase", () => {
  it("soirée match : équipes, date relative, heure, offre, couleur, format", () => {
    const r = readPrompt("Soirée match PSG contre OM samedi 21h, pinte à 5 €, fond bleu marine, A3", TODAY);
    expect(r).toMatchObject({ template: "soiree_match", date: "2026-12-12", time: "21:00", format: "a3", colors: { fond: "#0b2147" } });
    expect(r.fields).toMatchObject({ sous_titre: "PSG – OM", offre: "Pinte à 5 €" });
    const m = readPrompt("match france vs angleterre dans 2 jours à 20h45, texte justifié", TODAY);
    expect(m).toMatchObject({ date: "2026-12-10", time: "20:45", align: "justifie", fields: { sous_titre: "France – Angleterre" } });
  });

  it("happy hour : plage horaire, récurrence, plusieurs prix en lignes", () => {
    const r = readPrompt("Happy hour tous les jours de 18h à 20h, cocktail 7€, planche 12 euros, fond violet accent jaune", TODAY);
    expect(r.template).toBe("happy_hour");
    expect(r.fields.sous_titre).toBe("Tous les jours, de 18 h à 20 h");
    expect(r.fields.lignes).toBe("Cocktail | 7 €\nPlanche | 12 €");
    expect(r.colors).toEqual({ fond: "#5b2a86", accent: "#f2c94c" });
    expect(r.date).toBeUndefined();
  });

  it("taille en pixels, Instagram, police, alignement, photo, textes donnés", () => {
    expect(readPrompt("brunch dimanche 11h30 25€ par personne élégant 1080x1350 px", TODAY)).toMatchObject({
      template: "brunch", date: "2026-12-13", time: "11:30", font: "classique", format: "libre", custom: { w: 1080, h: 1350, unit: "px" }, fields: { offre: "25 € par personne" },
    });
    expect(readPrompt("karaoké vendredi pour instagram, aligné à droite", TODAY)).toMatchObject({ template: "soiree_karaoke", align: "droite", custom: { w: 1080, h: 1350, unit: "px" } });
    expect(readPrompt("titre : Soirée beaujolais ; sous-titre : jeudi soir ; 30 x 80 cm sans photo", TODAY)).toMatchObject({
      fields: { titre: "Soirée beaujolais", sous_titre: "jeudi soir" }, photo: "aucune", custom: { w: 30, h: 80, unit: "cm" },
    });
    expect(readPrompt("affiche 50x70 paysage", TODAY)).toMatchObject({ format: "50x70", orientation: "paysage" });
    expect(readPrompt("Fermeture exceptionnelle du 24 au 26 décembre", TODAY)).toMatchObject({ template: "fermeture", period: true, date: "2026-12-24", fields: { sous_titre: "Du 24 au 26 décembre" } });
    expect(readPrompt("", TODAY).understood).toEqual([]);
    expect(readPrompt("bonjour", TODAY)).toMatchObject({ template: null, understood: [] });
  });

  it("application : modèle changé, bas et retouches gardés, phrase relue à chaque frappe sans cumul", () => {
    const start = initialPoster(POSTER_TEMPLATES.find((t) => t.code === "evenement")!, { footer: "Mon resto · Paris" });
    const base: PosterDoc = { template: "evenement", ...start, style: { ...start.style, sizes: { ...start.style.sizes, titre: 1.3 } }, format: "a4", orientation: "portrait", custom: null, eventDate: null };
    const a = applyPrompt(base, readPrompt("match Lyon contre Lens demain 21h fond noir", TODAY));
    expect(a).toMatchObject({ template: "soiree_match", eventDate: "2026-12-09" });
    expect(a.fields).toMatchObject({ quand: "Mercredi 9 décembre · 21 h", sous_titre: "Lyon – Lens", pied: "Mon resto · Paris", titre: "SOIRÉE MATCH" });
    expect(a.style.colors).toMatchObject({ fond: "#111111", texte: "#ffffff" });
    expect(a.style.sizes.titre).toBe(1.3);
    // La phrase change : on repart de l'affiche de départ, rien ne reste de la version précédente.
    const b = applyPrompt(base, readPrompt("brunch dimanche, 30 x 40 cm", TODAY));
    expect(b).toMatchObject({ template: "brunch", format: "libre", custom: { w: 30, h: 40, unit: "cm" }, eventDate: "2026-12-13" });
    expect(b.style.colors.fond).toBe(POSTER_TEMPLATES.find((t) => t.code === "brunch")!.colors.fond);
    expect(b.fields.sous_titre).not.toContain("Lyon");
    // Sans rien de reconnu : l'affiche de départ, inchangée.
    expect(applyPrompt(base, readPrompt("bonjour", TODAY))).toEqual(base);
  });
});

describe("Affichage v0.270 : fond d'affiche et textes déplacés", () => {
  it("fond sur toute l'affiche (fond perdu compris) puis voile ; la photo de la médiathèque passe en cadre", () => {
    const p = initialPoster(POSTER_TEMPLATES[0]!);
    const ops = layoutPoster(p.fields, { ...p.style, photo: "fond", voile: 0.3 }, { w: 210, h: 297 }, { bleed: 3, hasPhoto: true, hasBackground: true });
    expect(ops[1]).toMatchObject({ k: "background", x: -3, y: -3, w: 216, h: 303 });
    expect(ops[2]).toMatchObject({ k: "rect", opacity: 0.3 });
    expect(ops.filter((o) => o.k === "photo").every((o) => o.k === "photo" && o.w < 210)).toBe(true);
    expect(layoutPoster(p.fields, { ...p.style, voile: 0 }, { w: 210, h: 297 }, { bleed: 0, hasPhoto: false, hasBackground: true }).some((o) => o.k === "rect" && o.opacity !== undefined)).toBe(false);
  });

  it("un bloc déplacé bouge de la fraction demandée et ne sort jamais de l'affiche", () => {
    const p = initialPoster(POSTER_TEMPLATES[0]!, { footer: "Bas" });
    const size = { w: 210, h: 297 };
    const before = blockBoxes(layoutPoster(p.fields, p.style, size, { bleed: 0, hasPhoto: false })).get("titre")!;
    const moved = blockBoxes(layoutPoster(p.fields, { ...p.style, positions: { titre: { x: 0, y: 0.1 } } }, size, { bleed: 0, hasPhoto: false })).get("titre")!;
    expect(moved.y - before.y).toBeCloseTo(29.7, 1);
    for (const pos of [{ x: 1, y: 1 }, { x: -1, y: -1 }]) {
      const ops = layoutPoster(p.fields, { ...p.style, positions: { titre: pos, pied: pos, offre: pos } }, size, { bleed: 0, hasPhoto: false });
      for (const [, r] of blockBoxes(ops)) {
        expect(r.x).toBeGreaterThanOrEqual(-0.01); expect(r.y).toBeGreaterThanOrEqual(-0.01);
        expect(r.x + r.w).toBeLessThanOrEqual(210.01); expect(r.y + r.h).toBeLessThanOrEqual(297.01);
      }
    }
    expect(parseStyle({ ...p.style, positions: { titre: { x: 0, y: 0 }, offre: { x: 0.2, y: 0 } } }).positions).toEqual({ offre: { x: 0.2, y: 0 } });
    expect(() => parseStyle({ ...p.style, positions: { titre: { x: 3, y: 0 } } })).toThrow();
  });
});

describe("Affichage v0.275 : formats Instagram, Facebook et Google", () => {
  it("chaque format de réseau est une taille libre en pixels, reconnue et nommée", () => {
    for (const s of SOCIAL_FORMATS) {
      const c = { w: s.w, h: s.h, unit: "px" as const };
      expect(customSizeSchema.safeParse(c).success, s.code).toBe(true);
      expect(socialFormat(c)?.code).toBe(s.code);
      expect(formatLabel("libre", c)).toBe(s.label);
    }
    expect(new Set(SOCIAL_FORMATS.map((s) => `${s.w}x${s.h}`)).size).toBe(SOCIAL_FORMATS.length);
    expect(socialFormat({ w: 1080, h: 1080, unit: "mm" })).toBeUndefined();
    expect(formatLabel("libre", { w: 30, h: 80, unit: "cm" })).toBe("30 × 80 cm");
  });
  it("la phrase choisit le format du réseau", () => {
    expect(readPrompt("brunch dimanche pour instagram en carré", TODAY).custom).toEqual({ w: 1080, h: 1080, unit: "px" });
    expect(readPrompt("soirée match samedi pour facebook", TODAY).custom).toEqual({ w: 1200, h: 630, unit: "px" });
    expect(readPrompt("couverture d'événement facebook pour le réveillon", TODAY).custom).toEqual({ w: 1920, h: 1005, unit: "px" });
    expect(readPrompt("happy hour en actualité Google", TODAY).custom).toEqual({ w: 1200, h: 900, unit: "px" });
  });
});

describe("Affichage v0.275 : polices gratuites", () => {
  it("chaque police a des chasses pour tout le jeu de caractères, un fichier et une déclaration pour l'aperçu", async () => {
    const { CUSTOM_FONTS, FONT_CHARS } = await import("@/lib/affichage/fonts");
    const { existsSync } = await import("node:fs");
    for (const [code, f] of Object.entries(CUSTOM_FONTS)) {
      expect(f.regular.widths.length, code).toBe([...FONT_CHARS].length);
      expect(f.bold.widths.length, code).toBe([...FONT_CHARS].length);
      expect(f.regular.widths.filter((w) => w > 0).length, code).toBeGreaterThan(200);
      expect(existsSync(`public/fonts/affichage/${f.regular.file}`), code).toBe(true);
      expect(existsSync(`public/fonts/affichage/${f.bold.file}`), code).toBe(true);
      expect(FONT_FACE_CSS).toContain(`'altair-${code}'`);
      expect(POSTER_FONTS[code as keyof typeof POSTER_FONTS].css).toContain(`altair-${code}`);
    }
    // Bebas Neue (affiche) est plus étroite que Helvetica pour le même texte.
    expect(textWidth("SOIRÉE MATCH", 10, { family: "affiche", bold: true })).toBeLessThan(textWidth("SOIRÉE MATCH", 10, { family: "moderne", bold: true }));
    expect(fontFile({ family: "moderne", bold: false })).toBeNull();
    expect(fontFile({ family: "elegante", bold: true })).toBe("/fonts/affichage/elegante-bold.ttf");
    expect(cssWeight({ family: "affiche", bold: true })).toBe(400);
    expect(cssWeight({ family: "elegante", bold: true })).toBe(700);
  });
  it("police du titre à part ; la phrase choisit une police par son nom", () => {
    const st = parseStyle({ ...initialPoster(POSTER_TEMPLATES[0]!).style, font: "moderne", fontTitre: "retro" });
    expect(st.fontTitre).toBe("retro");
    expect(familyOf(st, "titre")).toBe("retro");
    expect(familyOf(st, "lignes")).toBe("moderne");
    expect(parseStyle({ ...st, fontTitre: "moderne" }).fontTitre).toBeUndefined();
    expect(() => parseStyle({ ...st, fontTitre: "comic" })).toThrow(/Police invalide/);
    expect(readPrompt("brunch dimanche, police manuscrite", TODAY).font).toBe("manuscrite");
    expect(readPrompt("plat du jour écriture ardoise", TODAY).font).toBe("ardoise");
    expect(readPrompt("brunch dimanche, police calligraphie", TODAY).font).toBe("calligraphie"); // v0.308
    expect(POSTER_FONT_GROUPS.flatMap((g) => g.fonts).sort()).toEqual(Object.keys(POSTER_FONTS).sort());
    expect(readPrompt("happy hour style rétro", TODAY).font).toBe("classique");
  });
  it("PDF : la police gratuite est intégrée", async () => {
    const t = POSTER_TEMPLATES[0]!;
    const start = initialPoster(t);
    const bytes = await posterPdf(start.fields, { ...start.style, font: "geometrique", fontTitre: "affiche" }, null, { format: "a5", orientation: "portrait", bleed: 0, marks: false, title: "t" });
    const d = await PDFDocument.load(bytes);
    const embedded = d.context.enumerateIndirectObjects().map(([, o]) => o)
      .filter((o): o is PDFDict => o instanceof PDFDict && !!o.get(PDFName.of("FontFile2")))
      .map((o) => String(o.get(PDFName.of("FontName"))));
    expect(embedded.some((n) => /BebasNeue/.test(n))).toBe(true);
    expect(embedded.some((n) => /Montserrat/.test(n))).toBe(true);
  });
});
