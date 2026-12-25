import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Audit vitesse du 23/12/2026 (chantier 10, C10-004) : une règle qui vise « n'importe quel voisin » (`~ *`, `+ *`,
 * `> span + span`) oblige le navigateur à recalculer le style de tout le conteneur dès qu'un élément y est ajouté. Sur le
 * planning, ouvrir le panneau des heures recalculait 4 740 éléments au lieu de 321. Viser les enfants directs ou une classe.
 */
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : /\.(tsx|css)$/.test(e.name) ? [join(dir, e.name)] : [],
  );
const TOO_WIDE = /\[&[^\]\s"]*[+~](\*|[a-z][a-z0-9]*)\]:/;
const TOO_WIDE_CSS = /[~+]\s*(\*|[a-z][a-z0-9]*)(::?[a-z-]+)?\s*[,{]/;

describe("styles : aucun voisin universel", () => {
  it("classes Tailwind des écrans", () => {
    expect(files("src").filter((f) => f.endsWith(".tsx") && TOO_WIDE.test(readFileSync(f, "utf8")))).toEqual([]);
  });
  it("feuilles de style", () => {
    const bad = files("src")
      .filter((f) => f.endsWith(".css"))
      .flatMap((f) =>
        readFileSync(f, "utf8")
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .replace(/url\("[^"]*"\)/g, "")
          .split("\n")
          .filter((l) => TOO_WIDE_CSS.test(l))
          .map((l) => `${f} : ${l.trim().slice(0, 120)}`),
      );
    expect(bad).toEqual([]);
  });
  it("le contrôle reconnaît les écritures à éviter", () => {
    // Écrites en deux morceaux : Tailwind lit aussi les tests et fabriquerait ces classes dans la feuille de l'application.
    for (const c of ["+*", ">span+span", "~div"]) expect(TOO_WIDE.test(`[&${c}` + "]:clear-both")).toBe(true);
    expect(TOO_WIDE.test("[&+&" + "]:mt-4")).toBe(false);
    expect(TOO_WIDE_CSS.test("details[open] > summary ~ * { animation: x; }")).toBe(true);
  });
});
