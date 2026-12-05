import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { createUser } from "@/lib/services/auth";
import { createEmployee, getEmployee, listEmployees, updateEmployee } from "@/lib/services/team";
import { createShift, deleteShift, getWeek, setWeekBudget, setWeekPublished, validateDay } from "@/lib/services/planning";
import { dayBoard } from "@/lib/services/clock";
import { emargementDay } from "@/lib/services/emargement";
import { exportCustomers } from "@/lib/services/customers";
import { exportCsv } from "@/lib/services/reports";
import { loadAccessContext } from "@/lib/services/access";
import { setMemberPermissions, setMemberTeams } from "@/lib/services/members";
import {
  AccessProfileError, applyAccessProfile, deleteAccessProfile, installPredefinedProfiles, listAccessProfiles, saveAccessProfile,
} from "@/lib/services/access-profiles";
import { PermissionDeniedError, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, cook: string, waiter: string, membershipId: string, managerUser: string;
const MON = "2026-11-23";

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Acces");
  B = await makeTenant("AccesVoisin");
  const co = await createCompany(A.ctx, { legalName: "Accès SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Accès Paris" })).id;
  const contract = { kind: "cdi", startDate: "2026-11-02", position: "Équipier", weeklyHours: "35", hourlyRateGross: "13" } as const;
  cook = (await createEmployee(A.ctx, { establishmentId: est, team: "Cuisine", firstName: "Lina", birthName: "Exemple", contract })).id;
  waiter = (await createEmployee(A.ctx, { establishmentId: est, team: "Salle", firstName: "Tom", birthName: "Fictif", contract })).id;
  await createShift(A.ctx, { establishmentId: est, employeeId: cook, date: MON, startTime: "07:00", endTime: "15:00" });
  await createShift(A.ctx, { establishmentId: est, employeeId: waiter, date: MON, startTime: "11:00", endTime: "15:00" });
  managerUser = await createUser({ email: "resp-salle@test.local", displayName: "Responsable salle", password: "MotDePasseTest-123" });
  const [m] = await db.insert(schema.memberships).values({ userId: managerUser, organizationId: A.org.id, role: "manager" }).returning();
  membershipId = m!.id;
});
afterAll(async () => { await pool.end(); });

const managerCtx = async () => (await loadAccessContext(managerUser, A.org.id))!;

describe("Accès par service (V2 §9)", () => {
  it("un responsable limité à la salle ne voit ni ne modifie la cuisine, même par appel direct", async () => {
    await setMemberTeams(A.ctx, membershipId, ["salle", " Salle ", ""]);
    const ctx = await managerCtx();
    expect(ctx.teams).toEqual(["Salle"]);
    const list = await listEmployees(ctx, [est]);
    expect(list.map((r) => r.employee.firstName)).toEqual(["Tom"]);
    expect(await getEmployee(ctx, cook)).toBeNull();
    expect(await getEmployee(ctx, waiter)).not.toBeNull();
    await expect(updateEmployee(ctx, cook, { establishmentId: est, team: "Cuisine", firstName: "Lina", birthName: "Exemple" })).rejects.toThrow(/introuvable/);
    await expect(updateEmployee(ctx, waiter, { establishmentId: est, team: "Cuisine", firstName: "Tom", birthName: "Fictif" })).rejects.toThrow(PermissionDeniedError);

    const w = await getWeek(ctx, est, MON);
    expect(w.rows.map((r) => r.employee.firstName)).toEqual(["Tom"]);
    expect(w.shiftCount).toBe(1);
    await expect(createShift(ctx, { establishmentId: est, employeeId: cook, date: MON, startTime: "16:00", endTime: "20:00" })).rejects.toThrow(PermissionDeniedError);
    await expect(createShift(ctx, { establishmentId: est, team: "Cuisine", date: MON, startTime: "16:00", endTime: "20:00" })).rejects.toThrow(PermissionDeniedError);
    const own = await createShift(ctx, { establishmentId: est, team: "Salle", date: MON, startTime: "18:00", endTime: "23:00" });
    const cookShift = (await getWeek(A.ctx, est, MON)).rows.find((r) => r.employee.id === cook)!.shifts[0]!;
    await expect(deleteShift(ctx, cookShift.id)).rejects.toThrow(PermissionDeniedError);
    await deleteShift(ctx, own.id);
    await expect(setWeekPublished(ctx, est, MON, true)).rejects.toThrow(/service par service/);
    await expect(setWeekPublished(ctx, est, MON, true, { team: "Cuisine" })).rejects.toThrow(PermissionDeniedError);
    await expect(setWeekBudget(ctx, est, MON, { hoursBudget: "100" })).rejects.toThrow(/tous les services/);
    // Valider la journée : seulement les shifts de la salle.
    expect(await validateDay(ctx, est, MON)).toBe(1);
    const after = await getWeek(A.ctx, est, MON);
    expect(after.rows.find((r) => r.employee.id === cook)!.validated).toBe(0);

    // Pointeuse et émargement : la salle seulement.
    expect((await dayBoard(ctx, est, MON, new Date("2026-11-23T20:00:00+01:00"))).rows.every((r) => r.employee.team === "Salle")).toBe(true);
    expect((await emargementDay(ctx, est, MON, new Date("2026-11-23T20:00:00+01:00"))).rows.map((r) => r.employee.name)).toEqual(["Tom FICTIF"]);

    // Le propriétaire voit tout ; « tous les services » rétablit l'accès complet.
    expect((await listEmployees(A.ctx, [est])).length).toBe(2);
    await setMemberTeams(A.ctx, membershipId, []);
    expect((await managerCtx()).teams).toBeNull();
    expect((await listEmployees(await managerCtx(), [est])).length).toBe(2);
  });
});

describe("Exports séparés de la consultation", () => {
  it("retirer l'export coupe le fichier, même par appel direct, sans retirer la consultation", async () => {
    // Droits du rôle Responsable sans l'export des rapports ni celui des clients.
    const { ROLE_PERMISSIONS } = await import("@/lib/auth/permissions");
    await setMemberPermissions(A.ctx, membershipId, ROLE_PERMISSIONS.manager.filter((p) => p !== "reports.export" && p !== "customers.export"));
    const ctx = await managerCtx();
    expect(hasPermission(ctx, "dashboard.view")).toBe(true);
    expect(hasPermission(ctx, "customers.manage")).toBe(true);
    await expect(exportCsv(ctx, "ventes", "all", { from: "2026-11-01", to: "2026-11-30" } as never)).rejects.toThrow(PermissionDeniedError);
    await expect(exportCustomers(ctx, "2026-11-30")).rejects.toThrow(PermissionDeniedError);
    const owner: AccessContext = A.ctx;
    await expect(exportCustomers(owner, "2026-11-30")).resolves.toBeDefined();
  });
});

describe("Profils d'accès modifiables", () => {
  it("le propriétaire installe, modifie, applique et supprime des profils ; personne d'autre", async () => {
    await expect(listAccessProfiles(await managerCtx())).rejects.toThrow();
    const { created } = await installPredefinedProfiles(A.ctx);
    expect(created).toBeGreaterThan(10);
    expect((await installPredefinedProfiles(A.ctx)).created).toBe(0);
    expect(await listAccessProfiles(B.ctx)).toHaveLength(0);

    const p = await saveAccessProfile(A.ctx, null, { name: "Responsable de salle", role: "manager", permissions: ["team.view", "team.manage", "clock.view", "clock.manage", "reservations.view", "inconnu"], teams: ["Salle"] });
    expect(p.permissions).toEqual(["clock.manage", "clock.view", "reservations.view", "team.manage", "team.view"]);
    await expect(saveAccessProfile(A.ctx, null, { name: "Responsable de salle", role: "manager" })).rejects.toThrow(AccessProfileError);
    await expect(saveAccessProfile(A.ctx, null, { name: "Patron", role: "owner" })).rejects.toThrow();

    await applyAccessProfile(A.ctx, membershipId, p.id);
    const ctx = await managerCtx();
    expect(ctx.teams).toEqual(["Salle"]);
    expect(hasPermission(ctx, "reservations.view")).toBe(true);
    expect(hasPermission(ctx, "finance.view")).toBe(false);
    const [row] = await db.select().from(schema.memberships).where(eq(schema.memberships.id, membershipId));
    expect(row!.accessProfile).toBe("Responsable de salle");
    // Un profil d'un autre rôle ne s'applique pas.
    const chefProfile = (await listAccessProfiles(A.ctx)).find((x) => x.role === "chef")!;
    await expect(applyAccessProfile(A.ctx, membershipId, chefProfile.id)).rejects.toThrow(/rôle/);
    // Autre organisation : introuvable.
    await expect(deleteAccessProfile(B.ctx, p.id)).rejects.toThrow(AccessProfileError);
    await deleteAccessProfile(A.ctx, p.id);
    expect((await listAccessProfiles(A.ctx)).some((x) => x.id === p.id)).toBe(false);
  });
});
