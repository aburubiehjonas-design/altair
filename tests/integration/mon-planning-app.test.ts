import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { createEmployee } from "@/lib/services/team";
import { createShift, setWeekPublished } from "@/lib/services/planning";
import { employeeAccess, grantEmployeeAccess, myPlanningWeek, setEmployeePassword } from "@/lib/services/employee-space";
import { login } from "@/lib/services/auth";
import { loadAccessContext } from "@/lib/services/access";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { isPlanningOnly } from "@/lib/team/access-parts";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const ids: Record<string, string> = {};
const contract = { kind: "cdi" as const, startDate: "2026-01-01", position: "Serveur", weeklyHours: "35", hourlyRateGross: "12" };
const MON = "2026-12-07";
const meta = { ip: "203.0.113.9", userAgent: "test" };

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("MonPlanning");
  B = await makeTenant("AutreResto");
  const co = await createCompany(A.ctx, { legalName: "Planning SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Planning Paris" })).id;
  for (const [k, first, email] of [["eva", "Eva", "eva@test.local"], ["leo", "Léo", "leo@test.local"], ["mia", "Mia", "mia@test.local"]] as const) {
    ids[k] = (await createEmployee(A.ctx, { establishmentId: est, team: "Salle", firstName: first, birthName: "Exemple", email, contract })).id;
  }
});
afterAll(async () => { await pool.end(); });

async function ctxOf(employeeId: string): Promise<AccessContext> {
  const [e] = await db.select({ userId: schema.employees.userId }).from(schema.employees).where(eq(schema.employees.id, employeeId));
  return (await loadAccessContext(e!.userId!, A.org.id))!;
}

describe("Application salarié « Mon planning » : accès créé par le responsable", () => {
  it("e-mail + mot de passe choisis par le responsable : connexion immédiate, sans lien d'invitation, planning seul", async () => {
    await expect(grantEmployeeAccess(A.ctx, ids.eva!, undefined, ["planning"], "12345")).rejects.toThrow(/6 caractères/);
    const r = await grantEmployeeAccess(A.ctx, ids.eva!, undefined, ["planning"], "soleil");
    expect(r).toMatchObject({ token: null, reason: "password", passwordSet: true });
    expect((await login("eva@test.local", "soleil", meta)).ok).toBe(true);
    const c = await ctxOf(ids.eva!);
    expect(isPlanningOnly(c)).toBe(true);
    for (const p of ["haccp.view", "tasks.do", "cash.count", "feedback.use", "team.view"] as const) expect(hasPermission(c, p)).toBe(false);
    const acc = await employeeAccess(A.ctx, ids.eva!);
    expect(acc.linked && acc.parts).toEqual(["planning"]);
    const invites = await db.select().from(schema.accountInvites).where(eq(schema.accountInvites.organizationId, A.org.id));
    expect(invites.filter((i) => !i.usedAt)).toHaveLength(0);
  });

  it("le salarié ne voit que ses propres shifts, une fois la semaine publiée", async () => {
    await grantEmployeeAccess(A.ctx, ids.leo!, undefined, ["planning"], "leo123");
    await createShift(A.ctx, { establishmentId: est, employeeId: ids.eva!, date: MON, startTime: "10:00", endTime: "15:00", team: "Salle" });
    await createShift(A.ctx, { establishmentId: est, employeeId: ids.leo!, date: MON, startTime: "18:00", endTime: "23:00", team: "Salle" });
    const eva = await ctxOf(ids.eva!);
    expect((await myPlanningWeek(eva, MON)).published).toBe(false);
    await setWeekPublished(A.ctx, est, MON, true);
    const w = await myPlanningWeek(eva, MON);
    expect(w.published).toBe(true);
    expect(w.shifts.map((s) => `${s.startTime}-${s.endTime}`)).toEqual(["10:00-15:00"]);
    expect(JSON.stringify(w)).not.toContain("Léo");
    expect(w.minutes).toBe(300);
  });

  it("mot de passe oublié : le responsable en choisit un nouveau, les sessions du salarié sont fermées", async () => {
    const before = await login("eva@test.local", "soleil", meta);
    expect(before.ok).toBe(true);
    await setEmployeePassword(A.ctx, ids.eva!, "nouveau1");
    expect((await login("eva@test.local", "soleil", meta)).ok).toBe(false);
    expect((await login("eva@test.local", "nouveau1", meta)).ok).toBe(true);
    const audit = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "employee.password_set")));
    expect(audit).toHaveLength(1);
  });

  it("jamais le mot de passe d'un compte d'une autre organisation, ni d'un responsable", async () => {
    // Mia a déjà un compte, créé par une autre organisation et utilisé.
    const [u] = await db.insert(schema.users).values({ email: "mia@test.local", displayName: "Mia", passwordHash: "x", createdByOrganizationId: B.org.id, lastLoginAt: new Date() }).returning();
    await db.insert(schema.memberships).values({ userId: u!.id, organizationId: B.org.id, role: "manager" });
    await expect(grantEmployeeAccess(A.ctx, ids.mia!, undefined, ["planning"], "pirate1")).rejects.toThrow();
    const [after] = await db.select({ h: schema.users.passwordHash }).from(schema.users).where(eq(schema.users.id, u!.id));
    expect(after!.h).toBe("x");
    // Un responsable sans le droit de gérer l'équipe ne change aucun mot de passe.
    await expect(setEmployeePassword({ ...A.ctx, role: "staff" }, ids.eva!, "autre12")).rejects.toThrow();
  });
});
