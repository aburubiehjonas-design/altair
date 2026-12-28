import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { seal } from "@/lib/auth/secret-box";
import { db, pool, schema } from "@/lib/db/pool";
import * as push from "@/lib/notify/push";
import { deliverPendingPush } from "@/lib/services/core/notification-envois";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { setPreference } from "@/lib/services/core/notification-preferences";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Dernier téléphone injoignable (C16-345). Données fictives, aucun envoi réseau. */
let A: Awaited<ReturnType<typeof makeTenant>>;
const O = schema.emailOutbox,
  D = schema.notificationDeliveries,
  S = schema.pushSubscriptions;
const DEAD = { ok: false as const, gone: true, error: "Appareil désinscrit." };

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Bistrot");
  await db.insert(schema.integrationConnections).values({
    organizationId: A.org.id,
    provider: "gmail",
    status: "connected",
    secretEnc: seal("abcdabcdabcdabcd"),
    publicConfig: { address: "equipe@bistrot.example", senderName: "Bistrot", appUrl: "https://altair.example" },
  });
});
beforeEach(async () => {
  for (const t of [S, schema.notificationPreferences, D, schema.notifications, O]) await db.delete(t);
});
afterAll(async () => {
  await pool.end();
});

const phone = (n: string) =>
  db.insert(S).values({
    organizationId: A.org.id,
    userId: A.userId,
    endpoint: `https://fcm.googleapis.com/fcm/send/${n}`,
    p256dh: "B".repeat(87),
    auth: "a".repeat(22),
    label: `Chrome ${n}`,
  });
/** Alerte envoyée ; `dead` : les appareils qui ne répondent plus. */
const ring = async (title: string, dead: string[], category = "achats", kind = "livraison_en_retard") => {
  const spy = vi
    .spyOn(push, "sendPush")
    .mockImplementation(async (d) => (dead.some((x) => d.endpoint.endsWith(`/${x}`)) ? DEAD : { ok: true }));
  // Heure de jour : la nuit, l'alerte attendrait le matin.
  await dispatchNotification(db, A.org.id, [A.userId], {
    category,
    kind,
    title,
    body: "Détail",
    href: "/achats",
    nightOk: true,
  });
  await deliverPendingPush();
  spy.mockRestore();
};
const mails = () => db.select().from(O).where(eq(O.kind, "telephone_perdu"));

it("seul téléphone perdu : l'alerte part par e-mail, une fois, avec la façon de le relier", async () => {
  await phone("a");
  await ring("Livraison en retard", ["a"]);
  const [m, ...rest] = await mails();
  expect(rest).toEqual([]);
  expect(m!.text).toContain("Chrome a");
  expect(m!.text).toContain("Livraison en retard");
  expect(m!.text).toContain("https://altair.example/notifications/preferences");
  // Relié puis perdu de nouveau dans la semaine : pas de second e-mail.
  await phone("b");
  await ring("Autre livraison en retard", ["b"]);
  expect(await mails()).toHaveLength(1);
});

it("un autre appareil l'a reçue : rien de plus", async () => {
  await phone("a");
  await phone("b");
  await ring("Livraison en retard", ["a"]);
  expect(await mails()).toEqual([]);
});

it("deux appareils perdus au même instant : un seul e-mail", async () => {
  await phone("a");
  await phone("b");
  await ring("Livraison en retard", ["a", "b"]);
  expect(await mails()).toHaveLength(1);
});

it("alerte déjà partie par e-mail, ou e-mail décoché pour ce sujet : rien de plus", async () => {
  await phone("a");
  await setPreference(A.ctx, { category: "achats", channel: "email", enabled: true });
  await ring("Livraison en retard", ["a"]);
  await phone("b");
  await setPreference(A.ctx, { category: "achats", channel: "email", enabled: false });
  await ring("Autre livraison en retard", ["b"]);
  expect(await mails()).toEqual([]);
});
