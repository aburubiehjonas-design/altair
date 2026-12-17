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
  await pool.end();
  console.log(`Migrations appliquées sur ${new URL(target).pathname.slice(1)}`);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
