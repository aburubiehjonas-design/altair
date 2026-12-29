/** Appli Planning, tour 212 : le salarié embauché aujourd'hui, planning pas publié ou publié avant son arrivée. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { eq } from "drizzle-orm";
import { PremiereSemaineVide, SansPlanning } from "@/app/mon-planning/sans-planning";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { loadAccessContext } from "@/lib/services/core/access";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { myPlanningWeek } from "@/lib/services/team/employee-mon-planning";
import { contractDates } from "@/lib/services/team/my-employee";
import { createShift } from "@/lib/services/team/planning";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { createEmployee } from "@/lib/services/team/team";
import { addDays, mondayOf } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, id: string, ctx: AccessContext;
const today = todayParis(),
  MON = mondayOf(today);
const sans = async (monday: string, atWork = true) =>
  renderToStaticMarkup(await SansPlanning({ ctx, monday, today, atWork }));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Premier service");
  const co = await createCompany(A.ctx, { legalName: "Premier service SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Port" })).id;
  await setWeekPublished(A.ctx, est, MON, true);
  id = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Nina",
      birthName: "Fictive",
      email: "nina@test.local",
      contract: { kind: "cdi", startDate: today, position: "Serveuse", weeklyHours: "35", hourlyRateGross: "13" },
    })
  ).id;
  await grantEmployeeAccess(A.ctx, id, undefined, ["planning"], "soleil75-paris");
  const [e] = await db.select().from(schema.employees).where(eq(schema.employees.id, id));
  ctx = (await loadAccessContext(e!.userId!, A.org.id))!;
});
afterAll(async () => {
  await pool.end();
});

it("publié avant son arrivée : l'écran dit de demander ses horaires, jusqu'à son premier shift", async () => {
  const contracts = await contractDates(A.org.id, id);
  const show = async (since = contracts) =>
    renderToStaticMarkup(<PremiereSemaineVide w={await myPlanningWeek(ctx, MON)} contracts={since} today={today} />);
  expect(await show()).toContain("Aucun shift pour vous cette semaine");
  // Un ancien salarié en repos toute la semaine n'a pas besoin de ce message.
  expect(await show(contracts.map((c) => ({ ...c, startDate: "2025-01-01" })))).toBe("");
  await createShift(A.ctx, {
    establishmentId: est,
    employeeId: id,
    team: "Salle",
    date: today,
    startTime: "18:00",
    endTime: "23:00",
    breakMinutes: 0,
  });
  expect(await show()).toBe("");
});

it("pas encore publié : quoi faire aujourd'hui, et le chemin pour pointer si le téléphone le permet", async () => {
  expect(await sans(MON)).toMatch(/Demandez vos horaires à votre responsable\./);
  expect(await sans(MON)).not.toContain("/mon-planning/pointer");
  await db
    .insert(schema.clockQrSettings)
    .values({ establishmentId: est, organizationId: A.org.id, secret: "fictif", phoneEnabled: true });
  expect(await sans(MON)).toMatch(/vos heures comptent même sans planning.*\/mon-planning\/pointer/);
  expect(await sans(addDays(MON, 7))).not.toContain("Vous travaillez aujourd");
  expect(await sans(MON, false)).not.toContain("Vous travaillez aujourd");
  expect(await sans(addDays(MON, -7))).toContain("cette semaine passée");
});
