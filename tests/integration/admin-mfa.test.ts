import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { readFileSync } from "node:fs";
import path from "node:path";
import { db, pool, schema } from "@/lib/db/pool";
import { mfaAvailable, mfaAvailableFor, mfaSetupRequired } from "@/lib/auth/permissions";
import { hashPassword, login } from "@/lib/services/core/auth";
import {
  beginTotpEnrollment,
  completeMfaLogin,
  confirmAdminCode,
  confirmTotpEnrollment,
  disableTotp,
} from "@/lib/services/account/account";
import { totpAt } from "@/lib/auth/totp";
import { makeTenant, resetTestDatabase } from "./helpers";

// ADR-2FA-ADMIN (porteur, 12/12/2026) : code à 6 chiffres d'une application d'authentification à chaque connexion du
// compte administrateur de la plateforme ; tous les autres comptes restent sans double authentification (DEC-2FA-OFF).
const meta = { ip: null, userAgent: "vitest" };
const PW = "MotDePasseAdmin-2026";
let ADMIN: Awaited<ReturnType<typeof makeTenant>>;
let CLIENT: Awaited<ReturnType<typeof makeTenant>>;
let adminEmail = "";
let clientEmail = "";

beforeAll(async () => {
  delete process.env.ALTAIR_MFA;
  await resetTestDatabase();
  ADMIN = await makeTenant("Plateforme");
  CLIENT = await makeTenant("Client");
  const hash = await hashPassword(PW);
  await db
    .update(schema.users)
    .set({ platformAdmin: true, passwordHash: hash })
    .where(eq(schema.users.id, ADMIN.userId));
  await db.update(schema.users).set({ passwordHash: hash }).where(eq(schema.users.id, CLIENT.userId));
  adminEmail = (await db.select().from(schema.users).where(eq(schema.users.id, ADMIN.userId)))[0]!.email;
  clientEmail = (await db.select().from(schema.users).where(eq(schema.users.id, CLIENT.userId)))[0]!.email;
});
afterAll(async () => {
  await pool.end();
});

describe("Compte administrateur ALTAIR : code obligatoire à chaque connexion", () => {
  it("règle : proposée et imposée au seul administrateur de la plateforme, ALTAIR_MFA coupé", () => {
    expect(mfaAvailable()).toBe(false);
    expect(mfaAvailableFor(true)).toBe(true);
    expect(mfaAvailableFor(false)).toBe(false);
    expect(mfaSetupRequired({ requireMfa: false, isDemo: false }, "owner", false, true)).toBe(true);
    expect(mfaSetupRequired({ requireMfa: true, isDemo: false }, "owner", false, false)).toBe(false);
  });

  it("un client ne peut pas l'activer et se connecte sans code", async () => {
    await expect(beginTotpEnrollment(CLIENT.userId, PW)).rejects.toThrow(/pas proposée/);
    expect((await login(clientEmail, PW, meta)).ok).toBe(true);
  });

  it("l'administrateur active, puis chaque connexion demande le code ; un code de secours dépanne une fois", async () => {
    // Avant activation : mot de passe seul, puis activation imposée (garde de page).
    expect((await login(adminEmail, PW, meta)).ok).toBe(true);
    const { secret } = await beginTotpEnrollment(ADMIN.userId, PW);
    // C18-080 : deux envois du même code, une seule activation ; les codes affichés sont ceux qui marchent.
    // Le code de la période d'avant n'est plus accepté si la période de 30 s change entre le calcul et l'envoi (vu en CI, à la
    // seconde pile) : on attend le début de la période suivante quand il reste moins de 3 s.
    const reste = 30_000 - (Date.now() % 30_000);
    if (reste < 3_000) await new Promise((r) => setTimeout(r, reste + 50));
    const essais = await Promise.allSettled(
      [0, 1].map(() => confirmTotpEnrollment(ADMIN.userId, totpAt(secret, Date.now() - 30_000), meta)),
    );
    const faits = essais.flatMap((e) => (e.status === "fulfilled" ? [e.value] : []));
    expect(faits).toHaveLength(1);
    const { codes } = faits[0]!;
    expect(codes).toHaveLength(10);

    const r = await login(adminEmail, PW, meta);
    expect(r.ok).toBe("mfa");
    if (r.ok !== "mfa") return;
    expect(await completeMfaLogin(r.challengeToken, "000000", meta)).toMatchObject({ ok: false, reason: "invalid" });
    expect(await completeMfaLogin(r.challengeToken, totpAt(secret), meta)).toMatchObject({
      ok: true,
      usedRecoveryCode: false,
    });

    // C18-035 : code recopié avec un tiret ou collé avec une espace insécable, sans perdre un essai.
    for (const [i, sep] of ["-", "\u202f"].entries()) {
      await db.update(schema.users).set({ totpLastStep: null }).where(eq(schema.users.id, ADMIN.userId));
      const again = await login(adminEmail, PW, meta);
      if (again.ok !== "mfa") throw new Error("code attendu");
      const c = totpAt(secret);
      expect(
        await completeMfaLogin(again.challengeToken, `${c.slice(0, 3)}${sep}${c.slice(3)}`, meta),
        `${i}`,
      ).toMatchObject({ ok: true, usedRecoveryCode: false });
    }

    const r2 = await login(adminEmail, PW, meta);
    if (r2.ok !== "mfa") throw new Error("code attendu");
    expect(await completeMfaLogin(r2.challengeToken, codes[0]!, meta)).toMatchObject({
      ok: true,
      usedRecoveryCode: true,
    });
    const r3 = await login(adminEmail, PW, meta);
    if (r3.ok !== "mfa") throw new Error("code attendu");
    expect(await completeMfaLogin(r3.challengeToken, codes[0]!, meta)).toMatchObject({ ok: false });

    // C18-081 : code collé avec un tiret, accepté aussi avant un geste grave de l'administration.
    await db.update(schema.users).set({ totpLastStep: null }).where(eq(schema.users.id, ADMIN.userId));
    const colle = totpAt(secret);
    await confirmAdminCode(ADMIN.userId, `${colle.slice(0, 3)}-${colle.slice(3)}`, meta);
    // C14-278 : le même code, encore affiché par le téléphone, n'est pas dit « incorrect » ni compté comme un essai faux.
    const echecs = async () =>
      (
        await db
          .select()
          .from(schema.auditLog)
          .where(and(eq(schema.auditLog.userId, ADMIN.userId), eq(schema.auditLog.action, "auth.mfa_failed")))
      ).length;
    const avant = await echecs();
    await expect(confirmAdminCode(ADMIN.userId, colle, meta)).rejects.toThrow(/vient de servir.*prochain code/);
    expect(await echecs()).toBe(avant);
    await expect(confirmAdminCode(ADMIN.userId, "000000", meta)).rejects.toThrow(/Code incorrect/);
    expect(await echecs()).toBe(avant + 1);
    const r4 = await login(adminEmail, PW, meta);
    if (r4.ok !== "mfa") throw new Error("code attendu");
    expect(await completeMfaLogin(r4.challengeToken, colle, meta)).toMatchObject({ ok: false, dejaServi: true });

    // Changement de téléphone : désactiver remet l'activation obligatoire, rien n'est contourné.
    await disableTotp(ADMIN.userId, PW, meta);
    expect(mfaSetupRequired({ requireMfa: false, isDemo: false }, "owner", false, true)).toBe(true);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.userId, ADMIN.userId), eq(schema.auditLog.action, "account.mfa_enabled")));
    expect(audit).toHaveLength(1);
    // C18-078 : le titulaire apprend chaque changement de son code, et l'usage d'un code de secours.
    const N = schema.notifications;
    const alertes = (await db.select().from(N).where(eq(N.userId, ADMIN.userId))).map((n) => n.kind);
    expect(alertes.filter((k) => /code|secours/.test(k)).sort()).toEqual([
      "compte_code_active",
      "compte_code_retire",
      "compte_secours_utilise",
    ]);
  });

  it("migration : remet à zéro un ancien secret des seuls administrateurs (pas de blocage au premier déploiement)", async () => {
    const sql = readFileSync(path.resolve(import.meta.dirname, "../../drizzle/0200_double_auth_admin.sql"), "utf8");
    expect(sql).toMatch(/WHERE "platform_admin" = true/);
    expect(sql).not.toMatch(/UPDATE "users"[^;]*WHERE (?!"platform_admin")/);
  });
});
