import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createUser } from "@/lib/services/core/auth";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createRoom, saveLayout } from "@/lib/services/reservations/floor-plan";
import { availability, dayAgenda } from "@/lib/services/reservations/reservations-agenda";
import { createReservation, updateReservation } from "@/lib/services/reservations/reservations";
import { saveService } from "@/lib/services/reservations/reservations-services";
import { seatWalkIn } from "@/lib/services/reservations/reservations-salle";
import { publicBook, publicBookingPage, saveOnlineSettings } from "@/lib/services/reservations/online-booking";
import type { AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, estB: string, soirId: string;
const t: Record<string, string> = {};
const tB: Record<string, string> = {};
const SAT = "2026-12-05"; // samedi, hiver (UTC+1)
const tb = (label: string, x: number) => ({
  kind: "table" as const,
  shape: "square" as const,
  label,
  seats: 4,
  x,
  y: 200,
  w: 80,
  h: 80,
  rotation: 0,
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Garde", "owner", ["haccp", "rh", "achats", "marketing"]);
  B = await makeTenant("Voisin", "owner", ["haccp", "rh", "achats", "marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Garde SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  // Soir après minuit : 19 h – 01 h, le samedi seulement ; 4 couverts par créneau.
  soirId = (
    await saveService(A.ctx, null, {
      establishmentId: est,
      name: "Soir",
      weekdays: [6],
      firstTime: "19:00",
      lastTime: "01:00",
      slotMinutes: 30,
      slotCapacity: 4,
      serviceCapacity: 40,
      durationMinutes: 120,
    })
  ).id;
  const room = await createRoom(A.ctx, { establishmentId: est, name: "Salle" });
  await saveLayout(A.ctx, room.id, {
    version: room.version,
    name: "Salle",
    widthCm: 1200,
    heightCm: 800,
    items: [tb("1", 100), tb("2", 300), tb("3", 500)],
  });
  for (const x of await db.select().from(schema.floorItems).where(eq(schema.floorItems.establishmentId, est)))
    t[x.label!] = x.id;
  const coB = await createCompany(B.ctx, { legalName: "Voisin SAS" });
  estB = (await createEstablishment(B.ctx, { companyId: coB.id, name: "Chez le voisin" })).id;
  const roomB = await createRoom(B.ctx, { establishmentId: estB, name: "Salle" });
  await saveLayout(B.ctx, roomB.id, {
    version: roomB.version,
    name: "Salle",
    widthCm: 1200,
    heightCm: 800,
    items: [tb("12", 100)],
  });
  for (const x of await db.select().from(schema.floorItems).where(eq(schema.floorItems.establishmentId, estB)))
    tB[x.label!] = x.id;
});
afterAll(async () => {
  await pool.end();
});

describe("garde-fous des réservations", () => {
  it("capacité : deux réservations simultanées sur les 2 dernières places, une seule passe", async () => {
    await createReservation(A.ctx, { establishmentId: est, day: SAT, time: "20:00", covers: 2, name: "Premier" });
    const both = await Promise.allSettled([
      createReservation(A.ctx, { establishmentId: est, day: SAT, time: "20:00", covers: 2, name: "Simultané A" }),
      createReservation(A.ctx, { establishmentId: est, day: SAT, time: "20:15", covers: 2, name: "Simultané B" }),
    ]);
    expect(both.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const refused = both.find((x) => x.status === "rejected") as PromiseRejectedResult;
    expect(String(refused.reason)).toMatch(/il reste 0 place/);
    const slot = (await availability(A.ctx, est, SAT, 1))[0]!.slots.find((s) => s.time === "20:00")!;
    expect(slot).toMatchObject({ used: 4, left: 0 });
  });

  it("capacité : deux modifications simultanées vers le même créneau, une seule passe", async () => {
    const a = await createReservation(A.ctx, {
      establishmentId: est,
      day: SAT,
      time: "21:00",
      covers: 2,
      name: "Déplacé A",
    });
    const b = await createReservation(A.ctx, {
      establishmentId: est,
      day: SAT,
      time: "21:30",
      covers: 2,
      name: "Déplacé B",
    });
    await createReservation(A.ctx, { establishmentId: est, day: SAT, time: "22:00", covers: 2, name: "Déjà là" });
    const both = await Promise.allSettled([
      updateReservation(A.ctx, a.reservation.id, {
        establishmentId: est,
        day: SAT,
        time: "22:00",
        covers: 2,
        name: "Déplacé A",
      }),
      updateReservation(A.ctx, b.reservation.id, {
        establishmentId: est,
        day: SAT,
        time: "22:00",
        covers: 2,
        name: "Déplacé B",
      }),
    ]);
    expect(both.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  });

  it("réservation en ligne : deux visiteurs simultanés sur les 2 dernières places, un seul passe", async () => {
    const { onlineToken } = await saveOnlineSettings(A.ctx, {
      establishmentId: est,
      enabled: true,
      maxCovers: 6,
      autoConfirm: true,
      leadMinutes: 0,
      days: 30,
    });
    const now = new Date("2026-12-03T10:00:00Z");
    await createReservation(A.ctx, { establishmentId: est, day: SAT, time: "19:00", covers: 2, name: "Sur place" });
    const guest = (name: string, phone: string, ip: string) =>
      publicBook(onlineToken!, { day: SAT, time: "19:00", covers: 2, name, phone }, { ip, userAgent: "vitest" }, now);
    const both = await Promise.allSettled([
      guest("Visiteur A", "0611111111", "198.51.100.21"),
      guest("Visiteur B", "0622222222", "198.51.100.22"),
    ]);
    expect(both.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const slot = (await availability(A.ctx, est, SAT, 1))[0]!.slots.find((s) => s.time === "19:00")!;
    expect(slot.used).toBe(4);
  });

  it("client sans réservation après minuit : rattaché au service de la veille", async () => {
    // Dimanche 00 h 30 à Paris : le service du samedi soir est encore ouvert.
    const w = await seatWalkIn(
      A.ctx,
      { establishmentId: est, tableIds: [t["3"]!], covers: 3, durationMinutes: 60 },
      new Date("2026-12-06T00:30:00+01:00"),
    );
    expect(w.reservation).toMatchObject({ day: SAT, time: "00:30", serviceId: soirId });
    expect(w.reservation.startsAt.toISOString()).toBe("2026-12-05T23:30:00.000Z");
    expect((await dayAgenda(A.ctx, est, SAT)).all.some((r) => r.id === w.reservation.id)).toBe(true);
    expect((await dayAgenda(A.ctx, est, "2026-12-06")).all).toHaveLength(0);
    // Lundi 00 h 30 : le dimanche n'a pas de service, le client reste sur le jour même, sans service.
    const w2 = await seatWalkIn(
      A.ctx,
      { establishmentId: est, tableIds: [t["3"]!], covers: 2, durationMinutes: 60 },
      new Date("2026-12-07T00:30:00+01:00"),
    );
    expect(w2.reservation).toMatchObject({ day: "2026-12-07", serviceId: null });
  });

  it("client sans réservation : une table d'un autre tenant ne révèle pas son occupation", async () => {
    await seatWalkIn(
      B.ctx,
      { establishmentId: estB, tableIds: [tB["12"]!], covers: 2, durationMinutes: 90 },
      new Date("2026-12-05T20:00:00+01:00"),
    );
    // A pointe la table occupée de B : refus générique, sans libellé ni heure de B.
    const e = await seatWalkIn(
      A.ctx,
      { establishmentId: est, tableIds: [tB["12"]!], covers: 2 },
      new Date("2026-12-05T20:10:00+01:00"),
    ).catch((x: Error) => x);
    expect(String(e)).toMatch(/Table introuvable dans le plan de salle/);
    expect(String(e)).not.toMatch(/12|occupée/);
  });

  it("page en ligne fermée quand le compte qui l'a ouverte perd l'accès à l'établissement", async () => {
    const userId = await createUser({
      email: "resp-restreint@test.local",
      displayName: "Responsable",
      password: "MotDePasseTest-123",
    });
    const [m] = await db
      .insert(schema.memberships)
      .values({ userId, organizationId: A.ctx.organizationId, role: "manager", allEstablishments: false })
      .returning();
    await db.insert(schema.membershipEstablishments).values({ membershipId: m!.id, establishmentId: est });
    const mgr: AccessContext = {
      userId,
      organizationId: A.ctx.organizationId,
      role: "manager",
      establishmentIds: [est],
    };
    const { onlineToken } = await saveOnlineSettings(mgr, {
      establishmentId: est,
      enabled: true,
      maxCovers: 6,
      autoConfirm: false,
      leadMinutes: 0,
      days: 30,
    });
    const now = new Date("2026-12-03T10:00:00Z");
    expect(await publicBookingPage(onlineToken!, now)).not.toBeNull();
    await db
      .delete(schema.membershipEstablishments)
      .where(
        and(
          eq(schema.membershipEstablishments.membershipId, m!.id),
          eq(schema.membershipEstablishments.establishmentId, est),
        ),
      );
    expect(await publicBookingPage(onlineToken!, now)).toBeNull();
    await expect(
      publicBook(
        onlineToken!,
        { day: SAT, time: "23:00", covers: 2, name: "Tardif", phone: "0633333333" },
        { ip: null, userAgent: null },
        now,
      ),
    ).rejects.toThrow(/pas disponible/);
  });
});

it("C07-081 : le même service ajouté deux fois (renvoi après une coupure) n'existe qu'une fois", async () => {
  const brunch = {
    establishmentId: est,
    name: "Brunch",
    weekdays: [7],
    firstTime: "11:00",
    lastTime: "13:00",
    slotMinutes: 30,
    slotCapacity: null,
    serviceCapacity: 20,
    durationMinutes: 90,
  };
  const [a, b] = await Promise.all([saveService(A.ctx, null, brunch), saveService(A.ctx, null, brunch)]);
  expect(b.id).toBe(a.id);
  // Mêmes horaires un autre jour : un vrai second service.
  expect((await saveService(A.ctx, null, { ...brunch, weekdays: [6] })).id).not.toBe(a.id);
});
