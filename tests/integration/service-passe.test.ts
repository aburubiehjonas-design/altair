/**
 * Marketing, tours 141 à 143 : l'heure compte autant que le jour. À 16 h, les tables de ce midi ne sont plus « à venir », ni à
 * confirmer, ni à prévenir (C04-396 à C04-399).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { addDays, parisInstant } from "@/lib/reservations/rules";
import { todayParis } from "@/lib/web/scope";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { applyClubGroups, listGroupBookings } from "@/lib/services/marketing/group-bookings";
import { marketingToday } from "@/lib/services/marketing/today";
import { reservationsAVenir } from "@/lib/services/reservations/a-venir";
import { getCustomer, listCustomers } from "@/lib/services/reservations/customers";
import { saveOnlineSettings } from "@/lib/services/reservations/online-booking";
import { createReservation, setReservationStatus } from "@/lib/services/reservations/reservations";
import { bookingsWhileClosed } from "@/lib/services/reservations/reservations-fermetures";
import { upcomingReservations } from "@/lib/services/reservations/reservations-google";
import { groupShortfalls } from "@/lib/services/reservations/reservations-groupes";
import { closeDays, createDefaultServices, removeExceptions } from "@/lib/services/reservations/reservations-services";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));
process.env.ALTAIR_ENCRYPTION_KEY = process.env.ALTAIR_ENCRYPTION_KEY ?? "a".repeat(64);
/** Un jour à venir, regardé le matin, l'après-midi, puis tard le soir. */
const DAY = addDays(todayParis(), 5);
const MATIN = parisInstant(DAY, "09:00"),
  APREM = parisInstant(DAY, "16:00"),
  SOIR = parisInstant(DAY, "23:30");
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, midi: string, client: string;

const book = async (time: string, name: string, status: "en_attente" | "confirmee") =>
  (
    await createReservation(A.ctx, {
      establishmentId: est,
      day: DAY,
      time,
      covers: 2,
      name,
      phone: "0612345678",
      email: "camille@example.com",
      status,
    })
  ).reservation;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Service passe", "owner", ["marketing", "haccp"]);
  const co = await createCompany(A.ctx, { legalName: "Service SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot" })).id;
  await createDefaultServices(A.ctx, est, { serviceCapacity: 50 });
  await db.insert(schema.integrationConnections).values({
    organizationId: A.ctx.organizationId,
    provider: "gmail",
    status: "connected",
    secretEnc: seal("abcdabcdabcdabcd"),
    publicConfig: { address: "resto.test@example.com", senderName: "Le Bistrot", appUrl: "http://localhost:3000" },
  });
  const r = await book("12:30", "Camille", "en_attente");
  midi = r.id;
  client = r.customerId!;
  await book("20:00", "Camille", "en_attente");
});
afterAll(async () => {
  await pool.end();
});

describe("le service de midi est passé", () => {
  it("« À confirmer » ne compte que les demandes encore à temps", async () => {
    const pending = async (now: Date) => (await upcomingReservations(A.ctx, est, DAY, db, now)).pending;
    expect([await pending(MATIN), await pending(APREM), await pending(SOIR)]).toEqual([2, 1, 0]);
  });

  it("les tables à venir et la prochaine venue du client suivent l'heure", async () => {
    const left = (now: Date) => reservationsAVenir(A.ctx, now);
    expect([await left(MATIN), await left(APREM), await left(SOIR)]).toEqual([2, 1, 0]);
    const next = async (now: Date) => (await getCustomer(A.ctx, client, DAY, db, now)).stats.next?.time.slice(0, 5);
    expect([await next(MATIN), await next(APREM), await next(SOIR)]).toEqual(["12:30", "20:00", undefined]);
    const listed = async (now: Date) =>
      (await listCustomers(A.ctx, { today: DAY }, db, now)).rows.find((c) => c.id === client)?.nextBooking ?? null;
    expect([await listed(APREM), await listed(SOIR)]).toEqual([DAY, null]);
  });

  it("restaurant fermé dans l'après-midi : seuls les clients du soir sont à prévenir", async () => {
    const H = schema.haccpDaySettings;
    await db.insert(H).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      closures: [{ from: DAY, to: DAY, label: "Dégât des eaux" }],
    });
    const count = async (now: Date) => (await bookingsWhileClosed(A.ctx, est, DAY, db, now)).count;
    expect([await count(MATIN), await count(APREM), await count(SOIR)]).toEqual([2, 1, 0]);
    await db.delete(H).where(eq(H.establishmentId, est));
    const X = schema.reservationExceptions;
    const close = async (now: Date) => {
      const { booked } = await closeDays(A.ctx, { establishmentId: est, from: DAY }, DAY, db, now);
      const rows = await db.select({ id: X.id }).from(X).where(eq(X.establishmentId, est));
      await removeExceptions(
        A.ctx,
        rows.map((x) => x.id),
      );
      return booked;
    };
    expect([await close(MATIN), await close(APREM)]).toEqual([2, 1]);
  });

  it("« Remettre » ne promet pas d'e-mail pour une table dont l'heure est passée", async () => {
    await setReservationStatus(A.ctx, midi, "annulee", { reason: "Erreur" }, MATIN);
    const seen = async (now: Date) =>
      (await upcomingReservations(A.ctx, est, DAY, db, now)).cancelled.map(({ told, over }) => ({ told, over }));
    expect(await seen(MATIN)).toEqual([{ told: true, over: false }]);
    expect(await seen(APREM)).toEqual([{ told: false, over: true }]);
    const back = await setReservationStatus(A.ctx, midi, "confirmee", { notify: true }, APREM);
    expect(back.emailed).toBe(false);
  });

  it("les places du midi ne sont plus à garder pour le groupe déjà venu", async () => {
    await saveOnlineSettings(A.ctx, {
      establishmentId: est,
      enabled: true,
      maxCovers: 8,
      autoConfirm: true,
      leadMinutes: 0,
      days: 60,
    });
    const group = {
      externalRef: "EX-1",
      day: DAY,
      time: "12:00",
      service: "dejeuner",
      state: "confirmee",
      toValidate: false,
      pax: 48,
      agency: "Voyages Exemple",
    };
    await applyClubGroups(A.ctx, est, { groups: [group] as never }, "compte");
    const told = async (now: Date) => (await groupShortfalls(A.ctx, est, DAY, db, now)).length;
    expect([await told(MATIN), await told(APREM)]).toEqual([1, 0]);
  });

  it("un groupe déjà venu n'est plus à valider, un groupe en retard d'une heure l'est encore", async () => {
    await db
      .update(schema.groupBookings)
      .set({ toValidate: true })
      .where(eq(schema.groupBookings.establishmentId, est));
    const read = async (now: Date) => (await listGroupBookings(A.ctx, est, DAY, db, now)).stats.toValidate;
    expect([await read(MATIN), await read(parisInstant(DAY, "13:00")), await read(APREM)]).toEqual([1, 1, 0]);
    const next = async (now: Date) => (await marketingToday(A.ctx, est, DAY, now)).groups!.next.length;
    expect([await next(MATIN), await next(APREM)]).toEqual([1, 0]);
  });
});
