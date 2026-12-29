import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, desc, eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { runPlanningNotices } from "@/lib/services/team/planning-notices";
import { myPlanningWeek } from "@/lib/services/team/employee-mon-planning";
import { isNewcomer } from "@/lib/services/team/my-employee";
import { myMonthHours } from "@/lib/services/team/my-counters";
import { loadAccessContext } from "@/lib/services/core/access";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement. Appli Planning, tours 183 et 184 : les premiers jours d'un nouveau salarié.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
// Mercredi 24/06/2026, 10:00 à Paris.
const NOW = new Date("2026-06-24T08:00:00Z");
const MON = "2026-06-22";
const at = (min: number) => new Date(NOW.getTime() + min * 60_000);

async function embauche(firstName: string, startDate: string) {
  const { id } = await createEmployee(A.ctx, {
    establishmentId: est,
    team: "Salle",
    firstName,
    birthName: "Exemple",
    email: `${firstName.toLowerCase()}.p@test.local`,
    contract: { kind: "cdi" as const, startDate, position: "Serveur", weeklyHours: "35", hourlyRateGross: "13" },
  });
  await grantEmployeeAccess(A.ctx, id, undefined, ["planning"], "soleil75-paris");
  const [e] = await db.select({ u: schema.employees.userId }).from(schema.employees).where(eq(schema.employees.id, id));
  return { id, userId: e!.u!, ctx: (await loadAccessContext(e!.u!, A.org.id))! };
}
const alertes = (userId: string) =>
  db
    .select()
    .from(schema.notifications)
    .where(and(eq(schema.notifications.userId, userId), eq(schema.notifications.kind, "planning")))
    .orderBy(desc(schema.notifications.createdAt));

beforeAll(async () => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  await resetTestDatabase();
  A = await makeTenant("Premier");
  const co = await createCompany(A.ctx, { legalName: "Premier SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Premier Paris" })).id;
});
afterAll(async () => {
  vi.useRealTimers();
  await pool.end();
});

describe("premiers jours d'un nouveau salarié", () => {
  it("ajouté à une semaine déjà publiée : « Planning publié » avec son premier service, puis « modifié » au changement suivant", async () => {
    const lea = await embauche("Lea", "2026-01-05");
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: lea.id,
      date: MON,
      startTime: "10:00",
      endTime: "15:00",
      team: "Salle",
    });
    await setWeekPublished(A.ctx, est, MON, true);
    const ines = await embauche("Ines", "2026-06-24");
    const jour = { establishmentId: est, employeeId: ines.id, team: "Salle" };
    await createShift(A.ctx, { ...jour, date: "2026-06-25", startTime: "11:00", endTime: "15:00" });
    expect(await runPlanningNotices(at(11))).toMatchObject({ notified: 1 });
    const [first] = await alertes(ines.userId);
    expect(first!.title).toContain("Planning publié");
    expect(first!.body).toContain("Premier service");
    expect((await myPlanningWeek(ines.ctx, MON)).myChange).toBeNull();
    await createShift(A.ctx, { ...jour, date: "2026-06-26", startTime: "11:00", endTime: "15:00" });
    expect(await runPlanningNotices(at(30))).toMatchObject({ notified: 1 });
    expect((await alertes(ines.userId))[0]!.title).toContain("Planning modifié");
  });

  it("Mes heures : les semaines d'avant l'embauche ne sont ni listées ni « pas encore publiées »", async () => {
    const tom = await embauche("Tom", "2026-06-24");
    const m = (await myMonthHours(tom.ctx, "2026-06"))!;
    expect(m.weeks.map((w) => w.monday)).toEqual([MON, "2026-06-29"]);
    expect(m.unpublished).toBe(1);
    const avant = (await myMonthHours(tom.ctx, "2026-05"))!;
    expect(avant.weeks).toEqual([]);
    expect(avant.unpublished).toBe(0);
    expect(avant.pay.minutes).toBe(0);
  });

  it("rappel de fiche à compléter : avant l'arrivée et le premier mois seulement", () => {
    expect(isNewcomer([{ startDate: "2026-07-01" }], "2026-06-24")).toBe(true);
    expect(isNewcomer([{ startDate: "2026-06-01" }], "2026-06-24")).toBe(true);
    expect(isNewcomer([{ startDate: "2026-05-25" }], "2026-06-24")).toBe(false);
    expect(isNewcomer([{ startDate: "2024-01-01" }, { startDate: "2026-06-20" }], "2026-06-24")).toBe(false);
    expect(isNewcomer([], "2026-06-24")).toBe(false);
  });
});
