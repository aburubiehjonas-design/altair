import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { deleteEmployee, employeeDeletionBlockers, setEmployeePlanningHidden } from "@/lib/services/team/team-depart";
import { createShift } from "@/lib/services/team/planning";
import { getWeek } from "@/lib/services/team/planning-semaine";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, boss: string, cook: string;
const MON = "2026-11-16";

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Masque");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Masque SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Masque Paris" })).id;
  const contract = {
    kind: "cdi",
    startDate: "2026-11-02",
    position: "Équipier",
    weeklyHours: "35",
    hourlyRateGross: "13",
  } as const;
  boss = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Alex",
      birthName: "Directeur",
      contract,
    })
  ).id;
  cook = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Lina",
      birthName: "Exemple",
      contract,
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("masquer du planning", () => {
  it("retire la ligne du planning sauf s'il est planifié, audité, isolé", async () => {
    await setEmployeePlanningHidden(A.ctx, boss, true);
    let w = await getWeek(A.ctx, est, MON);
    expect(w.rows.map((r) => r.employee.id)).not.toContain(boss);
    expect(w.hidden).toEqual([{ id: boss, name: "Alex Directeur", team: "Salle" }]);
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: boss,
      date: MON,
      startTime: "10:00",
      endTime: "15:00",
    });
    w = await getWeek(A.ctx, est, MON);
    expect(w.rows.map((r) => r.employee.id)).toContain(boss);
    expect(w.hidden).toHaveLength(0);
    await expect(setEmployeePlanningHidden(B.ctx, cook, true)).rejects.toThrow();
    await expect(setEmployeePlanningHidden({ ...A.ctx, role: "staff" }, cook, true)).rejects.toThrow();
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, boss), eq(schema.auditLog.action, "employee.planning_hide")));
    expect(audit).toHaveLength(1);
    await setEmployeePlanningHidden(A.ctx, boss, false);
  });
});

describe("supprimer une fiche", () => {
  it("refuse une fiche avec contrat, supprime une fiche créée par erreur", async () => {
    expect(await employeeDeletionBlockers(A.ctx, cook)).toEqual(["1 contrat (registre du personnel)"]);
    await expect(deleteEmployee(A.ctx, cook)).rejects.toThrow(/Suppression impossible/);
    const typo = (
      await createEmployee(A.ctx, { establishmentId: est, team: "Cuisine", firstName: "Lnia", birthName: "Erreur" })
    ).id;
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: typo,
      date: MON,
      startTime: "07:00",
      endTime: "12:00",
    }).catch(() => null);
    await expect(deleteEmployee(B.ctx, typo)).rejects.toThrow();
    await expect(deleteEmployee({ ...A.ctx, role: "viewer" }, typo)).rejects.toThrow();
    expect(await employeeDeletionBlockers(A.ctx, typo)).toEqual([]);
    await deleteEmployee(A.ctx, typo);
    expect(await db.select().from(schema.employees).where(eq(schema.employees.id, typo))).toHaveLength(0);
    expect(
      await db
        .select()
        .from(schema.auditLog)
        .where(and(eq(schema.auditLog.entityId, typo), eq(schema.auditLog.action, "employee.delete"))),
    ).toHaveLength(1);
  });
});
