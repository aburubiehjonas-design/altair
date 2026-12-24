/**
 * Admin ALTAIR › Base de données › Santé : vitesse de la base (audit base de données du 21/12/2026).
 *
 * Super-administrateur seulement, en lecture seule (`readOnly` : transaction refusant toute écriture, délai de 5 s, toutes
 * organisations). Seules les statistiques de PostgreSQL sont lues, jamais une ligne de données : index jamais utilisés,
 * tables relues en entier, lignes mortes en attente de nettoyage, part des lectures servies par la mémoire, et, si
 * l'extension `pg_stat_statements` est chargée (docker-compose.prod.yml), les requêtes les plus coûteuses. Le texte de ces
 * requêtes ne contient aucune valeur : PostgreSQL remplace chaque constante par `$1`, `$2`…
 */
import { sql, type SQL } from "drizzle-orm";
import { db as defaultDb, type DB } from "@/lib/db/pool";
import { assertDbAdmin, readOnly } from "@/lib/services/platform/db-explorer";

type Conn = Parameters<Parameters<typeof readOnly>[1]>[0];
const rows = async <T>(tx: Conn, q: SQL) => (await tx.execute(q)).rows as T[];

/** Au-delà, une table relue en entier mérite un index (petites tables exclues : les relire coûte moins qu'un index). */
export const SEQ_SCAN_MIN_ROWS = 5_000;
/** Lignes mortes signalées au-delà de ce nombre et de 20 % des lignes vivantes. */
export const DEAD_ROWS_MIN = 10_000;
/** Longueur gardée du texte d'une requête. */
const QUERY_CHARS = 400;

export type SlowQuery = { query: string; calls: number; totalMs: number; meanMs: number; maxMs: number; rows: number };

export type DbSpeed = {
  /** Dernière remise à zéro des statistiques, sinon dernier démarrage de PostgreSQL. */
  statsSince: Date | null;
  /** Faux sans remise à zéro connue : un arrêt normal garde les compteurs, qui remontent donc au moins à cette date. */
  statsExact: boolean;
  /** Part des blocs lus en mémoire plutôt que sur le disque, en pour cent (null si rien lu). */
  cacheHitPct: number | null;
  /** Nombre et poids de tous les index jamais lus ; la liste ne garde que les plus lourds. */
  unusedTotal: { count: number; bytes: number };
  unusedIndexes: { table: string; index: string; bytes: number }[];
  seqScans: { table: string; seqScans: number; rowsRead: number; liveRows: number }[];
  deadRows: { table: string; dead: number; live: number; lastVacuum: Date | null }[];
  /** null : extension absente (mesure des requêtes pas encore activée sur ce serveur). */
  statements: { byTotal: SlowQuery[]; byMean: SlowQuery[] } | null;
};

type RawQuery = { query: string; calls: string; total: string; mean: string; max: string; rows: string };
const toQuery = (r: RawQuery): SlowQuery => ({
  query: r.query.replace(/\s+/g, " ").trim().slice(0, QUERY_CHARS),
  calls: Number(r.calls),
  totalMs: Math.round(Number(r.total)),
  meanMs: Math.round(Number(r.mean) * 10) / 10,
  maxMs: Math.round(Number(r.max)),
  rows: Number(r.rows),
});

export async function dbSpeed(userId: string, dbx: DB = defaultDb): Promise<DbSpeed> {
  await assertDbAdmin(userId, dbx);
  return readOnly(dbx, async (tx) => {
    const [since] = await rows<{ at: Date | null; exact: boolean; hit: string | null }>(
      tx,
      sql`SELECT coalesce(stats_reset, pg_postmaster_start_time()) AS at, stats_reset IS NOT NULL AS exact,
        round(100.0 * blks_hit / nullif(blks_hit + blks_read, 0), 2) AS hit
      FROM pg_stat_database WHERE datname = current_database()`,
    );
    // Index ni primaires ni uniques (ceux-là protègent une règle) jamais lus depuis le début du comptage : comptés tous, les plus lourds listés.
    const unused = await rows<{ t: string; i: string; b: string; n: string; total: string }>(
      tx,
      sql`SELECT s.relname AS t, s.indexrelname AS i, pg_relation_size(s.indexrelid)::bigint AS b,
        count(*) OVER () AS n, sum(pg_relation_size(s.indexrelid)) OVER ()::bigint AS total
      FROM pg_stat_user_indexes s JOIN pg_index x ON x.indexrelid = s.indexrelid
      WHERE s.schemaname = 'public' AND s.idx_scan = 0 AND NOT x.indisprimary AND NOT x.indisunique
      ORDER BY pg_relation_size(s.indexrelid) DESC, s.relname LIMIT 50`,
    );
    const seq = await rows<{ t: string; n: string; r: string; live: string }>(
      tx,
      sql`SELECT relname AS t, seq_scan AS n, seq_tup_read AS r, n_live_tup AS live FROM pg_stat_user_tables
      WHERE schemaname = 'public' AND n_live_tup >= ${SEQ_SCAN_MIN_ROWS} AND seq_scan > coalesce(idx_scan, 0)
      ORDER BY seq_tup_read DESC LIMIT 15`,
    );
    const dead = await rows<{ t: string; d: string; live: string; v: Date | null }>(
      tx,
      sql`SELECT relname AS t, n_dead_tup AS d, n_live_tup AS live, greatest(last_autovacuum, last_vacuum) AS v
      FROM pg_stat_user_tables WHERE schemaname = 'public' AND n_dead_tup >= ${DEAD_ROWS_MIN} AND n_dead_tup > n_live_tup / 5
      ORDER BY n_dead_tup DESC LIMIT 15`,
    );
    const [ext] = await rows<{ on: boolean }>(
      tx,
      sql`SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_stat_statements') AS on`,
    );
    let statements: DbSpeed["statements"] = null;
    if (ext?.on) {
      // Requêtes de cette base seulement ; celles d'un autre compte (migrations) restent masquées par PostgreSQL.
      const pick = (c: Conn, order: SQL) =>
        rows<RawQuery>(
          c,
          sql`SELECT query, calls, total_exec_time AS total, mean_exec_time AS mean, max_exec_time AS max, rows
          FROM pg_stat_statements WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
            AND query NOT ILIKE '%pg_stat_statements%' AND query <> '<insufficient privilege>'
          ORDER BY ${order} DESC LIMIT 10`,
        );
      try {
        // Point de reprise : une extension créée mais pas chargée au démarrage fait échouer la lecture sans annuler le reste.
        statements = await tx.transaction(async (sp) => {
          const byTotal = await pick(sp, sql`total_exec_time`);
          const byMean = await pick(sp, sql`mean_exec_time`);
          return { byTotal: byTotal.map(toQuery), byMean: byMean.map(toQuery) };
        });
      } catch {
        statements = null;
      }
    }
    return {
      statsSince: since?.at ? new Date(since.at) : null,
      statsExact: since?.exact ?? false,
      cacheHitPct: since?.hit == null ? null : Number(since.hit),
      unusedTotal: { count: Number(unused[0]?.n ?? 0), bytes: Number(unused[0]?.total ?? 0) },
      unusedIndexes: unused.map((r) => ({ table: r.t, index: r.i, bytes: Number(r.b) })),
      seqScans: seq.map((r) => ({
        table: r.t,
        seqScans: Number(r.n),
        rowsRead: Number(r.r),
        liveRows: Number(r.live),
      })),
      deadRows: dead.map((r) => ({
        table: r.t,
        dead: Number(r.d),
        live: Number(r.live),
        lastVacuum: r.v ? new Date(r.v) : null,
      })),
      statements,
    };
  });
}
