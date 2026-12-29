/** Audit 360°, tour 26 (suite de C02-107) : l'alerte de prévenance du temps partiel suit la publication de l'équipe. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { todayParis } from "@/lib/services/team/employee-commun";
import { createShift } from "@/lib/services/team/planning";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { getWeek } from "@/lib/services/team/planning-semaine";
import { createEmployee } from "@/lib/services/team/team";
import { addDays, mondayOf } from "@/lib/team/planning";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
// Service dans trois jours : posé aujourd'hui, il est à moins de 7 jours.
const DAY = addDays(todayParis(), 3),
  WEEK = mondayOf(DAY);
const notices = async () =>
  (await getWeek(A.ctx, est, WEEK)).alerts.filter((a) => a.message.includes("délai de prévenance"));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Prévenance");
  const co = await createCompany(A.ctx, { legalName: "Prévenance SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Prévenance" })).id;
  const { id } = await createEmployee(A.ctx, {
    establishmentId: est,
    team: "Cuisine",
    firstName: "Noé",
    birthName: "Fictif",
    contract: {
      kind: "cdi",
      startDate: addDays(DAY, -60),
      position: "Commis",
      weeklyHours: "24",
      hourlyRateGross: "13",
    },
  });
  await createShift(A.ctx, { establishmentId: est, employeeId: id, date: DAY, startTime: "10:00", endTime: "15:00" });
  // La semaine a été publiée bien avant que le service soit posé.
  await setWeekPublished(A.ctx, est, WEEK, true);
  await db
    .update(schema.planningWeeks)
    .set({ publishedAt: new Date(Date.now() - 20 * 86_400_000) })
    .where(eq(schema.planningWeeks.establishmentId, est));
});
afterAll(async () => {
  await pool.end();
});
const teams = (publishedTeams: string[] | null) =>
  db.update(schema.planningWeeks).set({ publishedTeams }).where(eq(schema.planningWeeks.establishmentId, est));

it("planning de son équipe publié : le changement tardif est signalé", async () => {
  expect(await notices()).toHaveLength(1);
  await teams(["Cuisine"]);
  expect(await notices()).toHaveLength(1);
});

it("salle seule publiée : le brouillon de la cuisine n'est pas un changement d'horaire", async () => {
  await teams(["Salle"]);
  expect(await notices()).toHaveLength(0);
});
