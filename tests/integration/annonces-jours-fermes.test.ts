/** Annonces qui tombent un jour fermé, lien WhatsApp et rapport du mois d'un accès limité (C04-340 à C04-344). */
import { afterAll, beforeAll, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { seal } from "@/lib/auth/secret-box";
import { createUser } from "@/lib/services/core/auth";
import { createCampaign, duplicateCampaign, getCampaign, sendCampaign } from "@/lib/services/marketing/marketing";
import { createGroupCampaign } from "@/lib/services/marketing/group-campaigns";
import { marketingMonthlyReport } from "@/lib/services/marketing/monthly-report";
import { getWhatsapp } from "@/lib/services/marketing/whatsapp";
import { announcementBookingLink, saveBookingChannels } from "@/lib/services/reservations/booking-channels";
import { createCustomer, setConsent } from "@/lib/services/reservations/customers";
import { saveOnlineSettings } from "@/lib/services/reservations/online-booking";
import {
  closeDays,
  createDefaultServices,
  listServices,
  saveService,
} from "@/lib/services/reservations/reservations-services";
import { makeTenant, resetTestDatabase } from "./helpers";

process.env.ALTAIR_ENCRYPTION_KEY ??= "a".repeat(64);
const ORIGIN = "https://altair.test";
process.env.APP_URL = ORIGIN;
const THEFORK = "https://www.thefork.fr/restaurant/bistrot-r1";
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, other: string, only: AccessContext;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Annonces", "owner", ["marketing"]);
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Annonces SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot", city: "Lyon" })).id;
  other = (await createEstablishment(A.ctx, { companyId: co.id, name: "La Brasserie", city: "Paris" })).id;
  only = { ...A.ctx, establishmentIds: [est] };
});
afterAll(async () => {
  await pool.end();
});

it("annonce WhatsApp : jamais le lien d'une page fermée ou coupée, sinon la plateforme choisie (C04-340)", async () => {
  const link = (ctx = A.ctx) => announcementBookingLink(ctx, est, `${ORIGIN}/`);
  expect(await link()).toBeNull();
  await createDefaultServices(A.ctx, est);
  for (const v of await listServices(A.ctx, est))
    await saveService(A.ctx, v.id, { ...v, slotCapacity: 10, serviceCapacity: 40 });
  const { onlineToken } = await saveOnlineSettings(A.ctx, {
    establishmentId: est,
    enabled: true,
    maxCovers: 6,
    autoConfirm: true,
    leadMinutes: 120,
    days: 30,
    message: null,
  });
  expect(await link()).toBe(`${ORIGIN}/reserver/${onlineToken}`);
  await expect(link(B.ctx)).rejects.toThrow();
  // Réglée « ouverte », mais la personne qui l'a ouverte n'a plus de compte : les clients la trouvent fermée.
  const U = schema.users;
  await db.update(U).set({ disabledAt: new Date() }).where(eq(U.id, A.ctx.userId));
  expect(await link()).toBeNull();
  await db.update(U).set({ disabledAt: null }).where(eq(U.id, A.ctx.userId));
  await saveBookingChannels(A.ctx, {
    establishmentId: est,
    instagram: "altair",
    google: "altair",
    site: "thefork",
    theforkUrl: THEFORK,
  });
  expect(await link()).toBe(THEFORK);
});

it("annonce WhatsApp : les congés proches sont rendus à l'écran (C04-341)", async () => {
  await closeDays(A.ctx, { establishmentId: est, from: "2026-12-21", to: "2026-12-27" }, "2026-12-19");
  const away = async (day: string) => (await getWhatsapp(A.ctx, est, db, day)).away;
  expect(await away("2026-12-10")).toBeNull();
  expect(await away("2026-12-20")).toEqual({ from: "2026-12-21", to: "2026-12-27", now: false });
  expect(await away("2026-12-22")).toMatchObject({ to: "2026-12-27", now: true });
});

it("campagne du groupe : le siège et le restaurant fermé ce jour-là sont prévenus (C04-343)", async () => {
  for (const establishmentId of [est, other])
    await db.insert(schema.integrationConnections).values({
      organizationId: A.org.id,
      establishmentId,
      provider: "google_business",
      status: "connected",
      publicConfig: { accountName: "accounts/1", locationName: `accounts/1/locations/${establishmentId}`, title: "F" },
    });
  const userId = await createUser({ email: "resp@test.local", displayName: "Resp", password: "MotDePasseTest-123" });
  await db
    .insert(schema.memberships)
    .values({ userId, organizationId: A.org.id, role: "director", allEstablishments: true });
  const input = {
    title: "Noël",
    googleText: "Menu de Noël chez {etablissement}.",
    scheduledAt: "2026-12-22T11:30",
    sites: [{ establishmentId: est }, { establishmentId: other }],
  };
  const now = new Date("2026-12-19T09:00:00Z");
  const r = await createGroupCampaign(A.ctx, input, now);
  expect(r).toMatchObject({ created: 2, notes: [], closed: ["Le Bistrot"] });
  expect(await createGroupCampaign(A.ctx, input, now)).toEqual(r);
  // La campagne annonce la fermeture : la prévoir un jour fermé est normal (C04-389).
  const conges = { ...input, title: "Congés", googleText: "Nous fermons {etablissement} jusqu'au 27 décembre." };
  expect(await createGroupCampaign(A.ctx, conges, now)).toMatchObject({ created: 2, closed: [] });
  const told = (await db.select().from(schema.notifications).where(eq(schema.notifications.userId, userId))).filter(
    (n) => !n.body?.includes("Congés"),
  );
  expect(told.map((n) => /Campagne du groupe « Noël »/.test(n.body ?? ""))).toEqual([true, true]);
  expect(told.filter((n) => /noté fermé/.test(n.body ?? ""))).toHaveLength(1);
});

it("rapport du mois : un accès limité à un restaurant ne compte pas les clients des autres (C04-344)", async () => {
  const month = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" }).slice(0, 7);
  for (const [lastName, establishmentId] of [
    ["Ici", est],
    ["Loin", other],
    ["Loin aussi", other],
  ] as const) {
    const { id } = await createCustomer(A.ctx, { lastName });
    const at = new Date("2026-10-01T19:00:00Z");
    await db.insert(schema.reservations).values({
      organizationId: A.org.id,
      establishmentId,
      customerId: id,
      day: "2026-10-01",
      time: "20:00",
      startsAt: at,
      endsAt: new Date(at.getTime() + 7_200_000),
      covers: 2,
      status: "terminee",
      name: lastName,
      createdBy: A.ctx.userId,
    });
  }
  const customers = async (ctx: AccessContext) => (await marketingMonthlyReport(ctx, est, month)).customers;
  expect(await customers(A.ctx)).toMatchObject({ created: 3, restaurants: 2 });
  expect(await customers(only)).toMatchObject({ created: 1, restaurants: 1 });
});

it("newsletter gardée ou dupliquée : le lien « Réserver » renouvelé la suit, une page fermée est dite (C04-345, C04-346)", async () => {
  const online = { establishmentId: est, enabled: true, maxCovers: 6, autoConfirm: true, leadMinutes: 120, days: 30 };
  await saveBookingChannels(A.ctx, { establishmentId: est, instagram: "altair", google: "altair", site: "altair" });
  const was = (await saveOnlineSettings(A.ctx, { ...online, message: null })).onlineToken!;
  const foreign = `https://autre.test/reserver/${"x".repeat(24)}`;
  const written = `Réservez : ${ORIGIN}/reserver/${was}/bouton/newsletter. Ou ${foreign}`;
  const first = await createCampaign(A.ctx, {
    establishmentId: est,
    title: "Noël",
    segment: "accord",
    subject: "Menu de Noël",
    body: written,
    smsText: `Réservez : ${ORIGIN}/reserver/${was}/bouton/newsletter`,
  });
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
  const seen = (id: string) => getCampaign(A.ctx, id, today);
  expect((await seen(first.id)).preview).toContain(written);
  const now = (await saveOnlineSettings(A.ctx, { ...online, message: null }, { newLink: true })).onlineToken!;
  expect(now).not.toBe(was);
  const live = `Réservez : ${ORIGIN}/reserver/${now}/bouton/newsletter`;
  const { id } = await duplicateCampaign(A.ctx, first.id);
  // Le texte enregistré ne bouge pas (la page compare ce qu'elle a montré) ; l'aperçu et le SMS montrent le lien qui partira.
  expect(await seen(id)).toMatchObject({ body: written, sms: live, bookingClosed: false });
  expect((await seen(id)).preview).toContain(`${live}. Ou ${foreign}`);
  const RS = schema.reservationSettings;
  await db.update(RS).set({ onlineEnabled: false }).where(eq(RS.establishmentId, est));
  expect((await seen(id)).bookingClosed).toBe(true);
  await db.update(RS).set({ onlineEnabled: true }).where(eq(RS.establishmentId, est));

  const c = await createCustomer(A.ctx, { lastName: "Lecteur", email: "lecteur.test@example.com" });
  await setConsent(A.ctx, c.id, { email: true, sms: false, tracking: false, source: "ecrit" });
  await db.insert(schema.integrationConnections).values({
    organizationId: A.org.id,
    provider: "gmail",
    status: "connected",
    secretEnc: seal("abcdabcdabcdabcd"),
    publicConfig: { address: "resto.test@example.com", senderName: "Le Bistrot", appUrl: ORIGIN },
  });
  await sendCampaign(A.ctx, id, today);
  const O = schema.emailOutbox;
  const [mail] = await db.select().from(O).where(eq(O.toEmail, "lecteur.test@example.com"));
  expect(mail!.text).toContain(live);
  expect(mail!.text).not.toContain(was);
  expect((await seen(id)).body).toContain(live);
});
