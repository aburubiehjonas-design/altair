/** Audit 360°, tours 19 et 20 (C02-096, C02-097, CA02-12, CA02-13) : ce qu'une mutation ne doit pas changer dans le passé. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { loadAccessContext } from "@/lib/services/core/access";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { myPlanningWeek } from "@/lib/services/team/employee-mon-planning";
import { todayParis } from "@/lib/services/team/employee-commun";
import { monthVariables } from "@/lib/services/finance/month-close";
import { lockRhMonth } from "@/lib/services/team/rh-lock";
import { employeeTransfers } from "@/lib/services/team/employee-homes";
import { transferEmployee } from "@/lib/services/team/employee-transfer";
import { myMonthHours } from "@/lib/services/team/my-counters";
import { createShift } from "@/lib/services/team/planning";
import { removeAbsence, setAbsence } from "@/lib/services/team/planning-absences";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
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
  // Il y travaillait : ce n'est pas un prêt (tour 88).
  expect(week.shifts).toMatchObject([{ place: "Avant", loan: false }]);
});

it("« Mon planning » : le nouveau restaurant publie sa semaine d'alors, les jours d'avant suivent toujours l'ancien (tour 88)", async () => {
  await setWeekPublished(A.ctx, after, PAST, true);
  expect(await myPlanningWeek(await asLea(), PAST)).toMatchObject({ published: true, ownPublished: true });
  await setWeekPublished(A.ctx, before, PAST, false);
  expect(await myPlanningWeek(await asLea(), PAST)).toMatchObject({
    published: false,
    ownPublished: false,
    absences: [],
    shifts: [],
  });
  await setWeekPublished(A.ctx, before, PAST, true);
  await setWeekPublished(A.ctx, after, PAST, false);
});

it("une semaine que le nouveau restaurant n'a pas publiée reste cachée", async () => {
  await setAbsence(A.ctx, { employeeId: lea, date: addDays(THIS, 1), kind: "conge_paye" });
  const week = await myPlanningWeek(await asLea(), THIS);
  expect(week).toMatchObject({ published: false, ownPublished: false, absences: [] });
});

// Avant le verrouillage du mois passé plus bas : en début de mois, la première mutation tombe dans ce mois-là.
it("CA02-14 : un transfert daté avant le précédent est refusé, le même jour reste possible", async () => {
  const [e] = await db.select().from(schema.employees).where(eq(schema.employees.id, lea));
  const back = e!.establishmentId === after ? before : after;
  const own = (await employeeTransfers(A.org.id, db, lea)).map((t) => t.date).sort();
  const last = own.at(-1)!;
  await expect(transferEmployee(A.ctx, lea, { targetEstablishmentId: back, date: addDays(last, -1) })).rejects.toThrow(
    /déjà été transféré/,
  );
  await transferEmployee(A.ctx, lea, { targetEstablishmentId: back, date: last });
  expect((await employeeTransfers(A.org.id, db, lea)).length).toBe(own.length + 1);
});

/* ── Mois déjà payé (contre-audit des tours 10 à 17) ── */

describe("mutation et paie d'un mois passé", () => {
  const month = addDays(`${todayParis().slice(0, 7)}-01`, -1).slice(0, 7);
  const next = `${todayParis().slice(0, 7)}-01`;
  let paul: string;

  beforeAll(async () => {
    paul = (
      await createEmployee(A.ctx, {
        establishmentId: before,
        team: "Salle",
        firstName: "Paul",
        birthName: "Fictif",
        contract: {
          kind: "cdi",
          startDate: `${month}-01`,
          position: "Équipier",
          weeklyHours: "35",
          hourlyRateGross: "13",
        },
      })
    ).id;
    await setAbsence(A.ctx, { employeeId: paul, date: `${month}-10`, until: `${month}-12`, kind: "maladie" });
    await db.insert(schema.employeeTransportAllowances).values({
      organizationId: A.org.id,
      employeeId: paul,
      kind: "mobilites_durables",
      monthlyAmount: "45.20",
      startDate: `${month}-01`,
      createdBy: A.ctx.userId!,
    });
    await lockRhMonth(A.ctx, { establishmentId: before, month, today: todayParis() });
  });
  const line = async (est: string) => (await monthVariables(A.ctx, est, month)).find((r) => r.employeeId === paul);

  it("refusée à une date d'un mois verrouillé, d'un côté comme de l'autre", async () => {
    await expect(transferEmployee(A.ctx, paul, { targetEstablishmentId: after, date: `${month}-01` })).rejects.toThrow(
      /clôturé pour cet établissement/,
    );
    const [e] = await db.select().from(schema.employees).where(eq(schema.employees.id, paul));
    expect(e!.establishmentId).toBe(before);
  });

  it("ensuite, absences et transport du mois passé restent dans l'export de l'ancien restaurant", async () => {
    const sent = (await line(before))!.values;
    expect(sent.absences).toMatch(/3 j/);
    expect(sent.transport).toMatch(/45,20/);
    await transferEmployee(A.ctx, paul, { targetEstablishmentId: after, date: next });
    expect((await line(before))!.values).toEqual(sent);
    expect(await line(after)).toBeUndefined();
  });

  it("une absence du mois verrouillé ne peut plus être ajoutée ni retirée après la mutation", async () => {
    await expect(setAbsence(A.ctx, { employeeId: paul, date: `${month}-15`, kind: "conge_paye" })).rejects.toThrow(
      /clôturé/,
    );
    const [a] = await db.select().from(schema.planningAbsences).where(eq(schema.planningAbsences.employeeId, paul));
    await expect(removeAbsence(A.ctx, a!.id)).rejects.toThrow(/clôturé/);
    // Le mois en cours relève du nouveau restaurant, qui n'a rien verrouillé.
    await setAbsence(A.ctx, { employeeId: paul, date: next, kind: "conge_paye" });
  });
});
