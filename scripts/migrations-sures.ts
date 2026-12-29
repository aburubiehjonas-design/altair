/**
 * Migrations sans bloquer le site (C12-351, C12-352). `deploy.sh` les applique pendant que l'ancienne version sert les pages.
 *
 * Avant : toutes dans une seule transaction, sans limite d'attente. Une migration qui attendait la fin d'une longue lecture
 * (sauvegarde de 3 h) faisait attendre derrière elle toutes les pages de la même table, et chaque table restait fermée jusqu'à
 * la dernière migration. Maintenant : une transaction par migration ; un verrou pas obtenu en `verrouMs` rend la main aux pages,
 * puis nouvel essai. Au bout des essais, la mise en ligne s'arrête et l'ancienne version reste en ligne.
 *
 * Même table de suivi et mêmes empreintes que drizzle. `-- hors-transaction: <raison>` en tête d'un fichier : ses instructions
 * passent une par une, seule façon de créer un index sans arrêter les écritures (CREATE INDEX CONCURRENTLY IF NOT EXISTS).
 */
import { readMigrationFiles, type MigrationMeta } from "drizzle-orm/migrator";
import type { Pool, PoolClient } from "pg";

export const HORS_TRANSACTION = /^--\s*hors-transaction:\s*\S.{9,}/m;
const VERROU_NON_OBTENU = "55P03";
const INTERBLOCAGE = "40P01";
const VERROU_MIGRATIONS = 120_261_229;

/** `tourMs` : attente entre deux demandes du tour, quand une autre mise en ligne migre déjà. */
export type Reglages = {
  verrouMs?: number;
  essais?: number;
  pauseMs?: number;
  tourMs?: number;
  dire?: (m: string) => void;
};

/** Index laissés invalides par une création sans blocage interrompue : `IF NOT EXISTS` les prendrait pour bons. */
async function retirerIndexInvalides(c: PoolClient, sql: string): Promise<void> {
  const { rows } = await c.query<{ nom: string }>(
    `SELECT k.relname AS nom FROM pg_index i JOIN pg_class k ON k.oid = i.indexrelid
      WHERE NOT i.indisvalid AND k.relnamespace = 'public'::regnamespace`,
  );
  for (const { nom } of rows) if (sql.includes(`"${nom}"`)) await c.query(`DROP INDEX CONCURRENTLY IF EXISTS "${nom}"`);
}

async function appliquer(c: PoolClient, m: MigrationMeta, verrouMs: number): Promise<void> {
  const noter = () =>
    c.query("INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1, $2)", [m.hash, m.folderMillis]);
  const texte = m.sql.join("\n");
  if (HORS_TRANSACTION.test(texte)) {
    await retirerIndexInvalides(c, texte);
    for (const s of m.sql) if (s.trim()) await c.query(s);
    await noter();
    return;
  }
  await c.query("BEGIN");
  try {
    await c.query(`SET LOCAL lock_timeout = ${Math.floor(verrouMs)}`);
    for (const s of m.sql) if (s.trim()) await c.query(s);
    await noter();
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  }
}

/** Au bout d'une heure, l'autre mise en ligne est perdue : celle-ci s'arrête et l'ancienne version reste en ligne. */
const TOUR_MAX_MS = 3_600_000;

/**
 * Une seule mise en ligne à la fois : la seconde attend, puis ne trouve plus rien à faire. Elle redemande son tour au lieu de
 * rester dans `pg_advisory_lock` : une requête qui attend garde sa vue de la base ouverte, et `CREATE INDEX CONCURRENTLY` de la
 * première attend la fin de toutes les vues plus anciennes. Chacune attendait l'autre (contre-audit, CA12-03).
 */
async function prendreSonTour(c: PoolClient, tourMs: number, dire: (m: string) => void): Promise<void> {
  const fin = Date.now() + TOUR_MAX_MS;
  for (let n = 0; ; n++) {
    const { rows } = await c.query<{ ok: boolean }>("SELECT pg_try_advisory_lock($1) AS ok", [VERROU_MIGRATIONS]);
    if (rows[0]?.ok) return;
    if (n === 0) dire("Une autre mise en ligne applique déjà les migrations : attente de sa fin");
    if (Date.now() > fin) throw new Error("Une autre mise en ligne applique les migrations depuis une heure.");
    await new Promise((r) => setTimeout(r, tourMs));
  }
}

/** Applique les migrations qui manquent ; rend leur nombre. */
export async function migrerSansBloquer(
  pool: Pool,
  dossier = "./drizzle",
  { verrouMs = 2000, essais = 24, pauseMs = 5000, tourMs = 1000, dire = console.log }: Reglages = {},
): Promise<number> {
  const c = await pool.connect();
  let tenu = false;
  try {
    await prendreSonTour(c, tourMs, dire);
    tenu = true;
    await c.query(`CREATE SCHEMA IF NOT EXISTS drizzle`);
    await c.query(
      `CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint)`,
    );
    const { rows } = await c.query<{ created_at: string }>(
      "SELECT created_at FROM drizzle.__drizzle_migrations ORDER BY created_at DESC LIMIT 1",
    );
    const derniere = rows[0] ? Number(rows[0].created_at) : null;
    let faites = 0;
    for (const m of readMigrationFiles({ migrationsFolder: dossier })) {
      if (derniere !== null && m.folderMillis <= derniere) continue;
      for (let n = 1; ; n++) {
        try {
          await appliquer(c, m, verrouMs);
          break;
        } catch (e) {
          const code = (e as { code?: string }).code;
          if ((code !== VERROU_NON_OBTENU && code !== INTERBLOCAGE) || n >= essais) throw e;
          dire(`Migration en attente d'une table occupée : essai ${n} sur ${essais}, le site n'est pas bloqué`);
          await new Promise((r) => setTimeout(r, pauseMs));
        }
      }
      faites++;
    }
    return faites;
  } finally {
    if (tenu) await c.query("SELECT pg_advisory_unlock($1)", [VERROU_MIGRATIONS]).catch(() => {});
    c.release();
  }
}
