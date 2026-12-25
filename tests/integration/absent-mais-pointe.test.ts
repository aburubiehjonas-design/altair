/** Audit 360° RH (C02-152) : marqué « non venu » le matin, arrivé et pointé ensuite. La paie comptait 0 heure sans rien dire. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { monthCloseView } from "@/lib/services/finance/month-close";
import { payrollMonth } from "@/lib/services/team/payroll";
import { createShift } from "@/lib/services/team/planning";
import { unvalidateShift, validateShift } from "@/lib/services/team/planning-validation";
import { rhWatch } from "@/lib/services/team/rh-overview";
import { createEmployee } from "@/lib/services/team/team";
import { serviceDay } from "@/lib/team/clock";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, est: string, late: string, away: string, lateShift: string;
const today = serviceDay(new Date());

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("AbsentPointe");
  const co = await createCompany(A.ctx, { legalName: "Absent pointé SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Retard" })).id;
  const hire = async (firstName: string) =>
    (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName,
        birthName: "Fictif",
        contract: {
          kind: "cdi",
          startDate: "2026-01-01",
          position: "Serveur",
          weeklyHours: "35",
          hourlyRateGross: "13",
        },
      })
    ).id;
  late = await hire("Rémi");
  away = await hire("Ines");
  for (const date of ["2026-06-10", today])
    for (const id of [late, away]) {
      const s = await createShift(A.ctx, {
        establishmentId: est,
        employeeId: id,
        date,
        startTime: "10:00",
        endTime: "15:00",
      });
      await validateShift(A.ctx, s.id, { noShow: true });
      if (id !== late) continue;
      if (date === "2026-06-10") lateShift = s.id;
      const punch = {
        organizationId: A.org.id,
        establishmentId: est,
        employeeId: id,
        day: date,
        source: "borne" as const,
        status: "ok" as const,
        createdBy: A.ctx.userId,
      };
      await db.insert(schema.clockEvents).values([
        { ...punch, kind: "in" as const, at: new Date(`${date}T08:40:00Z`) },
        { ...punch, kind: "out" as const, at: new Date(`${date}T13:00:00Z`) },
      ]);
    }
}, 60_000);
afterAll(async () => {
  await pool.end();
});

it("signalé dans « À faire », la préparation de paie et la fin de mois, sans changer les heures", async () => {
  const watch = (await rhWatch(A.ctx, est, today)).items.find((i) => i.key === "absent-pointe")!;
  expect(watch.detail).toMatch(/Rémi/);
  expect(watch.detail).not.toMatch(/Ines/);
  expect(watch.href).toContain(`d=${today}`);
  const row = (await payrollMonth(A.ctx, est, "2026-06")).rows.find((r) => r.employee.id === late)!;
  expect([row.absentClocked, row.workedMin]).toEqual([["2026-06-10"], 0]);
  const check = (await monthCloseView(A.ctx, est, "2026-06")).checks.find((c) => c.key === "absent-pointe")!;
  expect(check).toMatchObject({ severity: "rouge" });
  expect(check.detail).toMatch(/Rémi.*\(10\/06\)/);
});

it("absence annulée : les heures pointées comptent et l'alerte disparaît", async () => {
  await unvalidateShift(A.ctx, lateShift, "Arrivé en retard, pas absent");
  const row = (await payrollMonth(A.ctx, est, "2026-06")).rows.find((r) => r.employee.id === late)!;
  expect([row.absentClocked, row.workedMin]).toEqual([[], 260]);
  expect((await monthCloseView(A.ctx, est, "2026-06")).checks.some((c) => c.key === "absent-pointe")).toBe(false);
  const [s] = await db.select().from(schema.shifts).where(eq(schema.shifts.id, lateShift));
  expect(s!.noShow).toBe(false);
});
