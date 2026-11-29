import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { desc, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { login } from "@/lib/services/auth";
import { acceptInvite, inviteInfo } from "@/lib/services/employee-space";
import { inviteMember, listMembers, memberResetLink } from "@/lib/services/members";
import { completePasswordReset, requestPasswordReset, resetInfo } from "@/lib/services/password-reset";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
const META = { ip: "203.0.113.50", userAgent: "vitest" };
const PW = "UnTresBonMotDePasse-42";
const lastToken = async (to: string) => {
  const [m] = await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.toEmail, to)).orderBy(desc(schema.emailOutbox.createdAt)).limit(1);
  return /reinitialiser#jeton=([\w-]+)/.exec(m?.text ?? "")?.[1] ?? null;
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Reset");
  const r = await inviteMember(A.ctx, { name: "Gérant Oublieux", email: "oubli@test.local", role: "manager", allEstablishments: true });
  await acceptInvite(r.token!, PW, META);
});
afterAll(async () => { await pool.end(); });

describe("mot de passe oublié", () => {
  it("sans boîte d'envoi : rien n'est envoyé, réponse identique ; compte inconnu non révélé", async () => {
    expect(await requestPasswordReset("oubli@test.local", META)).toEqual({ ok: true, sent: false });
    expect(await requestPasswordReset("inconnu@test.local", META)).toEqual({ ok: true, sent: false });
  });

  it("e-mail avec lien d'une heure, nouveau mot de passe, sessions fermées, lien à usage unique", async () => {
    await db.insert(schema.integrationConnections).values({ organizationId: A.ctx.organizationId, provider: "gmail", status: "connected", secretEnc: seal("abcdabcdabcdabcd"),
      publicConfig: { address: "resto.test@example.com", senderName: "Le Bistrot", appUrl: "https://altair.example" } });
    const before = await login("oubli@test.local", PW, META);
    expect(before.ok).toBe(true);
    const r = await requestPasswordReset("  OUBLI@test.local ", META);
    expect(r).toMatchObject({ ok: true, sent: true, organizationId: A.ctx.organizationId });
    const token = (await lastToken("oubli@test.local"))!;
    expect(token).toBeTruthy();
    expect(await resetInfo(token)).toEqual({ name: "Gérant Oublieux", email: "oubli@test.local" });
    expect(await inviteInfo(token)).toBeNull();
    await expect(acceptInvite(token, PW, META)).rejects.toThrow(/plus valable/);
    await expect(completePasswordReset(token, "court", META)).rejects.toThrow(/12 caractères/);
    await completePasswordReset(token, "NouveauMotDePasse-2026", META);
    await expect(completePasswordReset(token, "NouveauMotDePasse-2026", META)).rejects.toThrow(/plus valable/);
    const u = (await db.select().from(schema.users).where(eq(schema.users.email, "oubli@test.local")))[0]!;
    expect(await db.select().from(schema.sessions).where(eq(schema.sessions.userId, u.id))).toHaveLength(0);
    expect((await login("oubli@test.local", PW, META)).ok).toBe(false);
    expect((await login("oubli@test.local", "NouveauMotDePasse-2026", META)).ok).toBe(true);
  });

  it("au plus 3 demandes par heure ; la demande suivante annule le lien précédent", async () => {
    await requestPasswordReset("oubli@test.local", META);
    const t1 = (await lastToken("oubli@test.local"))!;
    await requestPasswordReset("oubli@test.local", META);
    const t2 = (await lastToken("oubli@test.local"))!;
    expect(await resetInfo(t1)).toBeNull();
    expect(await resetInfo(t2)).not.toBeNull();
    expect((await requestPasswordReset("oubli@test.local", META)).sent).toBe(false);
  });

  it("lien donné par l'administrateur pour un membre déjà connecté", async () => {
    const m = (await listMembers(A.ctx)).find((x) => x.email === "oubli@test.local")!;
    const r = await memberResetLink(A.ctx, m.id);
    expect(r.expiresAt.getTime() - Date.now()).toBeGreaterThan(23 * 3_600_000);
    await completePasswordReset(r.token, "EncoreUnAutre-2026", META);
    expect((await login("oubli@test.local", "EncoreUnAutre-2026", META)).ok).toBe(true);
    const self = (await listMembers(A.ctx)).find((x) => x.self)!;
    await expect(memberResetLink(A.ctx, self.id)).rejects.toThrow(/propre accès/);
    await expect(memberResetLink({ ...A.ctx, role: "manager" }, m.id)).rejects.toThrow();
    const n = await inviteMember(A.ctx, { name: "Jamais", email: "jamais@test.local", role: "viewer", allEstablishments: true });
    expect(n.token).toBeTruthy();
    const j = (await listMembers(A.ctx)).find((x) => x.email === "jamais@test.local")!;
    await expect(memberResetLink(A.ctx, j.id)).rejects.toThrow(/jamais connectée/);
  });
});
