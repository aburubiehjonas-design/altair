import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createRoom, saveLayout } from "@/lib/services/reservations/floor-plan";
import { createDefaultServices, listServices, saveService } from "@/lib/services/reservations/reservations";
import { publicBook, saveOnlineSettings } from "@/lib/services/reservations/online-booking";
import {
  BookingChannelError,
  getBookingChannels,
  resolveBookingButton,
  saveBookingChannels,
} from "@/lib/services/reservations/booking-channels";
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
  A = await makeTenant("Bouton");
  B = await makeTenant("Autre");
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
});
