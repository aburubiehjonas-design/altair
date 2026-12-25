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

type RawQuery = { k: string; query: string; calls: string; total: string; max: string; rows: string };

/**
 * Texte lisible d'une requête : la longue liste de colonnes d'un SELECT ou d'un INSERT est repliée en « … », sinon la
 * coupure à 400 caractères tombait avant le nom de la table (C14-153).
 */
export function shortQuery(query: string): string {
  return query
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(select(?: distinct)?) "\w+"(?:\."\w+")?(?:, "\w+"(?:\."\w+")?){3,} from /i, "$1 … from ")
    .replace(/^(insert into "\w+") \("\w+"(?:, "\w+"){3,}\) values \([^()]*\)(?:, \([^()]*\))*/i, "$1 (…) values (…)")
    .slice(0, QUERY_CHARS);
}

/** Réunit les mesures d'une même requête faite sous plusieurs rôles, puis garde les plus coûteuses et les plus lentes. */
export function rankQueries(raw: readonly RawQuery[], keep = 10): { byTotal: SlowQuery[]; byMean: SlowQuery[] } {
  const byKey = new Map<string, { query: string; calls: number; total: number; max: number; rows: number }>();
  for (const r of raw) {
    const q = byKey.get(r.k) ?? { query: r.query, calls: 0, total: 0, max: 0, rows: 0 };
    q.calls += Number(r.calls);
    q.total += Number(r.total);
    q.max = Math.max(q.max, Number(r.max));
    q.rows += Number(r.rows);
    byKey.set(r.k, q);
  }
  const all = [...byKey.values()].map((q) => ({ ...q, mean: q.calls ? q.total / q.calls : 0 }));
  const top = (by: "total" | "mean") =>
    [...all]
      .sort((a, b) => b[by] - a[by])
      .slice(0, keep)
      .map((q) => ({
        query: shortQuery(q.query),
        calls: q.calls,
        totalMs: Math.round(q.total),
        meanMs: Math.round(q.mean * 10) / 10,
        maxMs: Math.round(q.max),
        rows: q.rows,
      }));
  return { byTotal: top("total"), byMean: top("mean") };
}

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
      // Requêtes de cette base et du rôle courant : PostgreSQL masque le texte de celles des autres rôles. Les contrôles
      // qu'ALTAIR fait sur sa propre base (catalogue de PostgreSQL) sont écartés : ils cachaient les requêtes des restaurants.
      const measured = (c: Conn) =>
        rows<RawQuery>(
          c,
          sql`SELECT md5(query) AS k, left(query, 3000) AS query, sum(calls) AS calls, sum(total_exec_time) AS total,
            max(max_exec_time) AS max, sum(rows) AS rows
          FROM pg_stat_statements WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
            AND userid = (SELECT oid FROM pg_roles WHERE rolname = current_user)
            AND query !~* ${String.raw`\m(information_schema|pg_(?!advisory)[a-z_]+)\M`}
            AND query !~* '^(set|reset) '
          GROUP BY query`,
        );
      try {
        // Point de reprise : une extension créée mais pas chargée au démarrage fait échouer la lecture sans annuler le reste.
        statements = await tx.transaction(async (sp) => {
          const platform = await measured(sp);
          // Pages des restaurants : elles tournent sous le rôle d'isolation, seul à pouvoir relire le texte de ses requêtes.
          await sp.execute(sql`SET LOCAL ROLE altair_tenant`);
          const restaurants = await measured(sp);
          await sp.execute(sql`SET LOCAL ROLE NONE`);
          return rankQueries([...platform, ...restaurants]);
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
