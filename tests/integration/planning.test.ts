import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift, deleteShift, updateShift } from "@/lib/services/team/planning";
import { duplicateWeek, setWeekPublished, whoWorks } from "@/lib/services/team/planning-publication";
import { removeAbsence, setAbsence } from "@/lib/services/team/planning-absences";
import { getWeek } from "@/lib/services/team/planning-semaine";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string, cook: string, waiter: string;
const MON = "2026-11-23",
  NEXT = "2026-11-30";
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Planning");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Planning SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Planning Paris" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Planning Lyon" })).id;
  cook = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Lina",
      birthName: "Exemple",
      contract: {
        kind: "cdi",
        startDate: "2026-01-01",
        position: "Cuisinière",
        weeklyHours: "39",
        hourlyRateGross: "13",
      },
    })
  ).id;
  waiter = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Tom",
      birthName: "Fictif",
      contract: { kind: "cdi", startDate: "2026-01-01", position: "Serveur", weeklyHours: "35", monthlyGross: "1820" },
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Planning", () => {
  let s1: string;
  it("crée des shifts, calcule heures, écart au contrat et coût brut estimé", async () => {
    s1 = (
      await createShift(A.ctx, {
        establishmentId: est,
        employeeId: cook,
        date: MON,
        startTime: "09:00",
        endTime: "15:00",
        breakMinutes: "30",
        tag: "Matin",
      })
    ).id;
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: waiter,
      date: MON,
      startTime: "18:00",
      endTime: "00:30",
      tag: "Fermeture",
    });
    await createShift(A.ctx, {
      establishmentId: est,
      team: "Salle",
      date: "2026-11-28",
      startTime: "19:00",
      endTime: "23:00",
    });
    const w = await getWeek(A.ctx, est, "2026-11-26");
    expect(w.monday).toBe(MON);
    const c = w.rows.find((r) => r.employee.id === cook)!;
    expect(c.minutes).toBe(330);
    expect(c.diffMinutes).toBe(330 - 39 * 60);
    expect(c.cost!.toFixed(2)).toBe("71.50");
    const t = w.rows.find((r) => r.employee.id === waiter)!;
    expect(t.minutes).toBe(390);
    expect(t.cost!.toFixed(2)).toBe("78.00"); // 1820 / (35 × 52 / 12) = 12 €/h
    expect(w.unassigned).toHaveLength(1);
    expect(w.cost!.toFixed(2)).toBe("149.50");
    expect(w.status).toBe("brouillon");
  });

  it("refuse les saisies invalides et les salariés d'un autre établissement", async () => {
    await expect(
      createShift(A.ctx, { establishmentId: est, employeeId: cook, date: MON, startTime: "9h", endTime: "15:00" }),
    ).rejects.toThrow();
    await expect(
      createShift(A.ctx, {
        establishmentId: est,
        employeeId: cook,
        date: MON,
        startTime: "09:00",
        endTime: "10:00",
        breakMinutes: 60,
      }),
    ).rejects.toThrow(/pause/i);
    // v0.631 : prêt possible dans un établissement de la même société ; refusé vers une autre société (L8241-2).
    const other = await createCompany(A.ctx, { legalName: "Autre société SAS" });
    const est3 = (await createEstablishment(A.ctx, { companyId: other.id, name: "Autre société Lille" })).id;
    await expect(
      createShift(A.ctx, { establishmentId: est3, employeeId: cook, date: MON, startTime: "09:00", endTime: "15:00" }),
    ).rejects.toThrow(/autre société/);
    void est2;
    await expect(
      createShift(A.ctx, { establishmentId: est, date: MON, startTime: "09:00", endTime: "15:00" }),
    ).rejects.toThrow(/Équipe obligatoire/);
    await expect(
      createShift(as("chef"), {
        establishmentId: est,
        employeeId: cook,
        date: MON,
        startTime: "09:00",
        endTime: "15:00",
      }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(getWeek(B.ctx, est, MON)).rejects.toThrow(PermissionDeniedError);
  });

  it("alertes : congé posé sur un jour travaillé, repos de 11 h", async () => {
    await setAbsence(A.ctx, { employeeId: cook, date: MON, kind: "conge_paye" });
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: waiter,
      date: "2026-11-24",
      startTime: "08:00",
      endTime: "12:00",
    });
    const w = await getWeek(A.ctx, est, MON);
    const msgs = w.alerts.map((a) => a.message);
    expect(msgs).toContain("Shift planifié le 23/11 malgré : Congé payé");
    expect(msgs).toContain("Repos de 7h30 avant le 24/11 : 11 h minimum");
    const abs = w.rows.find((r) => r.employee.id === cook)!.absences[0]!;
    await removeAbsence(A.ctx, abs.id);
    expect((await getWeek(A.ctx, est, MON)).alerts.map((a) => a.message)).not.toContain(
      "Shift planifié le 23/11 malgré : Congé payé",
    );
  });

  it("repos entre le dimanche et le lundi suivant : alerte dans les deux semaines (C02-026)", async () => {
    const make = (date: string, startTime: string, endTime: string) =>
      createShift(A.ctx, { establishmentId: est, employeeId: waiter, date, startTime, endTime });
    const a = await make("2026-12-06", "18:00", "23:30");
    const b = await make("2026-12-07", "09:00", "12:00");
    const text = "Repos de 9h30 avant le 07/12 : 11 h minimum";
    for (const day of ["2026-11-30", "2026-12-07"])
      expect((await getWeek(A.ctx, est, day)).alerts.filter((x) => x.message === text)).toHaveLength(1);
    await deleteShift(A.ctx, a.id);
    await deleteShift(A.ctx, b.id);
  });

  it("publication, puis « modifié depuis publication » à la moindre modification", async () => {
    await setWeekPublished(A.ctx, est, MON, true);
    expect((await getWeek(A.ctx, est, MON)).status).toBe("publie");
    await updateShift(A.ctx, s1, {
      establishmentId: est,
      employeeId: cook,
      date: MON,
      startTime: "09:00",
      endTime: "16:00",
      breakMinutes: 30,
      tag: "Matin",
    });
    expect((await getWeek(A.ctx, est, MON)).status).toBe("modifie");
    await setWeekPublished(A.ctx, est, MON, true);
    expect((await getWeek(A.ctx, est, MON)).status).toBe("publie");
  });

  it("duplique la semaine en sautant les conflits", async () => {
    await setAbsence(A.ctx, { employeeId: waiter, date: NEXT, kind: "repos_hebdo" });
    await db.update(schema.shifts).set({ meals: 1 }).where(eq(schema.shifts.id, s1));
    const r = await duplicateWeek(A.ctx, est, MON, NEXT);
    expect(r).toMatchObject({ copied: 3, skipped: 1 });
    expect(r.ids).toHaveLength(3);
    expect(r.ignores).toEqual([{ nom: expect.stringContaining("Tom"), date: NEXT, raison: "absence" }]);
    const w = await getWeek(A.ctx, est, NEXT);
    expect(w.rows.find((x) => x.employee.id === cook)!.shifts.map((s) => [s.date, s.startTime, s.tag])).toEqual([
      [NEXT, "09:00", "Matin"],
    ]);
    expect(w.rows.find((x) => x.employee.id === cook)!.shifts[0]!.meals).toBe(1);
    expect(w.unassigned).toHaveLength(1);
    await expect(duplicateWeek(A.ctx, est, "2026-12-14", "2026-12-21")).rejects.toThrow(/aucun shift/);
  });

  it("qui travaille aujourd'hui, suppression auditée", async () => {
    const who = await whoWorks(A.ctx, [est], MON);
    expect(who.map((x) => [x.firstName, x.s.startTime])).toEqual([
      ["Lina", "09:00"],
      ["Tom", "18:00"],
    ]);
    await deleteShift(A.ctx, s1);
    const logs = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, s1));
    expect(logs.map((l) => l.action).sort()).toEqual(["shift.create", "shift.delete", "shift.update"]);
  });
});

describe("Planning : salarié muté vers un autre établissement", () => {
  it("ses shifts passés restent visibles et comptés dans l'établissement d'origine", async () => {
    const W = "2027-01-04";
    const moved = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName: "Noé",
        birthName: "Fictif",
        contract: {
          kind: "cdi",
          startDate: "2026-01-01",
          position: "Serveur",
          weeklyHours: "35",
          hourlyRateGross: "12",
        },
      })
    ).id;
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: moved,
      date: W,
      startTime: "10:00",
      endTime: "15:00",
    });
    await db.update(schema.employees).set({ establishmentId: est2 }).where(eq(schema.employees.id, moved));
    const w = await getWeek(A.ctx, est, W);
    const r = w.rows.find((x) => x.employee.id === moved);
    expect(r?.minutes).toBe(300);
    expect(w.unassigned).toHaveLength(0);
    expect(w.plannedMinutes).toBe(300);
    expect(w.cost!.toFixed(2)).toBe("60.00");
    expect((await getWeek(A.ctx, est2, W)).rows.find((x) => x.employee.id === moved)?.shifts ?? []).toHaveLength(0);
    // La duplication ne recrée pas de shift dans l'ancien établissement pour un salarié muté.
    expect(await duplicateWeek(A.ctx, est, W, "2027-01-11")).toMatchObject({
      copied: 0,
      skipped: 1,
      ignores: [{ raison: "prete" }],
    });
  });
});
