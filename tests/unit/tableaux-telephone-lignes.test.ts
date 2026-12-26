import { globSync, readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * C12-137 : `PhoneTable` ne passe en cartes au téléphone que s'il lit de vraies lignes `<tr>` et de vraies cases `<td>`.
 * Un composant à leur place (`<MaLigne />`) le fait revenir, sans rien dire, à un tableau plus large que l'écran.
 */
const PASSE = new Set(["thead", "tbody", "tfoot", "tr", "Fragment"]);

function lignesIllisibles(fichier: string, code: string): string[] {
  const source = ts.createSourceFile(fichier, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const fautes: string[] = [];
  const nom = (n: ts.JsxElement | ts.JsxSelfClosingElement) =>
    (ts.isJsxElement(n) ? n.openingElement : n).tagName.getText();
  const contenu = (n: ts.Node) =>
    ts.forEachChild(n, (c): void => {
      // Une étiquette ou un lien passé à la fonction qui rend la ligne, pas une ligne.
      if (ts.isObjectLiteralExpression(c)) return;
      if (!ts.isJsxElement(c) && !ts.isJsxSelfClosingElement(c)) return contenu(c);
      const balise = nom(c);
      if (PASSE.has(balise)) contenu(c);
      else if (/^[A-Z]/.test(balise))
        fautes.push(`${fichier}:${source.getLineAndCharacterOfPosition(c.getStart()).line + 1} <${balise}>`);
    });
  const visite = (n: ts.Node): void => {
    if (ts.isJsxElement(n) && nom(n) === "PhoneTable") contenu(n);
    ts.forEachChild(n, visite);
  };
  visite(source);
  return [...new Set(fautes)];
}

describe("tableaux du téléphone : de vraies lignes (C12-137)", () => {
  it("repère un composant à la place d'une ligne ou d'une case", () => {
    const table = (ligne: string) => `const t = <PhoneTable><tbody>{x.map((l) => ${ligne})}</tbody></PhoneTable>;`;
    expect(lignesIllisibles("a.tsx", table("<Ligne key={l} />"))).toEqual(["a.tsx:1 <Ligne>"]);
    expect(lignesIllisibles("a.tsx", table("<tr><td>{l}</td><Case /></tr>"))).toEqual(["a.tsx:1 <Case>"]);
    expect(lignesIllisibles("a.tsx", table("<tr><td><Badge /></td></tr>"))).toEqual([]);
  });
  it("aucun tableau du site n'est dans ce cas", () => {
    const fichiers = globSync("src/**/*.tsx").filter((f) => readFileSync(f, "utf8").includes("<PhoneTable"));
    expect(fichiers.length).toBeGreaterThan(50);
    expect(fichiers.flatMap((f) => lignesIllisibles(f, readFileSync(f, "utf8")))).toEqual([]);
  });
});
