import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { DbExplorerError } from "@/lib/services/platform/db-explorer";
import { dbSpeed } from "@/lib/services/platform/db-speed";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Audit base du 21/12 : Admin ALTAIR › Base de données › Santé, vitesse de la base (statistiques seulement). Données fictives. */
let admin: Awaited<ReturnType<typeof makeTenant>>;
let client: Awaited<ReturnType<typeof makeTenant>>;

beforeAll(async () => {
  await resetTestDatabase();
  admin = await makeTenant("Plateforme");
  client = await makeTenant("Bistrot");
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, admin.userId));
});
afterAll(async () => {
  await pool.end();
});

describe("vitesse de la base", () => {
  it("refuse tout autre compte que le super-administrateur", async () => {
    await expect(dbSpeed(client.userId)).rejects.toBeInstanceOf(DbExplorerError);
  });

  it("lit les statistiques sans échouer, avec ou sans mesure des requêtes", async () => {
    const s = await dbSpeed(admin.userId);
    expect(s.statsSince).toBeInstanceOf(Date);
    // Le nombre annoncé est celui de toute la base, pas la longueur de la liste (50 au plus, C14-096).
    const { rows } = await pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM pg_stat_user_indexes s JOIN pg_index x USING (indexrelid)
       WHERE s.schemaname = 'public' AND s.idx_scan = 0 AND NOT x.indisprimary AND NOT x.indisunique`,
    );
    expect(s.unusedIndexes.length).toBe(50);
    expect(rows[0]!.n).toBeGreaterThan(50);
    expect(Math.abs(s.unusedTotal.count - rows[0]!.n)).toBeLessThan(20);
    // Aucune remise à zéro connue : la date est un minimum, pas le début du comptage (C14-097).
    const reset = await pool.query<{ r: Date | null }>(
      "SELECT stats_reset AS r FROM pg_stat_database WHERE datname = current_database()",
    );
    expect(s.statsExact).toBe(reset.rows[0]!.r !== null);
    // Index de clé primaire ou unique jamais proposés : ils protègent une règle.
    const uniques = await pool.query<{ i: string }>(
      "SELECT indexrelid::regclass::text AS i FROM pg_index WHERE indisprimary OR indisunique",
    );
    const protectedNames = new Set(uniques.rows.map((r) => r.i));
    expect(s.unusedIndexes.filter((i) => protectedNames.has(i.index))).toEqual([]);
    if (s.statements) {
      // Aucune valeur dans le texte : PostgreSQL remplace les constantes par $1, $2…
      for (const q of [...s.statements.byTotal, ...s.statements.byMean])
        expect(q.query.length).toBeLessThanOrEqual(400);
    }
  });
});
