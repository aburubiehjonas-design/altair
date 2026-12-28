/** Marketing › Réservations : le client ou un collègue a changé la réservation pendant que la page était ouverte (chantier 21, tour 22). */
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createDefaultServices } from "@/lib/services/reservations/reservations-services";
import { createReservation, getReservation, setReservationStatus } from "@/lib/services/reservations/reservations";
import { CHAMPS_LUS, champsLus } from "@/lib/web/saisie-fusion";
import { upcomingReservations } from "@/lib/services/reservations/reservations-google";
import { seal } from "@/lib/auth/secret-box";
import { STAMP_LABEL } from "@/lib/services/reservations/visits";
import { createCustomer, updateCustomer } from "@/lib/services/reservations/customers";
import { adjustLoyalty, redeemReward, saveProgram } from "@/lib/services/marketing/loyalty";
import { addDays } from "@/lib/reservations/rules";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const session = vi.hoisted(() => ({ ctx: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock("next/server", () => ({ after: () => {} }));
vi.mock("@/lib/auth/session", () => ({ requirePage: async () => ({ ctx: session.ctx }) }));
const { addBookingAction, editBookingAction, reservationStatusAction, saveServiceAction } =
  await import("@/app/(app)/reservations-google/actions");

process.env.ALTAIR_ENCRYPTION_KEY = process.env.ALTAIR_ENCRYPTION_KEY ?? "a".repeat(64);
let ctx: AccessContext, est: string;
const day = addDays(todayParis(), 3);
const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
const idle = { status: "idle", message: null } as const;
const book = async (status: "en_attente" | "confirmee", time = "20:00") =>
  (
    await createReservation(ctx, {
      establishmentId: est,
      day,
      time,
      covers: 2,
      name: "Client Test",
      source: "google",
      status,
    } as never)
  ).reservation.id;
const read = async (id: string) => (await getReservation(ctx, id)).reservation;

beforeAll(async () => {
  await resetTestDatabase();
  const A = await makeTenant("Gestes");
  ctx = A.ctx;
  session.ctx = ctx;
  const co = await createCompany(ctx, { legalName: "Gestes SAS" });
  est = (await createEstablishment(ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  await createDefaultServices(ctx, est, { serviceCapacity: 50 });
});
afterAll(async () => {
  await pool.end();
});

it("demande annulée par le client : « Confirmer » sur une page ancienne ne la fait pas revenir", async () => {
  const id = await book("en_attente");
  await setReservationStatus(ctx, id, "annulee", { reason: "Annulée par le client" });
  const r = await reservationStatusAction(idle, form({ id, status: "confirmee", vu: "en_attente" }));
  expect(r).toMatchObject({ status: "error", message: expect.stringMatching(/maintenant « Annulée »/) });
  expect((await read(id)).status).toBe("annulee");
  // Remise voulue, depuis la liste des annulées.
  expect(await reservationStatusAction(idle, form({ id, status: "confirmee", vu: "annulee" }))).toMatchObject({
    status: "success",
  });
  expect((await read(id)).status).toBe("confirmee");
});

it("client sans e-mail : la réponse et la liste disent de l'appeler (C04-281)", async () => {
  const id = await book("en_attente");
  const r = await reservationStatusAction(idle, form({ id, status: "confirmee", vu: "en_attente" }));
  const phone = (await read(id)).phone;
  expect(r.message).toMatch(
    phone ? /^Fait\. ALTAIR n'a pas prévenu le client : appelez-le au 0/ : /n'a pas laissé de téléphone/,
  );
  const { days } = await upcomingReservations(ctx, est, day);
  expect(days.flatMap((d) => d.rows).find((x) => x.id === id)).toMatchObject({ told: false });
  // Noter la venue, puis corriger : le client n'attend aucune nouvelle, rien n'est dit.
  await reservationStatusAction(idle, form({ id, status: "arrivee", vu: "confirmee" }));
  expect((await reservationStatusAction(idle, form({ id, status: "confirmee", vu: "arrivee" }))).message).toBe("Fait.");
});

it("réservation déplacée par un collègue : corriger le téléphone ne la remet pas à l'ancienne heure", async () => {
  const id = await book("confirmee", "19:30");
  const lu = { day, time: "19:30", covers: "2", name: "Client Test", phone: "", email: "", request: "" };
  const send = (change: Record<string, string>) =>
    editBookingAction(idle, form({ id, ...lu, ...change, [CHAMPS_LUS]: champsLus(lu) }));
  expect(await send({ time: "20:30", covers: "4" })).toMatchObject({ status: "success" });
  expect(await send({ phone: "06 12 34 56 78" })).toMatchObject({ status: "success" });
  expect(await read(id)).toMatchObject({ time: "20:30", covers: 4, phone: "+33612345678" });
});

it("service : heures inversées refusées, mêmes heures qu'un autre service dites (tour 160)", async () => {
  const send = (o: Record<string, string>) =>
    saveServiceAction(
      idle,
      form({
        establishmentId: est,
        name: "Essai",
        weekday: "1",
        firstTime: "19:30",
        slotMinutes: "30",
        slotCapacity: "",
        serviceCapacity: "10",
        durationMinutes: "90",
        ...o,
      }),
    );
  expect((await send({ lastTime: "10:30" })).message).toMatch(/dernière arrivée \(10 h 30\) est avant la première/);
  const S = schema.reservationServices;
  const count = async () => (await db.select().from(S).where(eq(S.establishmentId, est))).length;
  const before = await count();
  expect(await send({ name: "Terrasse", lastTime: "21:30" })).toMatchObject({ status: "success" });
  expect((await send({ name: "Bar", lastTime: "21:30" })).message).toMatch(
    /mêmes heures que .*Terrasse.*s'additionnent/,
  );
  expect(await count()).toBe(before + 2);
  await db.delete(S).where(and(eq(S.establishmentId, est), inArray(S.name, ["Terrasse", "Bar"])));
});

it("chiffre oublié ou année mal choisie : refusés, sans bloquer une ancienne réservation (tours 154 et 157)", async () => {
  const lu = { day, time: "19:30", covers: "2", name: "Client Test", phone: "06 12 34 56 7", email: "", request: "" };
  const id = await book("confirmee", "19:30");
  const neuve = (change: Record<string, string>) =>
    addBookingAction(idle, form({ establishmentId: est, source: "telephone", ...lu, phone: "", ...change }));
  expect((await neuve({ phone: lu.phone })).message).toMatch(/à vérifier : 10 chiffres/);
  expect((await neuve({ day: `2099${day.slice(4)}` })).message).toMatch(/vérifiez l'année/);
  // Le numéro déjà mal noté n'a pas été touché : l'heure change quand même.
  const edit = await editBookingAction(idle, form({ id, ...lu, time: "20:00", [CHAMPS_LUS]: champsLus(lu) }));
  expect(edit).toMatchObject({ status: "success" });
});

it("l'allergie, les préférences et la récompense gagnée se lisent dans la liste, avec le droit de voir les clients (C04-298)", async () => {
  const c = await createCustomer(ctx, {
    lastName: "Durand",
    phone: "06 44 44 44 44",
    allergies: "Arachide",
    allergyConsent: true,
    preferences: "Table au calme",
    vip: true,
    birthday: `1980${day.slice(4)}`,
  });
  await createReservation(ctx, {
    establishmentId: est,
    day,
    time: "21:00",
    covers: 2,
    name: "Durand",
    phone: "06 44 44 44 44",
    status: "confirmee",
  });
  const guest = async (who = ctx) =>
    (await upcomingReservations(who, est, todayParis())).days.flatMap((d) => d.rows).find((r) => r.name === "Durand")!
      .guest;
  const known = {
    id: c.id,
    vip: true,
    allergies: "Arachide",
    preferences: "Table au calme",
    birthday: day,
    noShows: 0,
    twin: null,
  };
  expect(await guest()).toEqual({ ...known, reward: null });
  await saveProgram(ctx, {
    establishmentId: est,
    active: true,
    visitsPerReward: 2,
    rewardLabel: "Café offert",
    startsOn: "2026-01-01",
  });
  await adjustLoyalty(
    ctx,
    { establishmentId: est, customerId: c.id, visits: 2, reason: "Carte papier reprise" },
    todayParis(),
  );
  expect(await guest()).toEqual({ ...known, reward: "Café offert" });
  await redeemReward(ctx, { establishmentId: est, customerId: c.id }, todayParis());
  expect(await guest()).toEqual({ ...known, reward: null });
  const permissions = new Set(["reservations.view"] as const);
  const waiter = { ...ctx, role: "manager" as const, permissions };
  expect(await guest(waiter)).toBeNull();
  // Le serveur ne lit pas la fiche, mais sait qu'une allergie est notée (C04-303), même si le téléphone a changé depuis.
  const line = async (who: AccessContext) =>
    (await upcomingReservations(who, est, todayParis())).days.flatMap((d) => d.rows).find((r) => r.name === "Durand")!;
  expect((await line(ctx)).allergyHidden).toBe(false);
  expect((await line(waiter)).allergyHidden).toBe(true);
  expect(JSON.stringify(await line(waiter))).not.toContain("Arachide");
  await db.update(schema.customers).set({ phone: "+33600000001" }).where(eq(schema.customers.id, c.id));
  expect((await line(waiter)).allergyHidden).toBe(true);
  await db.update(schema.customers).set({ allergies: null }).where(eq(schema.customers.id, c.id));
  expect((await line(waiter)).allergyHidden).toBe(false);
});

it("même téléphone, autre e-mail : l'allergie de l'ancienne fiche est dite ; non-venues comptées (C04-299)", async () => {
  const phone = "06 55 55 55 55";
  const old = await createCustomer(ctx, { lastName: "Petit", phone, allergies: "Sésame", allergyConsent: true });
  const add = async (time: string) =>
    (
      await createReservation(ctx, {
        establishmentId: est,
        day: todayParis(),
        time,
        covers: 2,
        name: "Petit",
        phone,
        email: "nouvelle@example.com",
        status: "confirmee",
        publicBooking: true,
        force: true,
      })
    ).reservation;
  const first = await add("12:30");
  expect(first.customerId).not.toBe(old.id);
  await setReservationStatus(ctx, first.id, "no_show");
  const second = await add("20:00");
  const row = async (who = ctx) =>
    (await upcomingReservations(who, est, todayParis())).days.flatMap((d) => d.rows).find((r) => r.id === second.id)!;
  expect((await row()).guest).toMatchObject({
    allergies: null,
    twin: { id: old.id, allergies: "Sésame" },
    noShows: 1,
  });
  expect((await row()).allergyHidden).toBe(false);
  // Personne limitée à ce restaurant : la fiche d'un client jamais venu ici reste cachée, l'allergie est dite sans détail.
  const local = await row({ ...ctx, role: "manager", establishmentIds: [est] });
  expect(local.guest?.twin).toBeNull();
  expect(local.allergyHidden).toBe(true);
  expect(JSON.stringify(local)).not.toContain("Sésame");
});

it("carte tamponnée pendant la réservation : la liste dit que le client est venu (C04-300)", async () => {
  const phone = "06 66 66 66 66";
  const c = await createCustomer(ctx, { lastName: "Tampon", phone });
  const past = addDays(todayParis(), -1);
  const { reservation: r } = await createReservation(ctx, {
    establishmentId: est,
    day: past,
    time: "20:00",
    covers: 2,
    name: "Tampon",
    phone,
    status: "confirmee",
    force: true,
  });
  const stamped = async () =>
    (await upcomingReservations(ctx, est, todayParis())).toRecord.find((x) => x.id === r.id)!.stamped;
  expect(await stamped()).toBe(false);
  await db.insert(schema.loyaltyEvents).values({
    organizationId: ctx.organizationId,
    establishmentId: est,
    customerId: c.id,
    kind: "ajustement",
    visits: 1,
    label: STAMP_LABEL,
    createdAt: new Date(r.startsAt.getTime() + 30 * 60_000),
  });
  expect(await stamped()).toBe(true);
});

it("demande jamais confirmée : gardée après son heure, sans e-mail au client ; doublon du même jour dit (C04-304, C04-305)", async () => {
  await db.insert(schema.integrationConnections).values({
    organizationId: ctx.organizationId,
    provider: "gmail",
    status: "connected",
    secretEnc: seal("abcdabcdabcdabcd"),
    publicConfig: { address: "resto.test@example.com", senderName: "Le Bistrot", appUrl: "http://localhost:3000" },
  });
  const add = async (d: string, time: string, status: "en_attente" | "confirmee", phone: string) =>
    (
      await createReservation(ctx, {
        establishmentId: est,
        day: d,
        time,
        covers: 2,
        name: `Attente ${time}`,
        phone,
        email: `c${phone.slice(-2)}@example.com`,
        status,
        force: true,
      })
    ).reservation;
  const past = await add(addDays(todayParis(), -1), "20:00", "en_attente", "06 77 77 77 71");
  const list = await upcomingReservations(ctx, est, todayParis());
  expect(list.toRecord.find((r) => r.id === past.id)).toMatchObject({ status: "en_attente", over: true, told: false });
  const mails = () =>
    db
      .select({ kind: schema.emailOutbox.kind })
      .from(schema.emailOutbox)
      .where(eq(schema.emailOutbox.toEmail, "c71@example.com"));
  const dropped = await setReservationStatus(ctx, past.id, "annulee", { reason: "Sans réponse", notify: true });
  expect(dropped.emailed).toBe(false);
  expect(await mails()).toEqual([]);

  const a = await add(day, "12:00", "confirmee", "06 77 77 77 72"),
    b = await add(day, "20:30", "en_attente", "06 77 77 77 72");
  const rows = (await upcomingReservations(ctx, est, todayParis())).days.flatMap((d) => d.rows);
  expect(rows.find((r) => r.id === a.id)!.sameDay).toEqual(["20:30"]);
  expect(rows.find((r) => r.id === b.id)!.sameDay).toEqual(["12:00"]);
  expect(rows.find((r) => r.name === "Durand")!.sameDay).toEqual([]);
});

it("deux fiches au même téléphone : chacune s'enregistre encore, un numéro déjà pris ailleurs reste refusé (C04-306)", async () => {
  const twins = await db.select().from(schema.customers).where(eq(schema.customers.phone, "+33655555555"));
  expect(twins).toHaveLength(2);
  const fresh = twins.find((c) => !c.allergies)!;
  const sheet = { lastName: fresh.lastName, phone: fresh.phone, email: fresh.email };
  await updateCustomer(ctx, fresh.id, { ...sheet, allergies: "Sésame", allergyConsent: true });
  const [saved] = await db.select().from(schema.customers).where(eq(schema.customers.id, fresh.id));
  expect(saved!.allergies).toBe("Sésame");
  await expect(updateCustomer(ctx, fresh.id, { ...sheet, phone: "06 66 66 66 66" })).rejects.toThrow(
    /déjà sur la fiche/,
  );
});

it("réservation prise ou déplacée un jour de congés notés : refusée, sauf « Accepter quand même » (C04-327)", async () => {
  const shut = addDays(todayParis(), 9),
    before = addDays(todayParis(), 8);
  await db.insert(schema.haccpDaySettings).values({
    organizationId: ctx.organizationId,
    establishmentId: est,
    closures: [{ from: shut, to: addDays(shut, 6), label: "Congés" }],
  } as never);
  const lu = { day: before, time: "20:00", covers: "2", name: "Client Congés", phone: "", email: "", request: "" };
  const add = (o: Record<string, string>) =>
    addBookingAction(idle, form({ establishmentId: est, source: "telephone", ...lu, ...o }));
  expect(await add({ day: shut })).toMatchObject({ status: "error", message: expect.stringMatching(/noté fermé/) });
  expect(await add({ day: shut, force: "1", name: "Privatisation" })).toMatchObject({ status: "success" });
  expect(await add({})).toMatchObject({ status: "success" });
  const [row] = await db.select().from(schema.reservations).where(eq(schema.reservations.name, "Client Congés"));
  const edit = (id: string, from: Record<string, string>, change: Record<string, string>) =>
    editBookingAction(idle, form({ id, ...from, ...change, [CHAMPS_LUS]: champsLus(from) }));
  expect(await edit(row!.id, lu, { day: shut })).toMatchObject({
    status: "error",
    message: expect.stringMatching(/Accepter quand même/),
  });
  expect((await read(row!.id)).day).toBe(before);
  // Déjà placée ce jour-là : changer l'heure ou le téléphone reste possible sans cocher.
  const [kept] = await db.select().from(schema.reservations).where(eq(schema.reservations.name, "Privatisation"));
  expect(await edit(kept!.id, { ...lu, day: shut, name: "Privatisation" }, { time: "20:30" })).toMatchObject({
    status: "success",
  });
});
