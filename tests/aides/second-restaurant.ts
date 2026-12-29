/**
 * Un second restaurant ne change aucun chiffre du premier (tour 188, C12-369).
 *
 * Presque tous les essais n'ont qu'un restaurant : retirer « seulement ce restaurant » d'une demande à la base ne changeait
 * rien pour eux. Ici, chaque table du restaurant reçoit des lignes, puis tout est copié dans un second restaurant de la même
 * société. Une lecture du premier qui change après la copie mélange les deux.
 */
import { readFileSync, readdirSync } from "node:fs";
import type pg from "pg";
import ts from "typescript";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import type { AccessContext } from "@/lib/auth/permissions";
import { addDays } from "@/lib/finance";
import { schema, type DB } from "@/lib/db/pool";
import { PACK_CODES } from "@/lib/modules/packs";

type Colonne = { c: string; t: string; vide: boolean; defaut: boolean; calcule: boolean };
type Lien = { t: string; c: string; r: string; rc: string; cascade: boolean };
type Schema = {
  tables: string[];
  colonnes: Record<string, Colonne[]>;
  liens: Lien[];
  uniques: { t: string; c: string[] }[];
  /** Valeurs permises d'une colonne, lues dans les règles de la base. */
  permises: Map<string, string[]>;
  regles: Map<string, string>;
};
const lire = async (c: pg.Client | pg.PoolClient, q: string, p: unknown[] = []) =>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- colonnes lues dans le catalogue de la base
  (await c.query(q, p)).rows as Record<string, any>[];

async function lireSchema(c: pg.PoolClient): Promise<Schema> {
  const colonnes: Record<string, Colonne[]> = {};
  for (const r of await lire(
    c,
    `SELECT table_name t, column_name c, udt_name u, is_nullable = 'YES' n, column_default IS NOT NULL d, is_generated = 'ALWAYS' g
     FROM information_schema.columns WHERE table_schema = 'public' ORDER BY ordinal_position`,
  ))
    (colonnes[r.t] ??= []).push({ c: r.c, t: r.u, vide: r.n, defaut: r.d, calcule: r.g });
  const liens = (await lire(
    c,
    `SELECT c.conrelid::regclass::text t, a.attname c, c.confrelid::regclass::text r, ra.attname rc, c.confdeltype = 'c' cascade
     FROM pg_constraint c JOIN LATERAL unnest(c.conkey, c.confkey) k(x, y) ON true
     JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.x
     JOIN pg_attribute ra ON ra.attrelid = c.confrelid AND ra.attnum = k.y
     WHERE c.contype = 'f' AND a.attname <> 'organization_id' ORDER BY 1, 2`,
  )) as Lien[];
  const uniques = (
    await lire(
      c,
      `SELECT i.indrelid::regclass::text t, pg_get_indexdef(i.indexrelid) d FROM pg_index i
       JOIN pg_class k ON k.oid = i.indrelid JOIN pg_namespace n ON n.oid = k.relnamespace
       WHERE i.indisunique AND NOT i.indisprimary AND nspname = 'public' ORDER BY i.indexrelid`,
    )
  ).map((u) => {
    const cle = String(u.d).split(" WHERE ")[0]!.split(" btree ")[1] ?? "";
    return {
      t: u.t as string,
      c: (colonnes[u.t] ?? []).map((x) => x.c).filter((x) => new RegExp(`\\b${x}\\b`).test(cle)),
    };
  });
  const permises = new Map<string, string[]>(),
    regles = new Map<string, string>();
  for (const r of await lire(
    c,
    `SELECT conrelid::regclass::text t, conname n, pg_get_constraintdef(oid) d FROM pg_constraint
     WHERE contype = 'c' AND connamespace = 'public'::regnamespace`,
  )) {
    regles.set(r.n, r.d);
    for (const m of String(r.d).matchAll(/\(?(\w+) = ANY \(+ARRAY\[([^\]]+)\]/g))
      permises.set(
        `${r.t}.${m[1]}`,
        m[2]!.split(",").map((v) =>
          v
            .trim()
            .replace(/::.*$/, "")
            .replace(/^\(|\)$/g, "")
            .replace(/^'|'$/g, ""),
        ),
      );
  }
  for (const r of await lire(
    c,
    `SELECT c.table_name t, c.column_name c, array_agg(e.enumlabel::text ORDER BY e.enumsortorder) v FROM information_schema.columns c
     JOIN pg_type y ON y.typname = c.udt_name JOIN pg_enum e ON e.enumtypid = y.oid WHERE c.table_schema = 'public' GROUP BY 1, 2`,
  ))
    permises.set(`${r.t}.${r.c}`, r.v);
  const tables = (
    await lire(
      c,
      `SELECT relname t FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE nspname = 'public' AND relkind = 'r' ORDER BY 1`,
    )
  ).map((r) => r.t as string);
  return { tables, colonnes, liens, uniques, permises, regles };
}

const aUnRestaurant = (s: Schema, t: string) => !!s.colonnes[t]?.some((x) => x.c === "establishment_id");
const aUnId = (s: Schema, t: string) => !!s.colonnes[t]?.some((x) => x.c === "id" && x.t === "uuid");
/** Le journal est chaîné ligne à ligne : ni rempli ni copié. */
const HORS = new Set(["audit_log", "establishments"]);
/** Deux contrats en cours pour une personne sont refusés par ALTAIR : ceux de la démonstration suffisent. */
const DEJA_REMPLIES = new Set(["employee_contracts"]);
/** Colonnes qui cachent la ligne des listes : laissées vides. */
const CACHE =
  /archiv|delet|cancel|clos|revok|expir|hidden|disabl|ended|end_|error|reject|erase|replaced|superseded|undone|dismiss/;

/** Valeurs qu'une règle de la base relie entre elles : 2 € TTC pour 1 € HT et 1 € de TVA, une fin après le début… */
const EXACTES: Record<string, unknown> = {
  time: "20:00",
  end_time: "23:00",
  ends_at: new Date(Date.now() + 40 * 86_400_000),
  total_ttc: 2,
  amount_ttc: 2,
  "duerp_versions.snapshot": '{"units":[]}',
  actual_end: "15:00",
  "sales_quiz_answers.picks": [1],
  "monthly_budgets.month": (jour: string) => `${jour.slice(0, 7)}-01`,
  "sales_month_history.month": (jour: string) => `${jour.slice(0, 7)}-01`,
  "xiaohongshu_posts.media_ids": () => [crypto.randomUUID()],
  "floor_items.w": 50,
  "floor_items.h": 50,
  "loyalty_programs.visits_per_reward": 10,
  "haccp_corrective_actions.action_taken": null,
  "lab_documents.kind": "contrat",
  "lab_documents.visit_id": null,
  "pest_control_documents.kind": "contrat",
  "pest_control_documents.visit_id": null,
  "social_posts.networks": ["instagram"],
  "social_posts.media_ids": () => [crypto.randomUUID()],
  "social_posts.image": null,
  "social_posts.image_mime": null,
};
function valeur(s: Schema, t: string, x: Colonne, jour: string, rang: number): unknown {
  const v = s.permises.get(`${t}.${x.c}`)?.[0];
  if (v !== undefined) return x.t.startsWith("_") ? [v] : v;
  if (x.c === "vat_rate") return "0.1";
  if (/^(int|numeric)/.test(x.t)) return 1;
  if (x.t === "bool") return false;
  if (x.t === "date") return jour;
  if (x.t === "timestamptz") return new Date(`${jour}T09:00:00Z`);
  if (x.t === "time") return "10:00";
  if (x.t === "bytea") return Buffer.from([1]);
  if (x.t === "jsonb") return /s$|snapshot/.test(x.c) ? "[]" : "{}";
  if (x.t === "uuid") return crypto.randomUUID();
  if (x.t.startsWith("_")) return [];
  // Une heure qu'aucun shift de la démonstration n'a : deux lignes à égalité sortiraient dans un ordre variable.
  if (x.c === "start_time") return "09:07";
  if (/(^|_)time$|^time_(from|to)$|^(actual|resume)_(start|end)$/.test(x.c)) return "10:00";
  if (/^month(_|$)|(^|_)period$/.test(x.c)) return jour.slice(0, 7);
  // Un nom différent par ligne, comme en vrai : deux fiches « x » sortiraient dans un ordre variable.
  return /name|label|title/.test(x.c) ? `x${rang}` : "x";
}
/** Une règle de forme refuse la ligne : la valeur est refaite d'après la règle. */
function selonRegle(regle: string, ligne: Map<string, unknown>, cols: Colonne[]): boolean {
  let change = false;
  for (const x of cols) {
    if (!new RegExp(`\\b${x.c}\\b`).test(regle)) continue;
    const avant = ligne.get(x.c);
    let v = avant;
    if (x.t === "text") {
      const m = new RegExp(`\\b${x.c} ~ '([^']+)'`).exec(regle)?.[1];
      const longueur = +(new RegExp(`length\\((?:btrim\\()?${x.c}\\)?\\) (?:=|>=|>) (\\d+)`).exec(regle)?.[1] ?? 0);
      if (m && new RegExp(m).test(String(avant))) continue;
      if (m)
        v = [
          "10:00", "2026-12", "2026-12-01", "0".repeat(64), "a".repeat(64), "12345678901234", "123456789", "00000", "FR", "a", "0000",
          "abcdefgh", "abcdefghijklmnopqrstuv", "#000000", "a@b.fr", "image/png", "0600000000", "1",
        ].find((e) => new RegExp(m).test(e)) ?? avant; // prettier-ignore
      else if (longueur || /length\(TRIM/.test(regle)) v = "x".repeat(longueur + 4);
      else if (new RegExp(`${x.c} ~~ 'https`).test(regle)) v = "https://exemple.fr";
    } else if (avant == null || avant === undefined) v = undefined;
    if (v !== avant) {
      ligne.set(x.c, v);
      change = true;
    }
  }
  return change;
}

/** Au moins une ligne dans chaque table du restaurant, et une par état permis. Rend les tables restées vides. */
async function remplir(c: pg.PoolClient, s: Schema, org: string, est: string, jour: string): Promise<string[]> {
  const cibles = s.tables.filter(
    (t) =>
      !HORS.has(t) &&
      !DEJA_REMPLIES.has(t) &&
      (aUnRestaurant(s, t) || s.liens.some((k) => k.t === t && k.cascade && k.rc === "id" && aUnRestaurant(s, k.r))),
  );
  const parents = new Map<string, string | null>();
  const parent = async (t: string) => {
    if (parents.get(t)) return parents.get(t)!;
    const o = s.colonnes[t]!.some((x) => x.c === "organization_id"),
      e = aUnRestaurant(s, t);
    if (!aUnId(s, t)) return null;
    const [r] = await lire(
      c,
      `SELECT id FROM "${t}" WHERE true ${o ? `AND organization_id = '${org}'` : ""} ${e ? `AND establishment_id = '${est}'` : ""} ORDER BY id LIMIT 1`,
    );
    parents.set(t, t === "establishments" ? est : (r?.id ?? null));
    return parents.get(t)!;
  };
  const vides = new Set(cibles);
  const rangs = new Map<string, number>();
  for (let tour = 0; tour < 2; tour++)
    for (const t of cibles) {
      const cols = s.colonnes[t]!.filter((x) => !x.calcule);
      const etats = cols.filter((x) => (s.permises.get(`${t}.${x.c}`)?.length ?? 0) > 1 && !x.t.startsWith("_"));
      const essais: Record<string, string>[] = [
        {},
        ...etats.flatMap((x) => s.permises.get(`${t}.${x.c}`)!.map((v) => ({ [x.c]: v }))),
      ];
      let rang = rangs.get(t) ?? 0;
      for (const plein of [true, false])
        for (const force of essais) {
          // Une date et une heure d'enregistrement par ligne : l'ordre des listes ne dépend pas du hasard.
          const quand = addDays(jour, -(rang++ % 59));
          rangs.set(t, rang);
          const ligne = new Map<string, unknown>();
          for (const x of cols) {
            const lien = s.liens.find((k) => k.t === t && k.c === x.c && k.rc === "id");
            const exacte =
              EXACTES[`${t}.${x.c}`] !== undefined
                ? EXACTES[`${t}.${x.c}`]
                : x.vide && !plein
                  ? undefined
                  : EXACTES[x.c];
            if (force[x.c] === undefined && exacte !== undefined)
              ligne.set(x.c, typeof exacte === "function" ? exacte(quand) : exacte);
            else if (x.c === "id") ligne.set(x.c, x.t === "uuid" ? crypto.randomUUID() : undefined);
            else if (x.c === "created_at" || (x.defaut && x.t === "timestamptz"))
              ligne.set(x.c, new Date(Date.parse(`${jour}T06:00:00Z`) + rang));
            else if (x.c === "organization_id") ligne.set(x.c, org);
            else if (x.c === "establishment_id") ligne.set(x.c, est);
            else if (force[x.c] !== undefined) ligne.set(x.c, force[x.c]);
            else if (lien)
              ligne.set(
                x.c,
                x.vide && CACHE.test(x.c) ? null : ((await parent(lien.r)) ?? (x.vide ? null : crypto.randomUUID())),
              );
            else if (x.vide && (!plein || CACHE.test(x.c) || x.t === "jsonb")) ligne.set(x.c, null);
            else if (x.defaut) ligne.set(x.c, undefined);
            else ligne.set(x.c, valeur(s, t, x, quand, rang));
          }
          for (let k = 0; k < 5; k++) {
            const noms = cols.filter((x) => ligne.get(x.c) !== undefined);
            await c.query("SAVEPOINT une_ligne");
            try {
              const r = await c.query(
                `INSERT INTO "${t}" (${noms.map((x) => `"${x.c}"`).join(", ")}) VALUES (${noms.map((_, i) => `$${i + 1}`).join(", ")}) ON CONFLICT DO NOTHING`,
                noms.map((x) => ligne.get(x.c)),
              );
              await c.query("RELEASE une_ligne");
              if (r.rowCount) vides.delete(t);
              else if (
                (
                  await lire(
                    c,
                    `SELECT 1 FROM "${t}" WHERE ${aUnRestaurant(s, t) ? `establishment_id = '${est}'` : "true"} LIMIT 1`,
                  )
                ).length
              )
                vides.delete(t);
              break;
            } catch (e) {
              await c.query("ROLLBACK TO une_ligne");
              const regle = s.regles.get((e as { constraint?: string }).constraint ?? "");
              if (!regle || !selonRegle(regle, ligne, cols)) break;
            }
          }
        }
    }
  return [...vides].sort();
}

const COPIE = (v: string) => `md5(${v}::text || 'copie')::uuid`;

/** Copie toutes les lignes du restaurant, liens compris, dans un second. Rend les tables où rien n'a pu être copié. */
/** Toutes les lignes d'un restaurant, celles de ses fiches comprises, notées dans la table de passage `copies`. */
async function noterLignes(c: pg.PoolClient, s: Schema, est: string): Promise<void> {
  await c.query("CREATE TEMP TABLE copies (t text, id uuid, PRIMARY KEY (t, id)) ON COMMIT DROP");
  await c.query("INSERT INTO copies VALUES ('establishments', $1)", [est]);
  for (const t of s.tables)
    if (!HORS.has(t) && aUnRestaurant(s, t) && aUnId(s, t))
      await c.query(`INSERT INTO copies SELECT '${t}', id FROM "${t}" WHERE establishment_id = $1`, [est]);
  // Lignes d'une fiche (commande, inventaire…) : elles suivent la fiche.
  const obligatoire = (k: Lien) => !s.colonnes[k.t]!.find((x) => x.c === k.c)!.vide;
  const filles = s.liens.filter(
    (k) => obligatoire(k) && k.rc === "id" && k.r !== "establishments" && aUnId(s, k.t) && !aUnRestaurant(s, k.t),
  );
  for (let i = 0; i < 4; i++)
    for (const k of filles)
      await c.query(
        `INSERT INTO copies SELECT '${k.t}', e.id FROM "${k.t}" e JOIN copies p ON p.t = '${k.r}' AND p.id = e."${k.c}" ON CONFLICT DO NOTHING`,
      );
}
/** Retire un restaurant et tout ce qui lui appartient. */
async function retirer(c: pg.PoolClient, s: Schema, est: string): Promise<void> {
  await noterLignes(c, s, est);
  for (const { t } of await lire(c, "SELECT DISTINCT t FROM copies"))
    await c.query(`DELETE FROM "${t}" d USING copies p WHERE p.t = $1 AND p.id = d.id`, [t]);
  for (const t of s.tables)
    if (!HORS.has(t) && aUnRestaurant(s, t) && !aUnId(s, t))
      await c.query(`DELETE FROM "${t}" WHERE establishment_id = $1`, [est]);
}

async function copier(c: pg.PoolClient, s: Schema, est: string): Promise<string[]> {
  await noterLignes(c, s, est);
  const copiees = new Set((await lire(c, "SELECT DISTINCT t FROM copies")).map((r) => r.t as string));
  const sansId = s.tables.filter(
    (t) =>
      !aUnId(s, t) &&
      !HORS.has(t) &&
      (aUnRestaurant(s, t) || s.liens.some((k) => k.t === t && k.cascade && k.rc === "id" && copiees.has(k.r))),
  );
  const rates: string[] = [];
  for (const t of [...copiees, ...sansId]) {
    const cols = s.colonnes[t]!.filter((x) => !x.calcule);
    const lien = (col: string) => s.liens.find((k) => k.t === t && k.c === col && k.rc === "id" && copiees.has(k.r));
    const expr = cols.map((x) => {
      const v = `s."${x.c}"`;
      if (x.c === "id" && x.t === "uuid") return COPIE("s.id");
      if (x.c === "establishment_id") return `CASE WHEN ${v} = '${est}' THEN ${COPIE(v)} ELSE ${v} END`;
      const l = lien(x.c);
      if (l)
        return `CASE WHEN EXISTS (SELECT 1 FROM copies p WHERE p.t = '${l.r}' AND p.id = ${v}) THEN ${COPIE(v)} ELSE ${v} END`;
      // Clé unique que rien d'autre ne change : une autre valeur, pour que la copie entre.
      if (
        !s.uniques.some((u) => u.t === t && u.c.includes(x.c) && !u.c.some((z) => z === "establishment_id" || lien(z)))
      )
        return v;
      if (x.t === "text" && !s.permises.has(`${t}.${x.c}`))
        return /hash|token/.test(x.c)
          ? `left(md5(${v}) || md5('c' || ${v}), CASE length(${v}) WHEN 8 THEN 8 ELSE 64 END)`
          : `${v} || ' copie'`;
      if (/^int/.test(x.t) && !/day|year|month|week/.test(x.c)) return `${v} + 100000`;
      if (x.t !== "uuid" || x.c === "organization_id") return v;
      // Lien vers une fiche de toute la société (compte, fournisseur) : vidé ; autre identifiant : un nouveau.
      return !s.liens.some((k) => k.t === t && k.c === x.c) ? COPIE(v) : x.vide ? "NULL" : v;
    });
    const ou = aUnId(s, t)
      ? `JOIN copies k ON k.t = '${t}' AND k.id = s.id`
      : aUnRestaurant(s, t)
        ? `WHERE s.establishment_id = '${est}'`
        : `WHERE ${s.liens.filter((k) => k.t === t && k.cascade).map((k) => `EXISTS (SELECT 1 FROM copies p WHERE p.t = '${k.r}' AND p.id = s."${k.c}")`).join(" OR ")}`; // prettier-ignore
    await c.query("SAVEPOINT une_table");
    try {
      const r = await c.query(
        `INSERT INTO "${t}" (${cols.map((x) => `"${x.c}"`).join(", ")}) SELECT ${expr.join(", ")} FROM "${t}" s ${ou} ON CONFLICT DO NOTHING`,
      );
      if (!r.rowCount && copiees.has(t)) rates.push(t);
      await c.query("RELEASE une_table");
    } catch (e) {
      await c.query("ROLLBACK TO une_table");
      rates.push(`${t} : ${(e as Error).message}`);
    }
  }
  return rates.sort();
}

/** Remplit ou copie hors des règles de lien (les parents arrivent après les enfants), dans une seule transaction. */
export async function dansLaBase<T>(pool: pg.Pool, geste: (c: pg.PoolClient, s: Schema) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query("SET LOCAL session_replication_role = replica");
    const r = await geste(c, await lireSchema(c));
    await c.query("COMMIT");
    return r;
  } finally {
    c.release(true);
  }
}
export const remplirRestaurant = (pool: pg.Pool, org: string, est: string, jour: string) =>
  dansLaBase(pool, (c, s) => remplir(c, s, org, est, jour));
export const retirerRestaurant = (pool: pg.Pool, est: string) => dansLaBase(pool, (c, s) => retirer(c, s, est));
export const copierRestaurant = (pool: pg.Pool, est: string) => dansLaBase(pool, (c, s) => copier(c, s, est));

type Lecture = { nom: string; fichier: string; params: { n: string; t: string; ini: string; libre: boolean }[] };
const RESTAURANT = /^(establishment|est)(Id|s|Ids)?$|^ids$|^e$/;
/** Fonctions exportées des services qui lisent un restaurant et n'écrivent pas elles-mêmes. */
export function lecturesDunRestaurant(): Lecture[] {
  const fichiers = (d: string): string[] =>
    readdirSync(d, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? fichiers(`${d}/${e.name}`) : e.name.endsWith(".ts") ? [`${d}/${e.name}`] : [],
    );
  const out: Lecture[] = [];
  for (const fichier of fichiers("src/lib/services").sort())
    for (const f of ts.createSourceFile(fichier, readFileSync(fichier, "utf8"), ts.ScriptTarget.Latest, true)
      .statements) {
      if (!ts.isFunctionDeclaration(f) || !f.name) continue;
      if (!f.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
      if (/\.(insert|update|delete)\(|writeAudit|\.transaction\(|dejaSaisi/.test(f.getText())) continue;
      const params = f.parameters.map((p) => ({
        n: p.name.getText(),
        t: p.type?.getText() ?? "",
        ini: p.initializer?.getText() ?? "",
        libre: !!p.initializer || !!p.questionToken,
      }));
      if (params.some((p) => RESTAURANT.test(p.n))) out.push({ nom: f.name.text, fichier, params });
    }
  return out;
}

export type Lieu = {
  ctx: AccessContext;
  est: { id: string; name: string };
  jour: string;
  maintenant: Date;
  fiches: Fiches;
};
/** Une fiche du restaurant pour les lectures qui en demandent une (la plus reliée au reste d'abord). */
type Fiches = Record<string, string>;
const FICHES: Record<string, string> = {
  employeeId: "employees",
  itemId: "purchase_items",
  supplierId: "suppliers",
  equipmentId: "equipment",
  reviewId: "reviews",
  documentId: "business_documents",
  contractId: "employee_contracts",
  pageId: "social_posts",
};
export async function fichesDuRestaurant(pool: pg.Pool, org: string, est: string): Promise<Fiches> {
  const s = await dansLaBase(pool, async (_c, x) => x);
  const out: Fiches = {};
  for (const [n, t] of Object.entries(FICHES)) {
    const par = s.colonnes[t]?.some((c) => c.c === "establishment_id") ? "establishment_id" : "organization_id";
    const { rows } = await pool.query<{ id: string }>(`SELECT id FROM ${t} WHERE ${par} = $1 ORDER BY id LIMIT 1`, [
      par === "establishment_id" ? est : org,
    ]);
    if (rows[0]) out[n] = rows[0].id;
  }
  return out;
}
export function arguments_(l: Lecture, { ctx, est, jour, maintenant, fiches }: Lieu, dbx: DB): unknown[] | null {
  const lundi = addDays(jour, -((new Date(`${jour}T00:00:00Z`).getUTCDay() + 6) % 7));
  const periode = { from: addDays(jour, -60), to: addDays(jour, 10) };
  const r: unknown[] = [];
  for (const { n, t, ini, libre } of l.params) {
    if (/^(DB\b|Tx\b|Reader\b|Pick<DB)/.test(t) || /^(dbx|tx)$/.test(n)) r.push(dbx);
    else if (/AccessContext/.test(t) || n === "ctx") r.push(ctx);
    else if (/^(organizationId|orgId|org)$/.test(n)) r.push(ctx.organizationId);
    else if (/\[\]/.test(t) && RESTAURANT.test(n)) r.push([/\{/.test(t) ? est : est.id]);
    else if ((RESTAURANT.test(n) || n === "selection") && /string/.test(t) && !/^\{/.test(t)) r.push(est.id);
    else if (/^(e|establishment|est)$/.test(n) && /\{|Establishment/.test(t))
      r.push({ ...est, establishmentId: est.id });
    else if (/\bDate$/.test(t) || /new Date/.test(ini)) r.push(maintenant);
    else if (/Period|\{ from: string; to: string \}/.test(t)) r.push(periode);
    else if (n === "monthLast") r.push(addDays(`${addDays(`${jour.slice(0, 7)}-01`, 31).slice(0, 7)}-01`, -1));
    else if (/month|mois/i.test(n) && /string$/.test(t)) r.push(jour.slice(0, 7));
    else if (n === "from") r.push(periode.from);
    else if (/^(weekStart|monday|week)$/.test(n)) r.push(lundi);
    else if (/^(to|today|day|date|until|now|at|asOf|jour)$/i.test(n) && /^(string)?$/.test(t)) r.push(jour);
    else if (n === "packs") r.push([...PACK_CODES]);
    else if (/^(anyDay|anyDate|anchor|through|businessDate)$/.test(n)) r.push(jour);
    else if (/^(since|sinceExcl)$/.test(n) && /^string/.test(t)) r.push(addDays(jour, -60));
    else if (/^(toIncl|before)$/.test(n) && /string/.test(t)) r.push(addDays(jour, 10));
    else if (/^(year|annee)$/.test(n)) r.push(Number(jour.slice(0, 4)));
    else if (/^(months|days)$/.test(n) && /\[\]/.test(t))
      r.push(
        n === "days"
          ? Array.from({ length: 70 }, (_, i) => addDays(periode.from, i))
          : [l.nom === "historyTotalsFor" ? `${jour.slice(0, 7)}-01` : jour.slice(0, 7)],
      );
    else if (n in fiches && t === "string") r.push(fiches[n]);
    else if (n === "itemIds" && !libre) r.push([fiches.itemId]);
    else if (n === "employeeIds") r.push([fiches.employeeId]);
    else if (n === "origin") r.push("https://exemple.test");
    else if (/^(horizon|horizonIn|within|alertDays|max|maxRows|limit)$/.test(n)) r.push(60);
    else if (/^(q|query)$/.test(n) && /^string/.test(t)) r.push("a");
    else if (/^(sensitive|withDetail)$/.test(n)) r.push(true);
    else if (/\| "all"/.test(t)) r.push("all");
    else if (!libre && /\| null$/.test(t)) r.push(null);
    else if (libre) r.push(undefined);
    else return null;
  }
  return r;
}

/** Texte comparable : ordre des listes, heure du calcul et octets des PDF laissés de côté. */
function comparable(v: unknown): string {
  const plat = (_: string, x: unknown): unknown =>
    x instanceof Map
      ? [...x]
      : x instanceof Set
        ? [...x]
        : typeof x === "bigint"
          ? String(x)
          : x instanceof Uint8Array
            ? "octets"
            : x;
  const trier = (x: unknown): unknown =>
    Array.isArray(x)
      ? x.map(trier).sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1))
      : x && typeof x === "object"
        ? Object.fromEntries(
            Object.entries(x)
              .filter(([k]) => !/^(computed|updated|generated|created)At$/.test(k))
              .map(([k, y]) => [k, trier(y)] as const)
              .sort(([p], [r]) => (p < r ? -1 : 1)),
          )
        : x;
  let brut: string | undefined;
  try {
    brut = JSON.stringify(v, plat);
  } catch {
    return "morceau de demande à la base";
  }
  return brut === undefined ? "rien" : JSON.stringify(trier(JSON.parse(brut)));
}

/** Façons de lire la base : tables ou index, et trois manières de les réunir. L'ordre de deux lignes à égalité en dépend. */
const CHEMINS = ["indexscan", "bitmapscan", "hashjoin", "mergejoin", "nestloop"];
const FACONS = [
  ["hashjoin", "mergejoin"],
  ["indexscan", "bitmapscan", "nestloop", "mergejoin"],
  ["nestloop", "mergejoin"],
  ["indexscan", "bitmapscan", "hashjoin", "nestloop"],
  ["hashjoin", "nestloop"],
  ["indexscan", "bitmapscan"],
];
const facon = (arret: string[]) =>
  sql.raw(CHEMINS.map((x) => `SET LOCAL enable_${x} = ${arret.includes(x) ? "off" : "on"}`).join("; "));
export const nomDe = (l: Lecture) => `${l.fichier.replace("src/lib/services/", "")} ${l.nom}`;

/**
 * Lectures changées par la copie. Deux fiches fictives du même jour sortent dans un ordre variable : une lecture qui redonne
 * son premier résultat quand la base s'y prend autrement n'a reçu aucune ligne de l'autre restaurant.
 */
export async function changees(pool: pg.Pool, lieu: Lieu, lectures: Lecture[], avant: Map<string, string>) {
  const garder = (apres: Map<string, string>, l: Lecture) => avant.get(nomDe(l)) !== apres.get(nomDe(l));
  const premier = await toutLire(pool, lieu, lectures);
  let reste = lectures.filter((l) => garder(premier, l));
  for (const arret of FACONS) {
    const encore = await toutLire(pool, lieu, reste, arret);
    reste = reste.filter((l) => garder(encore, l));
  }
  return reste.map(nomDe).sort();
}

/**
 * Base réduite à une seule connexion, les requêtes l'une après l'autre : une transaction y est vraie, même autour d'un service
 * qui lance plusieurs lectures ensemble. Avec `drizzle(pool)`, chaque requête, « begin » compris, partait sur la première
 * connexion libre (tour 189). Les lectures gardées en mémoire par `db` sont contournées.
 */
export async function surUneConnexion<T>(pool: pg.Pool, geste: (dbx: DB) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  let derniere: Promise<unknown> = Promise.resolve();
  const query = (...a: unknown[]) => {
    const r = derniere.then(() => Reflect.apply(c.query, c, a) as Promise<unknown>);
    derniere = r.catch(() => {});
    return r;
  };
  try {
    return await geste(drizzle({ query } as unknown as pg.Pool, { schema }) as unknown as DB);
  } finally {
    c.release();
  }
}

/** Résultat de chaque lecture ; ce qu'elle écrirait quand même est annulé. */
export async function toutLire(
  pool: pg.Pool,
  lieu: Lieu,
  lectures: Lecture[],
  arret: string[] = [],
): Promise<Map<string, string>> {
  const res = new Map<string, string>();
  for (const l of lectures) {
    const m = (await import(/* @vite-ignore */ `../../${l.fichier}`)) as Record<string, (...x: unknown[]) => unknown>;
    const annule = new Error("lecture annulée");
    await surUneConnexion(pool, (dbx) =>
      dbx.transaction(async (tx) => {
        if (arret.length) await tx.execute(facon(arret));
        const a = arguments_(l, lieu, tx as unknown as DB);
        if (a)
          res.set(
            nomDe(l),
            await Promise.resolve()
              .then(() => m[l.nom]!(...a))
              .then(comparable, (e: Error) => `refus : ${e.message}`),
          );
        throw annule;
      }),
    ).catch((e) => {
      if (e !== annule) throw e;
    });
  }
  return res;
}
