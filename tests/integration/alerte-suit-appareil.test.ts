import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import * as push from "@/lib/notify/push";
import { savePushSubscription, replacePushSubscription } from "@/lib/services/core/notification-appareils";
import { deliverPendingPush } from "@/lib/services/core/notification-envois";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Une alerte qui attend suit la personne sur son nouvel appareil (C16-348), jamais un collègue (C16-349). Aucun envoi réseau. */
let A: Awaited<ReturnType<typeof makeTenant>>;
let B: { userId: string; ctx: AccessContext };
const D = schema.notificationDeliveries,
  S = schema.pushSubscriptions;
const DEAD = { ok: false as const, gone: true, error: "Appareil désinscrit." };
const sub = (n: string) => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/${n}`,
  keys: { p256dh: "B".repeat(87), auth: "a".repeat(22) },
  label: `Chrome ${n}`,
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Bistrot");
  const { userId } = await makeTenant("Bob");
  await db.insert(schema.memberships).values({ organizationId: A.org.id, userId, role: "admin" });
  B = { userId, ctx: { ...A.ctx, userId, role: "admin" } };
});
beforeEach(async () => {
  for (const t of [S, D, schema.notifications, schema.emailOutbox]) await db.delete(t);
});
afterAll(async () => {
  await pool.end();
});

/** Alerte de nuit : gardée jusqu'au matin. */
const night = (title: string, userId = A.userId) =>
  dispatchNotification(db, A.org.id, [userId], {
    category: "achats",
    kind: "livraison_en_retard",
    title,
    body: "Détail",
    href: "/achats",
    sansDoublon: true,
  }).then(() =>
    // Toute heure de lancement : en attente du matin, comme à 2 h.
    db.update(D).set({ nextAttemptAt: new Date(), attempts: 0 }).where(eq(D.title, title)),
  );
const markNight = async () => {
  for (const d of await db.select().from(D).where(eq(D.status, "en_attente")))
    if (d.payload)
      await db
        .update(D)
        .set({ payload: { ...d.payload, night: true, quiet: false } })
        .where(eq(D.id, d.id));
};
/** Passe du matin : ce que chaque appareil affiche. */
const morning = async (dead: string[] = []) => {
  const seen: { to: string; title: string; body: string }[] = [];
  const spy = vi.spyOn(push, "sendPush").mockImplementation(async (d, m) => {
    const to = d.endpoint.split("/").pop()!;
    if (dead.includes(to)) return DEAD;
    seen.push({ to, title: m.title, body: m.body });
    return { ok: true };
  });
  for (let i = 0; i < 2; i++) await deliverPendingPush();
  spy.mockRestore();
  return seen;
};

it("abonnement renouvelé pendant la nuit : l'alerte arrive sur le nouveau, une fois", async () => {
  const old = await savePushSubscription(A.ctx, sub("a"));
  await night("Livraison en retard");
  await markNight();
  await replacePushSubscription(A.ctx, sub("b"), old);
  expect((await morning()).map((x) => [x.to, x.title])).toEqual([["b", "Livraison en retard"]]);
});

it("ancien appareil encore inscrit mais éteint : l'alerte repart vers le nouveau, sans e-mail", async () => {
  await savePushSubscription(A.ctx, sub("a"));
  await night("Livraison en retard");
  await markNight();
  await savePushSubscription(A.ctx, sub("b"));
  expect((await morning(["a"])).map((x) => x.to)).toEqual(["b"]);
  expect(await db.select().from(schema.emailOutbox)).toEqual([]);
});

it("deux appareils perdus, un nouveau : une seule sonnerie", async () => {
  await savePushSubscription(A.ctx, sub("a"));
  await savePushSubscription(A.ctx, sub("c"));
  await night("Livraison en retard");
  await markNight();
  await savePushSubscription(A.ctx, sub("b"));
  expect((await morning(["a", "c"])).map((x) => x.to)).toEqual(["b"]);
});

it("un appareil déjà là au moment de l'alerte ne sonne pas deux fois", async () => {
  await savePushSubscription(A.ctx, sub("a"));
  await savePushSubscription(A.ctx, sub("b"));
  await night("Livraison en retard");
  await markNight();
  expect((await morning(["a"])).map((x) => x.to)).toEqual(["b"]);
});

it("appareil passé à un collègue : son résumé ne montre aucune alerte du précédent", async () => {
  await savePushSubscription(A.ctx, sub("a"));
  for (const n of [1, 2, 3, 4]) await night(`Alerte d'Alice ${n}`);
  await savePushSubscription(B.ctx, sub("a"));
  for (const n of [1, 2, 3, 4]) await night(`Alerte de Bob ${n}`, B.userId);
  await markNight();
  const seen = await morning();
  expect(seen).toHaveLength(1);
  expect(JSON.stringify(seen)).toContain("Alerte de Bob 1");
  expect(JSON.stringify(seen)).not.toContain("Alice");
});
