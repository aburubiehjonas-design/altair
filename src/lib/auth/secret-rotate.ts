/**
 * Rechiffrement de tous les secrets avec la clé courante (SEC-010). Parcourt chaque colonne texte « *_enc » du schéma public,
 * les textes scellés et chaque colonne de fichiers, et rechiffre les valeurs qui ne s'ouvrent pas avec la clé courante (ou
 * pas au format écrit). Ligne par ligne, idempotent : relancer après une interruption reprend là où il le faut. Exécuté par
 * le propriétaire de la base (script).
 *
 * C13-045 : les colonnes se trouvent dans la base, jamais dans une liste. Une colonne oubliée ne se voit pas dans le
 * rapport, et ce qu'elle contient devient illisible le jour où l'ancienne clé est retirée.
 */
import type { Pool } from "pg";
import { needsReseal, open, seal } from "./secret-box";
import { SEALED_TEXT_COLUMNS, isSealedText } from "@/lib/db/sealed-text";
import { FILE_SEAL_MAGIC, isSealedFile } from "@/lib/team/file-crypt";

export interface RotationReport {
  columns: string[];
  resealed: number;
  failed: { table: string; column: string; id: string }[];
}

const q = (s: string) => `"${s.replaceAll('"', '""')}"`;
/** Colonne et façon de désigner une ligne de sa table : la clé primaire, quel que soit son nom (`id`, `establishment_id`…). */
type Column = { t: string; c: string; key: string };

/** Colonnes d'un type donné dans les tables du schéma public. */
async function columnsOf(pool: Pool, type: "text" | "bytea"): Promise<Column[]> {
  const { rows } = await pool.query<{ t: string; c: string; pk: string[] | null }>(
    `SELECT c.table_name AS t, c.column_name AS c,
       (SELECT array_agg(a.attname::text ORDER BY a.attnum) FROM pg_index i
          JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
         WHERE i.indisprimary AND i.indrelid = format('%I.%I', c.table_schema, c.table_name)::regclass) AS pk
     FROM information_schema.columns c
     JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
     WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE' AND c.data_type = $1
     ORDER BY 1, 2`,
    [type],
  );
  return rows.map(({ t, c, pk }) => ({
    t,
    c,
    // Sans clé primaire (aucune aujourd'hui) : la ligne entière la désigne.
    key: pk ? `concat_ws('/', ${pk.map((k) => `${q(k)}::text`).join(", ")})` : `${q(t)}::text`,
  }));
}

export async function resealAll(pool: Pool, opts: { dryRun?: boolean } = {}): Promise<RotationReport> {
  // Textes scellés sans suffixe _enc (données de santé, sealedText) : rechiffrés aussi, et scellés s'ils sont encore en clair.
  const sealedText = new Set(SEALED_TEXT_COLUMNS.map((x) => `${x.table}.${x.column}`));
  const texts = await columnsOf(pool, "text");
  const cols = texts.filter((x) => x.c.endsWith("_enc") || sealedText.has(`${x.t}.${x.c}`));
  const report: RotationReport = { columns: cols.map((x) => `${x.t}.${x.c}`), resealed: 0, failed: [] };
  for (const { t, c, key } of cols) {
    const { rows } = await pool.query<{ id: string; v: string }>(
      `SELECT ${key} AS id, ${q(c)} AS v FROM ${q(t)} WHERE ${q(c)} IS NOT NULL`,
    );
    for (const r of rows) {
      const plain = sealedText.has(`${t}.${c}`) && !isSealedText(r.v);
      if (!plain && !needsReseal(r.v)) continue;
      let next: string;
      try {
        next = plain ? seal(r.v) : seal(open(r.v));
      } catch {
        report.failed.push({ table: t, column: c, id: r.id });
        continue;
      }
      if (opts.dryRun) {
        report.resealed++;
        continue;
      }
      // Compté seulement si la ligne a vraiment changé (une valeur modifiée entre-temps n'est pas écrasée).
      const u = await pool.query(`UPDATE ${q(t)} SET ${q(c)} = $1 WHERE ${key} = $2 AND ${q(c)} = $3`, [
        next,
        r.id,
        r.v,
      ]);
      if (u.rowCount) report.resealed++;
    }
  }
  for (const col of await columnsOf(pool, "bytea")) await resealFiles(pool, report, opts, col);
  return report;
}

/**
 * Fichiers chiffrés (A-06, N-06) : pièces des salariés, contrats envoyés et signés, bulletins à répartir, fiches de poste.
 * Même rechiffrement, un fichier à la fois (fichiers lourds) ; une colonne de fichiers en clair (photos) n'a rien à changer.
 */
async function resealFiles(
  pool: Pool,
  report: RotationReport,
  opts: { dryRun?: boolean },
  { t, c, key }: Column,
): Promise<void> {
  const magic = FILE_SEAL_MAGIC.toString("utf8");
  report.columns.push(`${t}.${c}`);
  const { rows: ids } = await pool.query<{ id: string }>(
    `SELECT ${key} AS id FROM ${q(t)} WHERE substring(${q(c)} from 1 for $1) = convert_to($2, 'UTF8') ORDER BY 1`,
    [FILE_SEAL_MAGIC.length, magic],
  );
  for (const { id } of ids) {
    const { rows } = await pool.query<{ data: Buffer }>(`SELECT ${q(c)} AS data FROM ${q(t)} WHERE ${key} = $1`, [id]);
    const data = rows[0]?.data;
    if (!data || !isSealedFile(data)) continue;
    const sealed = data.subarray(FILE_SEAL_MAGIC.length).toString("utf8");
    if (!needsReseal(sealed)) continue;
    let next: Buffer;
    try {
      next = Buffer.concat([FILE_SEAL_MAGIC, Buffer.from(seal(open(sealed)), "utf8")]);
    } catch {
      report.failed.push({ table: t, column: c, id });
      continue;
    }
    if (opts.dryRun) {
      report.resealed++;
      continue;
    }
    const u = await pool.query(`UPDATE ${q(t)} SET ${q(c)} = $1 WHERE ${key} = $2 AND ${q(c)} = $3`, [next, id, data]);
    if (u.rowCount) report.resealed++;
  }
}
