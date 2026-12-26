import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const lit = (f: string) => readFileSync(f, "utf8");

/** Résultats d'une recherche cachés par le clavier du téléphone (audit 360°, chantier 11, lot 23). */
describe("chercher au téléphone : les résultats se voient", () => {
  it("vaut pour toutes les pages de l'application", () => {
    expect(lit("src/app/(app)/layout.tsx")).toContain("<SearchOnTop />");
  });
  it("ne garde jamais les mots cherchés dans le navigateur", () => {
    const code = lit("src/components/shell/search-on-top.tsx");
    expect(code.match(/sessionStorage\.setItem\([^)]*\)/g)).toEqual(["sessionStorage.setItem(TEMOIN, ecrit)"]);
    expect(code.match(/\btemoin\([^)]+\)(?! *:)/g)?.filter((x) => !x.includes("?"))).toEqual([
      "temoin(location.pathname)",
    ]);
  });
  it("commande fournisseur : une phrase quand rien ne correspond", () => {
    expect(lit("src/app/(app)/achats/commandes/editeur-lignes.tsx")).toContain("Aucun produit ne correspond à");
  });
});
