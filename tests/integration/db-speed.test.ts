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
    expect(Array.isArray(s.unusedIndexes)).toBe(true);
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
