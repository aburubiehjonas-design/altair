/**
 * Rôle PostgreSQL de l'application (SEC-006). L'application ne se connecte plus avec le compte qui possède la base :
 * elle utilise un rôle de connexion sans superutilisateur, qui ne possède aucune table et n'a que la lecture et
 * l'écriture des lignes (ni TRUNCATE, ni création ou suppression de table, ni désactivation des déclencheurs). Il peut
 * passer sous le rôle `altair_tenant` (isolation des restaurants) et contourne la RLS hors organisation liée, comme
 * avant (planificateur, scripts, pages publiques). Les migrations restent faites par le propriétaire.
 *
 * Appelé après chaque migration (scripts/migrate.ts), donc idempotent : les droits des nouvelles tables sont accordés
 * à chaque déploiement. Le mot de passe vient de l'environnement (jamais du dépôt).
 */
import type { Pool, PoolClient } from "pg";

/**
 * Tables communes à tous les restaurants, écrites seulement par ALTAIR (planificateur, espace Admin hors isolation,
 * scripts) : le rôle d'isolation les lit, il ne les modifie jamais (audit 360°, chantier 13, tour 8). Une page d'un
 * restaurant qui devrait y écrire passe par `withoutTenant`, avec son contrôle de droit.
 */
export const COMMUNES_EN_LECTURE = [
  "alimconfiance_inspections",
  "ciqual_foods",
  "context_observations",
  "db_guard_runs",
  "db_table_stats",
  "establishment_group_managers",
  "establishment_groups",
  "nearby_events",
  "platform_catalog_items",
  "platform_catalog_offers",
  "platform_catalog_suppliers",
  "platform_costs",
  "platform_family_icons",
  "platform_incidents",
  "platform_settings",
  "product_photo_folders",
  "product_photo_library",
  "regulatory_obligations",
  "school_holiday_periods",
] as const;

/**
 * Tables de l'éditeur (abonnement à ALTAIR : identifiant créancier et IBAN d'ALTAIR, fichiers de la banque, numéros de facture,
 * empreintes des périodes gratuites). Aucune page d'un restaurant n'y touche sans passer par `withoutTenant` : le rôle
 * d'isolation ne les lit ni ne les écrit (C13-166).
 */
export const FERMEES_AUX_RESTAURANTS = [
  "billing_batches",
  "billing_counters",
  "billing_settings",
  "billing_trials",
] as const;

/**
 * Restaurants d'un groupe : un restaurant qui s'efface retire ses propres lignes, mais ne s'ajoute jamais à un groupe (il en
 * lirait les mercuriales). Les groupes se composent dans l'espace Admin, hors isolation.
 */
export const RETRAIT_SEULEMENT = ["establishment_group_establishments"] as const;

const NAME = /^[a-z_][a-z0-9_]{2,40}$/;

/** Droits du rôle d'isolation des restaurants, reposés à chaque déploiement. À appeler dans une transaction. */
export async function droitsDesRestaurants(c: PoolClient): Promise<void> {
  // Rôle d'isolation des restaurants (migration 0121) : recréé s'il manque, par exemple après une restauration sur un
  // nouveau serveur (une sauvegarde ne contient pas les rôles et aucune migration ne reste à jouer).
  if (!(await c.query("SELECT 1 FROM pg_roles WHERE rolname = 'altair_tenant'")).rowCount) {
    await c.query("CREATE ROLE altair_tenant NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE");
  }
  for (const g of [
    "GRANT USAGE ON SCHEMA public TO altair_tenant",
    "GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO altair_tenant",
    "GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO altair_tenant",
  ])
    await c.query(g);
  // Une base restaurée d'une ancienne version peut ne pas avoir encore toutes ces tables.
  const { rows: communes } = await c.query<{ q: string }>(
    `SELECT format('REVOKE INSERT, UPDATE, DELETE ON %I FROM altair_tenant', relname) AS q FROM pg_class
      WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND relname = ANY($1)`,
    [COMMUNES_EN_LECTURE],
  );
  for (const r of communes) await c.query(r.q);
  const { rows: fermees } = await c.query<{ q: string }>(
    `SELECT format('REVOKE ALL ON %I FROM altair_tenant', relname) AS q FROM pg_class
      WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND relname = ANY($1)`,
    [FERMEES_AUX_RESTAURANTS],
  );
  for (const r of fermees) await c.query(r.q);
  const { rows: retrait } = await c.query<{ q: string }>(
    `SELECT format('REVOKE INSERT, UPDATE ON %I FROM altair_tenant', relname) AS q FROM pg_class
      WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND relname = ANY($1)`,
    [RETRAIT_SEULEMENT],
  );
  for (const r of retrait) await c.query(r.q);
  // Le GRANT ci-dessus redonne toutes les colonnes de users : les secrets des comptes (empreinte, TOTP) sont
  // retirés aussitôt (migration 0287, ADR-377), sinon chaque déploiement rouvrirait K-644.
  if ((await c.query("SELECT 1 FROM pg_proc WHERE proname = 'altair_grant_users_columns'")).rowCount) {
    await c.query("SELECT altair_grant_users_columns()");
  }
}

/**
 * Journal de PostgreSQL sans donnée d'une ligne (audit 360°, C13-233). Quand la base refuse une ligne, elle recopie son
 * contenu au journal (« Failing row contains … », « Key (email)=(…) already exists ») : noms, adresses, montants. Le mode
 * court garde l'erreur, la contrainte et la requête, sans ces valeurs. Posé sur la base, pas dans la commande du conteneur :
 * il vaut dès la prochaine connexion, sans redémarrer PostgreSQL.
 */
export async function journalSansDonnees(pool: Pool): Promise<void> {
  const { rows } = await pool.query<{ q: string }>(
    "SELECT format('ALTER DATABASE %I SET log_error_verbosity TO terse', current_database()) AS q",
  );
  await pool.query(rows[0]!.q);
}

export async function ensureAppRole(pool: Pool, user: string, password: string): Promise<void> {
  if (!NAME.test(user)) throw new Error("Nom de rôle applicatif invalide (lettres minuscules, chiffres, _).");
  if (password.length < 24) throw new Error("Mot de passe du rôle applicatif trop court (24 caractères au moins).");
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await droitsDesRestaurants(c);
    const exists = (await c.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [user])).rowCount;
    const verb = exists ? "ALTER" : "CREATE";
    const { rows } = await c.query<{ q: string }>(
      `SELECT format('${verb} ROLE %I LOGIN NOSUPERUSER BYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD %L', $1::text, $2::text) AS q`,
      [user, password],
    );
    await c.query(rows[0]!.q);
    const db = (await c.query<{ d: string }>("SELECT current_database() AS d")).rows[0]!.d;
    const grants = [
      "GRANT CONNECT ON DATABASE %I TO %I",
      "GRANT USAGE ON SCHEMA public TO %2$I",
      "REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %2$I",
      "GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO %2$I",
      "GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO %2$I",
      "GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO %2$I",
      "GRANT altair_tenant TO %2$I",
    ];
    // Contrôle des migrations de /api/health (garde-fou du déploiement) : lecture seule du registre de Drizzle.
    if ((await c.query("SELECT 1 FROM pg_namespace WHERE nspname = 'drizzle'")).rowCount) {
      grants.push("GRANT USAGE ON SCHEMA drizzle TO %2$I", "GRANT SELECT ON ALL TABLES IN SCHEMA drizzle TO %2$I");
    }
    for (const g of grants) {
      const { rows: r } = await c.query<{ q: string }>("SELECT format($1, $2::text, $3::text) AS q", [g, db, user]);
      await c.query(r[0]!.q);
    }
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}
