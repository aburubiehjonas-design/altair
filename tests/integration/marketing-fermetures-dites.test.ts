/** Appli MARKETING : ce que l'accueil du site signalait déjà, groupes un jour fermé, plat retiré, plateforme choisie (C04-347 à C04-351). */
import { afterAll, beforeAll, expect, it, onTestFinished } from "vitest";
import { and, desc, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import type { ClubReader } from "@/lib/integrations/club-groupes";
import { connectClub, getGroupBooking, listGroupBookings, syncClub } from "@/lib/services/marketing/group-bookings";
import { DISH_RETIRED, noLongerTrue } from "@/lib/services/marketing/post-facts";
import { getSeo } from "@/lib/services/marketing/seo";
import { marketingToday } from "@/lib/services/marketing/today";
import { publicRestaurantPage, setPublicPage } from "@/lib/services/marketing/visibility";
import { saveBookingChannels, siteBookingUrl } from "@/lib/services/reservations/booking-channels";
import { saveOnlineSettings } from "@/lib/services/reservations/online-booking";
import { publicReservationView } from "@/lib/services/reservations/reservation-self-service";
import { createDefaultServices, listServices, saveService } from "@/lib/services/reservations/reservations-services";
import { aLaDate } from "../aides/horloge";
import { makeTenant, resetTestDatabase } from "./helpers";

const ORIGIN = "https://altair.test";
process.env.APP_URL = ORIGIN;
const THEFORK = "https://www.thefork.fr/restaurant/bistrot-r1";
const TODAY = "2027-01-04";
const NOW = new Date("2027-01-04T09:00:00Z");
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>, est: string;
let token: string;
const online = { enabled: true, maxCovers: 6, autoConfirm: true, leadMinutes: 120, days: 60, message: null };
const group = (externalRef: string, day: string) => ({
  externalRef,
  day,
  time: "12:00",
  service: "dejeuner" as const,
  state: "confirmee" as const,
  pax: 30,
  agency: "Cars Fictifs",
});
const said = async (ctx: AccessContext = A.ctx) => (await marketingToday(ctx, est, TODAY, NOW)).alerts;
const about = async (re: RegExp, ctx?: AccessContext) => (await said(ctx)).filter((a) => re.test(a.text));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Fermetures dites", "owner", ["marketing"]);
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Fermetures SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot", city: "Lyon" })).id;
  await createDefaultServices(A.ctx, est);
  for (const v of await listServices(A.ctx, est))
    await saveService(A.ctx, v.id, { ...v, slotCapacity: 10, serviceCapacity: 40 });
  token = (await saveOnlineSettings(A.ctx, { establishmentId: est, ...online })).onlineToken!;
});
afterAll(async () => {
  await pool.end();
});

it("clients attendus un jour de congés : dits dans l'appli, avec le lien pour les prévenir (C04-347)", async () => {
  expect(await about(/fermeture|coupée|Club/)).toEqual([]);
  await db.insert(schema.reservations).values({
    organizationId: A.org.id,
    establishmentId: est,
    day: "2027-01-20",
    time: "12:30",
    startsAt: new Date("2027-01-20T11:30:00Z"),
    endsAt: new Date("2027-01-20T13:00:00Z"),
    covers: 2,
    name: "Client fictif",
    status: "confirmee",
    createdBy: A.ctx.userId,
  });
  await db.insert(schema.haccpDaySettings).values({
    establishmentId: est,
    organizationId: A.org.id,
    closures: [{ from: "2027-01-18", to: "2027-01-24", label: "Congés" }],
  });
  const [a, ...rest] = await about(/réservation un jour de fermeture/);
  expect(rest).toEqual([]);
  expect(a).toMatchObject({ tone: "danger", href: expect.stringContaining("2027-01-20") });
  expect(a!.text).toMatch(/^1 réservation un jour de fermeture, le .*20 janvier.* : prévenez le client\.$/);
  // Qui ne peut pas gérer les réservations n'a rien à faire ; le voisin est refusé.
  expect(await about(/jour de fermeture/, { ...A.ctx, role: "viewer" })).toEqual([]);
  await expect(said(B.ctx)).rejects.toThrow();
});

it("groupe du Club reçu pour un jour fermé : dit dans l'alerte et dans l'appli (C04-347, C04-349)", async () => {
  const N = schema.notifications;
  const last = async () =>
    (
      await db
        .select()
        .from(N)
        .where(and(eq(N.organizationId, A.org.id), eq(N.kind, "groupe_club")))
        .orderBy(desc(N.createdAt))
        .limit(1)
    )[0]?.body;
  let groups: ReturnType<typeof group>[] = [];
  const reader: ClubReader = { read: async () => ({ groups: structuredClone(groups), pdfs: [] }) };
  let minutes = 0;
  const apply = async (next: ReturnType<typeof group>[]) => {
    groups = next;
    const at = new Date(NOW.getTime() + ++minutes * 60_000);
    if (minutes === 1) return connectClub(A.ctx, est, { login: "resto", password: "fictif" }, at, db, reader);
    return syncClub(A.ctx, est, at, db, reader, "auto");
  };
  await apply([group("EX-1", "2027-02-02")]);
  await db.delete(N);
  await apply([group("EX-1", "2027-02-02"), group("EX-2", "2027-01-21")]);
  expect(await last()).toMatch(/noté fermé ce jour-là : prévenez le Club\.$/);
  await db.delete(N);
  await apply([
    group("EX-1", "2027-02-02"),
    group("EX-2", "2027-01-21"),
    group("EX-3", "2027-01-22"),
    group("EX-4", "2027-02-03"),
  ]);
  expect(await last()).toMatch(/Restaurant noté fermé le 22\/01 : prévenez le Club\.$/);
  await db.delete(N);
  await apply([
    group("EX-1", "2027-02-02"),
    group("EX-2", "2027-01-21"),
    group("EX-3", "2027-01-22"),
    group("EX-4", "2027-02-03"),
    group("EX-5", "2027-02-04"),
  ]);
  expect(await last()).toBeTruthy();
  expect(await last()).not.toMatch(/fermé/);
  const [a] = await about(/groupes du Club un jour de fermeture/);
  expect(a).toMatchObject({ tone: "danger", href: `/groupes?e=${est}` });
  expect(a!.text).toMatch(/^2 groupes du Club un jour de fermeture, le premier le .*21 janvier/);
});

it("groupe disparu du site du Club sans annulation : dit après un jour, jamais annulé par ALTAIR (C04-381)", async () => {
  const at = (h: number) => new Date(NOW.getTime() + h * 3_600_000);
  // La liste écarte les groupes déjà passés à la vraie date : sans horloge fixe, l'essai échouerait dès le 22 janvier 2027.
  onTestFinished(aLaDate(at(1).toISOString()));
  const lire = (h: number, ...groups: ReturnType<typeof group>[]) =>
    syncClub(A.ctx, est, at(h), db, { read: async () => ({ groups, pdfs: [] }) }, "auto");
  const reste = ["EX-1", "EX-4", "EX-5"].map((r, i) => group(r, `2027-02-0${i + 2}`));
  const partis = async () =>
    (await listGroupBookings(A.ctx, est, TODAY)).items.filter((g) => g.goneSince).map((g) => g.externalRef);
  await lire(2, ...reste, group("EX-2", "2027-01-21"), group("EX-3", "2027-01-22"));
  await lire(20, ...reste, group("EX-2", "2027-01-21"));
  expect(await partis()).toEqual([]);
  await lire(27, ...reste, group("EX-2", "2027-01-21"));
  expect(await partis()).toEqual(["EX-3"]);
  const { items } = await listGroupBookings(A.ctx, est, TODAY);
  const seul = items.find((g) => g.externalRef === "EX-3")!;
  expect(seul.state).toBe("confirmee");
  expect((await getGroupBooking(A.ctx, seul.id)).goneSince).toEqual(at(2));
  expect(await about(/plus sur le site du Club/)).toMatchObject([
    { text: expect.stringMatching(/^1 groupe à venir n'est plus/), href: `/groupes/${seul.id}` },
  ]);
  // Annulé par le Club : sa propre alerte suffit.
  await lire(28, ...reste, group("EX-2", "2027-01-21"), { ...group("EX-3", "2027-01-22"), state: "annulee" as never });
  expect(await partis()).toEqual([]);
  expect(await about(/plus sur le site du Club/)).toEqual([]);
});

it("page de réservation coupée sans que le restaurant l'ait voulu : dite dans l'appli (C04-347)", async () => {
  const RS = schema.reservationSettings;
  await db.update(RS).set({ onlineBy: null }).where(eq(RS.establishmentId, est));
  expect(await about(/Page de réservation coupée/)).toMatchObject([{ href: `/reservations-google?e=${est}` }]);
  await saveOnlineSettings(A.ctx, { establishmentId: est, ...online });
  expect(await about(/Page de réservation coupée/)).toEqual([]);
});

it("plat retiré de la carte après la préparation : la publication attend une relecture (C04-350)", async () => {
  const [dish] = await db
    .insert(schema.recipes)
    .values({ organizationId: A.org.id, name: "Blanquette", course: "plat", createdBy: A.ctx.userId } as never)
    .returning();
  const [photo] = await db
    .insert(schema.mediaAssets)
    .values({
      organizationId: A.org.id,
      establishmentId: est,
      recipeId: dish!.id,
      title: "Plat",
      mime: "image/jpeg",
      data: Buffer.from("abc"),
      size: 3,
      sha256: "0".repeat(64),
      createdBy: A.ctx.userId,
    })
    .returning();
  const why = (source: string) =>
    noLongerTrue(
      {
        organizationId: A.org.id,
        establishmentId: est,
        source,
        sourceKey: null,
        mediaIds: [photo!.id],
        day: "2027-01-06",
        announced: { text: "", preparedOn: TODAY },
      },
      db,
    );
  expect(await why("photo")).toBeNull();
  await db.update(schema.recipes).set({ archivedAt: NOW }).where(eq(schema.recipes.id, dish!.id));
  expect(await why("photo")).toBe(DISH_RETIRED);
  // Une publication écrite à la main reste le choix du restaurant.
  expect(await why("libre")).toBeNull();
});

it("plateforme choisie pour le site : même bouton « Réserver » sur toutes les pages publiques (C04-351)", async () => {
  const [r] = await db.select().from(schema.reservations).where(eq(schema.reservations.establishmentId, est));
  await db
    .update(schema.reservations)
    .set({ manageToken: "a".repeat(64) } as never)
    .where(eq(schema.reservations.id, r!.id));
  const { publicSlug } = (await setPublicPage(A.ctx, { establishmentId: est, enabled: true } as never)) as {
    publicSlug: string;
  };
  const seen = async () => ({
    page: (await publicRestaurantPage(publicSlug))!.bookingUrl,
    seo: (await getSeo(A.ctx, est, TODAY, ORIGIN)).input.bookingUrl,
    again: (await publicReservationView("a".repeat(64)))!.bookingUrl,
  });
  expect(await seen()).toEqual({
    page: expect.stringMatching(new RegExp(`^https?://.+/reserver/${token}$`)),
    seo: `${ORIGIN}/reserver/${token}`,
    again: `/reserver/${token}`,
  });
  // Adresse du site inconnue (e-mails) : pas de lien tronqué vers la page ALTAIR.
  expect(await siteBookingUrl(A.org.id, est, null)).toBeNull();
  await saveBookingChannels(A.ctx, {
    establishmentId: est,
    instagram: "altair",
    google: "altair",
    site: "thefork",
    theforkUrl: THEFORK,
  });
  expect(await seen()).toEqual({ page: THEFORK, seo: THEFORK, again: THEFORK });
  expect(await siteBookingUrl(A.org.id, est, null)).toBe(THEFORK);
  // Jamais celle d'un autre restaurant.
  expect(await siteBookingUrl(B.org.id, est, ORIGIN)).toBeNull();
});
