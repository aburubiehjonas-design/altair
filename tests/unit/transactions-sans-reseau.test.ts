import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * Aucun appel à un service extérieur pendant une transaction (C12-052, C12-122) : la connexion et les lignes verrouillées
 * attendraient sa réponse, et les pages des autres personnes avec elles. Le test suit les fonctions appelées, de fichier en fichier.
 */
const RESEAU = /^(fetch|fetchFn|fetcher|doFetch|sendMail|sendNotification)$/;
/** Travail lancé à part, après la transaction : il ne la fait pas attendre. */
const A_PART = new Set(["schedulePushFlush", "scheduleMailFlush"]);

type Fichier = {
  importes: Map<string, [string, string]>;
  fonctions: Map<string, ts.Node>;
  relais: string[];
  source: ts.SourceFile;
};

function lire(textes: Map<string, string>): Map<string, Fichier> {
  const cible = (de: string, module: string) => {
    const base = module.startsWith("@/")
      ? `src/${module.slice(2)}`
      : module.startsWith(".")
        ? path.posix.join(path.posix.dirname(de), module)
        : null;
    return base ? [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`].find((f) => textes.has(f)) : undefined;
  };
  const out = new Map<string, Fichier>();
  for (const [nom, texte] of textes) {
    const source = ts.createSourceFile(nom, texte, ts.ScriptTarget.Latest, true);
    const f: Fichier = { importes: new Map(), fonctions: new Map(), relais: [], source };
    for (const s of source.statements) {
      if (ts.isImportDeclaration(s) || (ts.isExportDeclaration(s) && s.moduleSpecifier)) {
        const vers = cible(nom, (s.moduleSpecifier as ts.StringLiteral).text);
        const liens = ts.isImportDeclaration(s) ? s.importClause?.namedBindings : s.exportClause;
        if (!vers) continue;
        if (liens && (ts.isNamedImports(liens) || ts.isNamedExports(liens)))
          for (const e of liens.elements) f.importes.set(e.name.text, [vers, (e.propertyName ?? e.name).text]);
        else if (ts.isExportDeclaration(s)) f.relais.push(vers);
      } else if (ts.isFunctionDeclaration(s) && s.name && s.body) f.fonctions.set(s.name.text, s);
      else if (ts.isVariableStatement(s))
        for (const d of s.declarationList.declarations)
          if (ts.isIdentifier(d.name) && d.initializer && ts.isFunctionLike(d.initializer))
            f.fonctions.set(d.name.text, d.initializer);
    }
    out.set(nom, f);
  }
  return out;
}

function appels(noeud: ts.Node): string[] {
  const noms: string[] = [];
  const voir = (n: ts.Node) => {
    if (ts.isCallExpression(n)) {
      const e = n.expression;
      if (ts.isIdentifier(e)) noms.push(e.text);
      else if (ts.isPropertyAccessExpression(e) && RESEAU.test(e.name.text)) noms.push(e.name.text);
    }
    ts.forEachChild(n, voir);
  };
  voir(noeud);
  return noms;
}

/** Transactions du code qui finissent par appeler le réseau, avec le chemin suivi. */
function transactionsReseau(textes: Map<string, string>): { vues: number; fautes: string[] } {
  const fichiers = lire(textes);
  const trouver = (nom: string, fonction: string, saut = 0): [string, string, ts.Node] | null => {
    const f = fichiers.get(nom);
    if (!f || saut > 6) return null;
    const ici = f.fonctions.get(fonction);
    if (ici) return [nom, fonction, ici];
    const lien = f.importes.get(fonction);
    if (lien) return trouver(lien[0], lien[1], saut + 1);
    for (const r of f.relais) {
      const t = trouver(r, fonction, saut + 1);
      if (t) return t;
    }
    return null;
  };
  const connus = new Map<string, string[] | null>();
  const chemin = (nom: string, noeud: ts.Node): string[] | null => {
    for (const a of appels(noeud)) {
      if (A_PART.has(a)) continue;
      const t = trouver(nom, a);
      if (!t) {
        if (RESEAU.test(a)) return [a];
        continue;
      }
      const cle = `${t[0]}#${t[1]}`;
      if (!connus.has(cle)) {
        connus.set(cle, null);
        connus.set(cle, chemin(t[0], t[2]));
      }
      const suite = connus.get(cle);
      if (suite) return [a, ...suite];
    }
    return null;
  };
  let vues = 0;
  const fautes: string[] = [];
  for (const [nom, f] of fichiers) {
    const voir = (n: ts.Node) => {
      if (
        ts.isCallExpression(n) &&
        ts.isPropertyAccessExpression(n.expression) &&
        n.expression.name.text === "transaction"
      )
        for (const a of n.arguments)
          if (ts.isFunctionLike(a)) {
            vues++;
            const c = chemin(nom, a);
            if (c)
              fautes.push(`${nom}:${f.source.getLineAndCharacterOfPosition(n.getStart()).line + 1} → ${c.join(" → ")}`);
          }
      ts.forEachChild(n, voir);
    };
    voir(f.source);
  }
  return { vues, fautes };
}

function sources(dossier: string, out = new Map<string, string>()) {
  for (const e of readdirSync(dossier, { withFileTypes: true })) {
    const p = path.posix.join(dossier, e.name);
    if (e.isDirectory()) sources(p, out);
    else if (/\.tsx?$/.test(e.name)) out.set(p, readFileSync(p, "utf8"));
  }
  return out;
}

describe("transactions sans réseau", () => {
  it("reconnaît un appel caché derrière deux fichiers, et laisse passer un travail lancé à part", () => {
    const textes = new Map([
      [
        "src/a.ts",
        `import { envoyer } from "./b"; export const f = () => db.transaction(async (tx) => { await envoyer(tx); });`,
      ],
      ["src/b.ts", `import { appeler } from "@/c"; export async function envoyer() { await appeler(); }`],
      ["src/c.ts", `export const appeler = async () => fetch("https://exemple.fr");`],
      [
        "src/d.ts",
        `function schedulePushFlush() { fetch("x"); } db.transaction(async () => { schedulePushFlush(); });`,
      ],
    ]);
    expect(transactionsReseau(textes)).toEqual({ vues: 2, fautes: ["src/a.ts:1 → envoyer → appeler → fetch"] });
  });

  it("aucune transaction d'ALTAIR n'attend un service extérieur", () => {
    const r = transactionsReseau(sources("src"));
    expect(r.vues).toBeGreaterThan(500);
    expect(r.fautes).toEqual([]);
  }, 60_000);
});
