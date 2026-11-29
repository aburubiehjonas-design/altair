import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { loadAccessContext } from "@/lib/services/access";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { createEmployee } from "@/lib/services/team";
import { acceptInvite, employeeAccess, grantEmployeeAccess, inviteInfo } from "@/lib/services/employee-space";
import { inviteMember, listMembers } from "@/lib/services/members";
import { requestPasswordReset } from "@/lib/services/password-reset";
import { getOperatingResult, getSalesMetrics } from "@/lib/services/reporting";
import { doubleCountFlags } from "@/lib/services/expenses";
import { deletePayrollParameterVersion, getPayrollParameters, payrollCostInputs, payrollOverlapFlags, savePayrollParameters } from "@/lib/services/payroll-cost";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement. A : organisation malveillante ; B : vrai restaurant.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let estA: string, estB: string;
const META = { ip: "203.0.113.77", userAgent: "vitest" };
const PW = "UnTresBonMotDePasse-42";

const userByEmail = async (email: string) => (await db.select().from(schema.users).where(eq(schema.users.email, email)))[0]!;
const membershipIn = async (userId: string, organizationId: string) =>
  (await db.select().from(schema.memberships).where(and(eq(schema.memberships.userId, userId), eq(schema.memberships.organizationId, organizationId))))[0] ?? null;
const employee = (ctx: typeof A.ctx, establishmentId: string, firstName: string, email: string) =>
  createEmployee(ctx, { establishmentId, team: "Cuisine", firstName, birthName: "Exemple", email }).then((r) => r.id);
const connectMail = (organizationId: string) => db.insert(schema.integrationConnections).values({ organizationId, provider: "gmail", status: "connected", secretEnc: seal("abcdabcdabcdabcd"),
  publicConfig: { address: `boite-${organizationId.slice(0, 6)}@example.com`, senderName: "Boîte", appUrl: "https://altair.example" } });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Pirate");
  B = await makeTenant("Restaurant");
  estA = (await createEstablishment(A.ctx, { companyId: (await createCompany(A.ctx, { legalName: "Pirate SAS" })).id, name: "Pirate" })).id;
  estB = (await createEstablishment(B.ctx, { companyId: (await createCompany(B.ctx, { legalName: "Restaurant SAS" })).id, name: "Restaurant" })).id;
});
afterAll(async () => { await pool.end(); });

describe("isolement des comptes entre organisations", () => {
  it("accès salarié : un compte créé (et pris en main) par A n'est jamais rattaché à B", async () => {
    // A crée la fiche avec l'adresse du chef de B, ouvre l'accès et choisit lui-même le mot de passe.
    const g = await grantEmployeeAccess(A.ctx, await employee(A.ctx, estA, "Faux", "chef@restaurant-b.test"));
    await acceptInvite(g.token!, PW, META);
    // B ouvre ensuite l'accès de son vrai chef avec la même adresse : refus, aucun accès à B pour ce compte.
    const chefB = await employee(B.ctx, estB, "Chef", "chef@restaurant-b.test");
    await expect(grantEmployeeAccess(B.ctx, chefB)).rejects.toThrow(/autre organisation/);
    const u = await userByEmail("chef@restaurant-b.test");
    expect(await membershipIn(u.id, B.org.id)).toBeNull();
    expect(await loadAccessContext(u.id, B.org.id)).toBeNull();
    expect((await db.select().from(schema.employees).where(eq(schema.employees.id, chefB)))[0]!.userId).toBeNull();
  });

  it("membres : un compte créé par A via son lien d'invitation n'entre pas dans B", async () => {
    const r = await inviteMember(A.ctx, { name: "Gérant", email: "gerant@restaurant-b.test", role: "viewer", allEstablishments: true });
    await acceptInvite(r.token!, PW, META);
    await expect(inviteMember(B.ctx, { name: "Gérant", email: "gerant@restaurant-b.test", role: "admin", allEstablishments: true })).rejects.toThrow(/autre organisation/);
    const u = await userByEmail("gerant@restaurant-b.test");
    expect(await membershipIn(u.id, B.org.id)).toBeNull();
    expect(await loadAccessContext(u.id, B.org.id)).toBeNull();
  });

  it("A ne rattache pas le compte du propriétaire de B (ni comme membre, ni comme salarié)", async () => {
    const owner = await db.select().from(schema.users).where(eq(schema.users.id, B.userId)).then((r) => r[0]!);
    await db.update(schema.users).set({ lastLoginAt: new Date(), totpEnabledAt: new Date() }).where(eq(schema.users.id, owner.id));
    await expect(inviteMember(A.ctx, { name: "Victime", email: owner.email, role: "viewer", allEstablishments: true })).rejects.toThrow(/autre organisation/);
    const fake = await employee(A.ctx, estA, "Victime", owner.email);
    await expect(grantEmployeeAccess(A.ctx, fake)).rejects.toThrow(/autre organisation/);
    expect(await membershipIn(owner.id, A.org.id)).toBeNull();
    // Rien n'est révélé à A : la fiche n'est reliée à aucun compte.
    expect(await employeeAccess(A.ctx, fake)).toMatchObject({ linked: false });
  });

  it("l'invitation en attente de B reste valable après une tentative de A", async () => {
    const r = await inviteMember(B.ctx, { name: "Nouveau", email: "nouveau@restaurant-b.test", role: "manager", allEstablishments: true });
    await expect(inviteMember(A.ctx, { name: "Nouveau", email: "nouveau@restaurant-b.test", role: "viewer", allEstablishments: true })).rejects.toThrow(/autre organisation/);
    const fake = await employee(A.ctx, estA, "Nouveau", "nouveau@restaurant-b.test");
    await expect(grantEmployeeAccess(A.ctx, fake)).rejects.toThrow(/autre organisation/);
    expect(await inviteInfo(r.token!)).toMatchObject({ email: "nouveau@restaurant-b.test" });
    expect((await acceptInvite(r.token!, PW, META)).ok).toBe(true);
  });

  it("mot de passe oublié : jamais envoyé par la boîte d'une autre organisation que la sienne", async () => {
    await connectMail(A.org.id);
    // Compte partagé d'avant la règle (donnée existante) : membre de B (sans boîte) et ajouté dans A (boîte connectée).
    const victim = await userByEmail("nouveau@restaurant-b.test");
    await db.insert(schema.memberships).values({ userId: victim.id, organizationId: A.org.id, role: "viewer" });
    expect(await requestPasswordReset(victim.email, META)).toEqual({ ok: true, sent: false });
    // Propriétaire de B ajouté dans A : sa boîte serait celle de B (non configurée), jamais celle de A.
    const owner = (await db.select().from(schema.users).where(eq(schema.users.id, B.userId)))[0]!;
    await db.insert(schema.memberships).values({ userId: owner.id, organizationId: A.org.id, role: "viewer" });
    expect(await requestPasswordReset(owner.email, META)).toEqual({ ok: true, sent: false });
    const outboxA = await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.organizationId, A.org.id));
    expect(outboxA.filter((m) => m.toEmail === victim.email || m.toEmail === owner.email)).toHaveLength(0);
    const resets = await db.select().from(schema.accountInvites).where(and(eq(schema.accountInvites.organizationId, A.org.id), eq(schema.accountInvites.purpose, "reset")));
    expect(resets).toHaveLength(0);
    // Une fois la boîte de B connectée, le lien du propriétaire part par celle de B.
    await connectMail(B.org.id);
    expect(await requestPasswordReset(owner.email, META)).toMatchObject({ sent: true, organizationId: B.org.id });
  });

  it("A ne voit ni la dernière connexion ni la double authentification d'un compte partagé créé par B", async () => {
    const owner = (await db.select().from(schema.users).where(eq(schema.users.id, B.userId)))[0]!;
    const seenByA = (await listMembers(A.ctx)).find((m) => m.userId === owner.id)!;
    expect(seenByA).toMatchObject({ hidden: true, lastLoginAt: null, mfa: false, mfaAt: null, disabledAt: null, shared: true });
    // B, qui a créé le compte, les voit toujours.
    const seenByB = (await listMembers(B.ctx)).find((m) => m.userId === owner.id)!;
    expect(seenByB.lastLoginAt).not.toBeNull();
    expect(seenByB.mfa).toBe(true);
    // Fiche salarié de A reliée à ce compte (donnée existante) : rien sur sa connexion.
    const fake = await employee(A.ctx, estA, "Patron", `relie-${owner.email}`);
    await db.update(schema.employees).set({ userId: owner.id }).where(eq(schema.employees.id, fake));
    expect(await employeeAccess(A.ctx, fake)).toMatchObject({ linked: true, shared: true, lastLoginAt: null });
  });
});

describe("isolement des indicateurs financiers (v0.81)", () => {
  it("A ne lit ni le résultat estimé, ni les indicateurs de ventes, ni les doubles comptages de B", async () => {
    const nov = { from: "2026-11-01", to: "2026-11-30" };
    await expect(getOperatingResult(A.ctx, [estB], nov)).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(getSalesMetrics(A.ctx, [estB], nov)).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(doubleCountFlags(A.ctx, [estA, estB], nov)).rejects.toBeInstanceOf(PermissionDeniedError);
    expect((await getOperatingResult(A.ctx, [estA], nov)).revenueHt.value).toBeNull();
  });
});

describe("isolement de la masse salariale estimée (v0.82)", () => {
  it("A ne lit ni ne modifie les paramètres de masse salariale de B, ni ses recoupements de charges de personnel", async () => {
    const nov = { from: "2026-11-01", to: "2026-11-30" };
    await savePayrollParameters(B.ctx, { establishmentId: estB, effectiveFrom: "2026-01-01", employerChargePct: "40", sourceNote: "Taux fictif de B" });
    await expect(getPayrollParameters(A.ctx, estB)).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(savePayrollParameters(A.ctx, { establishmentId: estB, effectiveFrom: "2026-01-01", employerChargePct: "0" })).rejects.toBeInstanceOf(PermissionDeniedError);
    const [v] = await getPayrollParameters(B.ctx, estB);
    await expect(deletePayrollParameterVersion(A.ctx, { id: v!.id, reason: "attaque" })).rejects.toThrow(/introuvable/);
    await expect(payrollOverlapFlags(A.ctx, [estB], nov)).rejects.toBeInstanceOf(PermissionDeniedError);
    // Les entrées internes filtrent l'organisation : même appelées avec l'id de B, elles ne renvoient rien à A.
    expect(await payrollCostInputs(A.ctx, [estB], nov)).toMatchObject({ days: [], versions: [] });
    expect((await getPayrollParameters(B.ctx, estB))[0]!.employerChargePct).toBe("40.00");
  });
});
