/** Audit 360°, tour 19 (C02-096, C02-097) : après une mutation, le salarié garde la vue de ses semaines d'avant. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { loadAccessContext } from "@/lib/services/core/access";
import { grantEmployeeAccess, myPlanningWeek, todayParis } from "@/lib/services/team/employee-space";
import { transferEmployee } from "@/lib/services/team/employee-transfer";
import { myMonthHours } from "@/lib/services/team/my-counters";
import { createShift, setAbsence, setWeekPublished } from "@/lib/services/team/planning";
import { createEmployee } from "@/lib/services/team/team";
import { addDays, mondayOf } from "@/lib/team/planning";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let before: string, after: string, lea: string;
const THIS = mondayOf(todayParis());
const PAST = addDays(THIS, -14);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour 19");
  const co = await createCompany(A.ctx, { legalName: "Tour 19 SAS" });
  before = (await createEstablishment(A.ctx, { companyId: co.id, name: "Avant" })).id;
  after = (await createEstablishment(A.ctx, { companyId: co.id, name: "Après" })).id;
  lea = (
    await createEmployee(A.ctx, {
      establishmentId: before,
      team: "Salle",
      firstName: "Léa",
      birthName: "Fictif",
      email: "lea19@test.local",
      contract: {
        kind: "cdi",
        startDate: addDays(PAST, -60),
        position: "Équipier",
        weeklyHours: "35",
        hourlyRateGross: "13",
      },
    })
  ).id;
  await grantEmployeeAccess(A.ctx, lea, undefined, ["planning"], "soleil75-paris");
  // Semaine d'avant la mutation : trois jours de congé et un service, publiée par l'ancien restaurant.
  await setAbsence(A.ctx, { employeeId: lea, date: PAST, until: addDays(PAST, 2), kind: "conge_paye" });
  await createShift(A.ctx, {
    establishmentId: before,
    employeeId: lea,
    date: addDays(PAST, 3),
    startTime: "10:00",
    endTime: "15:00",
  });
  await setWeekPublished(A.ctx, before, PAST, true);
  // La mutation se fait entre restaurants d'un même groupe.
  const [group] = await db.insert(schema.establishmentGroups).values({ name: "Groupe 19" }).returning();
  await db
    .insert(schema.establishmentGroupEstablishments)
    .values([before, after].map((establishmentId) => ({ groupId: group!.id, establishmentId })));
  await transferEmployee(A.ctx, lea, { targetEstablishmentId: after, date: addDays(PAST, 7) });
});
afterAll(async () => {
  await pool.end();
});
const asLea = async () => {
  const [e] = await db.select().from(schema.employees).where(eq(schema.employees.id, lea));
  return (await loadAccessContext(e!.userId!, A.org.id))!;
};

it("« Mes heures » : la semaine d'avant garde ses congés et son écart au contrat", async () => {
  const month = (await myMonthHours(await asLea(), PAST.slice(0, 7)))!;
  expect(month.weeks.find((w) => w.monday === PAST)).toMatchObject({
    published: true,
    minutes: 300,
    contract: 14 * 60, // 35 h − 3 jours de 7 h
  });
  expect(month.absences.map((a) => a.kind)).toContain("conge_paye");
});

it("« Mon planning » : la semaine d'avant montre encore les congés et n'est plus dite inconnue", async () => {
  const week = await myPlanningWeek(await asLea(), PAST);
  expect(week.absences.map((a) => a.date)).toEqual([0, 1, 2].map((n) => addDays(PAST, n)));
  expect(week).toMatchObject({ published: true, ownPublished: true });
  expect(week.shifts).toHaveLength(1);
});

it("une semaine que le nouveau restaurant n'a pas publiée reste cachée", async () => {
  await setAbsence(A.ctx, { employeeId: lea, date: addDays(THIS, 1), kind: "conge_paye" });
  const week = await myPlanningWeek(await asLea(), THIS);
  expect(week).toMatchObject({ published: false, ownPublished: false, absences: [] });
});
