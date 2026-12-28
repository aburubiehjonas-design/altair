import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { eq, sql, type SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { pool, db, schema } from "@/lib/db/pool";
import { createUser } from "@/lib/services/core/auth";
import { seal } from "@/lib/auth/secret-box";
import { FILE_SEAL_MAGIC } from "@/lib/team/file-crypt";
import type { AccessContext, Role } from "@/lib/auth/permissions";

/** Empreinte des migrations : si elle change (autre branche, nouvelle migration), la base est reconstruite. */
let fingerprint: string | null = null;
function migrationsFingerprint() {
  if (fingerprint) return fingerprint;
  const h = createHash("sha256");
  for (const f of readdirSync("./drizzle")
    .filter((x) => x.endsWith(".sql"))
    .sort())
    h.update(f).update(readFileSync(path.join("./drizzle", f)));
  h.update(readFileSync("./drizzle/meta/_journal.json"));
  return (fingerprint = h.digest("hex"));
}

const BASELINE = "_test_baseline";

/**
 * Remise à zéro rapide (ADR CI) : les migrations ne sont rejouées qu'une fois par empreinte.
 * Ensuite, chaque fichier de test vide toutes les tables (TRUNCATE, autorisé pour la seule transaction de remise à zéro des tests)
 * et recopie les lignes posées par les migrations (référentiels), gardées dans le schéma _test_baseline.
 * ~30 ms au lieu de ~1,3 s par fichier.
 */
export async function resetTestDatabase() {
  if (!process.env.DATABASE_URL?.includes("test"))
    throw new Error("Refus : la base de test doit contenir « test » dans son nom.");
  const fp = migrationsFingerprint();
  const known = await pool.query<{ fp: string }>(`SELECT fp FROM ${BASELINE}._meta`).then(
    (r) => r.rows[0]?.fp ?? null,
    () => null,
  );
  if (known === fp) {
    const { rows } = await pool.query<{ t: string; seeded: boolean }>(
      `SELECT c.relname AS t, EXISTS (SELECT 1 FROM pg_tables b WHERE b.schemaname = '${BASELINE}' AND b.tablename = c.relname) AS seeded
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')`,
    );
    const q = (t: string) => `"${t.replaceAll('"', '""')}"`;
    const restore = rows
      .filter((r) => r.seeded)
      .map((r) => `INSERT INTO public.${q(r.t)} SELECT * FROM ${BASELINE}.${q(r.t)};`)
      .join("\n");
    await pool.query(
      `BEGIN; SET LOCAL altair.allow_truncate = 'tests'; TRUNCATE TABLE ${rows.map((r) => `public.${q(r.t)}`).join(", ")} RESTART IDENTITY CASCADE;\n${restore}\nCOMMIT;`,
    );
    return;
  }
  await pool.query(
    `DROP SCHEMA IF EXISTS ${BASELINE} CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public;`,
  );
  await migrate(drizzle(pool), { migrationsFolder: "./drizzle" });
  // Instantané des tables non vides juste après les migrations (référentiels, réglages de plateforme).
  const { rows } = await pool.query<{ t: string }>(
    `SELECT c.relname AS t FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')`,
  );
  const seeded: string[] = [];
  for (const r of rows) {
    const {
      rows: [x],
    } = await pool.query<{ any: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM public."${r.t.replaceAll('"', '""')}") AS any`,
    );
    if (x?.any) seeded.push(r.t);
  }
  await pool.query(`CREATE SCHEMA ${BASELINE};
    ${seeded.map((t) => `CREATE TABLE ${BASELINE}."${t}" AS SELECT * FROM public."${t}";`).join("\n")}
    CREATE TABLE ${BASELINE}._meta (fp text NOT NULL); INSERT INTO ${BASELINE}._meta VALUES ('${fp}');`);
}

let n = 0;
/** `packs` : modules ouverts, sinon ceux par défaut de la base (HACCP, RH, Achats). Un module fermé n'envoie aucune notification. */
export async function makeTenant(name: string, role: Role = "owner", packs?: string[]) {
  n++;
  const userId = await createUser({
    email: `${name.toLowerCase()}-${n}@test.local`,
    displayName: name,
    password: "MotDePasseTest-123",
  });
  const [org] = await db
    .insert(schema.organizations)
    .values({ name, slug: `${name.toLowerCase()}-${n}`, ...(packs && { modulePacks: packs }) })
    .returning();
  await db.insert(schema.memberships).values({ userId, organizationId: org!.id, role });
  await db.update(schema.users).set({ createdByOrganizationId: org!.id }).where(eq(schema.users.id, userId));
  const ctx: AccessContext = { userId, organizationId: org!.id, role, establishmentIds: null };
  return { ctx, org: org!, userId };
}

/**
 * REG-013 (v0.416) : une suppression définitive exige une archive complète téléchargée dans les 7 jours. Les tests qui
 * suppriment marquent l'archive comme prise pour toutes les organisations existantes (le refus a son propre test).
 */
export async function markArchivesTaken() {
  await db.execute(
    sql`INSERT INTO file_downloads (organization_id, source, file_name, disposition) SELECT id, 'organization_export', 'test.zip', 'zip' FROM organizations`,
  );
}

/**
 * Boîte d'envoi de la plateforme (Gmail relié, organisation choisie dans les réglages) : depuis v0.685, l'inscription publique
 * en a besoin pour envoyer le lien de confirmation (fermée sans elle).
 */
export async function connectPlatformMailbox(organizationId: string) {
  await db.insert(schema.integrationConnections).values({
    organizationId,
    provider: "gmail",
    status: "connected",
    secretEnc: seal("abcdabcdabcdabcd"),
    publicConfig: { address: "altair.plateforme@example.com", senderName: "ALTAIR", appUrl: "https://altair.example" },
  });
  await db
    .insert(schema.platformSettings)
    .values({ id: 1, mailOrganizationId: organizationId })
    .onConflictDoUpdate({ target: schema.platformSettings.id, set: { mailOrganizationId: organizationId } });
}

/** Pièces de salariés rendues illisibles, comme après un changement de clé : chiffrées, mais plus ouvrables. */
export async function abimer(cond: SQL): Promise<void> {
  const F = schema.employeeFiles;
  const autre = Buffer.concat([FILE_SEAL_MAGIC, Buffer.from(`${seal("contenu").slice(0, -6)}AAAAAA`)]);
  const lignes = await db.update(F).set({ data: autre }).where(cond).returning({ id: F.id });
  if (!lignes.length) throw new Error("abimer : aucune pièce trouvée");
}

/** Accès arrêté faute d'abonnement (ou rouvert), comme le pose la facturation. */
export const accesArrete = (organizationId: string, arrete: boolean) =>
  db
    .update(schema.organizations)
    .set({ serviceStoppedAt: arrete ? new Date() : null })
    .where(eq(schema.organizations.id, organizationId));

/** Base en panne au moment d'enregistrer : l'écriture qui met `valeur` dans `colonne` est refusée pendant `essai`, puis tout revient. */
export async function avecPanneBase<T>(table: string, colonne: string, valeur: string, essai: () => Promise<T>) {
  const [t, c] = [sql.identifier(table), sql.identifier(colonne)];
  await db.execute(
    sql`CREATE OR REPLACE FUNCTION essai_panne() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'panne simulée'; END $$`,
  );
  await db.execute(
    sql`CREATE TRIGGER essai_panne BEFORE UPDATE ON ${t} FOR EACH ROW WHEN (NEW.${c} = ${sql.raw(`'${valeur}'`)}) EXECUTE FUNCTION essai_panne()`,
  );
  try {
    return await essai();
  } finally {
    await db.execute(sql`DROP FUNCTION essai_panne() CASCADE`);
  }
}
