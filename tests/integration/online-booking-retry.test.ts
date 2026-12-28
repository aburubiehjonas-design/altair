/**
 * Réservation en ligne, audit 360° tour 8 (C04-050 à C04-052) : demande renvoyée après une coupure de réseau, prochaine date
 * libre, page personnelle du client sans e-mail.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, like, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { addDays } from "@/lib/reservations/rules";
import { todayParis } from "@/lib/web/scope";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { closeDays, createDefaultServices } from "@/lib/services/reservations/reservations-services";
import {
  publicBook,
  publicGroupRequest,
  NEXT_DAY_IP_LIMIT,
  publicNextDay,
  publicNextDayFor,
  publicTimes,
  saveOnlineSettings,
} from "@/lib/services/reservations/online-booking";
import { publicCancelReservation, publicReservationView } from "@/lib/services/reservations/reservation-self-service";
import { makeTenant, resetTestDatabase } from "./helpers";

const META = { ip: null, userAgent: "vitest" };
const TODAY = todayParis();
const DAY = addDays(TODAY, 5);
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, token: string;
const guest = (o: Record<string, unknown> = {}) => ({
  day: DAY,
  time: "20:00",
  covers: 4,
  name: "Fictif",
  phone: "06 11 22 33 44",
  ...o,
});
const rows = (name: string) =>
  db
    .select()
    .from(schema.reservations)
    .where(and(eq(schema.reservations.establishmentId, est), eq(schema.reservations.name, name)));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Renvoi", "owner", ["haccp", "rh", "achats", "marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Renvoi SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Renvoi" })).id;
  await createDefaultServices(A.ctx, est, { serviceCapacity: 4 });
  token = (await saveOnlineSettings(A.ctx, {
    establishmentId: est,
    enabled: true,
    maxCovers: 8,
    autoConfirm: false,
    leadMinutes: 0,
    days: 60,
    groups: true,
  }))!.onlineToken!;
});
afterAll(async () => {
  await pool.end();
});

describe("Réservation en ligne : renvoi, prochaine date, page du client", () => {
  it("la même demande envoyée deux fois ne prend qu'une table, même la dernière", async () => {
    const [a, b] = await Promise.all([publicBook(token, guest(), META), publicBook(token, guest(), META)]);
    expect(b.manageToken).toBe(a.manageToken);
    expect((await publicTimes(token, DAY, 4)).some((t) => t.time >= "19:00")).toBe(false);
    expect((await publicBook(token, guest(), META)).manageToken).toBe(a.manageToken);
    expect(await rows("Fictif")).toHaveLength(1);
    const notices = await db
      .select()
      .from(schema.notifications)
      .where(eq(schema.notifications.kind, "reservation_en_ligne"));
    expect(notices).toHaveLength(1);
    // Un autre client, lui, est bien refusé.
    await expect(publicBook(token, guest({ name: "Autre", phone: "0655443322" }), META)).rejects.toThrow(
      /plus disponible/,
    );
  });

  it("sans e-mail, le client a sa page : il voit et annule, puis peut réserver à nouveau", async () => {
    const r = await publicBook(token, guest(), META);
    expect(await publicReservationView(r.manageToken)).toMatchObject({ name: "Fictif", state: { canCancel: true } });
    await publicCancelReservation(r.manageToken, META);
    const again = await publicBook(token, guest(), META);
    expect(again.manageToken).not.toBe(r.manageToken);
    expect(await rows("Fictif")).toHaveLength(2);
  });

  it("propose la prochaine date libre, en sautant les jours fermés", async () => {
    await closeDays(A.ctx, { establishmentId: est, from: addDays(DAY, 1), to: addDays(DAY, 3) }, TODAY);
    expect(await publicNextDay(token, DAY, 4)).toBe(addDays(DAY, 4));
    expect(await publicNextDay(token, DAY, 7)).toBeNull();
    expect(await publicNextDay("inconnu", DAY, 2)).toBeNull();
    expect(await publicNextDay(token, "2026-02-31", 2)).toBeNull();
  });

  it("une demande de groupe renvoyée n'arrive qu'une fois", async () => {
    const ask = (message: string) =>
      publicGroupRequest(
        token,
        { eventKind: "groupe", eventDate: DAY, guests: "20", contactName: "Fictif", phone: "0611223344", message },
        META,
      );
    const a = await ask("Menu unique");
    expect((await ask("Menu unique")).leadId).toBe(a.leadId);
    expect((await ask("Menu unique, en terrasse")).leadId).not.toBe(a.leadId);
  });

  it("une demande renvoyée ne compte qu'une fois dans la limite par connexion", async () => {
    const meta = { ip: "203.0.113.77", userAgent: "vitest" };
    const places = () => db.$count(schema.authThrottle, eq(schema.authThrottle.ip, meta.ip));
    const table = guest({ day: addDays(DAY, 6), name: "Limite" });
    await publicBook(token, table, meta);
    for (let i = 0; i < 3; i++) await publicBook(token, table, meta);
    expect(await places()).toBe(1);
    const ask = () =>
      publicGroupRequest(
        token,
        { eventKind: "groupe", eventDate: DAY, guests: "25", contactName: "Limite", phone: "0611223344" },
        meta,
      );
    await ask();
    for (let i = 0; i < 3; i++) await ask();
    expect(await places()).toBe(2);
  });

  it("« Prochaine date libre » est limitée par connexion, même en rafale", async () => {
    const meta = { ip: "203.0.113.78", userAgent: "vitest" };
    const r = await Promise.allSettled(
      Array.from({ length: NEXT_DAY_IP_LIMIT + 10 }, () => publicNextDayFor(token, DAY, 2, meta)),
    );
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(NEXT_DAY_IP_LIMIT);
    expect(await publicNextDayFor(token, DAY, 2, { ...meta, ip: "203.0.113.79" })).not.toBeNull();
  });

  it("alerte de l'équipe impossible : rien n'est gardé, le client recommence et l'équipe est prévenue (C16-213)", async () => {
    const table = guest({ day: addDays(DAY, 8), name: "Coupure" });
    const group = () =>
      publicGroupRequest(
        token,
        { eventKind: "groupe", eventDate: DAY, guests: "30", contactName: "Coupure", phone: "0611223344" },
        META,
      );
    const leads = () => db.$count(schema.leads, eq(schema.leads.contactName, "Coupure"));
    await db.execute(
      sql`alter table notifications add constraint panne_test check (kind not in ('reservation_en_ligne', 'groupe_en_ligne')) not valid`,
    );
    try {
      await expect(publicBook(token, table, META)).rejects.toThrow();
      await expect(group()).rejects.toThrow();
    } finally {
      await db.execute(sql`alter table notifications drop constraint panne_test`);
    }
    expect(await rows("Coupure")).toHaveLength(0);
    expect(await leads()).toBe(0);
    await publicBook(token, table, META);
    await group();
    const N = schema.notifications;
    expect(await db.$count(N, and(eq(N.kind, "reservation_en_ligne"), like(N.title, "%Coupure%")))).toBe(1);
    expect(await db.$count(N, and(eq(N.kind, "groupe_en_ligne"), like(N.body, "Coupure%")))).toBe(1);
  });
});
