import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * Un <form> ou un <div> dans un <p> : le navigateur ferme le paragraphe avant, React ne retrouve plus la page envoyée par le
 * serveur et la reconstruit entièrement (erreur 418). Visible seulement quand la partie concernée s'affiche, donc jamais
 * dans un restaurant neuf : /haccp/checklists cassait dès la première liste archivée (audit 360°, C11-084).
 */
const BLOCS = new Set(
  "address article aside blockquote details dialog div dl fieldset figure footer form h1 h2 h3 h4 h5 h6 header hr main nav ol p pre section table ul".split(
    " ",
  ),
);
const interdit = (parents: string[], t: string) =>
  (BLOCS.has(t) && parents.includes("p")) || (/^(a|button|form)$/.test(t) && parents.includes(t));

const nom = (n: ts.JsxOpeningLikeElement) => n.tagName.getText();
const fichiers = readdirSync("src", { recursive: true, encoding: "utf8" })
  .filter((f) => f.endsWith(".tsx"))
  .map((f) => join("src", f));
const sources = fichiers.map((f) =>
  ts.createSourceFile(f, readFileSync(f, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX),
);

/** Balise extérieure de chaque composant du projet (« ActionForm » → « form »), quand son nom ne désigne qu'un composant. */
const racines = new Map<string, string | null>();
for (const s of sources) {
  const composant = (id: string, corps: ts.Node) => {
    const vues = new Set<string>();
    const voir = (n: ts.Node, profond: number) => {
      if (ts.isJsxElement(n)) return void vues.add(nom(n.openingElement));
      if (ts.isJsxSelfClosingElement(n)) return void vues.add(nom(n));
      // Rend parfois son contenu tel quel : sa balise dépend de l'appelant.
      if (ts.isIdentifier(n) && n.text === "children") vues.add("?");
      if (profond && (ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n))) return;
      ts.forEachChild(n, (c) => voir(c, profond + 1));
    };
    voir(corps, 0);
    const racine = vues.size === 1 ? [...vues][0]! : null;
    racines.set(id, racines.has(id) && racines.get(id) !== racine ? null : racine);
  };
  for (const n of s.statements) {
    if (ts.isFunctionDeclaration(n) && n.name && /^[A-Z]/.test(n.name.text) && n.body) composant(n.name.text, n.body);
    if (ts.isVariableStatement(n))
      for (const d of n.declarationList.declarations)
        if (ts.isIdentifier(d.name) && /^[A-Z]/.test(d.name.text) && d.initializer && ts.isArrowFunction(d.initializer))
          composant(d.name.text, d.initializer.body);
  }
}
const balise = (t: string) => {
  let r: string | null | undefined = t;
  for (let i = 0; i < 5 && r && /^[A-Z]/.test(r); i++) r = r === "Link" ? "a" : racines.get(r);
  return r ?? t;
};

/** Noms importés d'une bibliothèque : l'icône « Phone » n'est pas le composant du site qui porte le même nom. */
const importes = (s: ts.SourceFile) =>
  new Set(
    s.statements
      .filter(ts.isImportDeclaration)
      .filter((i) => !/^["'](@\/|\.|next\/link)/.test(i.moduleSpecifier.getText()))
      .flatMap((i) => {
        const b = i.importClause?.namedBindings;
        return b && ts.isNamedImports(b) ? b.elements.map((e) => e.name.text) : [];
      }),
  );

function fautes(s: ts.SourceFile): string[] {
  const out: string[] = [];
  const dehors = importes(s);
  const voir = (n: ts.Node, parents: string[]): void => {
    if (ts.isJsxAttributes(n)) return n.properties.forEach((p) => voir(p, []));
    const ouvre = ts.isJsxElement(n) ? n.openingElement : ts.isJsxSelfClosingElement(n) ? n : null;
    if (!ouvre) return ts.forEachChild(n, (c) => voir(c, parents));
    const t = dehors.has(nom(ouvre)) ? nom(ouvre) : balise(nom(ouvre));
    if (interdit(parents, t))
      out.push(
        `${s.fileName}:${s.getLineAndCharacterOfPosition(n.getStart()).line + 1} <${nom(ouvre)}> dans ${parents.join(" > ")}`,
      );
    ts.forEachChild(n, (c) => voir(c, [...parents, t]));
  };
  voir(s, []);
  return out;
}

describe("Balises bien emboîtées", () => {
  it("reconnaît une faute, même à travers un composant", () => {
    const essai = (code: string) =>
      fautes(ts.createSourceFile("x.tsx", `const x = ${code};`, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX))
        .length;
    expect(essai("<p>a {b.map((c) => <form key={c}>{c}</form>)}</p>")).toBe(1);
    expect(essai("<Link href='/'><button><a href='/b'>b</a></button></Link>")).toBe(1);
    expect(essai("<p><span>a</span><Link href='/'>b</Link></p>")).toBe(0);
  });
  it("aucun bloc dans un paragraphe, aucun lien, bouton ou formulaire dans un autre", () => {
    expect(sources.length).toBeGreaterThan(500);
    expect(sources.flatMap(fautes)).toEqual([]);
  });
});
