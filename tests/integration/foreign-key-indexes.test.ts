import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { db, pool } from "@/lib/db/pool";
import { resetTestDatabase } from "./helpers";

// TEC-011 : toute clé étrangère (hors colonnes « créé par » vers users) a un index qui commence par sa colonne.
// Une nouvelle table sans index sur organization_id / establishment_id fait échouer ce test.
beforeAll(async () => {
  await resetTestDatabase();
});
afterAll(async () => {
  await pool.end();
});

describe("index des clés étrangères", () => {
  it("aucune clé étrangère vers une table de structure sans index", async () => {
    const r = await db.execute<{ tbl: string; col: string; ref: string }>(sql`
      SELECT c.conrelid::regclass::text AS tbl, a.attname AS col, c.confrelid::regclass::text AS ref
      FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      WHERE c.contype = 'f' AND array_length(c.conkey, 1) = 1 AND c.connamespace = 'public'::regnamespace
        AND c.confrelid::regclass::text <> 'users'
        AND NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.conrelid AND i.indkey[0] = c.conkey[1] AND i.indpred IS NULL)`);
    expect(r.rows.map((x) => `${x.tbl}.${x.col} → ${x.ref}`)).toEqual([]);
  });
});
