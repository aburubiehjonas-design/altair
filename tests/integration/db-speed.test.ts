import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { withTenant } from "@/lib/db/tenant";
import { DbExplorerError } from "@/lib/services/platform/db-explorer";
import { dbSpeed, rankQueries, shortQuery } from "@/lib/services/platform/db-speed";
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
  // Les autres tests lisent la même base : ses vues n'ont rien à y faire.
  await pool.query("DROP EXTENSION IF EXISTS pg_stat_statements");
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

  it("montre aussi les requêtes des restaurants, jamais les contrôles d'ALTAIR sur sa base (C14-153)", async (t) => {
    // Extension chargée au démarrage de PostgreSQL en ligne seulement : ailleurs, rien à lire.
    const on = await pool.query<{ on: boolean }>(
      "SELECT current_setting('shared_preload_libraries') LIKE '%pg_stat_statements%' AS on",
    );
    if (!on.rows[0]!.on) return t.skip();
    await pool.query("CREATE EXTENSION IF NOT EXISTS pg_stat_statements");
    await pool.query("SELECT pg_stat_statements_reset()");
    await withTenant(client.org.id, () => db.select({ id: schema.companies.id }).from(schema.companies));
    await dbSpeed(admin.userId);
    const s = await dbSpeed(admin.userId);
    const texts = s.statements!.byTotal.map((q) => q.query);
    expect(texts.some((q) => q.includes('"companies"'))).toBe(true);
    expect(texts.filter((q) => /information_schema|pg_(class|stat|index)/.test(q))).toEqual([]);
    const role = await pool.query<{ r: string }>("SELECT current_user AS r");
    expect(role.rows[0]!.r).not.toBe("altair_tenant");
  });

  it("réunit une même requête faite sous deux rôles, puis classe par temps total et par moyenne", () => {
    const row = (k: string, calls: number, total: number, max: number) => ({
      k,
      query: `select ${k}`,
      calls: String(calls),
      total: String(total),
      max: String(max),
      rows: String(calls),
    });
    const r = rankQueries([row("a", 10, 100, 30), row("b", 1, 150, 150), row("a", 30, 300, 90)], 2);
    expect(r.byTotal).toEqual([
      { query: "select a", calls: 40, totalMs: 400, meanMs: 10, maxMs: 90, rows: 40 },
      { query: "select b", calls: 1, totalMs: 150, meanMs: 150, maxMs: 150, rows: 1 },
    ]);
    expect(r.byMean.map((q) => q.query)).toEqual(["select b", "select a"]);
  });

  it("replie les longues listes de colonnes pour laisser voir la table", () => {
    const cols = ["id", "user_id", "ip", "expires_at"].map((c) => `"sessions"."${c}"`).join(", ");
    expect(shortQuery(`select ${cols}\n  from "sessions" where "sessions"."id" = $1`)).toBe(
      'select … from "sessions" where "sessions"."id" = $1',
    );
    expect(shortQuery('insert into "t" ("a", "b", "c", "d") values ($1, default, $2, $3) returning "a"')).toBe(
      'insert into "t" (…) values (…) returning "a"',
    );
    expect(shortQuery('select "a" from "t"')).toBe('select "a" from "t"');
    expect(shortQuery("x".repeat(900))).toHaveLength(400);
  });
});
