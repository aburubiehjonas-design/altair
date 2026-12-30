/**
 * Derniers événements du journal de toute la plateforme pour des actions ou des sujets donnés (C10-190). Le journal grossit sans
 * fin et n'a pas d'index sur le seul sujet : chercher un mot rare le relisait en entier. Appelé dans `readOnly`, après la garde
 * du super-administrateur.
 */
import { sql, type SQL } from "drizzle-orm";
import type { DB } from "@/lib/db/pool";

type Conn = Parameters<Parameters<DB["transaction"]>[0]>[0];
/** Un sujet courant se trouve presque toujours dans ces dernières lignes : lecture courte, dans l'ordre de l'index. */
const RECENTES = 20_000;
const tableau = (v: string[]) =>
  sql`ARRAY[${
    v.length
      ? sql.join(
          v.map((x) => sql`${x}`),
          sql`, `,
        )
      : sql``
  }]::text[]`;
const lire = async <T>(tx: Conn, q: SQL) => (await tx.execute(q)).rows as T[];

/** Actions et sujets présents au journal, lus en sautant d'une valeur à la suivante dans l'index (une dizaine de ms). */
export async function motsDuJournal(tx: Conn): Promise<{ actions: string[]; types: string[] }> {
  const actions = await lire<{ x: string }>(
    tx,
    sql`WITH RECURSIVE a AS (
        (SELECT action AS x FROM audit_log ORDER BY action LIMIT 1)
        UNION ALL SELECT (SELECT action FROM audit_log WHERE action > a.x ORDER BY action LIMIT 1) FROM a WHERE a.x IS NOT NULL)
      SELECT x FROM a WHERE x IS NOT NULL`,
  );
  const types = await lire<{ x: string }>(
    tx,
    sql`WITH RECURSIVE t AS (
        (SELECT o.id, (SELECT entity_type FROM audit_log WHERE organization_id = o.id ORDER BY entity_type LIMIT 1) AS x FROM organizations o
          UNION ALL SELECT NULL::uuid, (SELECT entity_type FROM audit_log WHERE organization_id IS NULL ORDER BY entity_type LIMIT 1))
        UNION ALL SELECT t.id, CASE WHEN t.id IS NULL
          THEN (SELECT entity_type FROM audit_log WHERE organization_id IS NULL AND entity_type > t.x ORDER BY entity_type LIMIT 1)
          ELSE (SELECT entity_type FROM audit_log WHERE organization_id = t.id AND entity_type > t.x ORDER BY entity_type LIMIT 1) END
        FROM t WHERE t.x IS NOT NULL)
      SELECT DISTINCT x FROM t WHERE x IS NOT NULL`,
  );
  return { actions: actions.map((r) => r.x), types: types.map((r) => r.x) };
}

/**
 * Identifiants des événements dont l'action est dans `actions` ou le sujet dans `types`, du plus récent au plus ancien.
 * `dates` : conditions sur `l.created_at`.
 */
export async function derniersEvenements(
  tx: Conn,
  {
    actions,
    types,
    dates = [],
    limit,
    offset = 0,
    recentes = RECENTES,
  }: {
    actions: string[];
    types: string[];
    dates?: SQL[];
    limit: number;
    offset?: number;
    recentes?: number;
  },
): Promise<string[]> {
  if (!actions.length && !types.length) return [];
  const A = tableau(actions);
  const T = tableau(types);
  const quand = dates.length ? sql.join(dates, sql` AND `) : sql`true`;
  const ordre = sql`ORDER BY l.created_at DESC, l.id DESC`;
  // Tri écrit autrement exprès : avec si peu de lignes demandées, la base suivait l'ordre des dates et relisait tout le client au
  // lieu d'aller droit au sujet par son index.
  const parSujet = sql`ORDER BY (l.created_at + interval '0') DESC, l.id DESC`;
  const fin = offset + limit;
  const recents = await lire<{ id: string }>(
    tx,
    sql`SELECT l.id FROM (SELECT l.id, l.created_at, l.action, l.entity_type FROM audit_log l WHERE ${quand} ${ordre} LIMIT ${recentes}) l
      WHERE l.action = ANY (${A}) OR l.entity_type = ANY (${T}) ${ordre} LIMIT ${fin}`,
  );
  if (recents.length === fin) return recents.slice(offset).map((r) => r.id);
  // Plus rare : chaque action et chaque sujet de chaque client par son index, puis les plus récents de l'ensemble.
  const suite = await lire<{ id: string }>(
    tx,
    sql`SELECT l.id FROM (
        SELECT x.id, x.created_at FROM unnest(${A}) a(v) CROSS JOIN LATERAL (
          SELECT l.id, l.created_at FROM audit_log l WHERE l.action = a.v AND ${quand} ${ordre} LIMIT ${fin}) x
        UNION SELECT x.id, x.created_at FROM organizations o CROSS JOIN unnest(${T}) t(v) CROSS JOIN LATERAL (
          SELECT l.id, l.created_at FROM audit_log l WHERE l.organization_id = o.id AND l.entity_type = t.v AND ${quand} ${parSujet} LIMIT ${fin}) x
        UNION SELECT x.id, x.created_at FROM unnest(${T}) t(v) CROSS JOIN LATERAL (
          SELECT l.id, l.created_at FROM audit_log l WHERE l.organization_id IS NULL AND l.entity_type = t.v AND ${quand} ${parSujet} LIMIT ${fin}) x
      ) l ${ordre} LIMIT ${limit} OFFSET ${offset}`,
  );
  return suite.map((r) => r.id);
}
