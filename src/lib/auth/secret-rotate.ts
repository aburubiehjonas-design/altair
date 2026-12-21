/**
 * Rechiffrement de tous les secrets avec la clé courante (SEC-010). Parcourt chaque colonne texte « *_enc » du schéma
 * public et rechiffre les valeurs qui ne s'ouvrent pas avec la clé courante (ou pas au format écrit). Ligne par ligne, idempotent :
 * relancer après une interruption reprend là où il le faut. Exécuté par le propriétaire de la base (script).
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

export async function resealAll(pool: Pool, opts: { dryRun?: boolean } = {}): Promise<RotationReport> {
  const { rows: cols } = await pool.query<{ t: string; c: string }>(
    `SELECT c.table_name AS t, c.column_name AS c FROM information_schema.columns c
       JOIN information_schema.columns k ON k.table_schema = c.table_schema AND k.table_name = c.table_name AND k.column_name = 'id'
     WHERE c.table_schema = 'public' AND c.data_type = 'text' AND c.column_name LIKE '%\\_enc' ORDER BY 1, 2`,
  );
  // Textes scellés sans suffixe _enc (données de santé, sealedText) : rechiffrés aussi, et scellés s'ils sont encore en clair.
  const plainOk = new Set(SEALED_TEXT_COLUMNS.map((x) => `${x.table}.${x.column}`));
  for (const x of SEALED_TEXT_COLUMNS) cols.push({ t: x.table, c: x.column });
  const report: RotationReport = { columns: cols.map((x) => `${x.t}.${x.c}`), resealed: 0, failed: [] };
  const q = (s: string) => `"${s.replaceAll('"', '""')}"`;
  for (const { t, c } of cols) {
    const { rows } = await pool.query<{ id: string; v: string }>(
      `SELECT id::text AS id, ${q(c)} AS v FROM ${q(t)} WHERE ${q(c)} IS NOT NULL`,
    );
    for (const r of rows) {
      const plain = plainOk.has(`${t}.${c}`) && !isSealedText(r.v);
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
      const u = await pool.query(`UPDATE ${q(t)} SET ${q(c)} = $1 WHERE id::text = $2 AND ${q(c)} = $3`, [
        next,
        r.id,
        r.v,
      ]);
      if (u.rowCount) report.resealed++;
    }
  }
  await resealEmployeeFiles(pool, report, opts);
  return report;
}

/** Pièces des salariés chiffrées (A-06, N-06) : même rechiffrement, une pièce à la fois (fichiers lourds). */
async function resealEmployeeFiles(pool: Pool, report: RotationReport, opts: { dryRun?: boolean }) {
  const magic = FILE_SEAL_MAGIC.toString("utf8");
  report.columns.push("employee_files.data");
  const { rows: ids } = await pool.query<{ id: string }>(
    `SELECT id::text AS id FROM employee_files WHERE substring(data from 1 for $1) = convert_to($2, 'UTF8') ORDER BY id`,
    [FILE_SEAL_MAGIC.length, magic],
  );
  for (const { id } of ids) {
    const { rows } = await pool.query<{ data: Buffer }>(`SELECT data FROM employee_files WHERE id::text = $1`, [id]);
    const data = rows[0]?.data;
    if (!data || !isSealedFile(data)) continue;
    const sealed = data.subarray(FILE_SEAL_MAGIC.length).toString("utf8");
    if (!needsReseal(sealed)) continue;
    let next: Buffer;
    try {
      next = Buffer.concat([FILE_SEAL_MAGIC, Buffer.from(seal(open(sealed)), "utf8")]);
    } catch {
      report.failed.push({ table: "employee_files", column: "data", id });
      continue;
    }
    if (opts.dryRun) {
      report.resealed++;
      continue;
    }
    const u = await pool.query(`UPDATE employee_files SET data = $1 WHERE id::text = $2 AND data = $3`, [
      next,
      id,
      data,
    ]);
    if (u.rowCount) report.resealed++;
  }
}
