import { afterAll, beforeAll, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { readOnly } from "@/lib/services/platform/db-explorer";
import { derniersEvenements, motsDuJournal } from "@/lib/services/platform/journal-recherche";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Recherche dans le journal de la plateforme (C10-190) : même résultat que la lecture complète, par les deux chemins. Données fictives. */
const ACTIONS = ["essai.a", "essai.b", "essai.c", "autre.d"];
const TYPES = ["un", "deux", "trois", "quatre"];
beforeAll(async () => {
  await resetTestDatabase();
  const orgs = [(await makeTenant("Un")).org.id, (await makeTenant("Deux")).org.id, null];
  let n = 7;
  const hasard = (k: number) => (n = (n * 48_271) % 2_147_483_647) % k;
  await db.insert(schema.auditLog).values(
    Array.from({ length: 400 }, () => ({
      organizationId: orgs[hasard(3)]!,
      action: ACTIONS[hasard(4)]!,
      entityType: TYPES[hasard(4)]!,
      // Dates souvent égales : le départage par identifiant compte aussi.
      createdAt: new Date(Date.UTC(2090, 0, 1 + hasard(40))),
    })),
  );
});
afterAll(async () => {
  await pool.end();
});

it("les mots du journal sont tous trouvés, avec ou sans client", async () => {
  const lus = await readOnly(db, motsDuJournal);
  const { rows } = await pool.query<{ a: string[]; t: string[] }>(
    "SELECT array_agg(DISTINCT action) AS a, array_agg(DISTINCT entity_type) AS t FROM audit_log",
  );
  expect([...lus.actions].sort()).toEqual([...rows[0]!.a].sort());
  expect([...lus.types].sort()).toEqual([...rows[0]!.t].sort());
});

it("mêmes événements, dans le même ordre, que la lecture complète", async () => {
  const depuis = sql`l.created_at >= '2090-01-15'::timestamptz`;
  for (const actions of [[], ["essai.a"], ["essai.b", "autre.d"]])
    for (const types of [[], ["trois"], ["un", "deux"]])
      for (const [limit, offset] of [
        [15, 0],
        [30, 30],
        [101, 300],
      ] as const)
        for (const dates of [[], [depuis]]) {
          const { rows } = await pool.query<{ id: string }>(
            `SELECT id FROM audit_log WHERE (action = ANY ($1) OR entity_type = ANY ($2)) ${dates.length ? "AND created_at >= '2090-01-15'" : ""}
             ORDER BY created_at DESC, id DESC LIMIT ${limit} OFFSET ${offset}`,
            [actions, types],
          );
          const attendu = rows.map((r) => r.id);
          for (const recentes of [20_000, 10])
            expect(
              await readOnly(db, (tx) => derniersEvenements(tx, { actions, types, dates, limit, offset, recentes })),
            ).toEqual(attendu);
        }
});
