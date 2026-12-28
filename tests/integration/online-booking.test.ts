import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createRoom, saveLayout } from "@/lib/services/reservations/floor-plan";
import { createDefaultServices, listServices, saveService } from "@/lib/services/reservations/reservations-services";
import {
  getOnlineSettings,
  publicBook,
  closedBookingRestaurant,
  publicBookingPage,
  publicTimes,
  saveOnlineSettings,
} from "@/lib/services/reservations/online-booking";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, token: string;
const SAT = "2026-12-05";
const NOW = new Date("2026-12-03T10:00:00Z");
const META = { ip: "198.51.100.7", userAgent: "vitest" };
const settings = (
  o: Partial<{ enabled: boolean; maxCovers: number; autoConfirm: boolean; leadMinutes: number; days: number }> = {},
) => ({
  establishmentId: est,
  enabled: true,
  maxCovers: 6,
  autoConfirm: false,
  leadMinutes: 120,
  days: 30,
  message: "Terrasse ouverte",
  ...o,
});
const guest = (o: Record<string, unknown> = {}) => ({
  day: SAT,
  time: "20:00",
  covers: 2,
  name: "Durand",
  phone: "06 11 22 33 44",
  email: "durand@example.com",
  ...o,
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("EnLigne", "owner", ["haccp", "rh", "achats", "marketing"]);
  const co = await createCompany(A.ctx, { legalName: "En Ligne SAS" });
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
      {
        kind: "table" as const,
        shape: "square" as const,
        label: "2",
        seats: 4,
        x: 300,
        y: 200,
        w: 80,
        h: 80,
        rotation: 0,
      },
    ],
  });
});
afterAll(async () => {
  await pool.end();
});

describe("réservation en ligne", () => {
  it("fermée par défaut ; réglages réservés à la direction ; lien créé à l'ouverture", async () => {
    expect((await getOnlineSettings(A.ctx, est)).enabled).toBe(false);
    await expect(saveOnlineSettings({ ...A.ctx, role: "chef" }, settings())).rejects.toThrow(PermissionDeniedError);
    await expect(saveOnlineSettings(A.ctx, settings({ maxCovers: 99 }))).rejects.toThrow(/1 à 50/);
    const row = await saveOnlineSettings(A.ctx, settings({ enabled: false }));
    token = row.onlineToken!;
    expect(await publicBookingPage(token, NOW)).toBeNull();
    // Fermée, le lien reste sur Google : la page dit au moins quel restaurant appeler (C04-287).
    expect(await closedBookingRestaurant(token)).toMatchObject({ restaurant: "Le Bistrot", establishmentId: est });
    expect(await closedBookingRestaurant("inconnu")).toBeNull();
    await saveOnlineSettings(A.ctx, settings());
    expect(await publicBookingPage(token, NOW)).toMatchObject({
      restaurant: "Le Bistrot",
      maxCovers: 6,
      firstDay: "2026-12-03",
      lastDay: "2027-01-01",
      message: "Terrasse ouverte",
    });
    expect(await publicBookingPage("inconnu", NOW)).toBeNull();
  });

  it("heures proposées : services du jour, délai, horizon, limite de couverts", async () => {
    const sat = await publicTimes(token, SAT, 2, NOW);
    expect(sat.map((t) => t.time)).toContain("20:00");
    expect(sat.every((t) => ["Midi", "Soir"].includes(t.service))).toBe(true);
    expect(await publicTimes(token, SAT, 7, NOW)).toEqual([]);
    expect(await publicTimes(token, "2027-02-01", 2, NOW)).toEqual([]);
    expect(await publicTimes(token, "2026-12-01", 2, NOW)).toEqual([]);
    // Délai de 2 h : à 17 h 30 (Paris), 19 h 00 n'est plus proposé mais 19 h 30 oui.
    const late = await publicTimes(token, "2026-12-03", 2, new Date("2026-12-03T16:30:00Z"));
    expect(late.map((t) => t.time)).not.toContain("19:00");
    expect(late.map((t) => t.time)).toContain("19:30");
  });

  it("demande à confirmer : réservation « site », fiche client, cloche, accusé de réception ; créneau plein ensuite", async () => {
    const r = await publicBook(token, guest(), META, NOW);
    expect(r.status).toBe("en_attente");
    const [resa] = await db.select().from(schema.reservations).where(eq(schema.reservations.establishmentId, est));
    expect(resa).toMatchObject({
      status: "en_attente",
      source: "site",
      covers: 2,
      day: SAT,
      time: "20:00",
      email: "durand@example.com",
    });
    expect(resa!.customerId).toBeTruthy();
    const bell = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, A.ctx.userId), eq(schema.notifications.kind, "reservation_en_ligne")));
    expect(bell[0]!.title).toMatch(/à confirmer : Durand, 2 pers\./);
    expect(bell[0]!.body).not.toContain("Message du client");
    // Message du client : l'alerte dit de le lire, sans le recopier (il peut parler de santé, C04-316).
    const request = "Allergie aux noix";
    await publicBook(token, guest({ name: "Petit", phone: "0622334455", email: null, request }), META, NOW);
    const N = schema.notifications;
    const alerts = await db
      .select({ title: N.title, body: N.body })
      .from(N)
      .where(and(eq(N.userId, A.ctx.userId), eq(N.kind, "reservation_en_ligne")));
    const petit = alerts.find((a) => a.title.includes("Petit"))!;
    expect(petit.body).toMatch(/ · Message du client à lire$/);
    expect(JSON.stringify(petit)).not.toContain("noix");
    // 4 couverts par créneau : 20 h 00 est complet pour 2 de plus.
    expect((await publicTimes(token, SAT, 2, NOW)).map((t) => t.time)).not.toContain("20:00");
    await expect(publicBook(token, guest({ name: "Trop" }), META, NOW)).rejects.toThrow(/plus disponible/);
  });

  it("bonnes nouvelles à la chaîne : une sonnerie par heure, tout dans la cloche ; à confirmer ou avec un message, chacune sonne (C16-358)", async () => {
    const N = schema.notifications,
      D = schema.notificationDeliveries;
    const ip = (i: number) => ({ ...META, ip: `203.0.113.${i}` });
    let n = 0;
    const book = async (o: Record<string, unknown> = {}) => {
      n++;
      await publicBook(
        token2,
        guest({ day: "2026-12-11", covers: 1, name: `Suite ${n}`, phone: `06770000${10 + n}`, email: null, ...o }),
        ip(n),
        NOW,
      );
    };
    const rings = async () =>
      (
        await db
          .select({ s: D.status })
          .from(D)
          .where(and(eq(D.organizationId, A.org.id), eq(D.channel, "push")))
      ).filter((x) => x.s === "en_attente").length;
    const token2 = (await saveOnlineSettings(A.ctx, settings({ autoConfirm: true }))).onlineToken!;
    await db.insert(schema.pushSubscriptions).values({
      organizationId: A.org.id,
      userId: A.userId,
      endpoint: "https://fcm.googleapis.com/fcm/send/suite",
      p256dh: "B".repeat(87),
      auth: "a".repeat(22),
      label: "Chrome",
    });
    await db.delete(D);
    await db.delete(N);
    for (const time of ["19:00", "19:30", "20:00"]) await book({ time });
    expect(await rings()).toBe(1);
    expect(await db.$count(N, eq(N.kind, "reservation_en_ligne"))).toBe(3);
    await book({ time: "20:30", request: "Chaise haute" });
    expect(await rings()).toBe(2);
    await saveOnlineSettings(A.ctx, settings({ autoConfirm: false }));
    await book({ time: "21:00" });
    expect(await rings()).toBe(3);
    // Une heure plus tard, la suivante sonne de nouveau.
    await db.update(D).set({ createdAt: new Date(Date.now() - 61 * 60_000) });
    await saveOnlineSettings(A.ctx, settings({ autoConfirm: true }));
    await book({ time: "21:30" });
    expect(await rings()).toBe(4);
  });

  it("garde-fous : champ piège, limite par IP, confirmation automatique, lien renouvelé, compte retiré", async () => {
    await expect(publicBook(token, guest({ time: "19:30", website: "spam" }), META, NOW)).rejects.toThrow(/refusée/);
    await expect(publicBook(token, guest({ time: "19:30", phone: "0612" }), META, NOW)).rejects.toThrow(/incomplet/);
    await expect(publicBook(token, guest({ time: "19:30", name: "X" }), META, NOW)).rejects.toThrow(/Votre nom/);
    // C13-029 : pas de lien glissé dans l'e-mail envoyé au nom du restaurant.
    for (const piege of [{ name: "Gagnez https://piege.test" }, { request: "Votre compte : www.piege.test" }])
      await expect(publicBook(token, guest({ time: "19:30", ...piege }), META, NOW)).rejects.toThrow(
        /adresse de site|lien/,
      );
    await saveOnlineSettings(A.ctx, settings({ autoConfirm: true }));
    const ip2 = { ...META, ip: "198.51.100.8" };
    expect((await publicBook(token, guest({ time: "19:30", name: "Auto" }), ip2, NOW)).status).toBe("confirmee");
    for (let i = 0; i < 4; i++)
      await publicBook(
        token,
        guest({ day: "2026-12-04", time: "19:00", covers: 1, name: `Client ${i}`, phone: `060000000${i}` }),
        ip2,
        NOW,
      ).catch(() => null);
    await expect(
      publicBook(token, guest({ day: "2026-12-04", time: "21:00", name: "Encore" }), ip2, NOW),
    ).rejects.toThrow(/Trop de demandes/);
    const row = await saveOnlineSettings(A.ctx, settings(), { newLink: true });
    expect(row.onlineToken).not.toBe(token);
    expect(await publicBookingPage(token, NOW)).toBeNull();
    expect(await closedBookingRestaurant(token)).toBeNull();
    await db.update(schema.memberships).set({ role: "viewer" }).where(eq(schema.memberships.userId, A.ctx.userId));
    expect(await publicBookingPage(row.onlineToken!, NOW)).toBeNull();
    await db.update(schema.memberships).set({ role: "owner" }).where(eq(schema.memberships.userId, A.ctx.userId));
  });
});
