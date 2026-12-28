import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { seal } from "@/lib/auth/secret-box";
import { db, pool, schema } from "@/lib/db/pool";
import * as push from "@/lib/notify/push";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { deliverOutbox } from "@/lib/services/core/mail-envoi";
import { deliverPendingPush } from "@/lib/services/core/notification-envois";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { setPreference } from "@/lib/services/core/notification-preferences";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Le même rappel dans plusieurs restaurants : une sonnerie et un e-mail (C16-353). Données fictives, aucun envoi réseau. */
type Org = { A: Awaited<ReturnType<typeof makeTenant>>; places: string[] };
let many: Org, one: Org;
const O = schema.emailOutbox,
  N = schema.notifications;
const LATER = 10 * 60_000 + 1000;

const company = async (name: string, n: number): Promise<Org> => {
  const A = await makeTenant(name, "owner", ["haccp", "achats", "marketing"]);
  await db.insert(schema.integrationConnections).values({
    organizationId: A.org.id,
    provider: "gmail",
    status: "connected",
    secretEnc: seal("abcdabcdabcdabcd"),
    publicConfig: {
      address: `equipe@${name.toLowerCase()}.example`,
      senderName: name,
      appUrl: "https://altair.example",
    },
  });
  const co = await createCompany(A.ctx, { legalName: `${name} SAS` });
  const places: string[] = [];
  for (let i = 1; i <= n; i++)
    places.push((await createEstablishment(A.ctx, { companyId: co.id, name: `${name} ${i}` })).id);
  await db.insert(schema.pushSubscriptions).values({
    organizationId: A.org.id,
    userId: A.userId,
    endpoint: `https://fcm.googleapis.com/fcm/send/${name}`,
    p256dh: "B".repeat(87),
    auth: "a".repeat(22),
    label: "Chrome",
  });
  await setPreference(A.ctx, { category: "hygiene", channel: "email", enabled: true });
  return { A, places };
};
beforeAll(async () => {
  await resetTestDatabase();
  many = await company("Groupe", 4);
  one = await company("Seul", 1);
});
beforeEach(async () => {
  for (const t of [schema.notificationDeliveries, N, O]) await db.delete(t);
});
afterAll(() => pool.end());

const late = async ({ A, places }: Org) => {
  for (const [i, e] of places.entries())
    await dispatchNotification(db, A.org.id, [A.userId], {
      category: "hygiene",
      kind: "haccp_en_retard",
      title: `HACCP en retard au restaurant ${i + 1} : 3 tâches`,
      body: `Détail ${i + 1}`,
      href: `/haccp?e=${e}`,
    });
};
/** Passe d'envoi à cette heure : titres sonnés et objets des e-mails partis. */
const pass = async ({ A }: Org, ms = 0) => {
  const rung: string[] = [];
  const spy = vi.spyOn(push, "sendPush").mockImplementation(async (_d, m) => {
    rung.push(m.title);
    return { ok: true };
  });
  const at = new Date(Date.now() + ms);
  await deliverPendingPush(db, at);
  await deliverOutbox(A.org.id, db, at);
  spy.mockRestore();
  const mails = await db.select().from(O).where(eq(O.status, "envoye"));
  return { rung, mails };
};

it("quatre restaurants en retard à la même heure : une sonnerie, un e-mail, quatre lignes dans la cloche", async () => {
  await late(many);
  expect(await pass(many)).toEqual({ rung: [], mails: [] });
  const { rung, mails } = await pass(many, LATER);
  expect(rung).toEqual(["4 rappels à voir"]);
  expect(mails).toHaveLength(1);
  expect(mails[0]).toMatchObject({ subject: "4 rappels à voir", kind: "resume_rappels" });
  for (const i of [1, 2, 3, 4]) expect(mails[0]!.text).toContain(`Détail ${i}`);
  expect(mails[0]!.text).not.toContain("nuit");
  expect(await db.$count(N)).toBe(4);
  // Le rappel suivant de la journée sait que l'e-mail est parti.
  await late(many);
  expect((await pass(many, 2 * LATER)).mails).toHaveLength(1);
});

it("réglés pendant l'attente : seuls les autres partent, avec leur propre texte", async () => {
  await late(many);
  for (const i of [1, 2])
    await db
      .update(N)
      .set({ readAt: new Date() })
      .where(eq(N.body, `Groupe ${i} · Détail ${i}`));
  const { rung, mails } = await pass(many, LATER);
  expect(rung).toHaveLength(2);
  expect(mails.map((m) => m.subject).sort()).toEqual([
    "HACCP en retard au restaurant 3 : 3 tâches",
    "HACCP en retard au restaurant 4 : 3 tâches",
  ]);
});

it("un seul restaurant : rien n'attend", async () => {
  await late(one);
  const { rung, mails } = await pass(one);
  expect(rung).toEqual(["HACCP en retard au restaurant 1 : 3 tâches"]);
  expect(mails).toHaveLength(1);
});

it("en pleine nuit, pour qui a coupé le silence de nuit : toujours un seul e-mail", async () => {
  vi.stubEnv("ALTAIR_PUSH_NIGHT", "on");
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-23T01:10:00Z") });
  try {
    await setPreference(many.A.ctx, { category: "nuit", channel: "push", enabled: false });
    await late(many);
    expect((await pass(many)).mails).toHaveLength(0);
    const { rung, mails } = await pass(many, LATER);
    expect(rung).toEqual(["4 rappels à voir"]);
    expect(mails.map((m) => m.subject)).toEqual(["4 rappels à voir"]);
  } finally {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  }
});

it("livraisons en retard et publications à valider : réunies aussi, immédiates avec un seul restaurant (C16-354)", async () => {
  const send = async ({ A, places }: Org) => {
    for (const [i, e] of places.entries())
      await dispatchNotification(db, A.org.id, [A.userId], {
        category: i % 2 ? "social_a_valider" : "achats",
        kind: i % 2 ? "social_a_valider" : "livraison_en_retard",
        title: `Rappel du restaurant ${i + 1}`,
        href: i % 2 ? `/instagram?e=${e}` : `/achats/receptions?e=${e}`,
      });
  };
  await send(many);
  expect((await pass(many)).rung).toEqual([]);
  expect((await pass(many, LATER)).rung).toEqual(["4 rappels à voir"]);
  await send(one);
  expect((await pass(one)).rung).toEqual(["Rappel du restaurant 1"]);
});

it("cloche coupée, e-mails gardés : un seul e-mail aussi (C16-357)", async () => {
  await setPreference(many.A.ctx, { category: "hygiene", channel: "in_app", enabled: false });
  try {
    await late(many);
    expect((await pass(many)).mails).toHaveLength(0);
    const { mails } = await pass(many, LATER);
    expect(await db.$count(N)).toBe(0);
    expect(mails.map((m) => m.subject)).toEqual(["4 rappels à voir"]);
    for (const i of [1, 2, 3, 4]) expect(mails[0]!.text).toContain(`HACCP en retard au restaurant ${i}`);
  } finally {
    await setPreference(many.A.ctx, { category: "hygiene", channel: "in_app", enabled: true });
  }
});
