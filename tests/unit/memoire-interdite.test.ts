import { globSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

/**
 * Chantier 11, tour 41 : quand le navigateur interdit sa mémoire (« Bloquer tous les cookies » dans Safari et Chrome,
 * certains téléphones gérés par une entreprise), le seul fait de lire `sessionStorage` lève une erreur. Un accès sans
 * garde dans la barre commune fermait toutes les pages. Tout accès se fait donc dans un `try`.
 */
const sansGarde = (code: string): number[] => {
  const lignes: number[] = [];
  const propre = code.replace(/\/\*[^]*?\*\/|(?<!:)\/\/.*/g, (c) => c.replace(/[^\n]/g, " "));
  for (const m of propre.matchAll(/\b(?:local|session)Storage\.\w+/g)) {
    let i = m.index;
    let gardee = false;
    for (let n = 0; i >= 0 && !gardee; i--) {
      if (propre[i] === "}") n++;
      else if (propre[i] === "{" && n-- === 0) {
        gardee = /\btry\s*$/.test(propre.slice(Math.max(0, i - 8), i));
        n = 0;
      }
    }
    if (!gardee) lignes.push(propre.slice(0, m.index).split("\n").length);
  }
  return lignes;
};

it("le détecteur distingue un accès gardé d'un accès nu", () => {
  expect(sansGarde('try { const a = { b: 1 }; localStorage.getItem("x"); } catch {}')).toEqual([]);
  expect(sansGarde('try { a(); } catch {}\nlocalStorage.getItem("x");')).toEqual([2]);
  expect(sansGarde('try { a(); } catch { sessionStorage.removeItem("x"); }')).toEqual([1]);
  expect(sansGarde('// localStorage.getItem("x")')).toEqual([]);
});

it("aucune page ne dépend de la mémoire du navigateur", () => {
  const fautes = globSync("src/**/*.{ts,tsx}").flatMap((f) =>
    sansGarde(readFileSync(f, "utf8")).map((ligne) => `${f}:${ligne}`),
  );
  expect(fautes).toEqual([]);
});
