import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { login, getSession, THROTTLE_MAX_FAILURES } from "@/lib/services/core/auth";
import {
  changePassword,
  beginTotpEnrollment,
  confirmTotpEnrollment,
  completeMfaLogin,
  disableTotp,
  regenerateRecoveryCodes,
  getSecurityStatus,
  revokeOtherSessions,
} from "@/lib/services/account/account";
import { totpAt } from "@/lib/auth/totp";
import { makeTenant, resetTestDatabase } from "./helpers";

const meta = { ip: null, userAgent: "vitest" };
let T: Awaited<ReturnType<typeof makeTenant>>;
let email = "";
const PW = "MotDePasseTest-123";

// Double authentification retirée par défaut (ADR-205) : ces tests vérifient qu'elle fonctionne toujours si on la rétablit (ALTAIR_MFA=on).
beforeAll(async () => {
  process.env.ALTAIR_MFA = "on";
  await resetTestDatabase();
  T = await makeTenant("Gamma");
  email = (await db.select().from(schema.users).where(eq(schema.users.id, T.userId)))[0]!.email;
});
afterAll(async () => {
  delete process.env.ALTAIR_MFA;
  await pool.end();
});

async function sessionOf(password: string) {
  const r = await login(email, password, meta);
  if (r.ok !== true) throw new Error("connexion attendue");
  return r;
}
const sessionIdOf = async (token: string) => (await getSession(token))!.session.id;

describe("Changement de mot de passe", () => {
  it("refuse un mot de passe actuel faux, une politique non respectée, et ferme les autres sessions", async () => {
    const s1 = await sessionOf(PW);
    const s2 = await sessionOf(PW);
    const keep = await sessionIdOf(s1.token);
    await expect(
      changePassword(T.userId, { current: "faux", next: "NouveauMotDePasse-2026", keepSessionId: keep }, meta),
    ).rejects.toThrow(/actuel incorrect/);
    await expect(changePassword(T.userId, { current: PW, next: "court", keepSessionId: keep }, meta)).rejects.toThrow(
      /12 caractères/,
    );
    await expect(changePassword(T.userId, { current: PW, next: PW, keepSessionId: keep }, meta)).rejects.toThrow(
      /différent/,
    );
    await changePassword(T.userId, { current: PW, next: "NouveauMotDePasse-2026", keepSessionId: keep }, meta);
    expect(await getSession(s1.token)).not.toBeNull();
    expect(await getSession(s2.token)).toBeNull();
    expect((await login(email, PW, meta)).ok).toBe(false);
    expect((await login(email, "NouveauMotDePasse-2026", meta)).ok).toBe(true);
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "account.password_changed"));
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit)).not.toContain("NouveauMotDePasse");
  });
});

describe("Double authentification", () => {
  const P = "NouveauMotDePasse-2026";
  let secret = "";
  let codes: string[] = [];
  /** Dernier code TOTP accepté : le rejouer doit échouer, même si la fenêtre de 30 s a changé entre deux tests. */
  let usedCode = "";

  it("active uniquement après un code valide, secret stocké chiffré", async () => {
    await expect(beginTotpEnrollment(T.userId, "faux")).rejects.toThrow(/actuel incorrect/);
    ({ secret } = await beginTotpEnrollment(T.userId, P));
    const [u] = await db.select().from(schema.users).where(eq(schema.users.id, T.userId));
    expect(u!.totpSecretEnc).toMatch(/^v1\./);
    expect(u!.totpSecretEnc).not.toContain(secret);
    expect((await login(email, P, meta)).ok).toBe(true); // pas encore active
    await expect(confirmTotpEnrollment(T.userId, "000000", meta)).rejects.toThrow(/Code incorrect/);
    // Code de la fenêtre précédente : le code courant restera utilisable à la connexion (anti-rejeu par pas).
    ({ codes } = await confirmTotpEnrollment(T.userId, totpAt(secret, Date.now() - 30_000), meta));
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    expect((await getSecurityStatus(T.userId)).recoveryCodesRemaining).toBe(10);
  });

  it("la connexion exige alors le code, n'ouvre pas de session avant", async () => {
    const before = (await db.select().from(schema.sessions).where(eq(schema.sessions.userId, T.userId))).length;
    const r = await login(email, P, meta);
    expect(r.ok).toBe("mfa");
    if (r.ok !== "mfa") return;
    expect((await db.select().from(schema.sessions).where(eq(schema.sessions.userId, T.userId))).length).toBe(before);
    const bad = await completeMfaLogin(r.challengeToken, "000000", meta);
    expect(bad).toMatchObject({ ok: false, reason: "invalid", attemptsLeft: 4 });
    usedCode = totpAt(secret);
    const good = await completeMfaLogin(r.challengeToken, usedCode, meta);
    expect(good.ok).toBe(true);
    // Le défi est consommé : impossible de le rejouer.
    expect(await completeMfaLogin(r.challengeToken, totpAt(secret), meta)).toMatchObject({
      ok: false,
      reason: "expired",
    });
  });

  it("refuse la réutilisation du même code TOTP", async () => {
    const r = await login(email, P, meta);
    if (r.ok !== "mfa") throw new Error("mfa attendu");
    expect(await completeMfaLogin(r.challengeToken, usedCode, meta)).toMatchObject({ ok: false, reason: "invalid" });
  });

  it("bloque le défi après 5 essais", async () => {
    const r = await login(email, P, meta);
    if (r.ok !== "mfa") throw new Error("mfa attendu");
    for (let i = 0; i < 4; i++) await completeMfaLogin(r.challengeToken, "111111", meta);
    expect(await completeMfaLogin(r.challengeToken, "111111", meta)).toMatchObject({ ok: false, reason: "expired" });
  });

  it("des essais simultanés ne dépassent jamais le plafond du défi", async () => {
    const m = { ip: "198.51.100.9", userAgent: null };
    const r = await login(email, P, m);
    if (r.ok !== "mfa") throw new Error("mfa attendu");
    const results = await Promise.all(
      Array.from({ length: 12 }, () => completeMfaLogin(r.challengeToken, "111111", m)),
    );
    expect(results.filter((x) => x.ok === false && x.reason === "invalid")).toHaveLength(4);
    const fails = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.userId, T.userId),
          eq(schema.auditLog.action, "auth.mfa_failed"),
          eq(schema.auditLog.ip, "198.51.100.9"),
        ),
      );
    expect(fails).toHaveLength(5);
  });

  it("code de secours : usage unique, insensible à la casse et au tiret", async () => {
    const r = await login(email, P, meta);
    if (r.ok !== "mfa") throw new Error("mfa attendu");
    const ok = await completeMfaLogin(r.challengeToken, codes[0]!.toLowerCase().replace("-", ""), meta);
    expect(ok).toMatchObject({ ok: true, usedRecoveryCode: true });
    const r2 = await login(email, P, meta);
    if (r2.ok !== "mfa") throw new Error("mfa attendu");
    expect((await completeMfaLogin(r2.challengeToken, codes[0]!, meta)).ok).toBe(false);
    expect((await getSecurityStatus(T.userId)).recoveryCodesRemaining).toBe(9);
  });

  it("régénère les codes (anciens invalidés), ferme les autres sessions, puis désactive", async () => {
    const { codes: fresh } = await regenerateRecoveryCodes(T.userId, P, meta);
    const r = await login(email, P, meta);
    if (r.ok !== "mfa") throw new Error("mfa attendu");
    expect((await completeMfaLogin(r.challengeToken, codes[1]!, meta)).ok).toBe(false);
    const ok = await completeMfaLogin(r.challengeToken, fresh[0]!, meta);
    if (ok.ok !== true) throw new Error("session attendue");
    const n = await revokeOtherSessions(T.userId, await sessionIdOf(ok.token), meta);
    expect(n).toBeGreaterThan(0);
    expect((await getSecurityStatus(T.userId)).sessions).toHaveLength(1);
    await expect(disableTotp(T.userId, "faux", meta)).rejects.toThrow();
    await disableTotp(T.userId, P, meta);
    expect((await login(email, P, meta)).ok).toBe(true);
    const actions = (await db.select().from(schema.auditLog).where(eq(schema.auditLog.userId, T.userId))).map(
      (a) => a.action,
    );
    expect(actions).toEqual(
      expect.arrayContaining([
        "account.mfa_enabled",
        "auth.mfa_failed",
        "auth.recovery_code_used",
        "account.recovery_codes_regenerated",
        "account.mfa_disabled",
      ]),
    );
  });
});

describe("Limitation de débit par IP", () => {
  it("bloque une IP après trop d'échecs, sans bloquer les autres", async () => {
    const ip = { ip: "203.0.113.7", userAgent: null };
    for (let i = 0; i < THROTTLE_MAX_FAILURES; i++) await login(`inconnu${i}@test.local`, "x", ip);
    expect(await login(email, "NouveauMotDePasse-2026", ip)).toMatchObject({ ok: false, reason: "throttled" });
    expect((await login(email, "NouveauMotDePasse-2026", { ip: "203.0.113.8", userAgent: null })).ok).toBe(true);
  });
});
