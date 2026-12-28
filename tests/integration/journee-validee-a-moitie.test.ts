/** Audit 360° (C02-292, C02-293) : service validé d'une journée à moitié validée, jour pointé sans service prévu. Données fictives. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { loadAccessContext } from "@/lib/services/core/access";
import { yearCounters } from "@/lib/services/finance/month-close-annee";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { myMonthHours } from "@/lib/services/team/my-counters";
import { getPayrollTracking } from "@/lib/services/team/payroll-tracking";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, id: string;
const DAY = "2026-02-10";
const at = (h: string) => new Date(`${DAY}T${h}:00Z`);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Moitié");
  const co = await createCompany(A.ctx, { legalName: "Société fictive" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Resto" })).id;
  id = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Iris",
      birthName: "Fictif",
      email: "iris@test.local",
      contract: {
        kind: "cdi",
        startDate: "2026-01-01",
        position: "Serveur",
        weeklyHours: "35",
        hourlyRateGross: "13",
      },
    })
  ).id;
  await grantEmployeeAccess(A.ctx, id, undefined, ["planning"], "soleil75-paris");
  const base = {
    organizationId: A.org.id,
    establishmentId: est,
    employeeId: id,
    team: "Salle",
    date: DAY,
    breakMinutes: 0,
    createdBy: A.ctx.userId,
  };
  // Midi validé (4 h 30 faites), soir ni validé ni pointé ; semaine jamais publiée.
  await db.insert(schema.shifts).values([
    { ...base, startTime: "10:00", endTime: "14:00", actualEnd: "14:30", validatedAt: at("20:00") },
    { ...base, startTime: "18:00", endTime: "23:00" },
  ]);
});
afterAll(async () => {
  await pool.end();
});

it("masse salariale réelle : le service validé compte, l'autre reste à confirmer (C02-293)", async () => {
  const t = await getPayrollTracking(A.ctx, est, { from: "2026-02-01", to: "2026-02-28" }, "2026-02-20");
  expect(t.actualMinutes).toBe(270);
  // 4 h 30 × 13 € et 10 % de congés payés.
  expect(t.days.find((d) => d.date === DAY)).toMatchObject({ unconfirmedMinutes: 300, actual: { gross: "64.35" } });
  // Écart : le midi seulement (4 h prévues), jamais la journée entière.
  expect(t.weeks.find((w) => w.from <= DAY && w.to >= DAY)!.comparablePlanned.minutes).toBe(240);
});

it("Mon espace, semaine pas publiée : le service validé se voit, le brouillon non (C02-293)", async () => {
  const [e] = await db.select().from(schema.employees).where(eq(schema.employees.id, id));
  const mine = (await myMonthHours((await loadAccessContext(e!.userId!, A.org.id))!, "2026-02"))!;
  expect(mine).toMatchObject({ validated: 270, clocked: 0, planned: 0, total: 270 });
});

it("extra pointé sans service prévu : le jour compte dans son trimestre (C02-292)", async () => {
  const extra = { employeeId: id, kind: "extra", weeklyHours: null, startDate: "2026-01-01", endDate: null };
  const days = async () => (await yearCounters(A.ctx, [id], [], [extra], "2026-02-28", db)).extrasDays[0]?.days;
  expect(await days()).toBe(1);
  await db.insert(schema.clockEvents).values(
    (["in", "out"] as const).map((kind) => ({
      organizationId: A.org.id,
      establishmentId: est,
      employeeId: id,
      kind,
      at: new Date(`2026-02-11T${kind === "in" ? "10" : "15"}:00:00Z`),
      day: "2026-02-11",
      source: "borne" as const,
      status: "ok" as const,
      createdBy: A.ctx.userId,
    })),
  );
  expect(await days()).toBe(2);
});
