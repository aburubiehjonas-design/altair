import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TeamAllergens } from "@/app/(app)/haccp/allergenes/team-allergens";

/** Audit 360°, chantier 11, tour 90 : avec 2 000 produits ou 400 plats, un geste ne fige plus l'écran d'un téléphone modeste. */
const plat = (name: string, courseLabel: string) => ({
  id: name,
  name,
  courseLabel,
  contains: [],
  traces: [],
  undeclared: [],
});

describe("gestes sur les très longues listes", () => {
  it("Allergènes en salle : rubriques dans l'ordre de la carte, plats par nom, accents compris", () => {
    const dishes = [plat("Tarte", "Entrées"), plat("Zeste", "Desserts"), plat("Éclair", "Desserts")];
    const html = renderToStaticMarkup(createElement(TeamAllergens, { dishes }));
    const places = ["Entrées", "Tarte", "Desserts", "Éclair", "Zeste"].map((t) => html.indexOf(`>${t}<`));
    expect(places.every((p) => p > 0)).toBe(true);
    expect(places).toEqual([...places].sort((a, b) => a - b));
  });
  it("Allergènes en salle : les plats hors de l'écran ne sont pas dessinés", () => {
    const css = readFileSync("src/app/(app)/haccp/haccp.css", "utf8");
    expect(css).toMatch(/\[data-team-allergens\] ul > li,[^}]*content-visibility: auto/);
    expect(css).toMatch(/\[data-team-allergens\] ul,[^}]*contain: inline-size/);
  });
  it("choix d'un produit : la lettre tapée s'affiche sans attendre la liste", () => {
    const source = readFileSync("src/components/purchasing/product-picker.tsx", "utf8");
    expect(source).toContain("useDeferredValue(tape)");
    expect(source).toContain("value={tape}");
  });
});
