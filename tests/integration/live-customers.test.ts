import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createRoom, saveLayout } from "@/lib/services/reservations/floor-plan";
import { assignTables, liveFloor, seatWalkIn } from "@/lib/services/reservations/reservations-salle";
import { createDefaultServices } from "@/lib/services/reservations/reservations-services";
import { createReservation, setReservationStatus } from "@/lib/services/reservations/reservations";
import { anonymizeCustomer } from "@/lib/services/reservations/customers-effacement";
import {
  createCustomer,
  exportCustomers,
  getCustomer,
  listCustomers,
  setConsent,
  updateCustomer,
} from "@/lib/services/reservations/customers";
import { mergeCustomers, possibleDuplicates } from "@/lib/services/reservations/customers-doublons";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const t: Record<string, string> = {};
const DAY = "2026-12-05"; // samedi, hiver (UTC+1)
const at = (hhmm: string) => new Date(`${DAY}T${hhmm}:00+01:00`);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Direct");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Direct SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  const room = await createRoom(A.ctx, { establishmentId: est, name: "Salle" });
  const tb = (label: string, seats: number, x: number) => ({
    kind: "table" as const,
    shape: "round" as const,
    label,
    seats,
    x,
    y: 200,
    w: 80,
    h: 80,
    rotation: 0,
  });
  await saveLayout(A.ctx, room.id, {
    version: room.version,
    name: "Salle",
    widthCm: 1200,
    heightCm: 800,
    items: [tb("1", 2, 100), tb("2", 4, 300), tb("3", 6, 500), tb("4", 4, 700)],
  });
  for (const x of await db.select().from(schema.floorItems)) t[x.label!] = x.id;
  await createDefaultServices(A.ctx, est);
});
afterAll(async () => {
  await pool.end();
});

describe("service en direct", () => {
  it("états des tables : attendue, réservée plus tard, en retard, occupée, libre", async () => {
    const r1 = await createReservation(A.ctx, {
      establishmentId: est,
      day: DAY,
      time: "19:30",
      covers: 2,
      name: "Lemoine",
      phone: "0611111111",
      tableIds: [t["1"]!],
    });
    await createReservation(A.ctx, {
      establishmentId: est,
      day: DAY,
      time: "21:00",
      covers: 4,
      name: "Petit",
      tableIds: [t["2"]!],
    });
    await createReservation(A.ctx, { establishmentId: est, day: DAY, time: "19:00", covers: 3, name: "Sans table" });
    let live = await liveFloor(A.ctx, est, at("19:10"));
    const st = (l: string) => live.tables.find((x) => x.label === l)!;
    expect(st("1").state).toBe("attendue");
    expect(st("1").current?.name).toBe("Lemoine");
    expect(st("2").state).toBe("reservee");
    expect(st("2").freeUntil?.toISOString()).toBe(at("21:00").toISOString());
    expect(st("3").state).toBe("libre");
    expect(live.unassigned.map((x) => x.name)).toEqual(["Sans table"]);
    live = await liveFloor(A.ctx, est, at("19:50"));
    expect(st("1").state).toBe("retard");
    await setReservationStatus(A.ctx, r1.reservation.id, "arrivee", {}, at("19:52"));
    live = await liveFloor(A.ctx, est, at("19:55"));
    expect(st("1").state).toBe("occupee");
    expect(live.totals.seated).toBe(2);
  });

  it("client sans réservation : installé maintenant, durée raccourcie avant la réservation suivante, refus si trop court", async () => {
    const w = await seatWalkIn(
      A.ctx,
      { establishmentId: est, tableIds: [t["2"]!], covers: 3, durationMinutes: 90 },
      at("20:00"),
    );
    expect(w.reservation).toMatchObject({
      status: "arrivee",
      source: "sur_place",
      name: "Client sans réservation",
      day: DAY,
      time: "20:00",
    });
    expect(w.reservation.endsAt.toISOString()).toBe(at("21:00").toISOString());
    expect(w.shortened).toBe(true);
    await expect(
      seatWalkIn(A.ctx, { establishmentId: est, tableIds: [t["2"]!], covers: 2 }, at("20:05")),
    ).rejects.toThrow(/déjà occupée/);
    await createReservation(A.ctx, {
      establishmentId: est,
      day: DAY,
      time: "20:30",
      covers: 4,
      name: "Bientôt",
      tableIds: [t["4"]!],
    });
    await expect(
      seatWalkIn(A.ctx, { establishmentId: est, tableIds: [t["4"]!], covers: 2 }, at("20:15")),
    ).rejects.toThrow(/moins de 20 minutes/);
    await expect(
      seatWalkIn({ ...A.ctx, role: "chef" }, { establishmentId: est, tableIds: [t["3"]!], covers: 2 }, at("20:00")),
    ).rejects.toThrow(PermissionDeniedError);
  });

  it("placer une réservation sans table, puis déplacer un client installé", async () => {
    const live = await liveFloor(A.ctx, est, at("20:10"));
    const sans = live.unassigned.find((x) => x.name === "Sans table")!;
    const a = await assignTables(A.ctx, sans.id, [t["3"]!], at("20:10"));
    expect(a.tables).toEqual(["3"]);
    await setReservationStatus(A.ctx, sans.id, "arrivee", {}, at("20:11"));
    // Déplacement vers une table occupée refusé, vers une table libre accepté.
    await expect(assignTables(A.ctx, sans.id, [t["2"]!], at("20:20"))).rejects.toThrow(/Table 2 déjà réservée/);
    const [lemoine] = await db.select().from(schema.reservations).where(eq(schema.reservations.name, "Lemoine"));
    await setReservationStatus(A.ctx, lemoine!.id, "terminee", {}, at("20:20"));
    const moved = await assignTables(A.ctx, sans.id, [t["1"]!], at("20:21"));
    expect(moved.tables).toEqual(["1"]);
    const after = await liveFloor(A.ctx, est, at("20:22"));
    expect(after.tables.find((x) => x.label === "1")!.state).toBe("occupee");
    expect(after.tables.find((x) => x.label === "3")!.state).toBe("libre");
    expect(after.clashes).toEqual([]);
    // 20 h 52 : le client sans réservation de la table 2 (fin prévue 21 h) est toujours là, Petit arrive à 21 h.
    expect((await liveFloor(A.ctx, est, at("20:40"))).clashes).toEqual([]);
    const late = await liveFloor(A.ctx, est, at("20:52"));
    expect(late.clashes).toHaveLength(1);
    expect(late.clashes[0]).toMatchObject({
      table: { label: "2" },
      seated: { name: "Client sans réservation" },
      booking: { name: "Petit", covers: 4 },
    });
    expect(late.clashes[0]!.options.map((o) => o.label)).toEqual(["3"]);
    expect(late.tables.find((x) => x.label === "2")!.clash?.name).toBe("Petit");
  });
});

describe("fiches clients", () => {
  it("liste avec visites, non-venues, recherche et filtres", async () => {
    const r = await createReservation(A.ctx, {
      establishmentId: est,
      day: "2026-12-06",
      time: "12:30",
      covers: 2,
      name: "Lemoine",
      phone: "06 11 11 11 11",
    });
    await setReservationStatus(A.ctx, r.reservation.id, "no_show");
    const list = await listCustomers(A.ctx, { today: DAY });
    // Page au-delà de la dernière (adresse gardée) : la dernière page, jamais une liste vide (C04-108).
    const far = await listCustomers(A.ctx, { today: DAY, page: 999 });
    expect(far.page).toBe(list.pages);
    expect(far.rows.length).toBeGreaterThan(0);
    const lem = list.rows.find((c) => c.lastName === "Lemoine")!;
    expect(lem).toMatchObject({ bookings: 2, visits: 1, noShows: 1, lastVisit: DAY });
    expect((await listCustomers(A.ctx, { today: DAY, q: "06 11" })).rows.map((c) => c.lastName)).toEqual(["Lemoine"]);
    expect((await listCustomers(A.ctx, { today: DAY, filter: "non_venus" })).rows.map((c) => c.lastName)).toEqual([
      "Lemoine",
    ]);
    expect((await listCustomers(B.ctx, { today: DAY })).total).toBe(0);
    await expect(listCustomers({ ...A.ctx, role: "staff" }, { today: DAY })).rejects.toThrow(PermissionDeniedError);
  });

  it("fiche : modification, doublon refusé, table préférée, consentement daté", async () => {
    const id = (await listCustomers(A.ctx, { today: DAY, q: "Lemoine" })).rows[0]!.id;
    await updateCustomer(A.ctx, id, {
      lastName: "Lemoine",
      firstName: "Anne",
      phone: "0611111111",
      email: "anne@example.test",
      vip: true,
      allergies: "Arachide",
      allergyConsent: true,
      preferences: "Table au calme",
      birthday: "1980-04-12",
    });
    await expect(createCustomer(A.ctx, { lastName: "Autre", phone: "+33611111111" })).rejects.toThrow(
      /déjà sur la fiche d.Anne Lemoine/,
    );
    // Un jour qui n'existe pas : message clair, jamais une erreur de base.
    await expect(createCustomer(A.ctx, { lastName: "Impossible", birthday: "1980-02-31" })).rejects.toThrow(
      /anniversaire incomplète/,
    );
    await expect(setConsent(A.ctx, id, { email: true, sms: false, source: null })).rejects.toThrow(
      /comment le client a donné son accord/,
    );
    const c = await setConsent(A.ctx, id, { email: true, sms: true, source: "oral" }, new Date("2026-12-05T10:00:00Z"));
    expect(c).toMatchObject({ consentEmail: true, consentSms: true, consentSource: "oral" });
    const f = await getCustomer(A.ctx, id, DAY);
    expect(f.stats).toMatchObject({ visits: 1, noShows: 1, bookings: 2 });
    expect(f.customer.allergies).toBe("Arachide");
    expect((await listCustomers(A.ctx, { today: DAY, filter: "accord_email" })).rows.map((x) => x.id)).toEqual([id]);
    await expect(getCustomer(B.ctx, id, DAY)).rejects.toThrow(/introuvable/);
    // Le journal ne recopie pas les données personnelles.
    const logs = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, id));
    expect(JSON.stringify(logs.map((l) => [l.before, l.after]))).not.toMatch(/Arachide|anne@example/);
  });

  it("anonymisation : fiche et réservations effacées, chiffres conservés, plus dans la liste", async () => {
    const id = (await listCustomers(A.ctx, { today: DAY, q: "Lemoine" })).rows[0]!.id;
    await expect(anonymizeCustomer({ ...A.ctx, role: "chef" }, id)).rejects.toThrow(PermissionDeniedError);
    const out = await anonymizeCustomer(A.ctx, id);
    expect(out.reservations).toBe(2);
    const f = await getCustomer(A.ctx, id, DAY);
    expect(f.customer).toMatchObject({
      lastName: "Client anonymisé",
      phone: null,
      email: null,
      allergies: null,
      consentEmail: false,
    });
    expect(f.history.every((h) => h.name === "Client anonymisé" && h.phone === null)).toBe(true);
    expect(f.stats.visits).toBe(1);
    expect((await listCustomers(A.ctx, { today: DAY, q: "Lemoine" })).total).toBe(0);
    await expect(updateCustomer(A.ctx, id, { lastName: "X" })).rejects.toThrow(/anonymisée/);
    const exp = await exportCustomers(A.ctx, DAY);
    expect(exp.some((x) => x.id === id)).toBe(false);
  });

  it("doublons et fusion de deux fiches du même client", async () => {
    const a = await createCustomer(A.ctx, {
      lastName: "Gérard",
      firstName: "Anne",
      phone: "0677777771",
      allergies: "Arachide",
      allergyConsent: true,
    });
    const b = await createCustomer(A.ctx, {
      lastName: "GERARD",
      email: "anne.gerard@example.com",
      allergies: "Lactose",
      allergyConsent: true,
      vip: true,
    });
    await createReservation(A.ctx, {
      establishmentId: est,
      day: DAY,
      time: "12:30",
      covers: 3,
      name: "Gerard",
      email: "anne.gerard@example.com",
    });
    // Audit 360° (C04-014) : même nom mais autre prénom = une autre personne ; même téléphone écrit autrement = doublon.
    const other = await createCustomer(A.ctx, { lastName: "Gérard", firstName: "Paul" });
    const initial = await createCustomer(A.ctx, { lastName: "Gerard", firstName: "A." });
    // Fiche plus ancienne que le contrôle à la création : numéro écrit autrement.
    const [samePhone] = await db
      .insert(schema.customers)
      .values({ organizationId: A.org.id, lastName: "Durand", phone: "+33 6 77 77 77 71" })
      .returning({ id: schema.customers.id });
    const twins = (await possibleDuplicates(A.ctx, a.id)).map((d) => d.id);
    expect(twins).toEqual(expect.arrayContaining([b.id, initial.id, samePhone!.id]));
    expect(twins).not.toContain(other.id);
    await expect(mergeCustomers(A.ctx, a.id, a.id)).rejects.toThrow(/différentes/);
    await expect(mergeCustomers(B.ctx, a.id, b.id)).rejects.toThrow(/introuvable/);
    const moved = await mergeCustomers(A.ctx, a.id, b.id);
    expect(moved.reservations).toBeGreaterThanOrEqual(1);
    const g = await getCustomer(A.ctx, a.id, DAY);
    expect(g.customer).toMatchObject({
      firstName: "Anne",
      phone: "+33677777771",
      email: "anne.gerard@example.com",
      vip: true,
    });
    expect(g.customer.allergies).toContain("Arachide");
    expect(g.customer.allergies).toContain("Lactose");
    expect(g.stats.bookings).toBeGreaterThanOrEqual(1);
    await expect(getCustomer(A.ctx, b.id, DAY)).rejects.toThrow(/introuvable/);
    const [log] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "customer.merge"));
    expect(log?.entityId).toBe(a.id);
    // Même contact rien qu'en partie : l'autre numéro reste lisible, la protection « à garder » suit la fiche (C04-309, C04-310).
    const old = await createCustomer(A.ctx, {
      lastName: "Gerard",
      phone: "06 77 77 77 72",
      email: "autre.gerard@example.com",
      notes: "Table 4",
    });
    const H = schema.retentionHolds;
    await db
      .insert(H)
      .values({ organizationId: A.org.id, ruleKey: "clients", entityId: old.id, reason: "Litige en cours" });
    await mergeCustomers(A.ctx, a.id, old.id);
    const both = await getCustomer(A.ctx, a.id, DAY);
    expect(both.customer.notes).toMatch(
      /Table 4\nAutre téléphone : 06.77.77.77.72\nAutre e-mail : autre\.gerard@example\.com$/,
    );
    expect(await db.select({ on: H.entityId }).from(H).where(eq(H.organizationId, A.org.id))).toEqual([{ on: a.id }]);
  });
});
