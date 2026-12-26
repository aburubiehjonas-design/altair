import { readFileSync } from "node:fs";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Ensuite } from "@/components/ui/ensuite";
import { cibleAncre, montreCible } from "@/lib/web/ancre";
import { estUnRetour, oublieLeRetour, retourVers, suisLesRetours } from "@/lib/web/retour-arriere";

const lis = (f: string) => readFileSync(f, "utf8");

/** Audit 360°, chantier 10, tour 17 : le haut des longues pages s'affiche avant le reste. */
describe("Ensuite (bas de page dessiné juste après le haut)", () => {
  it("envoie tout le contenu depuis le serveur : première ouverture, impression, sans JavaScript", () => {
    const html = renderToStaticMarkup(
      createElement(Ensuite, {} as ComponentProps<typeof Ensuite>, createElement("p", null, "Plats vendus")),
    );
    expect(html).toBe("<p>Plats vendus</p>");
  });

  it("montre tous les salariés de la semaine pointée, les dix premiers d'abord (tour 18)", () => {
    const page = lis("src/app/(app)/pointeuse/semaine/page.tsx");
    expect(page).toContain("rows.slice(0, 10).map(dessine)");
    expect(page).toContain("rows.slice(10).map(dessine)");
    expect(page).not.toContain("w.rows.map((r) => {");
  });
});

/** Tour 46 : au téléphone, seul ce qui se voit d'abord ; un écran plus large montre déjà ces lignes. */
describe("Ensuite réservé au téléphone", () => {
  it("envoie quand même tout le contenu depuis le serveur", () => {
    const html = renderToStaticMarkup(
      createElement(Ensuite, { telephone: true } as ComponentProps<typeof Ensuite>, createElement("p", null, "Stock")),
    );
    expect(html).toBe("<p>Stock</p>");
  });

  it("n'attend pas sur un écran plus large qu'un téléphone", () => {
    expect(lis("src/components/ui/ensuite.tsx")).toContain("(telephone && !petitEcran())");
  });

  it("garde toutes les lignes : le début et la suite partent de la même liste", () => {
    const inventaires = lis("src/app/(app)/stocks/inventaires/page.tsx");
    expect(inventaires).toContain("jours.slice(0, 3).map(jour)");
    expect(inventaires).toContain("jours.slice(3).map(jour)");
    const mercuriales = lis("src/app/(app)/achats/mercuriales/mercuriales-tableau.tsx");
    expect(mercuriales).toContain("lignes.slice(0, 10)");
    expect(mercuriales).toContain("lignes.slice(10)");
    const planning = lis("src/app/(app)/planning/week-table.tsx");
    expect(planning).toContain("first.slice(0, cutPhone)");
    expect(planning).toContain("first.slice(cutPhone)");
  });
});

/** Tour 49 : le tableau d'ordinateur, caché au téléphone, n'y retarde plus le haut de la page. */
it.each([
  ["src/app/(app)/achats/receptions/reception-lists.tsx", "data-reception-table"],
  ["src/app/(app)/equipe/equipe-liste.tsx", "data-team-list"],
  ["src/app/(app)/haccp/temperatures/page.tsx", 'className="hidden overflow-x-auto sm:block"'],
  ["src/app/(app)/menus/page.tsx", 'className="hidden lg:block"'],
])("%s : le tableau caché est dessiné ensuite, à l'intérieur de la partie cachée", (fichier, cadre) => {
  const page = lis(fichier);
  const debut = page.indexOf(cadre);
  expect(debut).toBeGreaterThan(-1);
  const ensuite = page.indexOf("<Ensuite telephone>", debut);
  expect(ensuite).toBeGreaterThan(debut);
  expect(page.indexOf("<table", debut) === -1 || page.indexOf("<table", debut) > ensuite).toBe(true);
});

describe("retour en arrière", () => {
  beforeEach(() => {
    oublieLeRetour();
    vi.unstubAllGlobals();
  });

  it("reconnaît la page rouverte, et elle seule", () => {
    const location = { pathname: "/planning" } as Location;
    const ecoute = vi.fn();
    vi.stubGlobal("window", { location });
    suisLesRetours({ location, addEventListener: ecoute });
    expect(ecoute.mock.calls[0]![0]).toBe("popstate");
    expect(estUnRetour()).toBe(false);
    location.pathname = "/finance/benefice";
    ecoute.mock.calls[0]![1]();
    expect(retourVers()).toBe("/finance/benefice");
    expect(estUnRetour()).toBe(true);
    location.pathname = "/ventes";
    expect(estUnRetour()).toBe(false);
  });

  it("est suivi avant l'écran : inscrit après l'écouteur de Next.js, il prévenait trop tard", () => {
    expect(lis("src/instrumentation-client.ts")).toMatch(/^suisLesRetours\(window\);$/m);
  });
});

describe("lien vers un endroit précis de la page", () => {
  it("ouvre les parties repliées, l'une dans l'autre, et amène la cible à l'écran", () => {
    const dehors = { open: false, parentElement: { closest: () => null } };
    const dedans = { open: false, parentElement: { closest: () => dehors } };
    const cible = { closest: () => dedans, scrollIntoView: vi.fn() };
    vi.stubGlobal("window", { location: { hash: "#deposer" } });
    vi.stubGlobal("document", { getElementById: (id: string) => (id === "deposer" ? cible : null) });
    expect(cibleAncre()).toBe(cible);
    montreCible(cible as unknown as HTMLElement);
    expect([dedans.open, dehors.open]).toEqual([true, true]);
    expect(cible.scrollIntoView).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
  });
});
