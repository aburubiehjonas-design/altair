import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * TRA-001, migration 0131 : chaînage des lignes du journal ANTÉRIEURES à la migration, en un seul parcours linéaire.
 * Le bloc exécuté ici est lu dans le fichier de migration lui-même (pas de copie). Tout se passe dans une transaction
 * annulée : la base de test n'en garde rien.
 */
const BACKFILL = (() => {
  const sql = readFileSync("drizzle/0131_registres_inviolables.sql", "utf8");
  const m = sql.match(/DO \$chain\$[\s\S]*?\$chain\$;/);
  if (!m) throw new Error("bloc de chaînage introuvable dans la migration 0131");
  return m[0];
})();

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Chaine A");
  B = await makeTenant("Chaine B");
});
afterAll(async () => {
  await pool.end();
});

type Q = (text: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
async function inRolledBack<T>(body: (q: Q) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    // État d'avant la migration : journal sans chaînage, lignes écrites sans le déclencheur.
    await c.query("ALTER TABLE audit_log DISABLE TRIGGER audit_log_append_only");
    await c.query("ALTER TABLE audit_log DISABLE TRIGGER audit_log_chain");
    await c.query("UPDATE audit_log SET chain_key = NULL, chain_seq = NULL, prev_hash = NULL, row_hash = NULL");
    return await body((text, values) => c.query(text, values as unknown[]));
  } finally {
    await c.query("ROLLBACK");
    c.release();
  }
}
const keys = (q: Q) =>
  q("SELECT DISTINCT COALESCE(organization_id::text, 'plateforme') AS k FROM audit_log").then((r) =>
    r.rows.map((x) => x.k as string),
  );

describe("chaînage initial du journal (migration 0131)", () => {
  it("plusieurs organisations, lignes sans organisation, horodatages égaux : chaînes continues et intègres", async () => {
    await inRolledBack(async (q) => {
      const t = "2026-01-15 10:00:00+00";
      for (const org of [A.org.id, B.org.id, null]) {
        for (let i = 0; i < 4; i++)
          await q(
            "INSERT INTO audit_log (organization_id, action, entity_type, after, created_at) VALUES ($1, 'test.ancien', 'test', $2, $3)",
            [org, JSON.stringify({ i }), t],
          );
      }
      await q(BACKFILL);
      const unchained = await q(
        "SELECT count(*)::int AS n FROM audit_log WHERE chain_key IS NULL OR chain_seq IS NULL OR prev_hash IS NULL OR row_hash IS NULL",
      );
      expect(unchained.rows[0]!.n).toBe(0);
      for (const k of await keys(q)) {
        expect((await q("SELECT * FROM altair_audit_verify($1)", [k])).rows, `chaîne ${k}`).toEqual([]);
        const seqs = (
          await q("SELECT chain_seq::int AS s FROM audit_log WHERE chain_key = $1 ORDER BY created_at, id", [k])
        ).rows.map((r) => r.s);
        expect(seqs).toEqual(seqs.map((_, i) => i + 1));
      }
      const first = await q("SELECT prev_hash FROM audit_log WHERE chain_seq = 1");
      expect(first.rows.every((r) => r.prev_hash === "origine")).toBe(true);
    });
  });

  it("volume : 50 000 lignes chaînées en temps linéaire", async () => {
    const ms = await inRolledBack(async (q) => {
      await q(
        `INSERT INTO audit_log (organization_id, action, entity_type, entity_id, after, created_at)
        SELECT (ARRAY[$1::uuid, $2::uuid, NULL])[1 + g % 3], 'test.volume', 'test', g::text, jsonb_build_object('g', g),
          timestamptz '2026-01-01' + (g / 7) * interval '1 second'
        FROM generate_series(1, 50000) g`,
        [A.org.id, B.org.id],
      );
      const t0 = performance.now();
      await q(BACKFILL);
      const elapsed = performance.now() - t0;
      for (const k of await keys(q))
        expect((await q("SELECT * FROM altair_audit_verify($1)", [k])).rows, `chaîne ${k}`).toEqual([]);
      return elapsed;
    });
    console.info(`[0131] chaînage de 50 000 lignes : ${(ms / 1000).toFixed(1)} s`);
    expect(ms).toBeLessThan(60_000);
  }, 300_000);
});
