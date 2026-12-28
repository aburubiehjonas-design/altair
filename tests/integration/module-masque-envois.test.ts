import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PACK_CODES, normalizePacks } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { setModulePacks } from "@/lib/services/account/module-packs";
import { moduleOuvert } from "@/lib/services/core/access";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { signupInfo } from "@/lib/services/marketing/loyalty-cards";
import { saveMetaConnection } from "@/lib/services/marketing/social-connexion";
import { runSocialPublisher } from "@/lib/services/marketing/social-envoi";
import { runSupplierPaymentNotices } from "@/lib/services/purchasing/supplier-payment-notices";
import { reservationsAVenir } from "@/lib/services/reservations/a-venir";
import {
  closedBookingRestaurant,
  publicBookingPage,
  signalerPagesCoupees,
} from "@/lib/services/reservations/online-booking";
import { createReservation } from "@/lib/services/reservations/reservations";
import { addDays } from "@/lib/reservations/rules";
import { todayParis } from "@/lib/web/scope";
import type { MetaFetcher } from "@/lib/social/meta";
import { makeTenant, resetTestDatabase } from "./helpers";

// C07-182 : un module masqué dans Réglages n'envoie plus rien tout seul vers l'extérieur. Données fictives, Meta simulé.
const P = schema.socialPosts,
  O = schema.organizations;
const NOW = new Date("2026-12-24T09:00:00Z");
let T: Awaited<ReturnType<typeof makeTenant>>, est: string;
let envois = 0;
const meta: MetaFetcher = async (_url, init) => {
  if (init.method !== "GET") envois++;
  return { status: 200, text: async () => JSON.stringify({ id: "55556666", post_id: "1_2" }) };
};

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("Masque", "owner", [...PACK_CODES]);
  const co = await createCompany(T.ctx, { legalName: "Fictif SAS" });
  est = (await createEstablishment(T.ctx, { companyId: co.id, name: "Bistrot", city: "Paris" })).id;
  await saveMetaConnection(T.ctx, est, "EAAB" + "x".repeat(60), "123456789");
});
beforeEach(() => {
  envois = 0;
});
afterAll(async () => {
  await pool.end();
});

describe("module masqué : plus aucun envoi automatique", () => {
  it("publication programmée : gardée tant que Marketing est masqué, publiée quand il revient", async () => {
    const [post] = await db
      .insert(P)
      .values({
        organizationId: T.org.id,
        establishmentId: est,
        source: "manuel",
        kind: "post",
        image: Buffer.from("image fictive"),
        imageMime: "image/png",
        networks: ["facebook"],
        caption: "Notre tartare",
        scheduledAt: new Date(NOW.getTime() - 3_600_000),
        status: "planifie",
        approvedBy: T.ctx.userId,
        approvedAt: NOW,
        publicToken: "jeton-module-masque".padEnd(32, "x"),
      })
      .returning({ id: P.id });
    const statut = async () => (await db.select({ s: P.status }).from(P).where(eq(P.id, post!.id)))[0]!.s;

    await setModulePacks(T.ctx, ["haccp"]);
    await runSocialPublisher(NOW, "https://altair.test", db, meta);
    expect([envois, await statut()]).toEqual([0, "planifie"]);

    await setModulePacks(T.ctx, ["haccp", "marketing"]);
    await runSocialPublisher(NOW, "https://altair.test", db, meta);
    expect(envois).toBeGreaterThan(0);
    expect(await statut()).toBe("publie");
  });

  it("avis de paiement aux fournisseurs : le compte n'est plus parcouru sans Finance", async () => {
    await db.insert(schema.supplierPaymentNoticeSettings).values({ organizationId: T.org.id, enabled: true });
    await setModulePacks(T.ctx, ["achats"]);
    expect(await runSupplierPaymentNotices(NOW, db)).toMatchObject({ organizations: 0 });
    await setModulePacks(T.ctx, ["achats", "finance"]);
    expect(await runSupplierPaymentNotices(NOW, db)).toMatchObject({ organizations: 1 });
  });

  it("CA07-01 : réservation en ligne et inscription à la fidélité fermées, tables déjà prises gardées et dites", async () => {
    const RS = schema.reservationSettings,
      LP = schema.loyaltyPrograms,
      N = schema.notifications;
    const token = "jeton-reservation-masquee";
    await db.insert(RS).values({
      organizationId: T.org.id,
      establishmentId: est,
      onlineEnabled: true,
      onlineToken: token,
      onlineBy: T.ctx.userId,
    });
    const code = "K7QDM2XP9A";
    await db.insert(LP).values({
      organizationId: T.org.id,
      establishmentId: est,
      rewardLabel: "Un café",
      startsOn: "2026-01-01",
      visitsPerReward: 10,
      signupCode: code,
      active: true,
    });
    await setModulePacks(T.ctx, ["haccp", "marketing"]);
    const reservation = { establishmentId: est, time: "20:00", covers: 2, name: "Client Fictif", phone: "0600000000" };
    await createReservation(T.ctx, { ...reservation, day: addDays(todayParis(), 2) });
    expect(await publicBookingPage(token, NOW)).not.toBeNull();
    expect(await signupInfo(code)).not.toBeNull();
    expect(await reservationsAVenir(T.ctx)).toBe(1);
    expect(await reservationsAVenir(T.ctx, new Date(Date.now() + 5 * 86_400_000))).toBe(0);
    const alerte = async (title: string) => {
      await dispatchNotification(db, T.org.id, [T.ctx.userId], {
        category: "reservations",
        establishmentId: est,
        title,
        body: "Table de 2",
        href: `/reservations-google?e=${est}`,
      });
      return (await db.select().from(N).where(eq(N.title, title)))[0];
    };
    expect((await alerte("Module affiché"))?.href).toContain("/reservations-google");

    await setModulePacks(T.ctx, ["haccp"]);
    expect(await publicBookingPage(token, NOW)).toBeNull();
    // La page fermée dit toujours quel restaurant appeler, et personne n'est alerté d'une « coupure » voulue.
    expect(await closedBookingRestaurant(token)).toMatchObject({ restaurant: "Bistrot" });
    expect(await signalerPagesCoupees(db)).toBe(0);
    expect(await signupInfo(code)).toBeNull();
    // Un client annule une table déjà prise : l'équipe est prévenue, sans lien vers une page masquée.
    expect(await alerte("Module masqué")).toMatchObject({ body: expect.stringContaining("Table de 2"), href: null });
    expect(await db.$count(schema.reservations, eq(schema.reservations.organizationId, T.org.id))).toBe(1);

    await setModulePacks(T.ctx, ["haccp", "marketing"]);
    expect(await publicBookingPage(token, NOW)).not.toBeNull();
  });

  it("suit la même règle que les pages, liste vide ou inconnue comprise", async () => {
    for (const packs of [["haccp"], ["rh", "marketing"], [], ["ancien"], ["ancien", "achats"]]) {
      await db.update(O).set({ modulePacks: packs }).where(eq(O.id, T.org.id));
      for (const c of PACK_CODES) {
        const [r] = await db
          .select({ ouvert: moduleOuvert(O.id, c) })
          .from(O)
          .where(eq(O.id, T.org.id));
        expect([packs, c, r!.ouvert]).toEqual([packs, c, normalizePacks(packs).includes(c)]);
      }
    }
  });
});
