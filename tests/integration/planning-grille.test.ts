/** Planning v0.208 : grille de la semaine — absences glissées, shifts cochés supprimés, repas prévus, nouveaux types d'absence. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { moveAbsences, setAbsence } from "@/lib/services/team/planning-absences";
import { cumulativeBalances } from "@/lib/services/team/planning-cumuls";
import { deleteShiftsById } from "@/lib/services/team/planning-rapide";
import { getWeek } from "@/lib/services/team/planning-semaine";
import { validateShift } from "@/lib/services/team/planning-validation";
import { ABSENCE_KINDS, FREQUENT_ABSENCE_KINDS } from "@/lib/team/planning";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, other: string, cook: string, waiter: string, away: string;
const MON = "2026-11-16";

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Grille");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Grille SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Grille Paris" })).id;
  other = (await createEstablishment(A.ctx, { companyId: co.id, name: "Grille Lyon" })).id;
  const contract = {
    kind: "cdi",
    startDate: "2026-11-02",
    position: "Équipier",
    weeklyHours: "35",
    hourlyRateGross: "13",
  } as const;
  cook = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Lina",
      birthName: "Exemple",
      contract,
    })
  ).id;
  waiter = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Tom",
      birthName: "Fictif",
      contract,
    })
  ).id;
  away = (
    await createEmployee(A.ctx, {
      establishmentId: other,
      team: "Salle",
      firstName: "Zoé",
      birthName: "Ailleurs",
      contract,
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

const absOf = async (emp: string) =>
  (await db.select().from(schema.planningAbsences).where(eq(schema.planningAbsences.employeeId, emp)))
    .map((a) => `${a.date}:${a.kind}`)
    .sort();

describe("glisser une absence sur la grille", () => {
  it("déplace tout le bloc de jours, vers un autre jour puis un autre salarié", async () => {
    await setAbsence(A.ctx, { employeeId: cook, date: "2026-11-18", until: "2026-11-19", kind: "conge_paye" });
    const ids = (
      await db.select().from(schema.planningAbsences).where(eq(schema.planningAbsences.employeeId, cook))
    ).map((a) => a.id);
    await moveAbsences(A.ctx, ids, { dayOffset: 1 });
    expect(await absOf(cook)).toEqual(["2026-11-19:conge_paye", "2026-11-20:conge_paye"]);
    const ids2 = (
      await db.select().from(schema.planningAbsences).where(eq(schema.planningAbsences.employeeId, cook))
    ).map((a) => a.id);
    await moveAbsences(A.ctx, ids2, { employeeId: waiter, dayOffset: -1 });
    expect(await absOf(cook)).toEqual([]);
    expect(await absOf(waiter)).toEqual(["2026-11-18:conge_paye", "2026-11-19:conge_paye"]);
    const log = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "absence.move")));
    expect(log).toHaveLength(2);
  });

  it("copie (Alt), remplace l'absence du jour d'arrivée, refuse un autre établissement ou une autre organisation", async () => {
    await setAbsence(A.ctx, { employeeId: cook, date: "2026-11-21", kind: "maladie" });
    const [repos] = await (async () => {
      await setAbsence(A.ctx, { employeeId: waiter, date: "2026-11-22", kind: "repos_hebdo" });
      return db
        .select()
        .from(schema.planningAbsences)
        .where(and(eq(schema.planningAbsences.employeeId, waiter), eq(schema.planningAbsences.date, "2026-11-22")));
    })();
    await moveAbsences(A.ctx, [repos!.id], { employeeId: cook, dayOffset: -1, copy: true });
    expect(await absOf(cook)).toEqual(["2026-11-21:repos_hebdo"]);
    expect(await absOf(waiter)).toContain("2026-11-22:repos_hebdo");
    // v0.631 : un salarié d'un autre restaurant de la même société peut être prêté (absence comprise).
    await moveAbsences(A.ctx, [repos!.id], { employeeId: away, dayOffset: 0, copy: true });
    expect(await absOf(away)).toContain("2026-11-22:repos_hebdo");
    await expect(moveAbsences(B.ctx, [repos!.id], { dayOffset: 1 })).rejects.toThrow();
    await expect(
      moveAbsences({ ...A.ctx, role: "staff", permissions: new Set(["team.view"]) }, [repos!.id], { dayOffset: 1 }),
    ).rejects.toThrow();
  });
});

describe("shifts cochés sur la grille", () => {
  it("supprime les shifts cochés, validés compris, isole les organisations", async () => {
    const a = await createShift(A.ctx, {
      establishmentId: est,
      employeeId: cook,
      date: "2026-11-16",
      startTime: "09:00",
      endTime: "15:00",
    });
    const b = await createShift(A.ctx, {
      establishmentId: est,
      employeeId: cook,
      date: "2026-11-17",
      startTime: "09:00",
      endTime: "15:00",
      meals: "1",
    });
    const c = await createShift(A.ctx, {
      establishmentId: est,
      employeeId: null,
      team: "Salle",
      date: "2026-11-17",
      startTime: "18:00",
      endTime: "23:00",
    });
    expect(b.meals).toBe(1);
    await validateShift(A.ctx, a.id, {});
    await expect(deleteShiftsById(B.ctx, [b.id])).rejects.toThrow();
    expect(await deleteShiftsById(A.ctx, [a.id, b.id, c.id])).toMatchObject({ deleted: 3, deletedValidated: 1 });
    const w = await getWeek(A.ctx, est, MON);
    expect(w.rows.flatMap((r) => r.shifts)).toHaveLength(0);
    expect(w.unassigned).toHaveLength(0);
    await expect(deleteShiftsById(A.ctx, [])).rejects.toThrow(/Cochez/);
    await expect(
      createShift(A.ctx, {
        establishmentId: est,
        employeeId: cook,
        date: "2026-11-18",
        startTime: "09:00",
        endTime: "15:00",
        meals: "4",
      }),
    ).rejects.toThrow(/Repas/);
  });
});

describe("types d'absence", () => {
  it("liste complète, les plus utilisées en tête, une absence justifiée dispense le compteur, pas une injustifiée", async () => {
    for (const k of FREQUENT_ABSENCE_KINDS) expect(ABSENCE_KINDS.some((x) => x.code === k)).toBe(true);
    expect(new Set(ABSENCE_KINDS.map((k) => k.code)).size).toBe(ABSENCE_KINDS.length);
    const t = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Ana",
      birthName: "Compteur",
      contract: {
        kind: "cdi",
        startDate: "2026-11-02",
        position: "Équipier",
        weeklyHours: "35",
        hourlyRateGross: "13",
      },
    });
    await setAbsence(A.ctx, { employeeId: t.id, date: "2026-11-23", kind: "accident_travail" });
    await setAbsence(A.ctx, { employeeId: t.id, date: "2026-11-24", kind: "absence_injustifiee" });
    const bal = (await cumulativeBalances(A.ctx, est, "2026-11-23")).get(t.id)!;
    // 35 h dues, 7 h dispensées par l'accident du travail ; l'absence injustifiée ne dispense rien.
    expect(bal.minutes).toBe(-(35 * 60 - 7 * 60));
  });
});
