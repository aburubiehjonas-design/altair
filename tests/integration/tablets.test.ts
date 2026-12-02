import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { createEmployee } from "@/lib/services/team";
import { createUser } from "@/lib/services/auth";
import { clockEventPhoto, dayBoard, kioskRoster, punch, punchPhoto, setPin } from "@/lib/services/clock";
import {
  TabletError, createTablet, endOperator, listTablets, loadTabletSession, normalizePairingCode, pairTablet, PAIRING_MAX_FAILURES, renewPairingCode, revokeTablet, setTabletPhoto,
  startOperator, tabletAllowedPath, tabletPeople,
} from "@/lib/services/tablets";
import { PermissionDeniedError, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, other: string, lea: string, tom: string, leaUser: string;
const T0 = new Date("2026-11-24T09:00:00+01:00");
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });
// JPEG minimal (signature FF D8 FF) : suffit au contrôle de type.
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tablettes");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Tablettes SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Tablettes Paris" })).id;
  other = (await createEstablishment(A.ctx, { companyId: co.id, name: "Tablettes Lyon" })).id;
  const contract = { kind: "cdi" as const, startDate: "2026-01-01", position: "Commis", weeklyHours: "35", hourlyRateGross: "12" };
  lea = (await createEmployee(A.ctx, { establishmentId: est, team: "Cuisine", firstName: "Léa", birthName: "Exemple", contract })).id;
  tom = (await createEmployee(A.ctx, { establishmentId: est, team: "Salle", firstName: "Tom", birthName: "Fictif", contract })).id;
  // Léa a un accès salarié (compte relié à sa fiche) ; Tom n'en a pas.
  leaUser = await createUser({ email: "lea-tablette@test.local", displayName: "Léa Exemple", password: "MotDePasseTest-123" });
  await db.insert(schema.memberships).values({ userId: leaUser, organizationId: A.org.id, role: "staff" });
  await db.update(schema.employees).set({ userId: leaUser }).where(eq(schema.employees.id, lea));
  await setPin(A.ctx, lea, "4827");
  await setPin(A.ctx, tom, "5931");
});
afterAll(async () => { await pool.end(); });

describe("Tablettes de l'établissement", () => {
  it("création : droits du type de tablette, établissement du tenant", async () => {
    await expect(createTablet(as("staff"), { establishmentId: est, mode: "pointeuse", name: "Entrée" })).rejects.toThrow(PermissionDeniedError);
    await expect(createTablet(as("chef"), { establishmentId: est, mode: "pointeuse", name: "Entrée" })).rejects.toThrow(PermissionDeniedError);
    await expect(createTablet(B.ctx, { establishmentId: est, mode: "pointeuse", name: "Entrée" })).rejects.toThrow(PermissionDeniedError);
    await expect(createTablet(A.ctx, { establishmentId: est, mode: "pointeuse", name: " " })).rejects.toThrow(/nom/);
    const r = await createTablet(A.ctx, { establishmentId: est, mode: "pointeuse", name: "Entrée" }, T0);
    expect(r.code).toMatch(/^[A-HJ-KMNP-Z2-9]{8}$/);
    const [row] = await db.select().from(schema.tabletDevices).where(eq(schema.tabletDevices.id, r.id));
    expect(row!.pairingCodeHash).not.toContain(r.code);
    expect(row!.tokenHash).toBeNull();
    expect(await listTablets(B.ctx)).toHaveLength(0);
  });

  it("borne : appairage à usage unique, droits réduits au pointage, photo facultative", async () => {
    const { id, code } = await createTablet(A.ctx, { establishmentId: est, mode: "pointeuse", name: "Borne", photoOnPunch: true }, T0);
    await expect(pairTablet("ZZZZZZZZ", at(1))).rejects.toThrow(TabletError);
    const paired = await pairTablet(`${code.slice(0, 4).toLowerCase()}-${code.slice(4)}`, at(1));
    await expect(pairTablet(code, at(2))).rejects.toThrow(/inconnu ou expiré/);
    const t = (await loadTabletSession(paired.token, null, at(2)))!;
    expect(t.device).toMatchObject({ id, mode: "pointeuse", establishmentId: est, photoOnPunch: true });
    expect(t.ctx.role).toBe("staff");
    expect(t.ctx.establishmentIds).toEqual([est]);
    expect(hasPermission(t.ctx, "clock.kiosk")).toBe(true);
    for (const p of ["clock.manage", "team.view", "haccp.view", "dashboard.view", "messages.use"] as const) expect(hasPermission(t.ctx, p)).toBe(false);
    // Pointage avec photo depuis la borne ; la photo n'est lisible que par le responsable.
    const r = await punch(t.ctx, { establishmentId: est, employeeId: tom, kind: "in", pin: "5931" }, at(3), undefined, JPEG);
    expect(r.photo).toBe(true);
    expect((await dayBoard(A.ctx, est, "2026-11-24", at(4))).photos).toContain(r.id);
    expect((await clockEventPhoto(A.ctx, r.id))!.mime).toBe("image/jpeg");
    await expect(clockEventPhoto(as("staff"), r.id)).rejects.toThrow(PermissionDeniedError);
    expect(await clockEventPhoto(B.ctx, r.id)).toBeNull();
    // Autre établissement : refusé.
    await expect(kioskRoster(t.ctx, other)).rejects.toThrow(PermissionDeniedError);
    expect(() => punchPhoto(new Uint8Array([1, 2, 3, 4]))).toThrow(/JPEG/);
    expect(() => punchPhoto(new Uint8Array(400 * 1024).fill(0xff))).toThrow(/300 Ko/);
  });

  it("appairage : essais limités par connexion, sans gêner une autre connexion", async () => {
    const { code } = await createTablet(A.ctx, { establishmentId: est, mode: "pointeuse", name: "Essais" }, T0);
    for (let i = 0; i < PAIRING_MAX_FAILURES; i++) await expect(pairTablet("ZZZZZZZZ", at(1), undefined, "10.9.0.1")).rejects.toThrow(/inconnu ou expiré/);
    await expect(pairTablet(code, at(1), undefined, "10.9.0.1")).rejects.toThrow(/Trop d'essais/);
    expect((await pairTablet(code, at(1), undefined, "10.9.0.2")).token).toBeTruthy();
  });

  it("code expiré après 15 minutes ; réappairer déconnecte l'ancienne tablette ; retirer coupe l'accès", async () => {
    const { id, code } = await createTablet(A.ctx, { establishmentId: est, mode: "pointeuse", name: "Expire" }, T0);
    await expect(pairTablet(code, at(16))).rejects.toThrow(/expiré/);
    const renewed = await renewPairingCode(A.ctx, id, at(20));
    const first = await pairTablet(renewed.code, at(21));
    expect(await loadTabletSession(first.token, null, at(22))).not.toBeNull();
    const again = await renewPairingCode(A.ctx, id, at(30));
    expect(await loadTabletSession(first.token, null, at(31))).toBeNull();
    const second = await pairTablet(again.code, at(31));
    await expect(revokeTablet(B.ctx, id)).rejects.toThrow(TabletError);
    await revokeTablet(A.ctx, id, at(40));
    expect(await loadTabletSession(second.token, null, at(41))).toBeNull();
    expect((await listTablets(A.ctx)).some((x) => x.id === id)).toBe(false);
    expect(normalizePairingCode(" ab-cd ef gh ")).toBe("ABCDEFGH");
  });

  it("la tablette s'arrête si son créateur perd le droit de la gérer", async () => {
    const managerUser = await createUser({ email: "resp-tablette@test.local", displayName: "Responsable", password: "MotDePasseTest-123" });
    const [m] = await db.insert(schema.memberships).values({ userId: managerUser, organizationId: A.org.id, role: "manager" }).returning();
    const manager: AccessContext = { userId: managerUser, organizationId: A.org.id, role: "manager", establishmentIds: null };
    const { code } = await createTablet(manager, { establishmentId: est, mode: "pointeuse", name: "Du responsable" }, T0);
    const { token } = await pairTablet(code, at(1));
    expect(await loadTabletSession(token, null, at(2))).not.toBeNull();
    await db.update(schema.memberships).set({ role: "staff" }).where(eq(schema.memberships.id, m!.id));
    expect(await loadTabletSession(token, null, at(3))).toBeNull();
  });

  it("tablette HACCP : rien sans salarié identifié, puis les droits HACCP du salarié pendant 10 minutes", async () => {
    await expect(setTabletPhoto(A.ctx, (await createTablet(A.ctx, { establishmentId: est, mode: "haccp", name: "Essai" }, T0)).id, true)).rejects.toThrow(/borne/);
    const { code } = await createTablet(A.ctx, { establishmentId: est, mode: "haccp", name: "Cuisine" }, T0);
    const { token } = await pairTablet(code, at(1));
    const t = (await loadTabletSession(token, null, at(2)))!;
    expect(t.operator).toBeNull();
    expect(hasPermission(t.ctx, "haccp.view")).toBe(false);
    expect(hasPermission(t.ctx, "clock.kiosk")).toBe(false);
    expect((await tabletPeople(t.device)).map((p) => p.label).sort()).toEqual(["Léa E.", "Tom F."]);

    await expect(startOperator(t, lea, "0000", at(3))).rejects.toThrow("Code incorrect.");
    // Tom n'a pas d'accès ALTAIR : ses relevés ne peuvent pas porter son nom.
    await expect(startOperator(t, tom, "5931", at(3))).rejects.toThrow(/pas encore reliée/);
    const op = await startOperator(t, lea, "4827", at(4));
    const s = (await loadTabletSession(token, op.token, at(5)))!;
    expect(s.operator).toMatchObject({ employeeId: lea, name: "Léa Exemple" });
    expect(s.ctx.userId).toBe(leaUser);
    expect(s.ctx.role).toBe("staff");
    expect(hasPermission(s.ctx, "haccp.record")).toBe(true);
    for (const p of ["self.view", "messages.use", "haccp.manage", "clock.kiosk", "team.view"] as const) expect(hasPermission(s.ctx, p)).toBe(false);
    // Mauvais jeton de salarié, ou délai dépassé : plus de salarié identifié.
    expect((await loadTabletSession(token, "autre", at(5)))!.operator).toBeNull();
    expect((await loadTabletSession(token, op.token, at(30)))!.operator).toBeNull();
    // Activité : la fenêtre glisse ; « Terminer » referme.
    const op2 = await startOperator(t, lea, "4827", at(40));
    expect((await loadTabletSession(token, op2.token, at(48)))!.operator).not.toBeNull();
    expect((await loadTabletSession(token, op2.token, at(55)))!.operator).not.toBeNull();
    await endOperator(t.device.id, op2.token);
    expect((await loadTabletSession(token, op2.token, at(56)))!.operator).toBeNull();
  });

  it("pages ouvertes sur la tablette", () => {
    expect(tabletAllowedPath("pointeuse", false, "/tablette")).toBe(true);
    expect(tabletAllowedPath("pointeuse", false, "/haccp")).toBe(false);
    expect(tabletAllowedPath("pointeuse", false, "/pointeuse/borne")).toBe(false);
    expect(tabletAllowedPath("haccp", false, "/haccp")).toBe(false);
    expect(tabletAllowedPath("haccp", true, "/haccp/releves")).toBe(true);
    expect(tabletAllowedPath("haccp", true, "/haccpx")).toBe(false);
    expect(tabletAllowedPath("haccp", true, "/equipe")).toBe(false);
    expect(tabletAllowedPath("haccp", true, "/")).toBe(false);
  });
});
