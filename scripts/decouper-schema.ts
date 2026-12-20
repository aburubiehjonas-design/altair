/**
 * Découpe `src/lib/db/schema.ts` en un fichier par domaine dans `src/lib/db/schema/` (audit de propreté du 20/12/2026,
 * PR-02, v0.645). Script lancé une fois ; gardé pour refaire le découpage sur une copie à jour de main si besoin :
 * `pnpm exec tsx scripts/decouper-schema.ts` (lit schema.ts, écrit le dossier, supprime schema.ts).
 *
 * Domaines = ceux d'Admin ALTAIR › Base de données (`domainOf`), « Comptes et sécurité » et « Structure » réunis en
 * `socle`. Les fichiers s'importent dans un seul sens (socle → achats → rh → finance → haccp → clients → outils) pour
 * qu'il n'y ait aucun cycle d'imports (test ARC-08) : les quelques tables qui référencent un domaine plus loin sont
 * rangées avec lui (`PLACEMENT`). Le contenu de chaque déclaration est recopié tel quel, dans l'ordre d'origine.
 */
import ts from "typescript";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { domainOf } from "../src/lib/platform/db-catalog";

const ROOT = process.cwd();
const SOURCE = path.join(ROOT, "src/lib/db/schema.ts");
const OUT = path.join(ROOT, "src/lib/db/schema");

const ORDER = ["socle", "achats", "rh", "finance", "haccp", "clients", "outils"] as const;
type Fichier = (typeof ORDER)[number] | "commun" | "colonnes";
const DESCRIPTION: Record<Fichier, string> = {
  colonnes: "Fabriques de colonnes partagées (montant NUMERIC(19,4), created_at, bytea). Non réexportées.",
  commun: "Énumérations PostgreSQL partagées par plusieurs domaines.",
  socle:
    "Comptes et sécurité, structure (organisations, sociétés, établissements, membres, réglages), file d'e-mails et documents partagés.",
  achats: "Achats et stocks : fournisseurs, produits, commandes, réceptions, stocks, fiches techniques.",
  rh: "RH et planning : salariés, contrats, planning, pointage, paie (export).",
  finance: "Finance et ventes : ventes de la caisse, banque, Pennylane, budgets, bénéfice.",
  haccp: "HACCP et hygiène : relevés, nettoyage, étiquettes, sondes, contrôles, maintenance.",
  clients: "Clients et marketing : réservations, clients, avis, réseaux.",
  outils: "Outils et automatisations : mail, automatisations, intelligence, intégrations.",
};
/** Tables rangées hors de leur domaine pour garder un seul sens d'import (voir l'en-tête). */
const PLACEMENT: Record<string, Fichier> = {
  emailOutbox: "socle",
  emailAttachments: "socle",
  businessDocuments: "socle",
  businessDocumentVersions: "socle",
  intercompanyFlows: "finance",
  privacyRequests: "clients",
  clockPins: "rh",
  tabletDevices: "rh",
};
const DOMAINE: Record<string, Fichier> = { structure: "socle", securite: "socle" };

if (!existsSync(SOURCE)) throw new Error("src/lib/db/schema.ts absent : découpage déjà fait.");
const src = readFileSync(SOURCE, "utf8");
const sf = ts.createSourceFile("schema.ts", src, ts.ScriptTarget.Latest, true);

type Decl = { node: ts.Statement; names: string[]; refs: Set<string>; sql?: string; call?: string; file?: Fichier };
const imports: { node: ts.ImportDeclaration; names: string[] }[] = [];
const decls: Decl[] = [];
for (const node of sf.statements) {
  if (ts.isImportDeclaration(node)) {
    const b = node.importClause?.namedBindings;
    imports.push({ node, names: b && ts.isNamedImports(b) ? b.elements.map((e) => e.name.text) : [] });
    continue;
  }
  const d: Decl = { node, names: [], refs: new Set() };
  if (ts.isVariableStatement(node))
    for (const v of node.declarationList.declarations) {
      if (ts.isIdentifier(v.name)) d.names.push(v.name.text);
      const init = v.initializer;
      if (init && ts.isCallExpression(init) && ts.isIdentifier(init.expression)) {
        d.call = init.expression.text;
        const a = init.arguments[0];
        if (a && ts.isStringLiteral(a)) d.sql = a.text;
      }
    }
  else if ((ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node)) && node.name)
    d.names.push(node.name.text);
  else throw new Error(`Déclaration inattendue : ${node.getText(sf).slice(0, 80)}`);
  decls.push(d);
}
const owner = new Map<string, Decl>();
for (const d of decls) for (const n of d.names) owner.set(n, d);
const used = (node: ts.Node, into: Set<string>) => {
  const visit = (n: ts.Node) => {
    const p = n.parent;
    const isKey =
      p &&
      ((ts.isPropertyAccessExpression(p) && p.name === n) ||
        ((ts.isPropertyAssignment(p) || ts.isPropertySignature(p)) && p.name === n));
    if (ts.isIdentifier(n) && !isKey) into.add(n.text);
    ts.forEachChild(n, visit);
  };
  visit(node);
};
for (const d of decls) {
  const ids = new Set<string>();
  used(d.node, ids);
  for (const id of ids) if (owner.has(id) && !d.names.includes(id)) d.refs.add(id);
}

// 1. Tables : domaine (ou placement). 2. Énumérations : commun. 3. Fabriques de colonnes : colonnes.
for (const d of decls) {
  if (d.call === "pgTable") {
    const name = d.names[0]!;
    const dom = domainOf(d.sql ?? "");
    if (!dom) throw new Error(`Table sans domaine : ${d.sql} (compléter DB_DOMAINS)`);
    d.file = PLACEMENT[name] ?? DOMAINE[dom] ?? (dom as Fichier);
  } else if (d.call === "pgEnum") d.file = "commun";
  else if (ts.isVariableStatement(d.node) && !d.node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword))
    d.file = "colonnes";
}
// 4. Types : avec la première table qui s'en sert (ou commun s'ils ne servent à aucune table).
for (const d of decls.filter((x) => !x.file)) {
  const user = decls.find((x) => x.call === "pgTable" && d.names.some((n) => x.refs.has(n)));
  d.file = user?.file ?? "commun";
}
for (const d of decls) {
  if (d.call === "pgTable" || !d.file) continue;
  // un type placé dans un domaine doit précéder ses utilisateurs : rang ≤ celui de chacun d'eux
  const users = decls.filter((x) => x !== d && d.names.some((n) => x.refs.has(n)));
  for (const u of users) {
    const ru = ORDER.indexOf(u.file as never);
    const rd = ORDER.indexOf(d.file as never);
    if (rd > ru && ru >= 0) d.file = u.file;
  }
}

const rank = (f: Fichier) => (f === "colonnes" ? -2 : f === "commun" ? -1 : ORDER.indexOf(f));
const files = new Map<Fichier, Decl[]>();
for (const d of decls) {
  files.set(d.file!, [...(files.get(d.file!) ?? []), d]);
}
for (const [f, list] of files)
  for (const d of list)
    for (const r of d.refs) {
      const g = owner.get(r)!.file!;
      if (rank(g) > rank(f)) throw new Error(`Import à rebours : ${f}:${d.names[0]} → ${g}:${r} (compléter PLACEMENT)`);
    }

mkdirSync(OUT, { recursive: true });
// Les bandeaux de section « /* ──── Titre ──── */ » de l'ancien fichier n'ont plus de sens une fois les tables rangées.
const text = (n: ts.Node) =>
  src
    .slice(n.getFullStart(), n.getEnd())
    .replace(/^\/\* ─.*─ \*\/\n/gm, "")
    .replace(/^\n+/, "");
const all: Fichier[] = ["colonnes", "commun", ...ORDER];
for (const f of all) {
  const list = files.get(f) ?? [];
  const body = list.map((d) => text(d.node)).join("\n\n");
  const ids = new Set<string>();
  for (const d of list) used(d.node, ids);
  const head: string[] = [];
  for (const imp of imports) {
    const spec = (imp.node.moduleSpecifier as ts.StringLiteral).text;
    const rel = spec.startsWith(".") ? (spec.startsWith("./") ? `.${spec.slice(1)}` : `../${spec}`) : spec;
    const fixed = spec === "./value-lists" ? "../value-lists" : spec.startsWith("../") ? `../${spec}` : rel;
    const isType = imp.node.importClause?.isTypeOnly;
    const b = imp.node.importClause?.namedBindings;
    if (!b || !ts.isNamedImports(b)) continue;
    const keep = b.elements.filter((e) => ids.has(e.name.text)).map((e) => e.getText(sf));
    if (keep.length) head.push(`import ${isType ? "type " : ""}{ ${keep.join(", ")} } from "${fixed}";`);
  }
  for (const g of all) {
    if (g === f) continue;
    const names = [...new Set(list.flatMap((d) => [...d.refs]).filter((r) => owner.get(r)!.file === g))].sort();
    if (!names.length) continue;
    const onlyTypes = names.every((n) => {
      const o = owner.get(n)!.node;
      return ts.isTypeAliasDeclaration(o) || ts.isInterfaceDeclaration(o);
    });
    head.push(`import ${onlyTypes ? "type " : ""}{ ${names.join(", ")} } from "./${g}";`);
  }
  let out = `/**\n * Schéma de la base, ${f} : ${DESCRIPTION[f]}\n * Montants : NUMERIC(19,4), jamais de flottants. Toute table métier porte \`organization_id\` (isolation RLS).\n */\n${head.join("\n")}\n\n${body}\n`;
  if (f === "colonnes") out = out.replace(/^const /gm, "export const ");
  writeFileSync(path.join(OUT, `${f}.ts`), out);
}
writeFileSync(
  path.join(OUT, "index.ts"),
  `/**\n * Schéma de la base ALTAIR, un fichier par domaine (audit de propreté du 20/12/2026, PR-02). Les fichiers s'importent\n * dans un seul sens : colonnes → commun → ${ORDER.join(" → ")}. Une nouvelle table va dans le fichier de son\n * domaine ; si elle référence un domaine plus loin dans cet ordre, elle va dans le fichier de ce domaine.\n */\n${["commun", ...ORDER].map((f) => `export * from "./${f}";`).join("\n")}\n`,
);
rmSync(SOURCE);
for (const f of all) console.log(`${f}.ts : ${(files.get(f) ?? []).filter((d) => d.call === "pgTable").length} tables`);
