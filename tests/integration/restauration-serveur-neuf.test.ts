import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { resetTestDatabase } from "./helpers";

// C12-126 : la reprise sur un serveur neuf s'arrêtait. Les contrôles des scripts sont joués ici sur la base à jour : une
// migration qui les rendrait faux échoue dans la CI, pas le jour d'une panne ni le dimanche du test de restauration.
const restore = readFileSync("deploy/restore.sh", "utf8");
const restoreTest = readFileSync("deploy/restore-test.sh", "utf8");

/** Nombre de tables sans règle, tel que le script le calcule. */
const requete = (script: string) => {
  const m = script.match(/SELECT count\(\*\) FROM pg_class c JOIN pg_namespace[\s\S]*?NOT a\.attisdropped\)/);
  if (!m) throw new Error("Contrôle introuvable dans le script.");
  return m[0];
};

beforeAll(async () => {
  await resetTestDatabase();
});
afterAll(async () => {
  await pool.end();
});

describe("reprise sur un serveur neuf (C12-126)", () => {
  it.each([
    ["restore.sh", restore],
    ["restore-test.sh", restoreTest],
  ])("%s ne refuse pas une base saine et repère une table d'un restaurant sans règle", async (_, script) => {
    const q = requete(script);
    expect((await pool.query<{ count: string }>(q)).rows[0]!.count).toBe("0");
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      await c.query("CREATE TABLE essai_sans_regle (organization_id uuid)");
      await c.query("ALTER TABLE essai_sans_regle ENABLE ROW LEVEL SECURITY");
      expect((await c.query<{ count: string }>(q)).rows[0]!.count).toBe("1");
    } finally {
      await c.query("ROLLBACK");
      c.release();
    }
  });

  it("restore.sh crée d'avance chaque rôle à qui la base donne des droits", async () => {
    const { rows } = await pool.query<{ r: string }>(`
      SELECT DISTINCT g.rolname AS r FROM pg_class c, aclexplode(c.relacl) a JOIN pg_roles g ON g.oid = a.grantee
      WHERE c.relnamespace = 'public'::regnamespace AND a.grantee <> c.relowner`);
    // altair_app : créé par deploy.sh en production, pas dans toutes les bases de test.
    for (const role of new Set([...rows.map((x) => x.r), "altair_tenant", "altair_app"])) {
      const cree = restore.indexOf(`CREATE ROLE ${role} NOLOGIN`);
      expect(cree, role).toBeGreaterThan(0);
      expect(cree, role).toBeLessThan(restore.indexOf("pg_restore --no-owner"));
    }
  });
});
