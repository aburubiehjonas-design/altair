import { eq, sql } from "drizzle-orm";
/** Pages du client, audit 360° tour 17 : aucun e-mail annoncé sans boîte d'envoi ; un clic non compté ne bloque pas le bouton. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db, pool, schema, type DB } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { addDays } from "@/lib/reservations/rules";
import { todayParis } from "@/lib/web/scope";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createDefaultServices } from "@/lib/services/reservations/reservations-services";
import { publicBook, publicBookingPage, saveOnlineSettings } from "@/lib/services/reservations/online-booking";
import { publicCancelReservation } from "@/lib/services/reservations/reservation-self-service";
import { resolveBookingButton, saveBookingChannels } from "@/lib/services/reservations/booking-channels";
import {
  EXISTING_CUSTOMER_MESSAGE,
  EXISTING_CUSTOMER_NO_MAIL,
  existingCustomerReply,
  ensureSignupCode,
} from "@/lib/services/marketing/loyalty-cards";
import { saveProgram } from "@/lib/services/marketing/loyalty";
import { makeTenant, resetTestDatabase } from "./helpers";

const META = { ip: null, userAgent: "vitest" };
const DAY = addDays(todayParis(), 5);
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, token: string, code: string;
const guest = (o: Record<string, unknown> = {}) => ({
  day: DAY,
  time: "20:00",
  covers: 2,
  name: "Fictif",
  phone: "06 11 22 33 44",
  email: "fictif@example.com",
  ...o,
});
const settings = (autoConfirm: boolean) =>
  saveOnlineSettings(A.ctx, {
    establishmentId: est,
    enabled: true,
    maxCovers: 8,
    autoConfirm,
    leadMinutes: 0,
    days: 60,
    groups: true,
  });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour17", "owner", ["haccp", "rh", "achats", "marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Tour17 SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Dix-Sept" })).id;
  await createDefaultServices(A.ctx, est, { serviceCapacity: 40 });
  token = (await settings(true))!.onlineToken!;
  await saveProgram(A.ctx, {
    establishmentId: est,
    active: true,
    visitsPerReward: 5,
    rewardLabel: "Café offert",
    startsOn: todayParis(),
  });
  code = await ensureSignupCode(A.ctx, est);
});
afterAll(async () => {
  await pool.end();
});

describe("Pages du client", () => {
  it("sans boîte d'envoi : rien n'est annoncé, ni à la réservation ni à l'annulation", async () => {
    expect((await publicBookingPage(token))!.mails).toBe(false);
    const r = await publicBook(token, guest(), META);
    expect(r.emailed).toBe(false);
    expect((await publicBook(token, guest(), META)).emailed).toBe(false);
    expect((await publicCancelReservation(r.manageToken, META)).emailed).toBe(false);
    expect(await existingCustomerReply(code)).toEqual({ message: EXISTING_CUSTOMER_NO_MAIL, organizationId: null });
  });

  it("boîte reliée : l'e-mail est annoncé, seulement à qui a laissé son adresse", async () => {
    await db.insert(schema.integrationConnections).values({
      organizationId: A.ctx.organizationId,
      provider: "gmail",
      status: "connected",
      secretEnc: seal("abcdabcdabcdabcd"),
      publicConfig: { address: "resto.test@example.com", senderName: "Le Dix-Sept", appUrl: "http://localhost:3000" },
    });
    expect((await publicBookingPage(token))!.mails).toBe(true);
    expect(await existingCustomerReply(code)).toEqual({
      message: EXISTING_CUSTOMER_MESSAGE,
      organizationId: A.ctx.organizationId,
    });
    const r = await publicBook(token, guest({ name: "Avec" }), META);
    expect(r).toMatchObject({ status: "confirmee", emailed: true });
    expect((await publicBook(token, guest({ name: "Avec" }), META)).emailed).toBe(true);
    expect((await publicBook(token, guest({ name: "Sans", email: "" }), META)).emailed).toBe(false);
    expect((await publicCancelReservation(r.manageToken, META)).emailed).toBe(true);
    await settings(false);
    expect(await publicBook(token, guest({ name: "Demande" }), META)).toMatchObject({
      status: "en_attente",
      emailed: true,
    });
  });

  it("e-mail au client impossible : rien n'est gardé, il recommence et le reçoit vraiment (C16-218)", async () => {
    const asked = guest({ name: "Coupure" });
    const kept = () => db.$count(schema.reservations, eq(schema.reservations.name, "Coupure"));
    const mails = () => db.$count(schema.emailOutbox, eq(schema.emailOutbox.kind, "reservation_demande"));
    const before = await mails();
    await db.execute(
      sql`alter table email_outbox add constraint panne_test check (kind <> 'reservation_demande') not valid`,
    );
    try {
      await expect(publicBook(token, asked, META)).rejects.toThrow();
    } finally {
      await db.execute(sql`alter table email_outbox drop constraint panne_test`);
    }
    expect(await kept()).toBe(0);
    expect((await publicBook(token, asked, META)).emailed).toBe(true);
    expect(await kept()).toBe(1);
    expect(await mails()).toBe(before + 1);
  });

  it("le compteur de clics en panne n'empêche pas d'aller chez la plateforme choisie", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await saveBookingChannels(A.ctx, {
      establishmentId: est,
      instagram: "thefork",
      google: "altair",
      site: "altair",
      theforkUrl: "https://www.thefork.fr/restaurant/le-dix-sept-r1",
    });
    const broken = new Proxy(db, {
      get: (t, k) =>
        k === "insert"
          ? () => ({ values: () => ({ onConflictDoUpdate: () => Promise.reject(new Error("panne")) }) })
          : Reflect.get(t, k),
    }) as DB;
    const r = await resolveBookingButton(token, "instagram", new Date(), broken);
    expect(r?.target).toBe("thefork");
    expect(r?.url).toContain("thefork.fr");
  });
});
