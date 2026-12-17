/**
 * Rechiffrement de tous les secrets avec la clé courante (SEC-010). Parcourt chaque colonne texte « *_enc » du schéma
 * public et rechiffre les valeurs qui ne s'ouvrent pas avec la clé courante (ou pas au format écrit). Ligne par ligne, idempotent :
 * relancer après une interruption reprend là où il le faut. Exécuté par le propriétaire de la base (script).
 */
import type { Pool } from "pg";
import { needsReseal, open, seal } from "./secret-box";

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
  const report: RotationReport = { columns: cols.map((x) => `${x.t}.${x.c}`), resealed: 0, failed: [] };
  const q = (s: string) => `"${s.replaceAll('"', '""')}"`;
  for (const { t, c } of cols) {
    const { rows } = await pool.query<{ id: string; v: string }>(
      `SELECT id::text AS id, ${q(c)} AS v FROM ${q(t)} WHERE ${q(c)} IS NOT NULL`,
    );
    for (const r of rows) {
      if (!needsReseal(r.v)) continue;
      let next: string;
      try {
        next = seal(open(r.v));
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
  return report;
}
