/** Appli Planning, tour 203 : le mois du salarié face à son bulletin. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { loadAccessContext } from "@/lib/services/core/access";
import { closeMonth } from "@/lib/services/finance/month-close";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { uploadEmployeeFile } from "@/lib/services/team/employee-fichiers";
import { myMonthHours } from "@/lib/services/team/my-counters";
import { myPayslipMonth, payslipCard } from "@/lib/services/team/my-payslip-month";
import { createShift, updateShift } from "@/lib/services/team/planning";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { createEmployee } from "@/lib/services/team/team";
import { addDays, mondayOf } from "@/lib/team/planning";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement. Mois terminé, fixe : le résultat ne dépend pas du jour du test.
const MONTH = "2026-06",
  TODAY = "2026-12-29";
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, eva: string, leo: string, shift: string;
const card = async (id: string) => {
  const [e] = await db.select().from(schema.employees).where(eq(schema.employees.id, id));
  const ctx = (await loadAccessContext(e!.userId!, A.org.id))!;
  return payslipCard(await myPayslipMonth(ctx, MONTH), (await myMonthHours(ctx, MONTH))!, TODAY);
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("MaPaie");
  const co = await createCompany(A.ctx, { legalName: "Ma paie SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Quai" })).id;
  const hire = async (firstName: string) => {
    const id = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName,
        birthName: "Fictive",
        email: `${firstName.toLowerCase()}@paie.test.local`,
        contract: {
          kind: "cdi",
          startDate: "2026-01-01",
          position: "Service",
          weeklyHours: "35",
          hourlyRateGross: "13",
        },
      })
    ).id;
    await grantEmployeeAccess(A.ctx, id, undefined, ["planning"], "soleil75-paris");
    return id;
  };
  eva = await hire("Eva");
  leo = await hire("Leo");
  for (const [employeeId, endTime] of [
    [eva, "15:30"],
    [leo, "18:00"],
  ] as const) {
    const s = await createShift(A.ctx, {
      establishmentId: est,
      employeeId,
      date: "2026-06-09",
      startTime: "10:00",
      endTime,
      team: "Salle",
    });
    if (employeeId === eva) shift = s.id;
  }
  for (let m = mondayOf(`${MONTH}-01`); m <= `${MONTH}-30`; m = addDays(m, 7))
    await setWeekPublished(A.ctx, est, m, true);
});
afterAll(async () => {
  await pool.end();
});

it("rien d'envoyé, pas de bulletin : pas de carte", async () => {
  expect(await card(eva)).toBeNull();
});

it("après l'envoi, chacun voit sa ligne et pas celle d'un collègue", async () => {
  await closeMonth(A.ctx, { establishmentId: est, month: MONTH });
  const mine = await card(eva);
  expect(mine).toMatchObject({ fileId: null, moved: null });
  expect(mine!.lines[0]).toMatchObject({ key: "heures", value: "5,50 h" });
  expect((await card(leo))!.lines[0]).toMatchObject({ value: "8,00 h" });
});

it("heures corrigées après l'envoi : c'est dit, puis plus rien une fois renvoyées", async () => {
  await updateShift(A.ctx, shift, {
    establishmentId: est,
    employeeId: eva,
    date: "2026-06-09",
    startTime: "10:00",
    endTime: "16:30",
    team: "Salle",
  });
  const c = await card(eva);
  expect(c!.lines[0]!.value).toBe("5,50 h");
  expect(c!.moved).toBe(390);
  expect((await card(leo))!.moved).toBeNull();
  await closeMonth(A.ctx, { establishmentId: est, month: MONTH });
  expect(await card(eva)).toMatchObject({ moved: null, lines: [{ value: "6,50 h" }] });
});

it("le bulletin déposé s'ouvre depuis le mois", async () => {
  const f = await uploadEmployeeFile(A.ctx, eva, {
    category: "bulletin",
    period: MONTH,
    fileName: "juin.pdf",
    bytes: new TextEncoder().encode("%PDF-1.4 bulletin fictif"),
    visibleToEmployee: true,
  });
  expect((await card(eva))!.fileId).toBe(f);
  expect((await card(leo))!.fileId).toBeNull();
});
