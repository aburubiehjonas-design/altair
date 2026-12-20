/**
 * Dictionnaire des données généré depuis la base (audit d'architecture ARC-05, v0.622).
 *
 * Lit une base migrée (catalogue PostgreSQL) et le commentaire de chaque table dans `src/lib/db/schema/`, puis écrit :
 * - `docs/donnees/DICTIONNAIRE.md` : une section par domaine (mêmes domaines qu'Admin ALTAIR › Base de données),
 *   une fiche par table (rôle, isolation, colonnes, clés, index, contrôles, déclencheurs) ;
 * - `docs/donnees/erd/<domaine>.mmd` : schéma des relations du domaine (Mermaid), lisible dans GitHub.
 *
 * Usage : `pnpm db:dictionnaire` (base de DATABASE_URL, migrée). Le test `tests/integration/dictionnaire-donnees.test.ts`
 * régénère sur la base de test et échoue si les fichiers du dépôt ne sont plus à jour.
 * Rien d'aléatoire ni de daté dans la sortie : deux exécutions sur le même schéma donnent les mêmes fichiers.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DB_DOMAINS, classifyColumn, domainLabel, domainOf, type DomainKey } from "../src/lib/platform/db-catalog";

type Query = <T>(text: string) => Promise<T[]>;

type Column = { table: string; name: string; type: string; nullable: boolean; dflt: string | null; pos: number };
type Fk = { table: string; cols: string; ref: string; refCols: string; onDelete: string };
type Idx = { table: string; name: string; def: string; primary: boolean; unique: boolean };
type Check = { table: string; name: string; def: string };
type Trigger = { table: string; name: string };
type Table = { name: string; rls: boolean; org: boolean };

const ON_DELETE: Record<string, string> = {
  a: "aucune action",
  r: "refusée",
  c: "en cascade",
  n: "mise à vide",
  d: "valeur par défaut",
};

/** Première phrase du commentaire JSDoc qui précède chaque `pgTable("nom")` du schéma (src/lib/db/schema/). */
export function tableRoles(schemaSource: string): Map<string, string> {
  const roles = new Map<string, string>();
  const re = /\/\*\*((?:(?!\*\/)[\s\S])*?)\*\/\s*export const \w+ = pgTable\(\s*"(\w+)"/g;
  for (const m of schemaSource.matchAll(re)) {
    const text = m[1]!
      .split("\n")
      .map((l) => l.replace(/^\s*\*\s?/, "").trim())
      .filter(Boolean)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    const first = text.match(/^(.+?[.!?])(\s|$)/)?.[1] ?? text;
    roles.set(m[2]!, first.length > 220 ? `${first.slice(0, 217).trimEnd()}…` : first);
  }
  return roles;
}

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");
const tick = (s: string) => `\`${cell(s)}\``;

export async function buildDictionary(q: Query, schemaSource: string): Promise<Map<string, string>> {
  const tables = await q<Table>(`
    SELECT c.relname AS name, c.relrowsecurity AS rls,
      EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'organization_id' AND NOT a.attisdropped) AS org
    FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
      AND c.relname NOT LIKE '\\_\\_%' ORDER BY c.relname`);
  const columns = await q<Column>(`
    SELECT table_name AS table, column_name AS name, ordinal_position AS pos, is_nullable = 'YES' AS nullable,
      column_default AS dflt,
      CASE WHEN data_type = 'USER-DEFINED' THEN udt_name
           WHEN data_type = 'ARRAY' THEN substr(udt_name, 2) || '[]'
           WHEN data_type = 'character varying' THEN 'varchar' || coalesce('(' || character_maximum_length || ')', '')
           WHEN data_type = 'numeric' AND numeric_precision IS NOT NULL THEN 'numeric(' || numeric_precision || ',' || numeric_scale || ')'
           WHEN data_type = 'timestamp with time zone' THEN 'timestamptz'
           ELSE data_type END AS type
    FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`);
  const fks = await q<Fk>(`
    SELECT c.conrelid::regclass::text AS table, c.confrelid::regclass::text AS ref, c.confdeltype::text AS "onDelete",
      (SELECT string_agg(a.attname, ', ' ORDER BY k.n) FROM unnest(c.conkey) WITH ORDINALITY k(att, n)
         JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.att) AS cols,
      (SELECT string_agg(a.attname, ', ' ORDER BY k.n) FROM unnest(c.confkey) WITH ORDINALITY k(att, n)
         JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.att) AS "refCols"
    FROM pg_constraint c WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace
    ORDER BY 1, 4, 2`);
  const idx = await q<Idx>(`
    SELECT t.relname AS table, i.relname AS name, pg_get_indexdef(x.indexrelid) AS def, x.indisprimary AS primary,
      x.indisunique AS unique
    FROM pg_index x JOIN pg_class i ON i.oid = x.indexrelid JOIN pg_class t ON t.oid = x.indrelid
    WHERE t.relnamespace = 'public'::regnamespace ORDER BY 1, 2`);
  const checks = await q<Check>(`
    SELECT c.conrelid::regclass::text AS table, c.conname AS name, pg_get_constraintdef(c.oid) AS def
    FROM pg_constraint c WHERE c.contype = 'c' AND c.connamespace = 'public'::regnamespace ORDER BY 1, 2`);
  const triggers = await q<Trigger>(`
    SELECT c.relname AS table, t.tgname AS name FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
    WHERE NOT t.tgisinternal AND c.relnamespace = 'public'::regnamespace ORDER BY 1, 2`);

  const roles = tableRoles(schemaSource);
  const by = <T extends { table: string }>(rows: T[]) => {
    const m = new Map<string, T[]>();
    for (const r of rows) m.set(r.table, [...(m.get(r.table) ?? []), r]);
    return m;
  };
  const colsOf = by(columns);
  const fksOf = by(fks);
  const idxOf = by(idx);
  const checksOf = by(checks);
  const trigOf = by(triggers);

  const keys: (DomainKey | null)[] = [...DB_DOMAINS.map((d) => d.key), null];
  const tablesOf = new Map<DomainKey | null, Table[]>(keys.map((k) => [k, []]));
  for (const t of tables) tablesOf.get(domainOf(t.name))!.push(t);
  const slug = (k: DomainKey | null) => k ?? "autres";

  const out = new Map<string, string>();
  const md: string[] = [
    "# Dictionnaire des données",
    "",
    "Fichier généré par `pnpm db:dictionnaire` (scripts/dictionnaire-donnees.ts) depuis une base migrée : ne pas le modifier",
    "à la main. Un test échoue s'il n'est plus à jour. Le rôle de chaque table vient du commentaire qui la précède dans",
    "`src/lib/db/schema/`. Colonnes « personnel » et « secret » : même classement qu'Admin ALTAIR › Base de données",
    "(jamais affichées en clair).",
    "",
    `${tables.length} tables, ${columns.length} colonnes, ${fks.length} clés étrangères, ${idx.length} index, ` +
      `${checks.length} contrôles, ${triggers.length} déclencheurs.`,
    "",
    "| Domaine | Tables | Schéma des relations |",
    "|---|---|---|",
    ...keys
      .filter((k) => tablesOf.get(k)!.length)
      .map(
        (k) =>
          `| [${domainLabel(k)}](#${slug(k)}) | ${tablesOf.get(k)!.length} | [erd/${slug(k)}.mmd](erd/${slug(k)}.mmd) |`,
      ),
    "",
  ];

  for (const k of keys) {
    const list = tablesOf.get(k)!;
    if (!list.length) continue;
    const hint = DB_DOMAINS.find((d) => d.key === k)?.hint;
    md.push(`<a id="${slug(k)}"></a>`, "", `## ${domainLabel(k)}`, "");
    if (hint) md.push(`${hint}.`, "");
    md.push(
      "| Table | Rôle | Colonnes | Isolation |",
      "|---|---|---|---|",
      ...list.map(
        (t) =>
          `| [${t.name}](#t-${t.name}) | ${cell(roles.get(t.name) ?? "—")} | ${colsOf.get(t.name)?.length ?? 0} | ${
            t.rls ? "RLS par organisation" : t.org ? "organization_id, sans RLS" : "commune"
          } |`,
      ),
      "",
    );
    for (const t of list) {
      md.push(
        `<a id="t-${t.name}"></a>`,
        "",
        `### ${t.name}`,
        "",
        roles.get(t.name) ?? "Rôle non décrit dans le schéma.",
        "",
      );
      md.push("| Colonne | Type | Vide permis | Défaut | Classe |", "|---|---|---|---|---|");
      for (const c of colsOf.get(t.name) ?? []) {
        md.push(
          `| ${tick(c.name)} | ${cell(c.type)} | ${c.nullable ? "oui" : "non"} | ${c.dflt ? tick(c.dflt) : ""} | ${
            classifyColumn(t.name, c.name, c.type) === "normal" ? "" : classifyColumn(t.name, c.name, c.type)
          } |`,
        );
      }
      md.push("");
      const tf = fksOf.get(t.name) ?? [];
      if (tf.length)
        md.push(
          "Clés étrangères : " +
            tf
              .map(
                (f) => `${tick(f.cols)} → ${f.ref}(${f.refCols}), suppression ${ON_DELETE[f.onDelete] ?? f.onDelete}`,
              )
              .join(" ; ") +
            ".",
          "",
        );
      const ti = idxOf.get(t.name) ?? [];
      if (ti.length)
        md.push(
          "Index : " +
            ti
              .map(
                (i) =>
                  `${tick(i.name)}${i.primary ? " (clé primaire)" : i.unique ? " (unique)" : ""} ${tick(i.def.replace(/^CREATE (UNIQUE )?INDEX \S+ ON \S+ USING /, ""))}`,
              )
              .join(" ; ") +
            ".",
          "",
        );
      const tc = checksOf.get(t.name) ?? [];
      if (tc.length) md.push("Contrôles : " + tc.map((c) => `${tick(c.name)} ${tick(c.def)}`).join(" ; ") + ".", "");
      const tt = trigOf.get(t.name) ?? [];
      if (tt.length) md.push("Déclencheurs : " + tt.map((x) => tick(x.name)).join(", ") + ".", "");
    }
  }
  out.set(
    "DICTIONNAIRE.md",
    md
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trimEnd() + "\n",
  );

  // Schémas des relations : tables du domaine + tables d'autres domaines qu'elles référencent (sans leurs colonnes).
  for (const k of keys) {
    const list = tablesOf.get(k)!;
    if (!list.length) continue;
    const lines = ["erDiagram"];
    for (const t of list) {
      lines.push(`  ${t.name} {`);
      for (const c of colsOf.get(t.name) ?? []) {
        const pk = (idxOf.get(t.name) ?? []).some((i) => i.primary && new RegExp(`\\(${c.name}\\)$`).test(i.def));
        const fk = (fksOf.get(t.name) ?? []).some((f) => f.cols.split(", ").includes(c.name));
        const type = c.type.replace(/[^A-Za-z0-9_]/g, "_");
        lines.push(`    ${type} ${c.name}${pk ? " PK" : fk ? " FK" : ""}`);
      }
      lines.push("  }");
    }
    const rel = new Set<string>();
    for (const t of list)
      for (const f of fksOf.get(t.name) ?? []) {
        const card = f.ref === t.name ? "|o--o{" : "||--o{";
        rel.add(`  ${f.ref} ${card} ${t.name} : "${f.cols}"`);
      }
    for (const r of [...rel].sort()) lines.push(r);
    out.set(path.join("erd", `${slug(k)}.mmd`), lines.join("\n") + "\n");
  }
  return out;
}

export const DICTIONARY_DIR = "docs/donnees";

/** Lecture de schema.ts relative à la racine du dépôt. */
export const readSchemaSource = (root = process.cwd()) => {
  const dir = path.join(root, "src/lib/db/schema");
  return readdirSync(dir)
    .filter((f) => f.endsWith(".ts"))
    .sort()
    .map((f) => readFileSync(path.join(dir, f), "utf8"))
    .join("\n");
};

async function main() {
  const { default: pg } = await import("pg");
  const { config } = await import("dotenv");
  config({ path: ".env.local", quiet: true });
  config({ quiet: true });
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL manquant");
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const files = await buildDictionary(
      async <T>(text: string) => (await client.query(text)).rows as T[],
      readSchemaSource(),
    );
    for (const [name, content] of files) {
      const p = path.join(DICTIONARY_DIR, name);
      mkdirSync(path.dirname(p), { recursive: true });
      writeFileSync(p, content);
    }
    console.log(`Dictionnaire écrit dans ${DICTIONARY_DIR}/ (${files.size} fichiers)`);
  } finally {
    await client.end();
  }
}

if (process.argv[1] && /dictionnaire-donnees\.ts$/.test(process.argv[1])) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
