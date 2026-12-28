import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Tour 71 : la tablette appairée a sa propre mise en page. Les veilleurs ajoutés aux comptes n'y étaient jamais arrivés :
 * la touche « retour » d'Android quittait la page avec la fiche ouverte, et la saisie avec.
 */
const tablette = readFileSync("src/app/(app)/cadre-tablette.tsx", "utf8");
const compte = readFileSync("src/app/(app)/layout.tsx", "utf8");
const veilleurs = (source: string) =>
  new Set(
    [...source.matchAll(/<Suspense fallback=\{null\}>([\s\S]*?)<\/Suspense>/g)].flatMap((m) =>
      [...m[1]!.matchAll(/<([A-Z]\w+)/g)].map((x) => x[1]!),
    ),
  );

/** Liés à une session de compte ou au choix du restaurant : une tablette n'a ni l'un ni l'autre. */
const COMPTE_SEULEMENT = ["SessionWatch", "RestaurantWatch", "LienHorsAcces"];

describe("la tablette appairée a les mêmes veilleurs qu'un compte", () => {
  it("les deux mises en page sont bien trouvées", () => {
    expect(compte).toContain("if (s.tablet) return cadreTablette(");
    expect(veilleurs(tablette)).toContain("BackCloses");
    expect(veilleurs(compte)).toContain("BackCloses");
  });
  it("aucun veilleur n'est réservé aux comptes sans raison", () => {
    const presents = veilleurs(tablette);
    const absents = [...veilleurs(compte)].filter((v) => !presents.has(v) && !COMPTE_SEULEMENT.includes(v));
    expect(absents).toEqual([]);
  });
  it("Mon espace a ceux qui ferment une fenêtre, montrent une réponse et gardent la position (C11-187)", () => {
    const espace = veilleurs(readFileSync("src/app/mon-planning/layout.tsx", "utf8"));
    for (const v of ["BackCloses", "ShowReply", "FocusOnScreen", "KeepFolds", "KeepScroll"])
      expect(espace, v).toContain(v);
  });
  it("tirer vers le bas actualise aussi la tablette dans l'appli des stores", () => {
    expect(tablette).toContain("<PullToRefresh />");
  });
  it("tirer sans réseau ne remplace pas un écran encore utilisable", () => {
    const tirer = readFileSync("src/components/shell/pull-to-refresh.tsx", "utf8");
    expect(tirer).toMatch(/navigator\.onLine\) rechargerEnGardant\(\)/);
  });
  it("la recherche s'arrête sous le bandeau des prénoms", () => {
    expect(readFileSync("src/components/shell/search-on-top.tsx", "utf8")).toContain("header,[data-haccp-who]");
  });
});
