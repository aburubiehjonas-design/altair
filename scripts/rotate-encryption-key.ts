/**
 * Changer la clé de chiffrement des secrets (SEC-010, docs/exploitation/RUNBOOK.md « Changer la clé de chiffrement »).
 *   1. ALTAIR_ENCRYPTION_KEYS_OLD = ancienne clé, ALTAIR_ENCRYPTION_KEY = nouvelle clé (dans .env), redéployer ;
 *   2. lancer ce script (conteneur des outils) : tout est rechiffré avec la nouvelle clé ;
 *   3. retirer ALTAIR_ENCRYPTION_KEYS_OLD une fois le rapport à « 0 échec ».
 * Option --essai : compte sans rien écrire.
 */
import { config } from "dotenv";
config({ path: ".env.local", quiet: true });
config({ quiet: true });
import { Pool } from "pg";
import { resealAll } from "../src/lib/auth/secret-rotate";

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL manquant");
  const pool = new Pool({ connectionString: url });
  const dryRun = process.argv.includes("--essai");
  const r = await resealAll(pool, { dryRun });
  await pool.end();
  console.log(
    `${dryRun ? "Essai : " : ""}${r.resealed} secret(s) ${dryRun ? "à rechiffrer" : "rechiffré(s)"} dans ${r.columns.length} colonne(s) ; ${r.failed.length} échec(s).`,
  );
  for (const f of r.failed) console.log(`  illisible : ${f.table}.${f.column} ${f.id}`);
  if (r.failed.length) process.exit(1);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
