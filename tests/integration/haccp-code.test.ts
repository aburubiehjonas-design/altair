import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { recordTemperatures, saveEquipment } from "@/lib/services/haccp";
import { HACCP_CODE_MAX_FAILURES, haccpCodeStatus, removeHaccpCode, setHaccpCode } from "@/lib/services/haccp-access";
import { TabletError, createTablet, loadTabletSession, pairTablet, revokeTablet, startCodeOperator, tabletAllowedPath } from "@/lib/services/tablets";
import { login } from "@/lib/services/auth";
import { PermissionDeniedError, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, lyon: string, frigo: string;
const T0 = new Date("2026-12-05T09:00:00+01:00");
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });

async function pairedHaccp(name: string, establishmentId = est) {
  const { id, code } = await createTablet(A.ctx, { establishmentId, mode: "haccp", name }, T0);
  const { token } = await pairTablet(code, at(1));
  return { id, token };
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("CodeHaccp");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Code SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Code Paris" })).id;
  lyon = (await createEstablishment(A.ctx, { companyId: co.id, name: "Code Lyon" })).id;
  frigo = (await saveEquipment(A.ctx, null, { establishmentId: est, name: "Frigo test", kind: "refrigerateur", location: "Cuisine", tempMin: "0", tempMax: "4", readingsPerDay: 1 })).id;
});
afterAll(async () => { await pool.end(); });

describe("Code HACCP de l'établissement", () => {
  it("réglage : droit haccp.manage, établissement du tenant, codes faciles refusés, empreinte seule en base", async () => {
    await expect(setHaccpCode(as("staff"), est, "4821")).rejects.toThrow(PermissionDeniedError);
    await expect(setHaccpCode(as("cuisine"), est, "4821")).rejects.toThrow(PermissionDeniedError);
    await expect(setHaccpCode(B.ctx, est, "4821")).rejects.toThrow(PermissionDeniedError);
    await expect(setHaccpCode(A.ctx, est, "12a4")).rejects.toThrow(/4 à 8 chiffres/);
    await expect(setHaccpCode(A.ctx, est, "1234")).rejects.toThrow(/facile/);
    expect(await haccpCodeStatus(A.ctx, est)).toEqual({ set: false });
    await setHaccpCode(A.ctx, est, "4821");
    const [row] = await db.select().from(schema.haccpAccessCodes).where(eq(schema.haccpAccessCodes.establishmentId, est));
    expect(row!.pinHash).not.toContain("4821");
    expect(await haccpCodeStatus(A.ctx, est)).toMatchObject({ set: true, updatedByName: "CodeHaccp", lockedUntil: null });
    const audit = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "haccp.code_set")));
    expect(audit).toHaveLength(1);
  });

  it("appareil ouvert avec le code : HACCP seul, signé par l'appareil, sans salarié", async () => {
    const { id, token } = await pairedHaccp("Cuisine");
    const closed = (await loadTabletSession(token, null, at(2)))!;
    expect(closed.establishmentCode).toBe(true);
    expect(closed.operator).toBeNull();
    expect(closed.ctx.permissions!.size).toBe(0);
    await expect(startCodeOperator(closed, "9999", at(2))).rejects.toThrow(/Code incorrect/);
    const op = await startCodeOperator(closed, "4821", at(2));
    const s = (await loadTabletSession(token, op.token, at(3)))!;
    expect(s.operator).toMatchObject({ employeeId: null, name: "Tablette Cuisine" });
    expect(s.user.displayName).toBe("Tablette HACCP · Cuisine");
    expect(hasPermission(s.ctx, "haccp.record")).toBe(true);
    expect(hasPermission(s.ctx, "haccp.manage")).toBe(false);
    expect(hasPermission(s.ctx, "team.view")).toBe(false);
    expect(tabletAllowedPath("haccp", true, "/haccp/releves")).toBe(true);
    expect(tabletAllowedPath("haccp", true, "/equipe")).toBe(false);
    // Le relevé est signé par le compte technique de l'appareil, qui ne peut pas se connecter.
    await recordTemperatures(s.ctx, { establishmentId: est, entries: [{ equipmentId: frigo, temperature: "3" }] });
    const [r] = await db.select().from(schema.temperatureReadings).where(eq(schema.temperatureReadings.equipmentId, frigo));
    const [dev] = await db.select().from(schema.tabletDevices).where(eq(schema.tabletDevices.id, id));
    expect(r!.recordedBy).toBe(dev!.serviceUserId);
    const [u] = await db.select().from(schema.users).where(eq(schema.users.id, dev!.serviceUserId!));
    expect(u!.disabledAt).not.toBeNull();
    expect((await login(u!.email, "n'importe quoi", { ip: null, userAgent: null })).ok).toBe(false);
    // Un deuxième passage réutilise le même compte technique.
    await startCodeOperator(closed, "4821", at(4));
    const [dev2] = await db.select().from(schema.tabletDevices).where(eq(schema.tabletDevices.id, id));
    expect(dev2!.serviceUserId).toBe(dev!.serviceUserId);
  });

  it("le code d'un établissement n'ouvre pas les appareils d'un autre", async () => {
    const { token } = await pairedHaccp("Lyon cuisine", lyon);
    const s = (await loadTabletSession(token, null, at(2)))!;
    expect(s.establishmentCode).toBe(false);
    await expect(startCodeOperator(s, "4821", at(2))).rejects.toThrow(/Aucun code/);
  });

  it("blocage après plusieurs erreurs, levé par un changement de code", async () => {
    const { token } = await pairedHaccp("Plonge");
    const s = (await loadTabletSession(token, null, at(2)))!;
    for (let i = 0; i < HACCP_CODE_MAX_FAILURES; i++) await expect(startCodeOperator(s, "1111", at(2))).rejects.toThrow(TabletError);
    await expect(startCodeOperator(s, "4821", at(2))).rejects.toThrow(/Trop d'erreurs/);
    expect((await haccpCodeStatus(A.ctx, est, at(2))).set).toBe(true);
    await setHaccpCode(A.ctx, est, "5937");
    expect((await startCodeOperator(s, "5937", at(3))).token).toBeTruthy();
  });

  it("changer ou supprimer le code verrouille les appareils ouverts ; un appareil retiré ne s'ouvre plus", async () => {
    const { id, token } = await pairedHaccp("Bar");
    const closed = (await loadTabletSession(token, null, at(2)))!;
    const op = await startCodeOperator(closed, "5937", at(2));
    expect((await loadTabletSession(token, op.token, at(3)))!.operator).not.toBeNull();
    await setHaccpCode(A.ctx, est, "6048");
    expect((await loadTabletSession(token, op.token, at(3)))!.operator).toBeNull();
    const op2 = await startCodeOperator(closed, "6048", at(4));
    await removeHaccpCode(A.ctx, est);
    const after = (await loadTabletSession(token, op2.token, at(5)))!;
    expect(after.operator).toBeNull();
    expect(after.establishmentCode).toBe(false);
    await expect(removeHaccpCode(A.ctx, est)).rejects.toThrow(/Aucun code/);
    await setHaccpCode(A.ctx, est, "6048");
    await revokeTablet(A.ctx, id);
    expect(await loadTabletSession(token, null, at(6))).toBeNull();
  });
});
