import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import {
  dbGuardCheck,
  dbGuardOverview,
  growthWarnings,
  isolationProblems,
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
    } finally {
      await q(`ALTER TABLE suppliers ENABLE ROW LEVEL SECURITY`);
    }
    const o = await dbGuardOverview(admin.userId);
    expect(o.runs.length).toBe(2);
    expect(o.statsDay).toBe("2026-12-11");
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
