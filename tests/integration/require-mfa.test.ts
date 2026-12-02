import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { getMfaPolicy, listMembers, setRequireMfa } from "@/lib/services/members";
import { PermissionDeniedError, mfaSetupRequired } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Securite");
});
afterAll(async () => { await pool.end(); });

describe("double authentification imposée à la direction", () => {
  it("règle : direction seulement, jamais en démonstration, levée une fois activée", () => {
    const org = { requireMfa: true, isDemo: false };
    expect(mfaSetupRequired(org, "owner", false)).toBe(true);
    expect(mfaSetupRequired(org, "director", false)).toBe(true);
    expect(mfaSetupRequired(org, "accountant", false)).toBe(true);
    expect(mfaSetupRequired(org, "manager", false)).toBe(true);
    expect(mfaSetupRequired(org, "staff", false)).toBe(false);
    expect(mfaSetupRequired(org, "owner", true)).toBe(false);
    // Organisation réelle : obligatoire même si l'ancien réglage « imposer » est décoché (impossible à contourner).
    expect(mfaSetupRequired({ requireMfa: false, isDemo: false }, "owner", false)).toBe(true);
    expect(mfaSetupRequired({ requireMfa: false, isDemo: false }, "manager", false)).toBe(true);
    expect(mfaSetupRequired({ requireMfa: false, isDemo: false }, "staff", false)).toBe(false);
    expect(mfaSetupRequired({ requireMfa: true, isDemo: true }, "owner", false)).toBe(false);
    expect(mfaSetupRequired(null, "owner", false)).toBe(false);
    // Super-administrateur de la plateforme : toujours, quelle que soit l'organisation, sauf 2FA déjà active.
    expect(mfaSetupRequired({ requireMfa: false, isDemo: false }, "staff", false, true)).toBe(true);
    expect(mfaSetupRequired(null, "owner", false, true)).toBe(true);
    expect(mfaSetupRequired({ requireMfa: false, isDemo: true }, "owner", true, true)).toBe(false);
  });

  it("réglage : réservé aux gestionnaires des membres, impossible sans l'avoir soi-même, journalisé", async () => {
    expect(await getMfaPolicy(A.ctx)).toMatchObject({ requireMfa: true, isDemo: false });
    await expect(setRequireMfa({ ...A.ctx, role: "manager" }, true)).rejects.toThrow(PermissionDeniedError);
    await expect(setRequireMfa(A.ctx, true)).rejects.toThrow(/Activez d'abord/);
    expect((await listMembers(A.ctx))[0]!.mfa).toBe(false);
    await db.update(schema.users).set({ totpEnabledAt: new Date() }).where(eq(schema.users.id, A.ctx.userId));
    await setRequireMfa(A.ctx, true);
    expect((await getMfaPolicy(A.ctx)).requireMfa).toBe(true);
    expect((await listMembers(A.ctx))[0]!.mfa).toBe(true);
    await expect(setRequireMfa(A.ctx, false)).rejects.toThrow(/obligatoire pour la direction/);
    expect((await getMfaPolicy(A.ctx)).requireMfa).toBe(true);
    const audit = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "org.require_mfa")));
    expect(audit).toHaveLength(1);
  });
});
