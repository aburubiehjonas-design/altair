import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { absencesOfMonth, cpMonthly, rhWatch } from "@/lib/services/team/rh-overview";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * Suivi RH, cas limites (audit d'architecture ARC-24, v0.622) : établissement vide, entrée et sortie du mois, embauche à
 * venir sans DPAE, absentéisme en demi-journées, heures prévues de la semaine, données sensibles masquées selon le rôle.
 * Données fictives.
 */
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, empty: string, nina: string, omar: string, zoe: string;
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });
const TODAY = "2026-12-10";

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Cas RH");
  B = await makeTenant("Voisin RH");
  const co = await createCompany(A.ctx, { legalName: "Cas RH SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Cas RH Paris" })).id;
  empty = (await createEstablishment(A.ctx, { companyId: co.id, name: "Cas RH Vide" })).id;
  // Nina : entrée le 1er décembre (entrée du mois), titre de séjour qui expire bientôt.
  nina = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Nina",
      birthName: "Essai",
      workPermitExpiry: "2027-01-05",
      contract: { kind: "cdi", position: "Serveur", weeklyHours: "35", hourlyRateGross: "13", startDate: "2026-12-01" },
    })
  ).id;
  // Omar : CDD qui finit le 8 décembre (sortie du mois).
  omar = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Omar",
      birthName: "Fictif",
      contract: {
        kind: "cdd",
        position: "Plongeur",
        weeklyHours: "35",
        hourlyRateGross: "13",
        startDate: "2026-10-01",
        endDate: "2026-12-08",
        cddReason: "accroissement",
      },
    })
  ).id;
  // Zoé : embauche le 20 décembre, DPAE pas encore faite.
  zoe = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Zoé",
      birthName: "Avenir",
      contract: { kind: "cdi", position: "Barman", weeklyHours: "35", hourlyRateGross: "13", startDate: "2026-12-20" },
    })
  ).id;
  // Arrêt maladie de Nina : une journée et une demi-journée (3 demi-journées).
  await db.insert(schema.planningAbsences).values([
    {
      organizationId: A.org.id,
      employeeId: nina,
      date: "2026-12-02",
      kind: "maladie",
      part: "journee",
      createdBy: A.ctx.userId,
    },
    {
      organizationId: A.org.id,
      employeeId: nina,
      date: "2026-12-03",
      kind: "maladie",
      part: "matin",
      createdBy: A.ctx.userId,
    },
    {
      organizationId: A.org.id,
      employeeId: nina,
      date: "2026-12-04",
      kind: "conge_paye",
      part: "journee",
      createdBy: A.ctx.userId,
    },
  ]);
  // Semaine du lundi 7 décembre : 2 shifts de 4 h pour Nina.
  for (const d of ["2026-12-07", "2026-12-08"])
    await createShift(A.ctx, { establishmentId: est, employeeId: nina, date: d, startTime: "10:00", endTime: "14:00" });
});
afterAll(async () => {
  await pool.end();
});

describe("suivi RH : cas limites", () => {
  it("établissement sans salarié : aucune alerte, absentéisme « Donnée manquante » (null), listes vides", async () => {
    const w = await rhWatch(A.ctx, empty, TODAY);
    expect(w.items).toEqual([]);
    expect(w.kpis).toEqual({ inContract: 0, entries: 0, exits: 0, absenteeism: null, plannedWeekMinutes: 0 });
    expect((await cpMonthly(A.ctx, empty, "2026-12", TODAY)).lines).toEqual([]);
    expect((await absencesOfMonth(A.ctx, empty, "2026-12")).lines).toEqual([]);
  });

  it("entrées, sorties, embauche à venir sans DPAE, heures prévues de la semaine", async () => {
    const w = await rhWatch(A.ctx, est, TODAY);
    // Entrées du mois entier : Nina (1er) et Zoé (20, à venir).
    expect(w.kpis.entries).toBe(2);
    expect(w.kpis.exits).toBe(1);
    // Nina seule est sous contrat le 10/12 (Omar est sorti, Zoé arrive le 20).
    expect(w.kpis.inContract).toBe(1);
    expect(w.kpis.plannedWeekMinutes).toBe(8 * 60);
    expect(w.kpis.absenteeism).not.toBeNull();
    const keys = w.items.map((i) => i.key);
    expect(keys.some((k) => k.includes(zoe))).toBe(true);
    expect(keys.some((k) => k.includes(omar))).toBe(false);
  });

  it("un stagiaire ne compte pas dans les salariés en contrat (C02-257)", async () => {
    const c = schema.employeeContracts;
    const kind = (to: string) => db.update(c).set({ kind: to }).where(eq(c.employeeId, nina));
    await kind("stage");
    const w = await rhWatch(A.ctx, est, TODAY);
    await kind("cdi");
    expect(w.kpis.inContract).toBe(0);
  });

  it("sortie du mois comptée même si la fiche est déjà archivée", async () => {
    const archive = (at: Date | null) =>
      db.update(schema.employees).set({ archivedAt: at }).where(eq(schema.employees.id, omar));
    await archive(new Date("2026-12-09T10:00:00Z"));
    const w = await rhWatch(A.ctx, est, TODAY);
    await archive(null);
    expect(w.kpis).toMatchObject({ entries: 2, exits: 1, inContract: 1 });
  });

  it("absences du mois par type, demi-journée comptée 0,5 jour (en demi-journées : 1 journée = 2)", async () => {
    const abs = await absencesOfMonth(A.ctx, est, "2026-12");
    const n = abs.lines.find((l) => l.id === nina)!;
    expect(n.byKind.maladie).toBe(3);
    expect(n.total).toBe(5);
    expect(abs.lines.find((l) => l.id === omar)).toBeUndefined();
  });

  it("titre de séjour visible pour le propriétaire, masqué pour un manager", async () => {
    const owner = await rhWatch(A.ctx, est, TODAY);
    const manager = await rhWatch(as("manager"), est, TODAY);
    const permitKey = (items: { key: string }[]) =>
      items.some((i) => i.key.includes(nina) && /titre|permit|sejour/i.test(i.key));
    expect(permitKey(owner.items)).toBe(true);
    expect(permitKey(manager.items)).toBe(false);
  });

  it("droits et isolation : rôle sans accès RH refusé, autre organisation refusée", async () => {
    await expect(rhWatch(as("purchasing"), est, TODAY)).rejects.toThrow(PermissionDeniedError);
    await expect(cpMonthly(as("purchasing"), est, "2026-12", TODAY)).rejects.toThrow(PermissionDeniedError);
    await expect(absencesOfMonth(as("purchasing"), est, "2026-12")).rejects.toThrow(PermissionDeniedError);
    await expect(rhWatch(B.ctx, est, TODAY)).rejects.toThrow();
  });
});

describe("salarié parti depuis (C02-188)", () => {
  it("reste dans les absences et les congés des mois où il était là, sans ce qui suit son départ", async () => {
    const add = (date: string, kind: "conge_paye" | "maladie") =>
      db
        .insert(schema.planningAbsences)
        .values({ organizationId: A.org.id, employeeId: omar, date, kind, part: "journee", createdBy: A.ctx.userId });
    await add("2026-11-10", "conge_paye");
    await add("2026-11-12", "maladie");
    await add("2026-12-07", "conge_paye");
    await add("2026-12-09", "conge_paye"); // resté au planning après son dernier jour, le 8 décembre
    const seen = async (month: string) => ({
      absences: (await absencesOfMonth(A.ctx, est, month)).lines.find((l) => l.id === omar)?.byKind,
      cp: (await cpMonthly(A.ctx, est, month, TODAY)).lines.find((l) => l.id === omar)?.row.takenInMonth,
    });
    const before = await seen("2026-11");
    expect(before).toEqual({ absences: { conge_paye: 2, maladie: 2 }, cp: "1.00" });
    await db.update(schema.employees).set({ archivedAt: new Date() }).where(eq(schema.employees.id, omar));
    expect(await seen("2026-11")).toEqual(before);
    expect(await seen("2026-12")).toEqual({ absences: { conge_paye: 2 }, cp: "1.00" });
    const line = (await cpMonthly(A.ctx, est, "2026-12", TODAY)).lines.find((l) => l.id === omar);
    expect(line?.subtitle).toContain("parti le 08/12");
    expect(await seen("2027-01")).toEqual({ absences: undefined, cp: undefined });
    await db.update(schema.employees).set({ archivedAt: null }).where(eq(schema.employees.id, omar));
  });
});
