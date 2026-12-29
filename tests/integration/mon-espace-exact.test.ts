import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { myMonthHours } from "@/lib/services/team/my-counters";
import { loadAccessContext } from "@/lib/services/core/access";
import type { AccessContext } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement. Audit RH du 21/12 (lot 3, RH-06) : heures pointées d'une semaine pas encore publiée.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
let emp: string;
// Novembre 2026 : semaine du 2 publiée, semaine du 9 pas publiée (pointée le 10, brouillon le 11).
const PUBLISHED = "2026-11-02";

async function ctxOf(employeeId: string): Promise<AccessContext> {
  const [e] = await db
    .select({ userId: schema.employees.userId })
    .from(schema.employees)
    .where(eq(schema.employees.id, employeeId));
  return (await loadAccessContext(e!.userId!, A.org.id))!;
}
const punch = (kind: "in" | "out", iso: string, day: string, status = "ok") =>
  db.insert(schema.clockEvents).values({
    organizationId: A.org.id,
    establishmentId: est,
    employeeId: emp,
    kind,
    at: new Date(iso),
    day,
    source: "borne",
    status,
    createdBy: A.ctx.userId,
  });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("MonEspaceExact");
  const co = await createCompany(A.ctx, { legalName: "Exact SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Exact Paris" })).id;
  emp = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Inès",
      birthName: "Exemple",
      email: "ines.exact@test.local",
      contract: { kind: "cdi", startDate: "2026-01-01", position: "Serveur", weeklyHours: "35", hourlyRateGross: "12" },
    })
  ).id;
  await grantEmployeeAccess(A.ctx, emp, undefined, ["planning"], "soleil75-paris");
  const shift = (date: string, startTime: string, endTime: string) =>
    createShift(A.ctx, { establishmentId: est, employeeId: emp, date, startTime, endTime, team: "Salle" });
  await shift("2026-11-03", "10:00", "15:00"); // semaine publiée : 5 h prévues
  await shift("2026-11-10", "10:00", "15:00"); // semaine brouillon, pointée 10:00-14:00 (4 h)
  await shift("2026-11-11", "18:00", "23:00"); // semaine brouillon, ni pointée ni validée : jamais comptée
  await setWeekPublished(A.ctx, est, PUBLISHED, true);
  await punch("in", "2026-11-10T09:00:00Z", "2026-11-10");
  await punch("out", "2026-11-10T13:00:00Z", "2026-11-10");
  // Un pointage « à valider » ne compte pas.
  await punch("in", "2026-11-12T09:00:00Z", "2026-11-12", "a_valider");
  await punch("out", "2026-11-12T13:00:00Z", "2026-11-12", "a_valider");
});
afterAll(async () => {
  await pool.end();
});

describe("Mon espace exact (audit RH du 21/12, lot 3)", () => {
  it("les heures pointées d'une semaine pas encore publiée sont comptées, le brouillon non", async () => {
    const m = (await myMonthHours(await ctxOf(emp), "2026-11"))!;
    expect(m.clocked).toBe(240);
    expect(m.planned).toBe(300);
    expect(m.total).toBe(540);
    expect(m.workedDays).toBe(2);
    const w9 = m.weeks.find((w) => w.monday === "2026-11-09")!;
    expect(w9).toMatchObject({ published: false, minutes: 240 });
    expect(m.weeks.find((w) => w.monday === "2026-11-02")).toMatchObject({ published: true, minutes: 300 });
    expect(m.unpublished).toBeGreaterThan(0);
  });
});
