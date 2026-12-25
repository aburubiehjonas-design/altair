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
