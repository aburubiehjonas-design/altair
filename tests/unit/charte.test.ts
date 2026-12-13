import { describe, expect, it } from "vitest";
import { POSTER_TEMPLATES, initialPoster, layoutPoster, parseStyle } from "@/lib/affichage/rules";
import { DECLINAISONS, brandSwatches, declinaisonFileName, declinaisonPixels, declinaisonSize, followsBrand, paletteFromLogo, posterFontOf, withBrand, type BrandKit } from "@/lib/charte/rules";
import { contrastRatio } from "@/lib/studio/rules";
import { analyse, retouche } from "@/lib/images/retouche";

const kit: BrandKit = { configured: true, background: "#0c3974", primary: "#c42f33", text: "#ffffff", posterFont: "geometrique", posterFontTitre: "chic", hasLogo: true };

describe("Ma charte : style des affiches", () => {
  it("pose couleurs, polices et logo de la charte, style toujours valide", () => {
    const start = initialPoster(POSTER_TEMPLATES.find((t) => t.code === "brunch")!);
    const s = withBrand(start.style, kit);
    expect(s.colors).toEqual({ fond: "#0c3974", texte: "#ffffff", accent: "#c42f33" });
    expect(s.font).toBe("geometrique");
    expect(s.fontTitre).toBe("chic");
    expect(s.logo).toBe(true);
    expect(() => parseStyle(s)).not.toThrow();
    expect(followsBrand(s, kit)).toBe(true);
    expect(followsBrand(start.style, kit)).toBe(false);
  });
  it("garde le texte lisible et l'accent visible", () => {
    const s = withBrand(initialPoster(POSTER_TEMPLATES[0]!).style, { ...kit, background: "#f6efe3", text: "#f0e8dc", primary: "#f6efe4", posterFontTitre: null });
    expect(contrastRatio(s.colors.fond, s.colors.texte)).toBeGreaterThanOrEqual(4.5);
    expect(s.colors.accent).toBe(s.colors.texte);
    expect(s.fontTitre).toBeUndefined();
  });
  it("déduit la police d'affiche de l'ancienne police du Studio", () => {
    expect(posterFontOf("moderne")).toBe("moderne");
    expect(posterFontOf("elegant")).toBe("elegante");
    expect(posterFontOf("classique", "retro")).toBe("retro");
    expect(posterFontOf("classique", "inconnue")).toBe("classique");
  });
  it("pastilles sans doublon", () => expect(brandSwatches({ background: "#FFFFFF", primary: "#c42f33", text: "#ffffff" })).toEqual(["#c42f33", "#ffffff"]));
});

describe("Un visuel, tous les formats", () => {
  it("story, carré, portrait, Facebook et Google au pixel près ; A4 et A6 à 150 points par pouce", () => {
    const px = Object.fromEntries(DECLINAISONS.map((d) => [d.code, declinaisonPixels(d)]));
    expect(px.story).toEqual({ w: 1080, h: 1920 });
    expect(px.carre).toEqual({ w: 1080, h: 1080 });
    expect(px.google).toEqual({ w: 1200, h: 900 });
    expect(px.a4).toEqual({ w: 1240, h: 1754 });
    expect(px.a6!.w).toBeLessThan(px.a4!.w);
  });
  it("chaque format garde tous les textes dans l'image", () => {
    const t = POSTER_TEMPLATES.find((x) => x.code === "soiree_match")!;
    const p = initialPoster(t);
    const fields = { ...p.fields, sous_titre: "France – Angleterre", offre: "Pinte 5 €" };
    for (const d of DECLINAISONS) {
      const size = declinaisonSize(d);
      const ops = layoutPoster(fields, withBrand(p.style, kit), size, { bleed: 0, hasPhoto: false, hasLogo: true });
      const texts = ops.filter((o) => o.k === "text");
      expect(texts.length, d.code).toBeGreaterThan(2);
      for (const o of texts) if (o.k === "text") { expect(o.y, d.code).toBeGreaterThan(0); expect(o.y, d.code).toBeLessThanOrEqual(size.h); }
    }
  });
  it("nomme les fichiers simplement", () => expect(declinaisonFileName("Soirée jazz !", "story")).toBe("soiree-jazz-story.png"));
});

describe("Couleurs tirées du logo", () => {
  const px = (colors: [number, number, number, number][], counts: number[]) => new Uint8ClampedArray(colors.flatMap((c, i) => Array.from({ length: counts[i]! }, () => c).flat()));
  it("logo bleu marine et rouge sur fond transparent : fond marine, couleur rouge, texte blanc", () => {
    const p = paletteFromLogo(px([[12, 57, 116, 255], [196, 47, 51, 255], [0, 0, 0, 0]], [500, 200, 300]))!;
    expect(p.background).toMatch(/^#0[0-9a-f]3[0-9a-f]7[0-9a-f]$/);
    expect(p.primary).toBe("#c42f33");
    expect(p.text).toBe("#ffffff");
  });
  it("logo clair : fond ivoire et texte sombre lisible", () => {
    const p = paletteFromLogo(px([[217, 164, 65, 255], [255, 255, 255, 255], [40, 30, 20, 255]], [300, 600, 100]))!;
    expect(p.background).toBe("#fbf9f4");
    expect(p.primary).toBe("#d9a441");
    expect(contrastRatio(p.background, p.text)).toBeGreaterThanOrEqual(4.5);
  });
  it("logo tout blanc ou transparent : rien de proposé", () => expect(paletteFromLogo(px([[255, 255, 255, 255], [0, 0, 0, 0]], [10, 10]))).toBeNull());
});

describe("Retouche naturelle", () => {
  const image = (w: number, h: number, f: (x: number, y: number) => [number, number, number]) => {
    const d = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [r, g, b] = f(x, y); d.set([r, g, b, 255], (y * w + x) * 4); }
    return d;
  };
  const mean = (d: Uint8ClampedArray, c: number) => { let s = 0; for (let i = c; i < d.length; i += 4) s += d[i]!; return s / (d.length / 4); };

  it("photo terne et sombre : plus de contraste et plus claire, sans brûler", () => {
    const d = image(40, 30, (x) => { const v = 50 + Math.round((x / 39) * 90); return [v, v - 5, v - 10]; });
    const out = retouche(d, 40, 30).data;
    expect(mean(out, 1)).toBeGreaterThan(mean(d, 1));
    const rgb = out.filter((_, i) => i % 4 !== 3);
    expect(Math.max(...rgb)).toBeGreaterThan(160);
    expect(Math.max(...rgb)).toBeLessThan(255);
    expect(Math.min(...rgb)).toBeLessThan(45);
    expect(analyse(d).gamma).toBeGreaterThan(1);
  });
  it("dominante jaune corrigée de 10 % au plus", () => {
    const d = image(64, 8, (x) => { const v = x * 4; return [v, Math.round(v * 0.9), Math.round(v * 0.5)]; });
    const g = analyse(d).gains;
    expect(g[2]).toBe(1.1);
    expect(g[0]).toBe(0.9);
    const out = retouche(d, 64, 8).data;
    expect(mean(out, 2) / mean(out, 0)).toBeGreaterThan(mean(d, 2) / mean(d, 0));
  });
  it("force 0 : photo inchangée, transparence gardée", () => {
    const d = image(10, 10, (x, y) => [x * 20, y * 20, 100]);
    d[3] = 7;
    const out = retouche(d, 10, 10, 0).data;
    expect([...out]).toEqual([...d]);
  });
  it("photo déjà bien exposée : changement léger", () => {
    const d = image(30, 30, (x, y) => [(x * 8 + y) % 256, (y * 8 + 30) % 256, (x * 5 + y * 3) % 256]);
    const out = retouche(d, 30, 30).data;
    let diff = 0; for (let i = 0; i < d.length; i++) diff += Math.abs(out[i]! - d[i]!);
    expect(diff / d.length).toBeLessThan(25);
  });
});
