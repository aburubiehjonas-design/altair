import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { POSTER_TEMPLATES, initialPoster } from "@/lib/affichage/rules";
import { PosterThumb } from "@/components/affichage/poster-thumb";

describe("Affichage v0.276 : vignettes des modèles", () => {
  it("chaque modèle se dessine avec son fond, son titre et ses couleurs", () => {
    for (const t of POSTER_TEMPLATES) {
      const start = initialPoster(t);
      const svg = renderToStaticMarkup(createElement(PosterThumb, { fields: start.fields, style: start.style, photo: t.photo !== "aucune" }));
      expect(svg, t.code).toMatch(/^<svg[^>]*viewBox="0 0 210 297"/);
      expect(svg, t.code).toContain(`fill="${start.style.colors.fond}"`);
      const firstTitleWord = start.fields.titre.split(/\s+/)[0]!.replace(/&/g, "&amp;").replace(/'/g, "&#x27;");
      expect(svg, t.code).toContain(firstTitleWord);
    }
  });
  it("format paysage et taille libre : le cadre suit le format", () => {
    const start = initialPoster(POSTER_TEMPLATES[0]!);
    expect(renderToStaticMarkup(createElement(PosterThumb, { fields: start.fields, style: start.style, format: "a4", orientation: "paysage" }))).toContain('viewBox="0 0 297 210"');
    expect(renderToStaticMarkup(createElement(PosterThumb, { fields: start.fields, style: start.style, format: "libre", custom: { w: 1080, h: 1080, unit: "px" } }))).toMatch(/viewBox="0 0 91\.4\d* 91\.4/);
  });
});
