import { config } from "dotenv";
config({ path: ".env.local", quiet: true });
config({ quiet: true });
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { ensureAppRole } from "./db-roles";

async function main() {
  const target = process.argv.includes("--test") ? process.env.TEST_DATABASE_URL : process.env.DATABASE_URL;
  if (!target) throw new Error("URL de base de données manquante (.env.local)");
  const pool = new Pool({ connectionString: target });
  await migrate(drizzle(pool), { migrationsFolder: "./drizzle" });
  // Rôle de connexion de l'application (SEC-006), si l'environnement le fournit (production, CI e2e).
  const appUser = process.env.ALTAIR_APP_DB_USER?.trim(),
    appPassword = process.env.ALTAIR_APP_DB_PASSWORD?.trim();
  if (appUser && appPassword) {
    await ensureAppRole(pool, appUser, appPassword);
    console.log(`Rôle applicatif ${appUser} à jour (lecture et écriture des lignes seulement)`);
  }
  // Mesure des requêtes (audit base du 21/12) : l'extension n'est créée que si le serveur la charge
  // (shared_preload_libraries de docker-compose.prod.yml) ; sinon rien ne change. Lue par Admin › Base de données › Santé.
  try {
    const { rows } = await pool.query<{ on: boolean }>(
      "SELECT 'pg_stat_statements' = ANY(string_to_array(replace(current_setting('shared_preload_libraries'), ' ', ''), ',')) AS on",
    );
    if (rows[0]?.on) await pool.query("CREATE EXTENSION IF NOT EXISTS pg_stat_statements");
  } catch (e) {
    console.warn(`Mesure des requêtes non activée : ${e instanceof Error ? e.message : String(e)}`);
  }
  await pool.end();
  console.log(`Migrations appliquées sur ${new URL(target).pathname.slice(1)}`);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
