import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { pool } from "@/lib/db/pool";
import {
  COMMUNES_EN_LECTURE,
  FERMEES_AUX_RESTAURANTS,
  RETRAIT_SEULEMENT,
  ensureAppRole,
  journalSansDonnees,
} from "../../scripts/db-roles";
import { resetTestDatabase } from "./helpers";

// SEC-006 : compte de connexion de l'application. Le contrôle des migrations de /api/health (garde-fou du déploiement)
// doit fonctionner sous ce compte, et les opérations d'administration rester refusées.
const USER = "altair_app_ci",
  PW = "test_only_app_password_0123456789";
let app: Client;

beforeAll(async () => {
  await resetTestDatabase();
  await ensureAppRole(pool, USER, PW);
  await ensureAppRole(pool, USER, PW); // idempotent
  const url = new URL(process.env.DATABASE_URL!);
  url.username = USER;
  url.password = PW;
  app = new Client({ connectionString: url.toString() });
  await app.connect();
});
afterAll(async () => {
  await app.end();
  // Ses droits ne restent pas dans la base partagée par les tests suivants (reprise sur un serveur neuf).
  await pool.query(`DROP OWNED BY ${USER}`);
  await pool.end();
});

const fails = (q: string) =>
  app.query(q).then(
    () => null,
    (e: Error) => e.message,
  );

describe("compte de base de l'application", () => {
  it("ses connexions gardent leurs réglages : lecture au hasard bon marché (SSD), délai maximal d'une requête", async () => {
    const { rows } = await pool.query<{ name: string; setting: string }>(
      "SELECT name, setting FROM pg_settings WHERE name IN ('jit', 'random_page_cost', 'statement_timeout') ORDER BY name",
    );
    expect(rows).toEqual([
      { name: "jit", setting: "off" },
      { name: "random_page_cost", setting: "1.1" },
      { name: "statement_timeout", setting: "30000" },
    ]);
  });

  it("lit le registre des migrations (contrôle de /api/health)", async () => {
    const { rows } = await app.query<{ n: number }>("SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations");
    expect(rows[0]!.n).toBeGreaterThan(100);
    expect(await fails("DELETE FROM drizzle.__drizzle_migrations")).toMatch(/permission denied/);
  });

  it("C13-233 : la base n'écrit plus dans son journal le contenu d'une ligne refusée", async () => {
    const [{ d }] = (await pool.query<{ d: string }>("SELECT format('%I', current_database()) AS d")).rows as [
      { d: string },
    ];
    const url = new URL(process.env.DATABASE_URL!);
    url.username = USER;
    url.password = PW;
    const neuve = new Client({ connectionString: url.toString() });
    try {
      await journalSansDonnees(pool);
      await neuve.connect();
      expect((await neuve.query("SHOW log_error_verbosity")).rows[0]).toEqual({ log_error_verbosity: "terse" });
      // Le compte de l'application ne peut pas revenir au mode bavard.
      await expect(neuve.query("SET log_error_verbosity TO verbose")).rejects.toThrow(/permission denied/);
    } finally {
      await neuve.end();
      await pool.query(`ALTER DATABASE ${d} RESET log_error_verbosity`);
    }
  });

  it("ni superutilisateur, ni vidage, ni création de table ; passe sous le rôle d'isolation", async () => {
    const { rows } = await app.query<{ su: boolean }>(
      "SELECT rolsuper AS su FROM pg_roles WHERE rolname = current_user",
    );
    expect(rows[0]!.su).toBe(false);
    expect(await fails("TRUNCATE audit_log")).toMatch(/permission denied|TRUNCATE interdit/);
    expect(await fails("CREATE TABLE pirate (x int)")).toMatch(/permission denied/);
    expect(await fails("ALTER TABLE audit_log DISABLE TRIGGER audit_log_append_only")).toMatch(
      /must be owner|propriétaire/,
    );
    await app.query("SET ROLE altair_tenant");
    expect((await app.query<{ u: string }>("SELECT current_user AS u")).rows[0]!.u).toBe("altair_tenant");
    await app.query("RESET ROLE");
  });

  it("chaque déploiement garde les secrets des comptes cachés au rôle d'isolation (K-644, ADR-377)", async () => {
    const { rows } = await app.query<{ c: string; ok: boolean }>(
      `SELECT c, has_column_privilege('altair_tenant', 'users', c, 'SELECT') AS ok
         FROM unnest(ARRAY['password_hash', 'totp_secret_enc', 'email']) AS c`,
    );
    expect(Object.fromEntries(rows.map((r) => [r.c, r.ok]))).toEqual({
      password_hash: false,
      totp_secret_enc: false,
      email: true,
    });
  });

  it("les tables communes à tous se lisent sous le rôle d'isolation, sans jamais s'y modifier", async () => {
    const { rows } = await app.query<{ t: string; lire: boolean; ecrire: boolean }>(
      `SELECT t, has_table_privilege('altair_tenant', t, 'SELECT') AS lire,
              has_table_privilege('altair_tenant', t, 'INSERT, UPDATE, DELETE') AS ecrire
         FROM unnest($1::text[]) AS t`,
      [COMMUNES_EN_LECTURE],
    );
    expect(rows).toHaveLength(COMMUNES_EN_LECTURE.length);
    expect(rows.filter((r) => !r.lire || r.ecrire)).toEqual([]);
    await app.query("SET ROLE altair_tenant");
    expect(await fails("DELETE FROM platform_catalog_items")).toMatch(/permission denied/);
    await app.query("RESET ROLE");
    // Le compte de l'application, hors isolation, écrit toujours : planificateur et espace Admin.
    expect(await fails("DELETE FROM platform_catalog_items WHERE false")).toBeNull();
  });

  it("un restaurant ne s'ajoute pas à un groupe et ne change pas les réglages d'ALTAIR (tour 101)", async () => {
    await app.query("SET ROLE altair_tenant");
    for (const t of RETRAIT_SEULEMENT) {
      expect(await fails(`INSERT INTO ${t} DEFAULT VALUES`), t).toMatch(/permission denied/);
      expect(await fails(`UPDATE ${t} SET created_at = now()`), t).toMatch(/permission denied/);
      expect(await fails(`DELETE FROM ${t} WHERE false`), t).toBeNull();
    }
    expect(await fails("UPDATE platform_settings SET signup_open = false")).toMatch(/permission denied/);
    await app.query("RESET ROLE");
  });

  it("les réglages et la comptabilité de l'éditeur restent fermés au rôle d'isolation (C13-166)", async () => {
    await app.query("SET ROLE altair_tenant");
    for (const t of FERMEES_AUX_RESTAURANTS)
      for (const q of [`SELECT 1 FROM ${t}`, `DELETE FROM ${t}`])
        expect(await fails(q), q).toMatch(/permission denied/);
    await app.query("RESET ROLE");
    for (const t of FERMEES_AUX_RESTAURANTS) expect(await fails(`DELETE FROM ${t} WHERE false`), t).toBeNull();
  });
});
