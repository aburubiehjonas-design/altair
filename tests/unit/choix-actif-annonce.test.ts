import { globSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** Balises ouvrantes `<Link …>` d'un fichier, accolades comprises. */
function liens(source: string): string[] {
  const r: string[] = [];
  for (const m of source.matchAll(/<(?:Link|RestaurantLink)\b/g)) {
    let niveau = 0;
    let i = m.index;
    for (; i < source.length; i++) {
      const c = source[i];
      if (c === "{") niveau++;
      else if (c === "}") niveau--;
      else if (c === ">" && niveau === 0) break;
    }
    r.push(source.slice(m.index, i + 1));
  }
  return r;
}

/**
 * Onglet, filtre ou restaurant choisi : la couleur seule ne dit rien à un lecteur d'écran (audit 360°, chantier 11, lot 22).
 * Un lien qui change de couleur quand il est choisi porte donc `aria-current` (ou `aria-selected`) ;
 * une couleur d'état (« à vérifier ») n'est pas un choix.
 */
describe("le choix actif est annoncé, pas seulement coloré", () => {
  it("chaque lien coloré quand il est choisi porte aria-current", () => {
    const muets = globSync("src/{app,components}/**/*.tsx").flatMap((f) =>
      liens(readFileSync(f, "utf8"))
        .filter(
          (l) =>
            /===[^?]*\?\s*[`"'][^`"']*(accent|font-semibold|font-medium)/.test(l) &&
            !/aria-current|aria-selected|\.(status|state) ===/.test(l),
        )
        .map((l) => `${f} : ${l.replace(/\s+/g, " ").slice(0, 90)}`),
    );
    expect(muets.join("\n")).toBe("");
  });
  it("entretiens RH : choisir un autre restaurant y reste", () => {
    expect(readFileSync("src/app/(app)/rh/rh-shell.tsx", "utf8")).toContain('entretiens: "/rh/entretiens"');
  });
});
