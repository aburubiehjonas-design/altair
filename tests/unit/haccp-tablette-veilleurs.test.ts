import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Tour 71 : la tablette appairée a sa propre mise en page. Les veilleurs ajoutés aux comptes n'y étaient jamais arrivés :
 * la touche « retour » d'Android quittait la page avec la fiche ouverte, et la saisie avec.
 */
const code = readFileSync("src/app/(app)/layout.tsx", "utf8");
const debut = code.indexOf("if (s.tablet) {");
const fin = code.indexOf("const limited = ");
const tablette = code.slice(debut, fin);
const compte = code.slice(fin);
const veilleurs = (source: string) =>
  new Set(
    [...source.matchAll(/<Suspense fallback=\{null\}>([\s\S]*?)<\/Suspense>/g)].flatMap((m) =>
      [...m[1]!.matchAll(/<([A-Z]\w+)/g)].map((x) => x[1]!),
    ),
  );

/** Liés à une session de compte ou au choix du restaurant : une tablette n'a ni l'un ni l'autre. */
const COMPTE_SEULEMENT = ["SessionWatch", "RestaurantWatch"];

describe("la tablette appairée a les mêmes veilleurs qu'un compte", () => {
  it("les deux mises en page sont bien trouvées", () => {
    expect(debut).toBeGreaterThan(0);
    expect(fin).toBeGreaterThan(debut);
    expect(veilleurs(compte)).toContain("BackCloses");
  });
  it("aucun veilleur n'est réservé aux comptes sans raison", () => {
    const presents = veilleurs(tablette);
    const absents = [...veilleurs(compte)].filter((v) => !presents.has(v) && !COMPTE_SEULEMENT.includes(v));
    expect(absents).toEqual([]);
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
