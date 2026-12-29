/** Audit 360°, chantier 07, tour 165 : un réglage de paie changé en janvier ne recompte pas décembre (C07-269, C07-270). */
import { afterAll, beforeAll, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { setHourBank } from "@/lib/services/team/hour-bank";
import { saveLeaveSettings } from "@/lib/services/team/leave";
import { payrollMonth } from "@/lib/services/team/payroll";
import { createShift } from "@/lib/services/team/planning";
import { monthPlanningData } from "@/lib/services/team/planning-export-mois";
import { validateShift } from "@/lib/services/team/planning-validation";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, eva: string;
const MOIS = "2025-12";

const paie = async () => {
  const p = await payrollMonth(A.ctx, est, MOIS);
  const row = p.rows.find((r) => r.employee.id === eva)!;
  return { bande: p.hourBank, sup: row.split.ot10 + row.split.ot20 + row.split.ot50, unite: p.cpUnit };
};
const colonne = async () =>
  (await monthPlanningData(A.ctx, est, MOIS)).groups.flatMap((g) => g.rows).find((r) => r.name.includes("Eva"))!.bank;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Annee");
  const co = await createCompany(A.ctx, { legalName: "Annee SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Paris" })).id;
  eva = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Eva",
      birthName: "Fictif",
      contract: {
        kind: "cdi",
        startDate: "2025-01-01",
        position: "Équipière",
        weeklyHours: "39",
        hourlyRateGross: "13",
      },
    })
  ).id;
  // Semaine du 8 décembre 2025 : 42 h validées pour un contrat de 39 h.
  for (let i = 0; i < 6; i++) {
    const s = await createShift(A.ctx, {
      establishmentId: est,
      employeeId: eva,
      date: `2025-12-${String(8 + i).padStart(2, "0")}`,
      startTime: "10:00",
      endTime: "17:00",
    });
    await validateShift(A.ctx, s.id, {});
  }
});
afterAll(async () => {
  await pool.end();
});

it("bande d'heures activée en janvier : décembre garde ses heures supplémentaires, sur la paie et l'export", async () => {
  const avant = await paie();
  // 42 h la semaine du 8 : 7 h au-delà de 35 h.
  expect(avant).toEqual({ bande: false, sup: 7 * 60, unite: "ouvrables" });
  await setHourBank(A.ctx, est, true, db, { today: "2026-01-10" });
  expect(await paie()).toEqual(avant);
  expect(await colonne()).toBeUndefined();
});

it("bande d'heures active toute l'année, coupée en janvier : décembre reste payé sur le contrat", async () => {
  await db.insert(schema.auditLog).values({
    organizationId: A.ctx.organizationId,
    userId: A.ctx.userId,
    action: "hour_bank.enable",
    entityType: "establishment",
    entityId: est,
    before: { hourBank: false },
    after: { hourBank: true, date: "2025-02-01" },
  } as never);
  await setHourBank(A.ctx, est, false, db, { today: "2026-01-12" });
  // Payé sur le contrat de 39 h : 4 h supplémentaires sur chacune des 5 semaines.
  expect(await paie()).toMatchObject({ bande: true, sup: 20 * 60 });
  expect(await colonne()).toMatch(/h/);
});

it("jours ouvrables ou ouvrés : l'unité changée en janvier ne recompte pas les congés de décembre", async () => {
  const regler = (cpUnit: "ouvrables" | "ouvres", today: string) =>
    saveLeaveSettings(A.ctx, { establishmentId: est, cpUnit, overtimeAsRest: false }, db, { today });
  await regler("ouvrables", "2025-06-01");
  await regler("ouvres", "2026-01-05");
  expect((await paie()).unite).toBe("ouvrables");
  expect((await payrollMonth(A.ctx, est, "2026-01")).cpUnit).toBe("ouvres");
});
