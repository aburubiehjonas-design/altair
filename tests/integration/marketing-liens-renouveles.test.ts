/** Lien « Réserver » renouvelé ou page fermée, et alertes qui ne se contredisent plus (C04-352 à C04-356). */
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { hashToken } from "@/lib/services/core/auth";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createCampaign, recordClick } from "@/lib/services/marketing/marketing";
import { attachPostImage } from "@/lib/services/marketing/social-images";
import { saveMetaConnection } from "@/lib/services/marketing/social-connexion";
import { runSocialPublisher } from "@/lib/services/marketing/social-envoi";
import { getPost, schedulePost } from "@/lib/services/marketing/social";
import { saveVisual } from "@/lib/services/marketing/studio";
import { marketingToday } from "@/lib/services/marketing/today";
import { saveBookingChannels } from "@/lib/services/reservations/booking-channels";
import { createCustomer } from "@/lib/services/reservations/customers";
import { saveOnlineSettings } from "@/lib/services/reservations/online-booking";
import { createDefaultServices } from "@/lib/services/reservations/reservations-services";
import { parisDay, parisInstant } from "@/lib/social/rules";
import type { MetaFetcher } from "@/lib/social/meta";
import ReservePage from "@/app/reserver/[jeton]/page";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));
process.env.ALTAIR_ENCRYPTION_KEY ??= "a".repeat(64);
const ORIGIN = "https://altair.test";
process.env.APP_URL = ORIGIN;
const THEFORK = "https://www.thefork.fr/restaurant/bistrot-r1";
const TODAY = parisDay(new Date());
const NOW = parisInstant(TODAY, "09:00");
let A: Awaited<ReturnType<typeof makeTenant>>, est: string, was: string, live: string;
const RS = schema.reservationSettings;
const online = { enabled: true, maxCovers: 6, autoConfirm: true, leadMinutes: 120, days: 60, message: null };
const texts = async () => (await marketingToday(A.ctx, est, TODAY, NOW)).alerts.map((a) => a.text).join("\n");

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Liens", "owner", ["marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Liens SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot", city: "Lyon" })).id;
  await createDefaultServices(A.ctx, est, { serviceCapacity: 40 });
  was = (await saveOnlineSettings(A.ctx, { establishmentId: est, ...online })).onlineToken!;
  live = (await saveOnlineSettings(A.ctx, { establishmentId: est, ...online }, { newLink: true })).onlineToken!;
  expect(live).not.toBe(was);
});
afterAll(async () => {
  await pool.end();
});

it("page coupée : plus d'alerte « encore réservable en ligne » à côté (C04-352)", async () => {
  await db.insert(schema.haccpDaySettings).values({
    establishmentId: est,
    organizationId: A.org.id,
    closures: [{ from: TODAY, to: TODAY, label: "Congés" }],
  });
  expect(await texts()).toMatch(/encore réservable en ligne/);
  await db.update(RS).set({ onlineBy: null }).where(eq(RS.establishmentId, est));
  const cut = await texts();
  expect(cut).toMatch(/Page de réservation coupée/);
  expect(cut).not.toMatch(/réservable en ligne/);
  await db.update(RS).set({ onlineBy: A.ctx.userId }).where(eq(RS.establishmentId, est));
});

it("« Fermé temporairement » sur Google : tu pendant les congés, dit sinon (C04-353)", async () => {
  const own = { organizationId: A.org.id, provider: "google_business", status: "connected" as const };
  await db.insert(schema.integrationConnections).values([
    {
      ...own,
      provider: "google_account",
      secretEnc: seal("jeton-fictif"),
      publicConfig: { accountName: "accounts/1", businessProfile: true },
    },
    {
      ...own,
      establishmentId: est,
      publicConfig: {
        accountName: "accounts/1",
        locationName: "accounts/1/locations/2",
        title: "F",
        insights: {
          last28: { views: 1 },
          prev28: { views: 1 },
          info: { openStatus: "CLOSED_TEMPORARILY" },
        },
      },
    },
  ]);
  expect(await texts()).not.toMatch(/Google affiche/);
  await db.update(schema.haccpDaySettings).set({ closures: [] });
  expect(await texts()).toMatch(/Google affiche « Fermé temporairement »/);
});

it("page de réservation fermée : le client est envoyé vers la plateforme du restaurant (C04-354)", async () => {
  const page = async () =>
    renderToStaticMarkup(
      await ReservePage({ params: Promise.resolve({ jeton: live }), searchParams: Promise.resolve({}) }),
    );
  await db.update(RS).set({ onlineEnabled: false }).where(eq(RS.establishmentId, est));
  expect(await page()).toMatch(/Appelez directement le restaurant/);
  await saveBookingChannels(A.ctx, {
    establishmentId: est,
    instagram: "altair",
    google: "altair",
    site: "thefork",
    theforkUrl: THEFORK,
  });
  const html = await page();
  expect(html).toContain(`href="${THEFORK}"`);
  expect(html).not.toMatch(/Appelez directement/);
  await db.update(RS).set({ onlineEnabled: true }).where(eq(RS.establishmentId, est));
});

it("publication programmée avec un ancien lien : le lien du moment part (C04-355)", async () => {
  await saveMetaConnection(A.ctx, est, "EAAB" + "x".repeat(60), "123456789");
  const visualId = await saveVisual(A.ctx, {
    establishmentId: est,
    template: "plat",
    format: "carre",
    content: { name: "Burger", description: "Maison" },
  });
  const caption = `Burger du jour. Réservez : ${ORIGIN}/reserver/${was}/bouton/facebook`;
  const id = await schedulePost(
    A.ctx,
    { visualId, networks: ["facebook"], caption, scheduledAt: `${TODAY}T10:00` },
    NOW,
  );
  const png = new Uint8Array(40);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(png.buffer).setUint32(16, 1080);
  new DataView(png.buffer).setUint32(20, 1080);
  await attachPostImage(A.ctx, id, png);
  const calls: string[] = [];
  const spy: MetaFetcher = async (...args) => {
    calls.push(
      decodeURIComponent(JSON.stringify(args.map((a) => (typeof a === "string" ? a : String(a?.body ?? ""))))),
    );
    return { status: 503, text: async () => JSON.stringify({ error: { message: "Panne fictive" } }) };
  };
  await runSocialPublisher(new Date(NOW.getTime() + 2 * 3_600_000), ORIGIN, db, spy);
  const sent = calls.join("\n");
  expect(sent).toContain(`/reserver/${live}/bouton/facebook`);
  expect(sent).not.toContain(was);
  // Le texte enregistré ne change pas tout seul.
  expect((await getPost(A.ctx, id)).caption).toBe(caption);
});

it("clic dans une newsletter déjà reçue : le lien « Réserver » d'avant mène à la page du moment (C04-356)", async () => {
  const c = await createCampaign(A.ctx, {
    establishmentId: est,
    title: "Noël",
    segment: "accord",
    subject: "Menu",
    body: `Réservez : ${ORIGIN}/reserver/${was}/bouton/newsletter ou https://exemple.test/menu`,
  });
  const { id: customerId } = await createCustomer(A.ctx, { lastName: "Lecteur" });
  await db.insert(schema.campaignRecipients).values({
    organizationId: A.org.id,
    campaignId: c.id,
    customerId,
    email: "lecteur.test@example.com",
    unsubscribeTokenHash: hashToken("sortie"),
    trackTokenHash: hashToken("suivi"),
  });
  expect(await recordClick("suivi", 0)).toBe(`${ORIGIN}/reserver/${live}/bouton/newsletter`);
  expect(await recordClick("suivi", 1)).toBe("https://exemple.test/menu");
  expect(await recordClick("inconnu", 0)).toBeNull();
  const [n] = await db
    .select()
    .from(schema.campaignRecipients)
    .where(and(eq(schema.campaignRecipients.campaignId, c.id)));
  // Sans accord de mesure, rien n'est compté.
  expect(n!.clicks).toBe(0);
});
