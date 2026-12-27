import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EstablishmentScope } from "@/app/(app)/administration/establishment-scope";
import { lieux } from "@/lib/format/lieux";

const ests = Array.from({ length: 10 }, (_, i) => ({ id: `e${i}`, name: `Restaurant ${i}` }));
const rendu = (p: { all: boolean; selected: string[]; restricted: boolean }) =>
  renderToStaticMarkup(createElement(EstablishmentScope, { ests, ...p }));
const liste = (html: string) => html.match(/<div[^>]*data-establishment-choice[^>]*>/)![0];

/** Audit 360° chantier 07, C07-123 : sous « Tous », les cases visibles laissaient croire à un accès limité. */
describe("établissements d'un membre", () => {
  it("cache la liste sous « Tous » et la montre sous « Seulement certains »", () => {
    expect(liste(rendu({ all: true, selected: [], restricted: false }))).toContain("hidden");
    expect(liste(rendu({ all: false, selected: ["e2"], restricted: false }))).not.toContain("hidden");
  });

  it("montre toujours la liste à un administrateur au périmètre limité, sans lui proposer « Tous »", () => {
    const html = rendu({ all: true, selected: [], restricted: true });
    expect(liste(html)).not.toContain("hidden");
    expect(html).not.toContain('value="tous"');
  });

  it("met les établissements déjà donnés en tête et dit combien sont choisis", () => {
    const html = rendu({ all: false, selected: ["e7"], restricted: false });
    expect(html.indexOf("Restaurant 7")).toBeLessThan(html.indexOf("Restaurant 0"));
    expect(html.replace(/<!-- -->/g, "")).toContain("1 sur 10");
  });
});

describe("grand groupe", () => {
  it("propose de tout cocher dès que la liste se cherche, jamais pour quelques restaurants (C07-162)", () => {
    expect(rendu({ all: false, selected: [], restricted: false })).toContain("Tout cocher");
    const petit = createElement(EstablishmentScope, {
      ests: ests.slice(0, 2),
      all: false,
      selected: [],
      restricted: false,
    });
    expect(renderToStaticMarkup(petit)).not.toContain("Tout cocher");
  });
});

/** C07-124 : 60 noms de restaurants remplissaient l'en-tête de la fiche. */
describe("lieux d'une personne", () => {
  it("garde les noms d'un petit groupe et compte le reste d'un grand", () => {
    expect(lieux([])).toBe("");
    expect(lieux(["A", "B", "C", "D"])).toBe("A, B, C, D");
    expect(lieux(["A", "B", "C", "D", "E"])).toBe("A, B, C et 2 autres");
  });
});
