import { afterAll, beforeEach, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import {
  beginTotpEnrollment,
  changeLogin,
  changePassword,
  completeMfaLogin,
  confirmTotpEnrollment,
  disableTotp,
} from "@/lib/services/account/account";
import { deleteMyAccount } from "@/lib/services/account/my-account";
import { completePasswordReset, createResetToken } from "@/lib/services/account/password-reset";
import { effacerEssais, hashPassword, login } from "@/lib/services/core/auth";
import { totpAt } from "@/lib/auth/totp";
import { makeTenant, resetTestDatabase } from "./helpers";

// Contre-audit de Mon compte (25/12/2026) : deux gestes sur le même compte au même instant, dans un ordre imposé par un verrou.
const meta = { ip: "203.0.113.9", userAgent: "vitest" };
const ANCIEN = "MotDePasseTest-123";
const NOUVEAU = "Nouveau-Secret-2026";
let userId = "";
let orgId = "";
let email = "";

const compte = async () => (await db.select().from(schema.users).where(eq(schema.users.id, userId)))[0]!;
const sessions = () => db.$count(schema.sessions, eq(schema.sessions.userId, userId));

/** Attend qu'un autre geste soit arrêté sur un verrou de cette base. */
async function attendVerrou() {
  for (let i = 0; i < 200; i++) {
    const r = await pool.query(
      "select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'",
    );
    if (r.rowCount) return;
    await new Promise((ok) => setTimeout(ok, 25));
  }
  throw new Error("Aucun geste en attente.");
}

/** Lance `geste` pendant qu'un nouveau mot de passe s'enregistre ; celui-ci est validé une fois le geste en attente. */
async function pendantChangement<T>(geste: () => Promise<T>): Promise<PromiseSettledResult<T>> {
  const passwordHash = await hashPassword(NOUVEAU);
  let suite!: Promise<PromiseSettledResult<T>[]>;
  await db.transaction(async (tx) => {
    await tx.update(schema.users).set({ passwordHash }).where(eq(schema.users.id, userId));
    await tx.delete(schema.sessions).where(eq(schema.sessions.userId, userId));
    suite = Promise.allSettled([geste()]);
    await attendVerrou();
  });
  return (await suite)[0]!;
}

beforeEach(async () => {
  await resetTestDatabase();
  const t = await makeTenant("Simultané", "manager");
  userId = t.userId;
  orgId = t.org.id;
  email = (await compte()).email;
});
afterAll(async () => {
  await pool.end();
});

it("connexion pendant un changement de mot de passe : l'ancien n'ouvre rien, le nouveau ouvre", async () => {
  const r = await pendantChangement(() => login(email, ANCIEN, meta));
  expect(r).toMatchObject({ status: "fulfilled", value: { ok: false, reason: "invalid" } });
  expect(await sessions()).toBe(0);
  expect((await login(email, NOUVEAU, meta)).ok).toBe(true);
});

it("les gestes confirmés avec l'ancien mot de passe sont refusés, sans rien écrire", async () => {
  const refus = /vient d'être changé ailleurs/;
  for (const geste of [
    () => changePassword(userId, { current: ANCIEN, next: "Autre-Secret-2026", keepSessionId: "x" }, meta),
    () => changeLogin(userId, { current: ANCIEN, email: "autre@exemple.fr", username: "" }, meta),
    () => deleteMyAccount(userId, { password: ANCIEN, confirm: "SUPPRIMER" }, meta),
  ]) {
    await db
      .update(schema.users)
      .set({ passwordHash: await hashPassword(ANCIEN) })
      .where(eq(schema.users.id, userId));
    const r = await pendantChangement<unknown>(geste);
    expect(r.status === "rejected" && (r.reason as Error).message).toMatch(refus);
    expect(await compte()).toMatchObject({ email, disabledAt: null });
  }
  expect((await login(email, NOUVEAU, meta)).ok).toBe(true);
});

it("changement et lien reçu par e-mail en même temps : un seul gagne, aucun ne se bloque", async () => {
  for (let i = 0; i < 4; i++) {
    await db
      .update(schema.users)
      .set({ passwordHash: await hashPassword(ANCIEN) })
      .where(eq(schema.users.id, userId));
    const { token } = await db.transaction((tx) => createResetToken(tx, orgId, userId, userId, 3_600_000));
    const parLien = `Par-Lien-Secret-${i}`;
    const parCompte = `Par-Page-Secret-${i}`;
    const [lien, page] = await Promise.allSettled([
      completePasswordReset(token, parLien, meta),
      changePassword(userId, { current: ANCIEN, next: parCompte, keepSessionId: "x" }, meta),
    ]);
    expect([lien.status, page.status].sort()).toEqual(["fulfilled", "rejected"]);
    const [bon, mauvais] = lien.status === "fulfilled" ? [parLien, parCompte] : [parCompte, parLien];
    expect((await login(email, bon, meta)).ok).toBe(true);
    expect((await login(email, mauvais, meta)).ok).toBe(false);
    await db.delete(schema.authThrottle);
  }
});

it("administrateur : une demande de code ne survit pas à un changement de mot de passe", async () => {
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, userId));
  const { secret } = await beginTotpEnrollment(userId, ANCIEN);
  await confirmTotpEnrollment(userId, totpAt(secret, Date.now() - 30_000), meta);

  // Demande faite avant le changement.
  const avant = await login(email, ANCIEN, meta);
  if (avant.ok !== "mfa") throw new Error("code attendu");
  await changePassword(userId, { current: ANCIEN, next: "Milieu-Secret-2026", keepSessionId: "x" }, meta);
  expect(await completeMfaLogin(avant.challengeToken, totpAt(secret), meta)).toMatchObject({
    ok: false,
    reason: "expired",
  });

  // Demande faite pendant le changement.
  const pendant = await pendantChangement(() => login(email, "Milieu-Secret-2026", meta));
  expect(pendant).toMatchObject({ status: "fulfilled", value: { ok: false, reason: "invalid" } });
  expect(await db.$count(schema.mfaChallenges, eq(schema.mfaChallenges.userId, userId))).toBe(0);
  expect(await sessions()).toBe(0);

  // Retrait du code : redemande lui aussi le mot de passe du moment.
  await disableTotp(userId, NOUVEAU, meta);
  expect((await compte()).totpEnabledAt).toBeNull();
});

it("les essais comptés s'effacent toujours dans le même ordre", async () => {
  const t = schema.authThrottle;
  const petit = "00000000-0000-4000-8000-000000000001";
  const grand = "ffffffff-0000-4000-8000-000000000002";
  // Le plus grand est écrit en premier : l'ordre de lecture de la table n'est pas celui des identifiants.
  for (const id of [grand, petit]) await db.insert(t).values({ id, ip: "essai", kind: "login" });
  let suite!: Promise<void>;
  await db.transaction(async (tx) => {
    await tx.select({ id: t.id }).from(t).where(eq(t.id, petit)).for("update");
    suite = effacerEssais(db, and(eq(t.ip, "essai"), eq(t.kind, "login")));
    suite.catch(() => undefined);
    await attendVerrou();
    // Il attend le premier sans avoir pris le second : personne ne peut l'attendre en retour.
    await tx.execute(sql`select 1 from auth_throttle where id = ${grand} for update nowait`);
  });
  await suite;
  expect(await db.$count(t, eq(t.ip, "essai"))).toBe(0);
});
