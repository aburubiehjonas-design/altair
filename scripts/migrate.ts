import { config } from "dotenv";
config({ path: ".env.local", quiet: true });
config({ quiet: true });
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";

async function main() {
  const target = process.argv.includes("--test") ? process.env.TEST_DATABASE_URL : process.env.DATABASE_URL;
  if (!target) throw new Error("URL de base de données manquante (.env.local)");
  const pool = new Pool({ connectionString: target });
  await migrate(drizzle(pool), { migrationsFolder: "./drizzle" });
  await pool.end();
  console.log(`Migrations appliquées sur ${new URL(target).pathname.slice(1)}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
