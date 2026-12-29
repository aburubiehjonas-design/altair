import { existsSync, globSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ficheDuRestaurant, switchBack } from "@/lib/web/switch-back";
import { pathHidden, viewOf } from "@/lib/modules/packs";

describe("retour après changement de restaurant", () => {
  it("garde la rubrique, jamais un identifiant, une adresse externe ou la console", () => {
    expect(switchBack("/planning")).toBe("/planning");
    expect(switchBack("/haccp/temperatures")).toBe("/haccp/temperatures");
    expect(switchBack("/equipe/3f2b8c1e-1a2b-4c3d-8e9f-0a1b2c3d4e5f/contrat")).toBe("/equipe");
    expect(switchBack("/achats/commandes/123")).toBe("/achats/commandes");
    expect(switchBack("/plateforme/abc")).toBe("/");
    expect(switchBack("https://exemple.fr")).toBe("/");
    expect(switchBack("//exemple.fr")).toBe("/");
    expect(switchBack(null)).toBe("/");
    expect(switchBack("/planning?e=1")).toBe("/");
  });
});

describe("changer de restaurant depuis une fiche (C07-232)", () => {
  const A = "3f2b8c1e-1a2b-4c3d-8e9f-0a1b2c3d4e5f";
  const B = "7cb7dfd8-cb1f-4505-98d0-3c7714739b6b";
  const fiche = `/administration/etablissements/${A}`;

  it("aucune rubrique ne mène à une page introuvable une fois l'identifiant retiré", () => {
    const racine = "src/app/(app)";
    const pages = globSync(`${racine}/**/page.tsx`).map((f) => f.replaceAll("\\", "/").slice(racine.length));
    // « ouvrir » et « [[...rest]] » redirigent aussitôt : on ne reste jamais dessus.
    const fiches = pages.filter((p) => /\/\[\w+\]/.test(p) && !/^\/(plateforme|notifications\/ouvrir)\//.test(p));
    expect(fiches.length).toBeGreaterThan(20);
    const perdues = fiches.filter((p) => {
      const back = switchBack(p.replace("/page.tsx", "").replace(/\[\w+\]/g, A));
      return !existsSync(`${racine}${back}/page.tsx`);
    });
    expect(perdues).toEqual([]);
  });

  it("les réglages d'un restaurant s'ouvrent sur ceux du restaurant choisi, même onglet", () => {
    expect(ficheDuRestaurant(fiche, `${fiche}?onglet=employeur&e=${A}`, B)).toBe(
      `/administration/etablissements/${B}?onglet=employeur`,
    );
    expect(ficheDuRestaurant(fiche, fiche, B)).toBe(`/administration/etablissements/${B}`);
  });

  it("jamais la page de suppression du restaurant choisi, ni une autre adresse", () => {
    expect(ficheDuRestaurant(`${fiche}/supprimer`, `${fiche}/supprimer?onglet=x`, B)).toBe(
      `/administration/etablissements/${B}`,
    );
    expect(ficheDuRestaurant(fiche, `${fiche}?onglet=%2F%2Fexemple.fr`, B)).toBe(`/administration/etablissements/${B}`);
    expect(ficheDuRestaurant(fiche, null, "all")).toBeNull();
    expect(ficheDuRestaurant("/planning", null, B)).toBeNull();
    expect(switchBack(fiche)).toBe("/administration");
  });
});

describe("assistance du super-administrateur (pôles retirés, v0.525)", () => {
  it("voit le compte du client entier, Administration comprise", () => {
    const view = viewOf({ modulePacks: ["rh"] });
    expect(pathHidden("/administration", view)).toBe(false);
    expect(pathHidden("/planning", view)).toBe(false);
  });
});
