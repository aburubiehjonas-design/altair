import { describe, expect, it } from "vitest";
import {
  STUDIO_FORMATS,
  approxMeasure,
  contrastRatio,
  emptyContent,
  exportFileName,
  formatPrice,
  layoutVisual,
  missingFields,
  parseContent,
  readableOn,
  shortAuthor,
  suggestCaption,
  visualTitle,
  wrapText,
  type Brand,
  type StudioContent,
} from "@/lib/studio/rules";

const brand: Brand = {
  name: "Le Soleil d'Or",
  handle: "lesoleildor",
  contact: "Paris 11e",
  background: "#1f2a24",
  primary: "#d9a441",
  text: "#fbf7ee",
  font: "classique",
  hasLogo: false,
};
const sp = (t: string | null) => t?.replace(/[\u00a0\u202f]/g, " ") ?? null;
const texts = (ops: ReturnType<typeof layoutVisual>["ops"]) =>
  ops.flatMap((o) => (o.k === "text" ? [sp(o.text)!] : []));

describe("studio : contenus", () => {
  it("prix : chaîne décimale, virgule acceptée, affichage français, jamais de flottant", () => {
    expect(parseContent("plat", { name: "Tartare", price: "19,5" }).data).toMatchObject({ price: "19.5" });
    expect(sp(formatPrice("19.5"))).toBe("19,50 €");
    expect(sp(formatPrice("18"))).toBe("18 €");
    expect(formatPrice(null)).toBeNull();
    expect(() => parseContent("plat", { name: "X", price: "12,345" })).toThrow(/Prix invalide/);
    expect(() => parseContent("plat", { name: "X", price: "-3" })).toThrow(/Prix invalide/);
  });
  it("menu : lignes vides retirées, éléments manquants listés", () => {
    const c = parseContent("menu_du_jour", {
      heading: "Menu du jour",
      items: [
        { label: "Entrée", name: "Velouté" },
        { label: null, name: null, price: null },
      ],
      offers: [{ label: "Entrée + plat", price: null }],
    });
    expect(c.template === "menu_du_jour" && c.data.items).toHaveLength(1);
    expect(missingFields(c, false)).toEqual(["le prix de la formule 1"]);
    expect(missingFields(emptyContent("menu_du_jour"), false)).toContain("au moins un plat");
  });
  it("plat sans photo : il faut au moins une description ; événement : titre et date", () => {
    expect(
      missingFields(
        { template: "plat", data: { name: "Tartare", description: null, price: null, badge: null } },
        false,
      ),
    ).toEqual(["une photo ou une description"]);
    expect(
      missingFields({ template: "plat", data: { name: "Tartare", description: null, price: null, badge: null } }, true),
    ).toEqual([]);
    expect(missingFields(emptyContent("evenement"), false)).toEqual(["le titre", "la date et l'heure"]);
  });
  it("avis : le nom du client est raccourci, la note est bornée", () => {
    expect(shortAuthor("Marie Dupont")).toBe("Marie D.");
    expect(shortAuthor("Jean-Pierre de la Tour")).toBe("Jean-Pierre T.");
    expect(shortAuthor("  ")).toBeNull();
    expect(shortAuthor("Claire (Lyon)")).toBe("Claire");
    expect(() => parseContent("avis", { text: "Super", rating: 6 })).toThrow(/Note/);
    expect(visualTitle(parseContent("avis", { text: "Super", rating: 5, author: "Marie Dupont" }))).toBe(
      "Avis 5 ★ de Marie D.",
    );
  });
  it("légende proposée et nom de fichier", () => {
    const c: StudioContent = {
      template: "plat",
      data: { name: "Tartare de bœuf", description: "Frites maison", price: "19.50", badge: "Nouveau" },
    };
    const cap = sp(suggestCaption(c, brand))!;
    expect(cap).toMatch(/^Nouveau : Tartare de bœuf \(19,50 €\)\nFrites maison/);
    expect(cap).toContain("#LeSoleildOr");
    expect(cap.endsWith("Paris 11e · @lesoleildor")).toBe(true);
    expect(exportFileName(c, "story", "2026-11-29")).toBe("tartare-de-boeuf-story-2026-11-29.png");
  });
});

describe("studio : couleurs et texte", () => {
  it("contraste WCAG et texte lisible sur la couleur principale", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 0);
    expect(readableOn("#d9a441")).toBe("#111111");
    expect(readableOn("#14213d")).toBe("#ffffff");
  });
  it("retour à la ligne et troncature avec « … »", () => {
    const font = "400 20px serif";
    const w = wrapText("un deux trois quatre cinq six sept huit neuf dix", 100, font, approxMeasure);
    expect(w.lines.length).toBeGreaterThan(2);
    for (const l of w.lines) expect(approxMeasure(l, font)).toBeLessThanOrEqual(100);
    const t = wrapText("un deux trois quatre cinq six sept huit neuf dix", 100, font, approxMeasure, 2);
    expect(t.truncated).toBe(true);
    expect(t.lines).toHaveLength(2);
    expect(t.lines[1]!.endsWith("…")).toBe(true);
  });
});

describe("studio : mise en page", () => {
  const all: StudioContent[] = [
    {
      template: "menu_du_jour",
      data: {
        heading: "Menu du jour",
        date: "Mardi 2 décembre",
        items: [
          { label: "Entrée", name: "Velouté de potimarron", description: "Crème fouettée", price: "8" },
          { label: "Plat", name: "Joue de bœuf", description: null, price: "19.50" },
          { label: "Dessert", name: "Tarte Tatin", description: null, price: "7" },
        ],
        offers: [{ label: "Entrée + plat", price: "24" }],
        note: "Midi uniquement",
      },
    },
    {
      template: "plat",
      data: { name: "Tartare de bœuf", description: "Frites maison", price: "19.50", badge: "Nouveau" },
    },
    {
      template: "evenement",
      data: {
        title: "Soirée jazz",
        when: "Samedi 13 décembre · 20 h",
        description: "Concert live",
        cta: "Réservez votre table",
      },
    },
    {
      template: "avis",
      data: { text: "Accueil chaleureux, cuisine délicieuse.", author: "Marie Dupont", rating: 5, source: "Google" },
    },
  ];
  it.each(STUDIO_FORMATS.map((f) => f.code))("format %s : taille exacte, tout reste dans l'image", (format) => {
    for (const content of all)
      for (const hasPhoto of [false, true]) {
        const l = layoutVisual({ content, format, brand, hasPhoto, measure: approxMeasure });
        const f = STUDIO_FORMATS.find((x) => x.code === format)!;
        expect([l.width, l.height]).toEqual([f.w, f.h]);
        for (const o of l.ops)
          if (o.k === "text") {
            expect(o.y, `${content.template} ${format} « ${o.text} »`).toBeGreaterThan(0);
            expect(o.y).toBeLessThanOrEqual(f.h);
            const w = approxMeasure(o.text, o.font);
            const x0 = o.align === "center" ? o.x - w / 2 : o.align === "right" ? o.x - w : o.x;
            expect(x0, `${content.template} ${format} « ${o.text} »`).toBeGreaterThanOrEqual(-1);
            expect(x0 + w).toBeLessThanOrEqual(f.w + 1);
          }
      }
  });
  it("textes saisis, prix formatés, pied avec le compte Instagram", () => {
    const l = layoutVisual({ content: all[0]!, format: "carre", brand, hasPhoto: false, measure: approxMeasure });
    const t = texts(l.ops);
    expect(t).toEqual(
      expect.arrayContaining([
        "Menu du jour",
        "Mardi 2 décembre",
        "Velouté de potimarron",
        "19,50 €",
        "8 €",
        "Entrée + plat  ·  24 €",
        "@lesoleildor   ·   Paris 11e",
      ]),
    );
    expect(t.join(" ")).not.toMatch(/0,00|NaN|undefined/);
  });
  it("avis : 5 étoiles dont la note en couleur principale ; photo et logo dessinés seulement s'ils existent", () => {
    const l = layoutVisual({
      content: { template: "avis", data: { text: "Bien", author: null, rating: 4, source: null } },
      format: "carre",
      brand,
      hasPhoto: false,
      measure: approxMeasure,
    });
    const stars = l.ops.filter((o) => o.k === "star");
    expect(stars).toHaveLength(5);
    expect(stars.filter((s) => s.k === "star" && s.fill === brand.primary)).toHaveLength(4);
    expect(l.ops.some((o) => o.k === "image")).toBe(false);
    const p = layoutVisual({
      content: all[1]!,
      format: "portrait",
      brand: { ...brand, hasLogo: true },
      hasPhoto: true,
      measure: approxMeasure,
    });
    expect(p.ops.filter((o) => o.k === "image").map((o) => o.k === "image" && o.src)).toEqual(["photo"]);
    const n = layoutVisual({
      content: all[2]!,
      format: "portrait",
      brand: { ...brand, hasLogo: true },
      hasPhoto: false,
      measure: approxMeasure,
    });
    expect(n.ops.filter((o) => o.k === "image").map((o) => o.k === "image" && o.src)).toEqual(["logo"]);
  });
  it("texte trop long : signalé et raccourci", () => {
    const l = layoutVisual({
      content: {
        template: "evenement",
        data: { title: "Soirée", when: "Samedi", description: "très long texte ".repeat(40), cta: null },
      },
      format: "facebook",
      brand,
      hasPhoto: false,
      measure: approxMeasure,
    });
    expect(l.overflow).toBe(true);
    expect(texts(l.ops).some((t) => t.endsWith("…"))).toBe(true);
  });
});
