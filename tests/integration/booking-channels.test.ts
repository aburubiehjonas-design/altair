import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { setPreference } from "@/lib/services/core/notification-preferences";
import { NextRequest } from "next/server";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createRoom, saveLayout } from "@/lib/services/reservations/floor-plan";
import { createDefaultServices, listServices, saveService } from "@/lib/services/reservations/reservations-services";
import {
  isPublicBookingOpen,
  publicBook,
  saveOnlineSettings,
  signalerPagesCoupees,
} from "@/lib/services/reservations/online-booking";
import {
  BookingChannelError,
  getBookingChannels,
  newsletterBookingLinks,
  resolveBookingButton,
  saveBookingChannels,
} from "@/lib/services/reservations/booking-channels";
import { publicRestaurantPage } from "@/lib/services/marketing/visibility";
import { publicReservationView } from "@/lib/services/reservations/reservation-self-service";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { withUtm } from "@/lib/reservations/channels";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, token: string;
const NOW = new Date("2026-12-03T10:00:00Z");
const SAT = "2026-12-05";
const TF = "https://www.thefork.fr/restaurant/le-bistrot-r42";
const choice = (o: Record<string, string> = {}) => ({
  establishmentId: est,
  instagram: "altair",
  google: "altair",
  site: "altair",
  ...o,
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Bouton", "owner", ["haccp", "rh", "achats", "marketing"]);
  B = await makeTenant("Autre", "owner", ["haccp", "rh", "achats", "marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Bouton SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  await createDefaultServices(A.ctx, est, { serviceCapacity: 500 });
  const soir = (await listServices(A.ctx, est)).find((x) => x.name === "Soir")!;
  await saveService(A.ctx, soir.id, {
    establishmentId: est,
    name: "Soir",
    weekdays: [2, 3, 4, 5, 6],
    firstTime: "19:00",
    lastTime: "22:00",
    slotMinutes: 30,
    slotCapacity: 4,
    serviceCapacity: 40,
    durationMinutes: 120,
  });
  const room = await createRoom(A.ctx, { establishmentId: est, name: "Salle" });
  await saveLayout(A.ctx, room.id, {
    version: room.version,
    name: "Salle",
    widthCm: 1200,
    heightCm: 800,
    items: [
      {
        kind: "table" as const,
        shape: "square" as const,
        label: "1",
        seats: 4,
        x: 100,
        y: 200,
        w: 80,
        h: 80,
        rotation: 0,
      },
    ],
  });
  token = (
    await saveOnlineSettings(A.ctx, {
      establishmentId: est,
      enabled: true,
      maxCovers: 6,
      autoConfirm: true,
      leadMinutes: 120,
      days: 30,
      message: null,
    })
  ).onlineToken!;
});
afterAll(async () => {
  await pool.end();
});

describe("bouton « Réserver » au choix", () => {
  it("par défaut : page ALTAIR partout ; réglages réservés à la direction ; cloisonné", async () => {
    const d = await getBookingChannels(A.ctx, est, NOW);
    expect(d.altairOpen).toBe(true);
    expect(d.placements.map((p) => [p.code, p.resolved?.target])).toEqual([
      ["instagram", "altair"],
      ["google", "altair"],
      ["site", "altair"],
    ]);
    await expect(saveBookingChannels({ ...A.ctx, role: "chef" }, choice())).rejects.toThrow(PermissionDeniedError);
    await expect(saveBookingChannels(B.ctx, choice())).rejects.toThrow(PermissionDeniedError);
    await expect(getBookingChannels(B.ctx, est)).rejects.toThrow(PermissionDeniedError);
  });

  it("lien suivi pour la newsletter : celui du restaurant, cloisonné, sans le droit de voir les réservations : aucun", async () => {
    const url = `https://altair.test/reserver/${token}/bouton/newsletter`;
    expect(await newsletterBookingLinks(A.ctx, [est], "https://altair.test/")).toEqual({ [est]: url });
    expect((await resolveBookingButton(token, "newsletter", NOW, undefined, false))?.url).toBe(
      `/reserver/${token}?via=newsletter`,
    );
    await expect(newsletterBookingLinks(B.ctx, [est], "https://altair.test")).rejects.toThrow(PermissionDeniedError);
    // Page fermée, aucune plateforme choisie : pas de lien qui ne mène nulle part.
    const RS = schema.reservationSettings;
    await db.update(RS).set({ onlineEnabled: false }).where(eq(RS.establishmentId, est));
    expect(await newsletterBookingLinks(A.ctx, [est], "https://altair.test")).toEqual({});
    await db.update(RS).set({ onlineEnabled: true }).where(eq(RS.establishmentId, est));
  });

  it("une plateforme exige son lien, sur son propre domaine", async () => {
    await expect(saveBookingChannels(A.ctx, choice({ instagram: "thefork" }))).rejects.toThrow(
      /renseignez d'abord le lien/,
    );
    await expect(saveBookingChannels(A.ctx, choice({ theforkUrl: "https://thefork.fr.pirate.com/x" }))).rejects.toThrow(
      BookingChannelError,
    );
    await expect(saveBookingChannels(A.ctx, choice({ google: "inconnu" }))).rejects.toThrow(/Canal inconnu/);
    await saveBookingChannels(A.ctx, choice({ instagram: "thefork", theforkUrl: TF }));
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.organizationId, A.ctx.organizationId),
          eq(schema.auditLog.action, "reservation.booking_channels"),
        ),
      );
    expect(audit).toHaveLength(1);
  });

  it("lien public : redirige vers le canal choisi et compte les clics, sans changer le lien collé", async () => {
    expect(await resolveBookingButton(token, "instagram", NOW)).toEqual({
      url: withUtm(TF, "instagram"),
      target: "thefork",
    });
    expect(await resolveBookingButton(token, "google", NOW)).toEqual({
      url: `/reserver/${token}?via=google`,
      target: "altair",
    });
    expect(await resolveBookingButton(token, "google", NOW)).not.toBeNull();
    expect(await resolveBookingButton(token, "tiktok", NOW)).toBeNull();
    expect(await resolveBookingButton("jeton-inconnu", "google", NOW)).toBeNull();
    // Changement de canal : le même lien mène ailleurs.
    await saveBookingChannels(A.ctx, choice({ instagram: "altair", theforkUrl: TF }));
    expect((await resolveBookingButton(token, "instagram", NOW))!.target).toBe("altair");
    const d = await getBookingChannels(A.ctx, est, NOW);
    expect(d.clicks.filter((c) => c.placement === "google").reduce((a, c) => a + c.clicks, 0)).toBe(2);
    expect(d.clicks.find((c) => c.placement === "instagram" && c.target === "thefork")!.clicks).toBe(1);
  });

  it("page ALTAIR fermée : repli sur la plateforme renseignée, sinon aucun canal", async () => {
    await saveOnlineSettings(A.ctx, {
      establishmentId: est,
      enabled: false,
      maxCovers: 6,
      autoConfirm: true,
      leadMinutes: 120,
      days: 30,
      message: null,
    });
    expect(await resolveBookingButton(token, "google", NOW)).toEqual({ url: withUtm(TF, "google"), target: "thefork" });
    expect((await getBookingChannels(A.ctx, est, NOW)).placements.find((p) => p.code === "google")!.resolved).toEqual({
      target: "thefork",
      fallback: true,
    });
    await saveBookingChannels(A.ctx, choice());
    expect(await resolveBookingButton(token, "google", NOW)).toBeNull();
    await saveOnlineSettings(A.ctx, {
      establishmentId: est,
      enabled: true,
      maxCovers: 6,
      autoConfirm: true,
      leadMinutes: 120,
      days: 30,
      message: null,
    });
  });

  it("une réservation venue du bouton Google ou Instagram arrive dans l'agenda avec son origine", async () => {
    const guest = { day: SAT, time: "20:00", covers: 2, name: "Durand", phone: "06 11 22 33 44" };
    await publicBook(token, guest, { ip: "198.51.100.8", userAgent: "vitest" }, NOW, db, "google");
    await publicBook(
      token,
      { ...guest, time: "20:30", name: "Martin" },
      { ip: "198.51.100.9", userAgent: "vitest" },
      NOW,
      db,
      "instagram",
    );
    await publicBook(
      token,
      { ...guest, time: "19:30", name: "Petit" },
      { ip: "198.51.100.10", userAgent: "vitest" },
      NOW,
      db,
      "bidon",
    );
    const rows = await db
      .select({
        name: schema.reservations.name,
        source: schema.reservations.source,
        note: schema.reservations.internalNote,
      })
      .from(schema.reservations)
      .where(eq(schema.reservations.establishmentId, est));
    const by = Object.fromEntries(rows.map((r) => [r.name, r]));
    expect(by.Durand).toMatchObject({ source: "google", note: "Réservation en ligne (bouton Google)" });
    expect(by.Martin).toMatchObject({ source: "reseaux", note: "Réservation en ligne (bouton Instagram)" });
    expect(by.Petit!.source).toBe("site");
    const d = await getBookingChannels(A.ctx, est, NOW);
    expect(d.reservationsBySource).toMatchObject({ google: 1, reseaux: 1, site: 1 });
  });
  it("liens suivis en plus (v0.636) : Facebook suit Instagram, actualités suivent Google, e-mails suivent le site ; clics et origine à part", async () => {
    await saveBookingChannels(A.ctx, choice({ instagram: "thefork", theforkUrl: TF }));
    const fb = await resolveBookingButton(token, "facebook", NOW);
    expect(fb!.target).toBe("thefork");
    expect(fb!.url).toContain("utm_source=facebook");
    expect(fb!.url).toContain("utm_medium=social");
    expect(await resolveBookingButton(token, "actualites", NOW)).toEqual({
      url: `/reserver/${token}?via=actualites`,
      target: "altair",
    });
    const d = await getBookingChannels(A.ctx, est, NOW);
    expect(d.clicks.find((c) => c.placement === "facebook")!.clicks).toBe(1);
    expect(d.extraPlacements.map((p) => p.code)).toEqual(["facebook", "actualites", "newsletter"]);
    const guest = { day: SAT, time: "21:00", covers: 2, name: "Lemoine", phone: "06 55 22 33 44" };
    await publicBook(token, guest, { ip: "198.51.100.20", userAgent: "vitest" }, NOW, db, "newsletter");
    const [r] = await db
      .select({ source: schema.reservations.source, note: schema.reservations.internalNote })
      .from(schema.reservations)
      .where(and(eq(schema.reservations.establishmentId, est), eq(schema.reservations.name, "Lemoine")));
    expect(r).toEqual({ source: "email", note: "Réservation en ligne (lien E-mails aux clients)" });
  });

  it("UTM : paramètres déjà présents gardés", () => {
    expect(withUtm("https://www.thefork.fr/r/x?utm_source=moi", "instagram")).toBe(
      "https://www.thefork.fr/r/x?utm_source=moi&utm_medium=social&utm_campaign=reserver",
    );
    expect(withUtm("pas une adresse", "site")).toBe("pas une adresse");
  });

  it("robot ou aperçu de lien : redirigé sans compter de clic (C21-130)", async () => {
    const { GET } = await import("@/app/reserver/[jeton]/bouton/[emplacement]/route");
    const clicks = async () =>
      (
        await db
          .select({ n: schema.bookingButtonClicks.clicks })
          .from(schema.bookingButtonClicks)
          .where(eq(schema.bookingButtonClicks.placement, "facebook"))
      ).reduce((a, c) => a + c.n, 0);
    const visit = (ua: string, method = "GET") =>
      GET(new NextRequest("https://altair.example/x", { method, headers: { "user-agent": ua } }), {
        params: Promise.resolve({ jeton: token, emplacement: "facebook" }),
      });
    const before = await clicks();
    const phone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Safari/604.1";
    expect((await visit("facebookexternalhit/1.1")).status).toBe(302);
    expect((await visit(phone, "HEAD")).status).toBe(302);
    expect(await clicks()).toBe(before);
    expect((await visit(phone)).headers.get("location")).toContain("utm_source=facebook");
    expect(await clicks()).toBe(before + 1);
  });

  it("la personne qui a ouvert la page n'a plus accès : responsables prévenus une fois, réarmé en rouvrant (C21-129)", async () => {
    const N = schema.notifications,
      M = schema.memberships;
    const told = () =>
      db
        .select()
        .from(N)
        .where(and(eq(N.organizationId, A.org.id), eq(N.kind, "page_reservation_coupee")));
    expect(await signalerPagesCoupees()).toBe(0); // page ouverte : rien
    // Un collègue l'a ouverte, puis quitte l'équipe.
    const [left] = await db
      .insert(schema.users)
      .values({ email: "parti@exemple.fr", displayName: "Parti", passwordHash: "x" })
      .returning();
    await db
      .update(schema.reservationSettings)
      .set({ onlineBy: left!.id })
      .where(eq(schema.reservationSettings.establishmentId, est));
    // Page publique, « Ma réservation » et proposition d'actualité ne mènent plus à une page fermée (C21-131).
    await db.insert(schema.seoProfiles).values({
      establishmentId: est,
      organizationId: A.org.id,
      publicSlug: "le-bistrot-test",
      publicEnabled: true,
    });
    const [mine] = await db
      .select({ t: schema.reservations.manageToken })
      .from(schema.reservations)
      .where(eq(schema.reservations.establishmentId, est))
      .limit(1);
    const links = async () => [
      (await publicRestaurantPage("le-bistrot-test"))!.bookingUrl,
      (await publicReservationView(mine!.t!))!.bookingUrl,
    ];
    // Page fermée : la plateforme du restaurant prend le relais, comme sur son site (C04-351).
    const thefork = "https://www.thefork.fr/restaurant/le-bistrot-r42";
    expect(await links()).toEqual([thefork, thefork]);
    expect(await isPublicBookingOpen(token)).toBe(false);
    // C16-217 : sujet coupé par tous, la coupure reste à dire.
    const cut = async (enabled: boolean) => {
      for (const channel of ["in_app", "email", "push"] as const)
        await setPreference(A.ctx, { category: "reservations", channel, enabled });
    };
    await cut(false);
    expect(await signalerPagesCoupees()).toBe(0);
    await cut(true);
    expect(await signalerPagesCoupees()).toBe(1);
    expect(await signalerPagesCoupees()).toBe(0);
    const n = await told();
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({ userId: A.userId, href: `/reservations-google?e=${est}`, readAt: null });
    await settleSolvedAlerts();
    expect((await told())[0]!.readAt).toBeNull();
    // Accès rendu à cette personne, puis retiré de nouveau, sans toucher aux réglages : deuxième coupure, dite aussi (C16-278).
    const par = (onlineBy: string) =>
      db
        .update(schema.reservationSettings)
        .set({ onlineBy, updatedAt: sql`${schema.reservationSettings.updatedAt}` })
        .where(eq(schema.reservationSettings.establishmentId, est));
    await par(A.userId);
    expect(await signalerPagesCoupees()).toBe(0);
    expect((await told())[0]!.readAt).not.toBeNull();
    expect(await signalerPagesCoupees()).toBe(0);
    await db.delete(N).where(eq(N.kind, "page_reservation_coupee"));
    await par(left!.id);
    expect(await signalerPagesCoupees()).toBe(1);
    expect(await signalerPagesCoupees()).toBe(0);
    const reopen = (ctx: typeof A.ctx) =>
      saveOnlineSettings(ctx, {
        establishmentId: est,
        enabled: true,
        maxCovers: 6,
        autoConfirm: true,
        leadMinutes: 120,
        days: 30,
        message: null,
      });
    await reopen(A.ctx);
    expect(await isPublicBookingOpen(token)).toBe(true);
    expect((await links()).map((u) => u?.replace(/^https?:..[^/]+/, ""))).toEqual([
      `/reserver/${token}`,
      `/reserver/${token}`,
    ]);
    // Restaurant fermé définitivement sur Google : la page publique ne propose plus de réserver.
    await db.insert(schema.integrationConnections).values({
      organizationId: A.org.id,
      establishmentId: est,
      provider: "google_business",
      status: "connected",
      publicConfig: { insights: { info: { openStatus: "CLOSED_PERMANENTLY" } } },
    });
    expect((await publicRestaurantPage("le-bistrot-test"))!).toMatchObject({ closed: "definitif", bookingUrl: null });
    await settleSolvedAlerts();
    expect((await told())[0]!.readAt).not.toBeNull();
    // Enregistrée par quelqu'un qui règle la page sans prendre de réservations : elle reste ouverte.
    await reopen({ ...A.ctx, userId: left!.id, role: "manager", permissions: new Set(["reservations.settings"]) });
    expect(await isPublicBookingOpen(token)).toBe(true);
    // Droit retiré à la personne qui l'a ouverte : nouvelle coupure, nouveau message.
    await db
      .update(M)
      .set({ role: "manager", permissionsRemoved: ["reservations.manage"] })
      .where(eq(M.userId, A.userId));
    expect(await signalerPagesCoupees()).toBe(1);
    await db.update(M).set({ role: "owner", permissionsRemoved: [] }).where(eq(M.userId, A.userId));
  });
});
