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

/**
 * « :root:has(…) … > div » (C10-185) : dès qu'un `:has()` de la page peut changer (case cochée, lettre tapée), le navigateur
 * réexamine tout ce que vise la droite de ces règles. Une balise seule à droite, c'était tous les div de la page : cocher un
 * salarié en réexaminait 2 270. Et `[value=…]` dans un `:has()` relance ce travail à chaque lettre, React recopiant la saisie
 * dans cet attribut : viser `data-choix`.
 */
const sansParentheses = (s: string) => {
  let avant = "";
  while (avant !== s) [avant, s] = [s, s.replace(/\([^()]*\)/g, "")];
  return s;
};
const baliseSeule = (regle: string) =>
  /:has.*[\s>+~]+[a-z][a-z0-9]*(::?[a-z-]+)*$/.test(sansParentheses(regle.trim()).replace(/\[[^\]]*\]/g, "[]"));
const VALEUR = /has[-(][^\s"]*\[value=/;

describe("styles : `:has()` qui reste léger", () => {
  // La page des rôles, seule à charger roles.css, n'a que des listes à choix.
  const css = files("src").filter((f) => f.endsWith(".css") && !f.endsWith("roles.css"));
  const texte = (f: string) => readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  it("jamais une balise seule à droite", () => {
    const bad = css.flatMap((f) =>
      [...texte(f).matchAll(/([^{};]*:has\([^{};]*)\{/g)]
        .flatMap((m) => m[1]!.split(/,(?![^(]*\))/))
        .filter(baliseSeule)
        .map((r) => `${f} : ${r.trim()}`),
    );
    expect(bad).toEqual([]);
  });
  it("jamais la valeur saisie", () => {
    expect(css.filter((f) => VALEUR.test(texte(f)))).toEqual([]);
    expect(files("src").filter((f) => f.endsWith(".tsx") && VALEUR.test(readFileSync(f, "utf8")))).toEqual([]);
  });
  it("le contrôle reconnaît les écritures à éviter", () => {
    expect(baliseSeule(":root:has([data-x]:not(.hidden)) [data-y] > div")).toBe(true);
    for (const r of [
      ":root:has([data-x]) .y",
      ".tile:has(:checked)",
      "main :has(> table)",
      ".g:has(#n) nav label[for=n]",
    ])
      expect(baliseSeule(r)).toBe(false);
    expect(VALEUR.test("group-has-" + "[[value=a]:checked]:hidden")).toBe(true);
    expect(VALEUR.test("group-has-" + "[[data-choix=a]:checked]:hidden")).toBe(false);
  });
});
