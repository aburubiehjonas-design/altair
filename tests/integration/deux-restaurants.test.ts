/** Appli Planning, tours 192 et 193 : un salarié dans deux restaurants, puis muté en cours de semaine. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { and, desc, eq, like } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { loadAccessContext } from "@/lib/services/core/access";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { myPlanningWeek } from "@/lib/services/team/employee-mon-planning";
import { transferEmployee } from "@/lib/services/team/employee-transfer";
import { createShift, updateShift } from "@/lib/services/team/planning";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { runPlanningNotices } from "@/lib/services/team/planning-notices";
import { saveDayNote, setWeekPublished } from "@/lib/services/team/planning-publication";
import { sendForSignature } from "@/lib/services/team/planning-signatures";
import { myPendingSignatures } from "@/lib/services/team/planning-signatures-salarie";
import { createEmployee } from "@/lib/services/team/team";
import { addDays, mondayOf } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let home: string, host: string;
const THIS = mondayOf(todayParis());
const MON = addDays(THIS, 14),
  day = (n: number) => addDays(MON, n);
/** Le planificateur passe onze minutes après la dernière modification. */
const later = () => new Date(Date.now() + 11 * 60_000);

const hire = async (firstName: string, establishmentId: string) => {
  const e = await createEmployee(A.ctx, {
    establishmentId,
    team: "Salle",
    firstName,
    birthName: "Fictif",
    email: `${firstName.toLowerCase()}@test.local`,
    contract: {
      kind: "cdi",
      startDate: "2026-01-01",
      position: "Serveur",
      weeklyHours: "35",
      hourlyRateGross: "13",
    },
  });
  await grantEmployeeAccess(A.ctx, e.id, undefined, ["planning"], "soleil75-paris");
  const [row] = await db.select().from(schema.employees).where(eq(schema.employees.id, e.id));
  return { id: e.id, userId: row!.userId!, ctx: () => loadAccessContext(row!.userId!, A.org.id).then((c) => c!) };
};
const shift = (employeeId: string, establishmentId: string, date: string, startTime = "10:00", endTime = "15:00") =>
  createShift(A.ctx, { establishmentId, employeeId, team: "Salle", date, startTime, endTime, breakMinutes: 0 });
const alerts = (userId: string) =>
  db
    .select({ title: schema.notifications.title, body: schema.notifications.body })
    .from(schema.notifications)
    .where(and(eq(schema.notifications.userId, userId), like(schema.notifications.title, "Planning%")))
    .orderBy(desc(schema.notifications.createdAt));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Deux restaurants");
  const co = await createCompany(A.ctx, { legalName: "Deux restaurants SAS" });
  home = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Port" })).id;
  host = (await createEstablishment(A.ctx, { companyId: co.id, name: "La Gare" })).id;
  const [group] = await db.insert(schema.establishmentGroups).values({ name: "Groupe" }).returning();
  await db
    .insert(schema.establishmentGroupEstablishments)
    .values([home, host].map((establishmentId) => ({ groupId: group!.id, establishmentId })));
});
afterAll(async () => {
  await pool.end();
});

it("prêté : un horaire changé dans l'autre restaurant se voit dans Mon planning, avec la note du bon restaurant", async () => {
  const nina = await hire("Nina", home);
  await shift(nina.id, home, day(0));
  const away = await shift(nina.id, host, day(2));
  await saveDayNote(A.ctx, home, day(0), "Livraison à 9 h");
  await saveDayNote(A.ctx, home, day(2), "Groupe de 40 au Port");
  await saveDayNote(A.ctx, host, day(2), "Entrée par la cour");
  await setWeekPublished(A.ctx, home, MON, true);
  await setWeekPublished(A.ctx, host, MON, true);
  let w = await myPlanningWeek(await nina.ctx(), MON);
  expect(w.myChange).toBeNull();
  expect(w.notes).toEqual({ [day(0)]: "Livraison à 9 h", [day(2)]: "Entrée par la cour" });

  await updateShift(A.ctx, away.id, {
    establishmentId: host,
    employeeId: nina.id,
    team: "Salle",
    date: day(2),
    startTime: "17:00",
    endTime: "22:00",
    breakMinutes: 0,
  });
  // Avant l'alerte comme après.
  w = await myPlanningWeek(await nina.ctx(), MON);
  expect(w.myChange?.days).toEqual([day(2)]);
  await runPlanningNotices(later());
  w = await myPlanningWeek(await nina.ctx(), MON);
  expect(w.myChange?.days).toEqual([day(2)]);
  expect((await alerts(nina.userId))[0]!.title).toMatch(/modifié à La Gare/);
});

it("planning à signer : le service fait ailleurs porte le nom du restaurant", async () => {
  const lou = await hire("Lou", home);
  const last = addDays(THIS, -7);
  await shift(lou.id, home, last);
  await shift(lou.id, host, addDays(last, 1), "18:00", "22:00");
  await sendForSignature(A.ctx, home, "semaine", last, [lou.id]);
  const [p] = await myPendingSignatures(await lou.ctx());
  expect(p!.days.slice(0, 3).map((d) => d.text)).toEqual(["10:00 – 15:00", "18:00 – 22:00 à La Gare", "Repos"]);
  expect(p!.total).toBe("9h");
});

it("muté en cours de semaine : l'ancien restaurant ne lui annonce pas la perte de ses congés et repos", async () => {
  const paul = await hire("Paul", home);
  const mate = await hire("Mia", home);
  const at = (n: number) => addDays(THIS, n);
  await setAbsence(A.ctx, { employeeId: paul.id, date: at(0), kind: "repos_hebdo" });
  await setAbsence(A.ctx, { employeeId: paul.id, date: at(6), kind: "conge_paye" });
  await shift(paul.id, home, at(1));
  const hers = await shift(mate.id, home, at(6));
  await setWeekPublished(A.ctx, home, THIS, true);
  await transferEmployee(A.ctx, paul.id, { targetEstablishmentId: host, date: todayParis() });
  const before = await alerts(paul.userId);
  // Un collègue change d'horaire dans l'ancien restaurant.
  await updateShift(A.ctx, hers.id, {
    establishmentId: home,
    employeeId: mate.id,
    team: "Salle",
    date: at(6),
    startTime: "18:00",
    endTime: "22:00",
    breakMinutes: 0,
  });
  await runPlanningNotices(later());
  expect(await alerts(paul.userId)).toEqual(before);
  expect((await alerts(mate.userId))[0]!.title).toMatch(/modifié/);
  // Republié entièrement : rien n'a changé pour lui non plus.
  await setWeekPublished(A.ctx, home, THIS, true);
  expect(await alerts(paul.userId)).toEqual(before);
});
