import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Audit 360° C11-074 : en lecture seule, le catalogue demandait le panier partagé dès l'ouverture. Cette action exige
 * « gérer les achats » : la page partait vers « Accès refusé » une seconde après son affichage.
 */
describe("Commander en lecture seule", () => {
  const shop = readFileSync("src/app/(app)/achats/catalogue/panier-partage.ts", "utf8");
  const effets = shop.split("  useEffect(() => {").slice(1);

  it("le panier partagé n'est demandé qu'à ceux qui gèrent les achats", () => {
    const lecteurs = effets.filter((e) => /loadSharedCartAction\(|void push\(\)/.test(e.split("\n  }, [")[0]!));
    expect(lecteurs).toHaveLength(3);
    for (const e of lecteurs)
      // Le premier effet s'arrête sans le droit ; les autres attendent `loaded`, que lui seul passe à vrai.
      expect(e).toMatch(/^\s*(\/\/.*\n\s*)?if \(!(canManage|loaded)\) return;/);
    expect(lecteurs[0]).toMatch(/if \(!canManage\) return;/);
    expect(shop.match(/setLoaded\(true\)/g)).toHaveLength(1);
  });
});
