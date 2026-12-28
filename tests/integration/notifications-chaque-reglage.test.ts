/**
 * Audit 360°, chantier 07, tour 134 : chaque case de « Mes notifications » est réellement suivie, sujet par sujet et type par
 * type. Données fictives, aucun envoi réseau.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { CATEGORIES } from "@/lib/notify/catalog";
import { NIGHT_OK, NIGHT_PREF } from "@/lib/notify/priority";
import { savePushSubscription } from "@/lib/services/core/notification-appareils";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { setPreference } from "@/lib/services/core/notification-preferences";
import { connectPlatformMailbox, makeTenant, resetTestDatabase } from "./helpers";

const D = schema.notificationDeliveries,
  P = schema.notificationPreferences;
let A: Awaited<ReturnType<typeof makeTenant>>;

beforeAll(async () => {
  await resetTestDatabase();
  const X = await makeTenant("Exploitant");
  await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, X.org.id));
  await connectPlatformMailbox(X.org.id);
  A = await makeTenant("Cases", "owner", ["haccp", "rh", "achats", "marketing", "finance"]);
  await savePushSubscription(A.ctx, {
    endpoint: "https://fcm.googleapis.com/fcm/send/cases",
    keys: { p256dh: "B".repeat(87), auth: "a".repeat(22) },
    label: "Chrome sur Windows",
  });
});
beforeEach(async () => {
  await db.delete(D);
  await db.delete(schema.emailOutbox);
  await db.delete(schema.notifications);
  await db.delete(P);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});
afterAll(async () => {
  await pool.end();
});

/** Ce qui est parti (ou attend) pour ce type d'alerte, et l'heure prévue du téléphone et de l'e-mail. */
async function envoi(category: string, kind: string) {
  await db.delete(D);
  await db.delete(schema.emailOutbox);
  await db.delete(schema.notifications);
  const r = await dispatchNotification(db, A.org.id, [A.userId], { category, kind, title: `Essai ${kind}` });
  const [push] = await db
    .select()
    .from(D)
    .where(and(eq(D.channel, "push"), eq(D.status, "en_attente")));
  const [mail] = await db.select().from(schema.emailOutbox);
  return { cloche: r.inApp, push: r.push, email: r.email, pushAt: push?.nextAttemptAt, mailAt: mail?.nextAttemptAt };
}
const visibles = CATEGORIES.filter((c) => !c.retired);

describe("chaque case de « Mes notifications »", () => {
  it.each(visibles.map((c) => [c.code, c] as const))("%s : coupée, rien ne part ; cochée, tout part", async (_, c) => {
    const libre = (["in_app", "email", "push"] as const).filter((x) => c.channels[x].mode === "choice");
    for (const enabled of [false, true]) {
      for (const channel of libre) await setPreference(A.ctx, { category: c.code, channel, enabled });
      for (const kind of c.kinds) {
        const r = await envoi(c.code, kind);
        const attendu = (x: "in_app" | "email" | "push", n: number) => (libre.includes(x) ? (enabled ? 1 : 0) : n);
        expect([kind, r.cloche, r.email, r.push]).toEqual([
          kind,
          attendu("in_app", r.cloche),
          c.channels.email.mode === "choice" && c.channels.email.parModule ? r.email : attendu("email", r.email),
          attendu("push", r.push),
        ]);
      }
    }
  });
});

it("la nuit : seules les urgences partent, et rien n'attend pour qui a arrêté le silence", async () => {
  vi.stubEnv("ALTAIR_PUSH_NIGHT", "on");
  // 0 h 30 à Paris : téléphone et e-mail attendent 7 h.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-02-23T23:30:00Z") });
  const matin = Date.parse("2027-02-24T06:00:00Z");
  const kinds = visibles.flatMap((c) => c.kinds.map((k) => [c.code, k] as const));
  for (const silence of [true, false]) {
    await setPreference(A.ctx, { category: NIGHT_PREF, channel: "push", enabled: silence });
    const faux: string[] = [];
    for (const [c, k] of kinds) {
      const r = await envoi(c, k);
      const attend = silence && !NIGHT_OK.has(k);
      // Au plus dix minutes d'attente pour les rappels réunis le jour même.
      const bon = (n: number, at: Date | null | undefined) =>
        !n || (attend ? at?.getTime() === matin : !at || at.getTime() <= Date.now() + 10 * 60_000);
      if (!bon(r.push, r.pushAt) || !bon(r.email, r.mailAt)) faux.push(k);
    }
    expect(faux).toEqual([]);
  }
});
