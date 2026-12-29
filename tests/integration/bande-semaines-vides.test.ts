/** Appli Planning, tour 205 : la bande d'heures dit quand son retard vient de semaines jamais publiées. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { loadAccessContext } from "@/lib/services/core/access";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { setHourBank } from "@/lib/services/team/hour-bank";
import { myCounters } from "@/lib/services/team/my-counters";
import { createShift } from "@/lib/services/team/planning";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement. Année 2027 : le compteur part du lundi 4 janvier.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, userId: string;
const bank = async () =>
  (await myCounters((await loadAccessContext(userId, A.org.id))!, { month: "2027-01", today: "2027-01-27" }))!.bank!;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("BandeVide");
  const co = await createCompany(A.ctx, { legalName: "Bande vide SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Quai" })).id;
  await setHourBank(A.ctx, est, true);
  const id = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Nina",
      birthName: "Fictive",
      email: "nina@bande.test.local",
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
  const [e] = await db.select().from(schema.employees).where(eq(schema.employees.id, id));
  userId = e!.userId!;
  await createShift(A.ctx, {
    establishmentId: est,
    employeeId: id,
    date: "2027-01-05",
    startTime: "10:00",
    endTime: "18:00",
    team: "Salle",
  });
  await setWeekPublished(A.ctx, est, "2027-01-04", true);
});
afterAll(async () => {
  await pool.end();
});

it("deux semaines jamais publiées comptent 0 h : c'est dit", async () => {
  const b = await bank();
  expect(b.weeks.map((w) => w.done)).toEqual([0, 0, 480]);
  expect(b.blank).toBe(2);
});

it("semaine publiée sans service pour lui : un vrai 0 h, plus rien à signaler pour elle", async () => {
  await setWeekPublished(A.ctx, est, "2027-01-11", true);
  expect((await bank()).blank).toBe(1);
});
