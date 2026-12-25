import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import {
  GUARDED_REGISTRIES,
  PARTLY_GUARDED,
  dbGuardCheck,
  dbGuardOverview,
  growthWarnings,
  isolationProblems,
  registryGuardProblems,
  runDbGuard,
} from "@/lib/services/platform/db-guard";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Lot 6 Base de données (v0.497, ADR-308) : garde de nuit du cloisonnement et de la croissance des tables. */
let admin: Awaited<ReturnType<typeof makeTenant>>;
const q = (text: string) => pool.query(text);

beforeAll(async () => {
  await resetTestDatabase();
  admin = await makeTenant("Plateforme");
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, admin.userId));
});
afterAll(async () => {
  await pool.end();
});

describe("garde de la base", () => {
  it("base neuve : cloisonnement intact sur toutes les tables", async () => {
    expect(await isolationProblems()).toEqual([]);
  });

  it("repère une table qui perd son cloisonnement ou reçoit une politique qui l'ouvre", async () => {
    try {
      await q(`ALTER TABLE suppliers DISABLE ROW LEVEL SECURITY`);
      await q(`CREATE POLICY ouverte ON employees FOR SELECT TO altair_tenant USING (true)`);
      const p = await isolationProblems();
      expect(p).toContain("suppliers : cloisonnement désactivé");
      expect(p).toContain("employees : politique supplémentaire « ouverte »");
    } finally {
      await q(`ALTER TABLE suppliers ENABLE ROW LEVEL SECURITY`);
      await q(`DROP POLICY IF EXISTS ouverte ON employees`);
    }
    expect(await isolationProblems()).toEqual([]);
  });

  it("audit ChatGPT SEC-10 : expression de la politique et définition de la fonction comparées exactement", async () => {
    try {
      await q(`ALTER POLICY tenant_isolation ON suppliers USING (organization_id = altair_current_org() OR true)`);
      expect(await isolationProblems()).toContain("suppliers : politique tenant_isolation modifiée");
    } finally {
      await q(`ALTER POLICY tenant_isolation ON suppliers USING (organization_id = altair_current_org())`);
    }
    expect(await isolationProblems()).toEqual([]);
  });

  it("contrôle de nuit : pas avant 4 h, une fois par jour, mesures enregistrées, alerte si le cloisonnement est abîmé", async () => {
    const day1 = new Date("2026-12-10T04:30:00Z");
    expect(await runDbGuard(day1, { hour: 3 })).toBeNull();
    const r = await runDbGuard(day1, { hour: 5 });
    expect(r!.problems).toEqual([]);
    expect(r!.tables).toBeGreaterThan(250);
    expect(await runDbGuard(new Date(day1.getTime() + 3_600_000), { hour: 6 })).toBeNull();
    const stats = await q(`SELECT count(*)::int AS n FROM db_table_stats WHERE day = '2026-12-10'`);
    expect(stats.rows[0].n).toBe(r!.tables);
    expect((await dbGuardCheck(db, new Date(day1.getTime() + 3_600_000))).status).toBe("ok");

    await q(`ALTER TABLE suppliers DISABLE ROW LEVEL SECURITY`);
    try {
      await expect(runDbGuard(new Date("2026-12-11T04:30:00Z"), { hour: 5 })).rejects.toThrow(/cloisonnement/);
      const check = await dbGuardCheck(db, new Date("2026-12-11T05:00:00Z"));
      expect(check.status).toBe("panne");
      expect(check.detail).toContain("suppliers");
      // SEC-10 : après un échec, la passe suivante (même dans les 20 h) recontrôle au lieu de sauter.
      await expect(runDbGuard(new Date("2026-12-11T05:30:00Z"), { hour: 5 })).rejects.toThrow(/cloisonnement/);
    } finally {
      await q(`ALTER TABLE suppliers ENABLE ROW LEVEL SECURITY`);
    }
    expect((await runDbGuard(new Date("2026-12-11T06:00:00Z"), { hour: 6 }))!.problems).toEqual([]);
    const o = await dbGuardOverview(admin.userId);
    expect(o.runs.length).toBe(4);
    expect(o.statsDay).toBe("2026-12-11");
  });

  it("C14-095 : une seule garde perdue sur un registre suffit à alerter", async () => {
    expect(await registryGuardProblems()).toEqual([]);
    const { rows } = await q(`SELECT tgname AS n, pg_get_triggerdef(oid) AS def FROM pg_trigger
      WHERE tgrelid = 'temperature_readings'::regclass AND NOT tgisinternal AND (tgtype::int & 8) <> 0`);
    expect(rows.length).toBeGreaterThan(0);
    try {
      for (const r of rows) await q(`DROP TRIGGER ${r.n} ON temperature_readings`);
      expect(await registryGuardProblems()).toEqual([
        "temperature_readings : aucune garde active contre la suppression",
      ]);
    } finally {
      for (const r of rows) await q(r.def);
    }
    expect(await registryGuardProblems()).toEqual([]);
  });

  it("les témoins de modification (ADR-430) ne cachent pas une garde perdue", async () => {
    const { rows } = await q(`SELECT g.tgname AS n, pg_get_triggerdef(g.oid) AS def FROM pg_trigger g
      JOIN pg_proc f ON f.oid = g.tgfoid WHERE g.tgrelid = 'purchase_orders'::regclass AND NOT g.tgisinternal
        AND (g.tgtype::int & 8) <> 0 AND f.proname <> 'altair_mark_change'`);
    expect(rows.length).toBeGreaterThan(0);
    try {
      for (const r of rows) await q(`DROP TRIGGER ${r.n} ON purchase_orders`);
      expect(await registryGuardProblems()).toEqual([
        "purchase_orders : aucune garde active contre la modification ni la suppression",
      ]);
    } finally {
      for (const r of rows) await q(r.def);
    }
    expect(await registryGuardProblems()).toEqual([]);
  });

  it("C14-125 : toute table protégée par une migration est surveillée, avec ses gestes exacts", async () => {
    const { rows } = await q(`SELECT c.relname AS t, bit_or(g.tgtype::int) & 56 AS mask FROM pg_trigger g
      JOIN pg_class c ON c.oid = g.tgrelid JOIN pg_proc f ON f.oid = g.tgfoid
      WHERE c.relnamespace = 'public'::regnamespace AND NOT g.tgisinternal AND f.proname LIKE 'altair\\_%'
        AND f.proname NOT IN ('altair_normalize_contacts', 'altair_mark_change') GROUP BY 1`);
    const surveilles = {
      ...Object.fromEntries(GUARDED_REGISTRIES.map((t) => [t, 56])),
      ...Object.fromEntries(Object.entries(PARTLY_GUARDED).map(([t, bits]) => [t, bits.reduce((a, b) => a + b, 0)])),
    };
    expect(surveilles).toEqual(Object.fromEntries(rows.map((r) => [r.t, r.mask])));
    const { rows: trig } = await q(`SELECT tgname AS n, pg_get_triggerdef(oid) AS def FROM pg_trigger
      WHERE tgrelid = 'incidents'::regclass AND NOT tgisinternal AND (tgtype::int & 8) <> 0`);
    try {
      for (const r of trig) await q(`DROP TRIGGER ${r.n} ON incidents`);
      expect(await registryGuardProblems()).toEqual(["incidents : aucune garde active contre la suppression"]);
    } finally {
      for (const r of trig) await q(r.def);
    }
  });

  it("C14-098 : pas de comparaison « 7 jours » avec une mesure bien plus vieille", async () => {
    await q(`DELETE FROM db_table_stats`);
    await q(`INSERT INTO db_table_stats (day, table_name, bytes, rows) VALUES ('2026-12-11', 'suppliers', 900, 1),
      ('2026-12-02', 'suppliers', 400, 1), ('2026-10-01', 'suppliers', 100, 1)`);
    expect((await dbGuardOverview(admin.userId)).top).toEqual([
      { table: "suppliers", bytes: 900, week: 500, month: null },
    ]);
  });

  it("croissance : plus de 1 Go en 7 jours, ou taille × 3 au-delà de 100 Mo", () => {
    const MB = 1024 ** 2;
    const w = growthWarnings(
      [
        { t: "a", bytes: 1500 * MB },
        { t: "b", bytes: 400 * MB },
        { t: "c", bytes: 50 * MB },
        { t: "d", bytes: 10 * MB },
      ],
      new Map([
        ["a", 300 * MB],
        ["b", 100 * MB],
        ["c", 1 * MB],
      ]),
    );
    expect(w).toEqual(["a : +1200 Mo en 7 jours", "b : taille × 4 en 7 jours"]);
  });

  it("page Santé réservée au super-administrateur", async () => {
    const other = await makeTenant("Client");
    await expect(dbGuardOverview(other.userId)).rejects.toThrow();
  });
});
