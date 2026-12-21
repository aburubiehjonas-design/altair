import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift, validateShift } from "@/lib/services/team/planning";
import { payrollMonth } from "@/lib/services/team/payroll";
import { monthCloseView } from "@/lib/services/finance/month-close";
import { pool } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit RH du 21/12, lot 1 « paie sans oubli ». Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, noa: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("PaieSansOubli");
  const co = await createCompany(A.ctx, { legalName: "Paie sans oubli SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Nuit" })).id;
  noa = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Noa",
      birthName: "Fictif",
      contract: { kind: "cdi", startDate: "2026-01-01", position: "Serveur", weeklyHours: "35", hourlyRateGross: "12" },
    })
  ).id;
  // 11 novembre (férié) : 18 h → 1 h validé ; 12 novembre : 20 h → 23 h 30 prévu seulement.
  const s = await createShift(A.ctx, {
    establishmentId: est,
    employeeId: noa,
    date: "2026-11-11",
    startTime: "18:00",
    endTime: "01:00",
  });
  await validateShift(A.ctx, s.id, {});
  await createShift(A.ctx, {
    establishmentId: est,
    employeeId: noa,
    date: "2026-11-12",
    startTime: "20:00",
    endTime: "23:30",
  });
});
afterAll(async () => {
  await pool.end();
});

describe("audit RH 21/12 · paie sans oubli", () => {
  it("heures de nuit et jour férié travaillé dans la préparation de paie", async () => {
    const p = await payrollMonth(A.ctx, est, "2026-11");
    const r = p.rows.find((x) => x.employee.id === noa)!;
    // 11/11 : 22 h → 1 h = 3 h ; 12/11 : 22 h → 23 h 30 = 1 h 30.
    expect(r.nightMin).toBe(4 * 60 + 30);
    expect(r.holidays).toEqual([
      { date: "2026-11-11", label: expect.stringMatching(/11 novembre|Armistice/), minutes: 7 * 60 },
    ]);
    // Mois passé : le jour d'après le planning est « non confirmé », rien n'est « à venir ».
    expect(r.days).toMatchObject({ planned: 1, plannedPast: 1 });
    expect(r.upcomingMin).toBe(0);
  });

  it("colonnes nuit et fériés dans le fichier de la comptable", async () => {
    const v = await monthCloseView(A.ctx, est, "2026-11");
    const row = v.rows.find((x) => x.employeeId === noa)!.values;
    expect(row.nuit).toBe("4,50");
    expect(row.feries).toMatch(/^11\/11 .+ 7,00$/);
  });
});
