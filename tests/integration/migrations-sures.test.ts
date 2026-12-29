import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool, type PoolClient } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { migrerSansBloquer } from "../../scripts/migrations-sures";
import { resetTestDatabase } from "./helpers";

// C12-351, C12-352 : les migrations passent pendant que l'ancienne version sert les pages. Tables d'essai seulement.
let dossier: string;
let derniere: number;
let lecteurs: Pool;
const vite = { verrouMs: 300, pauseMs: 100, dire: () => {} };
const ecrire = (...sqls: string[]) => {
  mkdirSync(join(dossier, "meta"), { recursive: true });
  const entries = sqls.map((sql, i) => {
    writeFileSync(join(dossier, `m${i}.sql`), sql);
    return { idx: i, version: "7", when: derniere + i + 1, tag: `m${i}`, breakpoints: true };
  });
  writeFileSync(join(dossier, "meta/_journal.json"), JSON.stringify({ version: "7", dialect: "postgresql", entries }));
};
const suivies = async () =>
  (await pool.query("SELECT 1 FROM drizzle.__drizzle_migrations WHERE created_at > $1", [derniere])).rowCount;
const existe = async (nom: string) =>
  (await pool.query("SELECT to_regclass($1) IS NOT NULL AS ok", [`public.${nom}`])).rows[0].ok as boolean;
/** Une longue lecture, comme la sauvegarde de la nuit. */
const lire = async (table: string): Promise<PoolClient> => {
  const c = await lecteurs.connect();
  await c.query(`BEGIN; SELECT count(*) FROM ${table}`);
  return c;
};
const finir = async (c: PoolClient) => {
  await c.query("COMMIT");
  c.release();
};

beforeAll(async () => {
  await resetTestDatabase();
  lecteurs = new Pool({ connectionString: process.env.DATABASE_URL });
  derniere = Number(
    (await pool.query("SELECT max(created_at) AS m FROM drizzle.__drizzle_migrations")).rows[0].m as string,
  );
});
beforeEach(async () => {
  dossier = mkdtempSync(join(tmpdir(), "altair-migrations-"));
  await pool.query("CREATE TABLE zz_essai (id int, organization_id uuid)");
});
afterEach(async () => {
  rmSync(dossier, { recursive: true, force: true });
  await pool.query("DROP TABLE IF EXISTS zz_essai, zz_neuve; DROP INDEX IF EXISTS zz_essai_idx");
  await pool.query("DELETE FROM drizzle.__drizzle_migrations WHERE created_at > $1", [derniere]);
});
afterAll(async () => {
  await lecteurs.end();
  await pool.end();
});

describe("migrations sans bloquer le site", () => {
  it("table occupée par une longue lecture : les pages passent, la migration attend son tour", async () => {
    ecrire("ALTER TABLE zz_essai ADD COLUMN b text");
    const sauvegarde = await lire("zz_essai");
    const attentes: string[] = [];
    const travail = migrerSansBloquer(pool, dossier, { ...vite, dire: (m) => attentes.push(m) });
    await new Promise((r) => setTimeout(r, 150));
    const debut = Date.now();
    await lecteurs.query("SELECT count(b) FROM (SELECT 1 AS b FROM zz_essai) t");
    expect(Date.now() - debut).toBeLessThan(2000);
    await finir(sauvegarde);
    expect(await travail).toBe(1);
    expect(attentes.length).toBeGreaterThan(0);
    await pool.query("SELECT b FROM zz_essai");
    expect(await suivies()).toBe(1);
  });

  it("jamais libre : arrêt net, rien d'appliqué, on peut recommencer", async () => {
    ecrire("CREATE TABLE zz_neuve (id int);\n--> statement-breakpoint\nALTER TABLE zz_essai ADD COLUMN b text");
    const sauvegarde = await lire("zz_essai");
    await expect(migrerSansBloquer(pool, dossier, { ...vite, essais: 2 })).rejects.toThrow(/lock timeout/);
    expect([await existe("zz_neuve"), await suivies()]).toEqual([false, 0]);
    await finir(sauvegarde);
    expect(await migrerSansBloquer(pool, dossier, vite)).toBe(1);
  });

  it("une migration en erreur s'arrête là : la précédente reste, elle seule est défaite", async () => {
    ecrire("CREATE TABLE zz_neuve (id int)", "ALTER TABLE zz_essai ADD COLUMN b text; SELECT 1/0");
    await expect(migrerSansBloquer(pool, dossier, vite)).rejects.toThrow(/division by zero/);
    expect([await existe("zz_neuve"), await suivies()]).toEqual([true, 1]);
    await expect(pool.query("SELECT b FROM zz_essai")).rejects.toThrow();
  });

  it("deux mises en ligne en même temps : appliquée une fois ; drizzle reconnaît le suivi", async () => {
    ecrire("CREATE TABLE zz_neuve (id int)");
    const faites = await Promise.all([1, 2].map(() => migrerSansBloquer(pool, dossier, vite)));
    expect(faites.sort()).toEqual([0, 1]);
    await migrate(drizzle(pool), { migrationsFolder: dossier });
    expect(await suivies()).toBe(1);
  });

  it("la mise en ligne qui attend son tour ne retient pas l'index que crée la première (CA12-03)", async () => {
    ecrire("CREATE TABLE zz_neuve (id int)");
    const verrou = 120_261_229;
    const premiere = await lecteurs.connect();
    try {
      await premiere.query("SELECT pg_advisory_lock($1)", [verrou]);
      const dits: string[] = [];
      const seconde = migrerSansBloquer(pool, dossier, { ...vite, tourMs: 50, dire: (m) => dits.push(m) });
      await new Promise((r) => setTimeout(r, 200));
      // Avant : « deadlock detected », chacune attendait l'autre.
      const index = await premiere.query("CREATE INDEX CONCURRENTLY zz_essai_idx ON zz_essai (id)").then(
        () => "créé",
        (e: Error) => e.message,
      );
      await premiere.query("SELECT pg_advisory_unlock($1)", [verrou]);
      expect(await seconde).toBe(1);
      expect(index).toBe("créé");
      expect(dits).toEqual(["Une autre mise en ligne applique déjà les migrations : attente de sa fin"]);
    } finally {
      premiere.release();
    }
  });

  it("index hors transaction : les écritures continuent ; un essai raté laisse un index invalide, refait au suivant", async () => {
    ecrire(
      '-- hors-transaction: essai sur une grande table\nCREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "zz_essai_idx" ON "zz_essai" ("id")',
    );
    await pool.query("INSERT INTO zz_essai VALUES (1), (1)");
    await expect(migrerSansBloquer(pool, dossier, vite)).rejects.toThrow(/could not create unique index/);
    expect([await existe("zz_essai_idx"), await suivies()]).toEqual([true, 0]);
    await pool.query("TRUNCATE zz_essai");
    expect(await migrerSansBloquer(pool, dossier, vite)).toBe(1);
    const { rows } = await pool.query("SELECT indisvalid FROM pg_index WHERE indexrelid = 'zz_essai_idx'::regclass");
    expect(rows).toEqual([{ indisvalid: true }]);
  });

  it("nouvelle table d'un restaurant : isolée, sans fermer les autres tables (C12-352)", async () => {
    await pool.query("ALTER TABLE zz_essai DROP COLUMN organization_id");
    ecrire(
      "CREATE TABLE zz_neuve (id int, organization_id uuid);\n--> statement-breakpoint\nSELECT altair_enable_tenant_rls()",
    );
    const lecture = await lire("suppliers");
    try {
      expect(await migrerSansBloquer(pool, dossier, { ...vite, essais: 1 })).toBe(1);
    } finally {
      await finir(lecture);
    }
    const { rows } = await pool.query(
      "SELECT policyname, qual FROM pg_policies WHERE tablename = 'zz_neuve' AND 'altair_tenant' = ANY(roles)",
    );
    expect(rows).toEqual([{ policyname: "tenant_isolation", qual: "(organization_id = altair_current_org())" }]);
  });
});
