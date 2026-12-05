import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { createRoom, saveLayout } from "@/lib/services/floor-plan";
import { createDefaultServices, dayAgenda, listServices, saveService, withdrawReservationAllergies } from "@/lib/services/reservations";
import { anonymizeCustomer, createCustomer, updateCustomer } from "@/lib/services/customers";
import { getOnlineSettings, publicBook, publicBookingPage, publicTimes, saveOnlineSettings } from "@/lib/services/online-booking";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, token: string;
const SAT = "2026-12-05";
const NOW = new Date("2026-12-03T10:00:00Z");
const META = { ip: "198.51.100.7", userAgent: "vitest" };
const settings = (o: Partial<{ enabled: boolean; maxCovers: number; autoConfirm: boolean; leadMinutes: number; days: number }> = {}) =>
  ({ establishmentId: est, enabled: true, maxCovers: 6, autoConfirm: false, leadMinutes: 120, days: 30, message: "Terrasse ouverte", ...o });
const guest = (o: Record<string, unknown> = {}) => ({ day: SAT, time: "20:00", covers: 2, name: "Durand", phone: "06 11 22 33 44", email: "durand@example.com", ...o });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("EnLigne");
  const co = await createCompany(A.ctx, { legalName: "En Ligne SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  await createDefaultServices(A.ctx, est);
  const soir = (await listServices(A.ctx, est)).find((x) => x.name === "Soir")!;
  await saveService(A.ctx, soir.id, { establishmentId: est, name: "Soir", weekdays: [2, 3, 4, 5, 6], firstTime: "19:00", lastTime: "22:00", slotMinutes: 30, slotCapacity: 4, serviceCapacity: 40, durationMinutes: 120 });
  const room = await createRoom(A.ctx, { establishmentId: est, name: "Salle" });
  await saveLayout(A.ctx, room.id, { version: room.version, name: "Salle", widthCm: 1200, heightCm: 800,
    items: [{ kind: "table" as const, shape: "square" as const, label: "1", seats: 4, x: 100, y: 200, w: 80, h: 80, rotation: 0 }, { kind: "table" as const, shape: "square" as const, label: "2", seats: 4, x: 300, y: 200, w: 80, h: 80, rotation: 0 }] });
});
afterAll(async () => { await pool.end(); });

describe("réservation en ligne", () => {
  it("fermée par défaut ; réglages réservés à la direction ; lien créé à l'ouverture", async () => {
    expect((await getOnlineSettings(A.ctx, est)).enabled).toBe(false);
    await expect(saveOnlineSettings({ ...A.ctx, role: "chef" }, settings())).rejects.toThrow(PermissionDeniedError);
    await expect(saveOnlineSettings(A.ctx, settings({ maxCovers: 99 }))).rejects.toThrow(/1 à 50/);
    const row = await saveOnlineSettings(A.ctx, settings({ enabled: false }));
    token = row.onlineToken!;
    expect(await publicBookingPage(token, NOW)).toBeNull();
    await saveOnlineSettings(A.ctx, settings());
    expect(await publicBookingPage(token, NOW)).toMatchObject({ restaurant: "Le Bistrot", maxCovers: 6, firstDay: "2026-12-03", lastDay: "2027-01-01", message: "Terrasse ouverte" });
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
    expect(resa).toMatchObject({ status: "en_attente", source: "site", covers: 2, day: SAT, time: "20:00", email: "durand@example.com" });
    expect(resa!.customerId).toBeTruthy();
    const bell = await db.select().from(schema.notifications).where(and(eq(schema.notifications.userId, A.ctx.userId), eq(schema.notifications.kind, "reservation_en_ligne")));
    expect(bell[0]!.title).toMatch(/à confirmer : Durand, 2 pers\./);
    await publicBook(token, guest({ name: "Petit", phone: "0622334455", email: null }), META, NOW);
    // 4 couverts par créneau : 20 h 00 est complet pour 2 de plus.
    expect((await publicTimes(token, SAT, 2, NOW)).map((t) => t.time)).not.toContain("20:00");
    await expect(publicBook(token, guest({ name: "Trop" }), META, NOW)).rejects.toThrow(/plus disponible/);
  });

  it("garde-fous : champ piège, limite par IP, confirmation automatique, lien renouvelé, compte retiré", async () => {
    await expect(publicBook(token, guest({ time: "19:30", website: "spam" }), META, NOW)).rejects.toThrow(/refusée/);
    // REG-016 : une allergie n'est transmise qu'avec la case d'accord cochée.
    await expect(publicBook(token, guest({ time: "19:30", allergies: "Arachide" }), META, NOW)).rejects.toThrow(/cochez la case d'accord/);
    await expect(publicBook(token, guest({ time: "19:30", name: "X" }), META, NOW)).rejects.toThrow(/Votre nom/);
    // Allergies avec accord : gardées sur la réservation avec la date d'accord, jamais dans la demande ni sur la fiche client
    // (le chemin public ne modifie pas une donnée de santé d'une fiche existante retrouvée par téléphone).
    const known = await createCustomer(A.ctx, { lastName: "Allergique", phone: "0677889900", allergies: "Lactose", allergiesConsent: true });
    await db.update(schema.customers).set({ allergiesConsentAt: null }).where(eq(schema.customers.id, known.id));
    await publicBook(token, guest({ time: "21:30", name: "Allergique", phone: "0677889900", email: null, allergies: "Arachide", allergiesConsent: true }), { ...META, ip: "198.51.100.9" }, NOW);
    const [ra] = await db.select().from(schema.reservations).where(eq(schema.reservations.name, "Allergique"));
    expect(ra).toMatchObject({ customerId: known.id, allergies: "Arachide", allergiesConsentAt: NOW });
    expect(ra!.request ?? "").not.toMatch(/Arachide/);
    expect(await db.select({ a: schema.customers.allergies, at: schema.customers.allergiesConsentAt }).from(schema.customers).where(eq(schema.customers.id, known.id))).toEqual([{ a: "Lactose", at: null }]);
    const [logA] = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.entityId, ra!.id), eq(schema.auditLog.action, "reservation.allergies_online")));
    expect(JSON.stringify(logA!.after)).not.toMatch(/Arachide/);
    // Visibles là où l'équipe traite la réservation (liste du jour, détail).
    expect((await dayAgenda(A.ctx, est, SAT)).services.flatMap((v) => v.reservations).find((x) => x.id === ra!.id)?.allergies).toBe("Arachide");
    // Retrait de l'accord : effacées de la réservation, journalisé ; refusé à un rôle sans gestion des réservations.
    await expect(withdrawReservationAllergies({ ...A.ctx, role: "viewer" }, ra!.id)).rejects.toThrow(PermissionDeniedError);
    expect(await withdrawReservationAllergies(A.ctx, ra!.id)).toMatchObject({ allergies: null, allergiesConsentAt: null });
    // Retrait de l'accord sur la fiche client : allergies de ses réservations effacées dans la même transaction, audit sans contenu.
    await db.update(schema.reservations).set({ allergies: "Arachide", allergiesConsentAt: NOW }).where(eq(schema.reservations.id, ra!.id));
    await db.update(schema.customers).set({ allergiesConsentAt: NOW }).where(eq(schema.customers.id, known.id));
    await updateCustomer(A.ctx, known.id, { lastName: "Allergique", phone: "0677889900", allergies: "Lactose", allergiesConsent: false });
    expect((await db.select().from(schema.reservations).where(eq(schema.reservations.id, ra!.id)))[0]).toMatchObject({ allergies: null, allergiesConsentAt: null });
    const logs = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.entityId, known.id), eq(schema.auditLog.action, "customer.update")));
    expect(JSON.stringify(logs.map((l) => l.after))).toMatch(/reservationAllergiesErased/);
    expect(JSON.stringify(logs.map((l) => l.after))).not.toMatch(/Arachide|Lactose/);
    // Anonymisation du client : allergies de ses réservations effacées aussi.
    await db.update(schema.reservations).set({ allergies: "Arachide", allergiesConsentAt: NOW }).where(eq(schema.reservations.id, ra!.id));
    await anonymizeCustomer(A.ctx, known.id, NOW);
    expect((await db.select().from(schema.reservations).where(eq(schema.reservations.id, ra!.id)))[0]).toMatchObject({ allergies: null, allergiesConsentAt: null });
    await saveOnlineSettings(A.ctx, settings({ autoConfirm: true }));
    const ip2 = { ...META, ip: "198.51.100.8" };
    expect((await publicBook(token, guest({ time: "19:30", name: "Auto" }), ip2, NOW)).status).toBe("confirmee");
    for (let i = 0; i < 4; i++) await publicBook(token, guest({ day: "2026-12-04", time: "19:00", covers: 1, name: `Client ${i}`, phone: `060000000${i}` }), ip2, NOW).catch(() => null);
    await expect(publicBook(token, guest({ day: "2026-12-04", time: "21:00", name: "Encore" }), ip2, NOW)).rejects.toThrow(/Trop de demandes/);
    const row = await saveOnlineSettings(A.ctx, settings(), { newLink: true });
    expect(row.onlineToken).not.toBe(token);
    expect(await publicBookingPage(token, NOW)).toBeNull();
    await db.update(schema.memberships).set({ role: "viewer" }).where(eq(schema.memberships.userId, A.ctx.userId));
    expect(await publicBookingPage(row.onlineToken!, NOW)).toBeNull();
    await db.update(schema.memberships).set({ role: "owner" }).where(eq(schema.memberships.userId, A.ctx.userId));
  });
});
