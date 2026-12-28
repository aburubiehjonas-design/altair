import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { getMfaPolicy, setRequireMfa } from "@/lib/services/account/members-transfert";
import { listMembers } from "@/lib/services/account/members";
import { mfaAvailable, PermissionDeniedError, mfaSetupRequired } from "@/lib/auth/permissions";
import { hashPassword, login, validatePasswordPolicy } from "@/lib/services/core/auth";
import { beginTotpEnrollment, completeMfaLogin } from "@/lib/services/account/account";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Securite");
});
afterAll(async () => {
  await pool.end();
});

describe("double authentification retirée partout (DEC-2FA-OFF, décision du porteur du 4 décembre 2026)", () => {
  it("règle : jamais imposée à la direction ; seule exception, le compte administrateur de la plateforme (ADR-2FA-ADMIN)", () => {
    delete process.env.ALTAIR_MFA;
    expect(mfaAvailable()).toBe(false);
    const org = { requireMfa: true, isDemo: false };
    for (const role of ["owner", "director", "accountant", "manager", "staff"] as const)
      expect(mfaSetupRequired(org, role, false)).toBe(false);
    expect(mfaSetupRequired({ requireMfa: false, isDemo: false }, "staff", false, true)).toBe(true);
    expect(mfaSetupRequired(null, "owner", false, true)).toBe(true);
    expect(mfaSetupRequired(null, "owner", true, true)).toBe(false);
  });

  it("mot de passe : 12 caractères minimum (17/12/2026, SITE-07), mais les plus courants refusés (audit SEC-001, v0.412)", () => {
    for (const pw of ["abcde", "soleil75", "Brasserie"]) expect(validatePasswordPolicy(pw)).toMatch(/12 caractères/);
    for (const pw of ["abcdefghijkl", "aaaaaaaaaaaa", "zyxwvutsrqpo"])
      expect(validatePasswordPolicy(pw)).toMatch(/trop facile/);
    // C18-046 : douze signes ne suffisent pas si le mot est celui que tout le monde essaie.
    for (const pw of [
      "motdepasse12",
      "MotDePasse2026!",
      "Mot de passe 1",
      "123456789012",
      "098765432109",
      "azertyuiop12",
      "AzertyAzerty",
      "altair-2026-altair",
      "password1234",
      "Passw0rd-2026",
    ])
      expect(validatePasswordPolicy(pw), pw).toMatch(/trop facile/);
    for (const pw of [
      "soleil75-paris",
      "Brasserie2026",
      "mot-de-passe-du-chef",
      "thomas-83471926",
      "Bonjour-Restaurant-26-cerise",
      "chef-du-soleil",
      "kq7wz2-mp4x9t",
    ])
      expect(validatePasswordPolicy(pw)).toBeNull();
  });

  it("connexion : aucun code demandé, même pour un compte qui avait activé la double authentification", async () => {
    const pw = "MotDePasseTest-2026";
    await db
      .update(schema.users)
      .set({ passwordHash: await hashPassword(pw), totpEnabledAt: new Date() })
      .where(eq(schema.users.id, A.ctx.userId));
    const [u] = await db
      .select({ email: schema.users.email })
      .from(schema.users)
      .where(eq(schema.users.id, A.ctx.userId));
    const r = await login(u!.email, pw, { ip: null, userAgent: "vitest" });
    expect(r.ok).toBe(true);
    expect(
      await db.select().from(schema.mfaChallenges).where(eq(schema.mfaChallenges.userId, A.ctx.userId)),
    ).toHaveLength(0);
    await expect(beginTotpEnrollment(A.ctx.userId, pw)).rejects.toThrow(/pas proposée/);
    expect(await completeMfaLogin("jeton-inconnu", "123456", { ip: null, userAgent: null })).toMatchObject({
      ok: false,
      reason: "expired",
    });
    await db.update(schema.users).set({ totpEnabledAt: null }).where(eq(schema.users.id, A.ctx.userId));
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
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "org.require_mfa")));
    expect(audit).toHaveLength(1);
  });
});
