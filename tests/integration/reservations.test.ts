import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createRoom, saveLayout } from "@/lib/services/reservations/floor-plan";
import {
  addException,
  createDefaultServices,
  listServices,
  saveService,
} from "@/lib/services/reservations/reservations-services";
import { availability, dayAgenda, freeTables, weekAgenda } from "@/lib/services/reservations/reservations-agenda";
import {
  createReservation,
  findCustomers,
  getReservation,
  searchReservations,
  setReservationStatus,
  updateReservation,
} from "@/lib/services/reservations/reservations";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const t: Record<string, string> = {};
const SAT = "2026-12-05"; // samedi
const base = () => ({ establishmentId: est, day: SAT, covers: 2, name: "Martin", phone: "06 12 34 56 78" });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Resa");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Resa SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  const room = await createRoom(A.ctx, { establishmentId: est, name: "Salle" });
  const tb = (label: string, seats: number, x: number) => ({
    kind: "table" as const,
    shape: "square" as const,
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
    items: [tb("1", 2, 100), tb("2", 4, 300), tb("3", 6, 500)],
  });
  for (const x of await db.select().from(schema.floorItems)) t[x.label!] = x.id;
});
afterAll(async () => {
  await pool.end();
});

describe("réservations", () => {
  it("services par défaut puis réglage du soir (capacité par créneau)", async () => {
    await createDefaultServices(A.ctx, est);
    const s = await listServices(A.ctx, est);
    expect(s.map((x) => x.name)).toEqual(["Midi", "Soir"]);
    const soir = s.find((x) => x.name === "Soir")!;
    await saveService(A.ctx, soir.id, {
      establishmentId: est,
      name: "Soir",
      weekdays: [2, 3, 4, 5, 6],
      firstTime: "19:00",
      lastTime: "22:00",
      slotMinutes: 30,
      slotCapacity: 10,
      serviceCapacity: 40,
      durationMinutes: 120,
    });
    await expect(
      saveService(A.ctx, null, {
        establishmentId: est,
        name: "X",
        weekdays: [],
        firstTime: "19:00",
        lastTime: "22:00",
        slotMinutes: 30,
        durationMinutes: 120,
      }),
    ).rejects.toThrow(/au moins un jour/);
    await expect(
      saveService({ ...A.ctx, role: "chef" }, soir.id, {
        establishmentId: est,
        name: "Soir",
        weekdays: [6],
        firstTime: "19:00",
        lastTime: "22:00",
        slotMinutes: 30,
        durationMinutes: 120,
      }),
    ).rejects.toThrow(PermissionDeniedError);
  });

  it("création : service déduit de l'heure, fiche client créée, heure de Paris convertie, table attribuée", async () => {
    const r = await createReservation(A.ctx, {
      ...base(),
      time: "20:00",
      tableIds: [t["1"]!],
      request: "Anniversaire",
      source: "telephone",
    });
    expect(r.reservation.startsAt.toISOString()).toBe("2026-12-05T19:00:00.000Z"); // hiver : UTC+1
    expect(r.reservation.endsAt.toISOString()).toBe("2026-12-05T21:00:00.000Z"); // 120 min
    expect(r.reservation.phone).toBe("+33612345678");
    expect(r.tables).toEqual(["1"]);
    expect(r.reservation.customerId).toBeTruthy();
    // Même téléphone écrit autrement : même fiche client.
    const r2 = await createReservation(A.ctx, { ...base(), time: "12:30", phone: "+33 6 12 34 56 78", covers: 3 });
    expect(r2.reservation.customerId).toBe(r.reservation.customerId);
    expect((await findCustomers(A.ctx, "0612"))[0]!.lastName).toBe("Martin");
  });

  it("anti double réservation : table déjà prise refusée, créneau qui ne chevauche pas accepté", async () => {
    await expect(
      createReservation(A.ctx, { ...base(), name: "Durand", phone: null, time: "21:30", tableIds: [t["1"]!] }),
    ).rejects.toThrow(/Table 1 déjà réservée/);
    const ok = await createReservation(A.ctx, {
      ...base(),
      name: "Durand",
      phone: null,
      time: "22:00",
      tableIds: [t["1"]!],
      force: true,
    });
    expect(ok.tables).toEqual(["1"]);
    const free = await freeTables(A.ctx, est, new Date("2026-12-05T19:30:00Z"), new Date("2026-12-05T20:30:00Z"));
    expect(free.filter((x) => x.free).map((x) => x.label)).toEqual(["2", "3"]);
  });

  it("la base refuse elle-même deux attributions simultanées (contrainte d'exclusion)", async () => {
    const [res] = await db.select().from(schema.reservations).where(eq(schema.reservations.time, "12:30"));
    await expect(
      db.insert(schema.reservationTables).values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        reservationId: res!.id,
        tableId: t["1"]!,
        startsAt: new Date("2026-12-05T19:30:00Z"),
        endsAt: new Date("2026-12-05T20:00:00Z"),
      }),
    ).rejects.toMatchObject({ cause: { code: "23P01" } });
  });

  it("capacité par créneau : refus au-delà, accepté en forçant ; disponibilités affichées", async () => {
    await createReservation(A.ctx, { ...base(), name: "Groupe", phone: null, time: "20:00", covers: 8 });
    await expect(
      createReservation(A.ctx, { ...base(), name: "Petit", phone: null, time: "20:15", covers: 1 }),
    ).rejects.toThrow(/il reste 0 place/);
    const av = await availability(A.ctx, est, SAT, 2);
    const soir = av.find((a) => a.service.name === "Soir")!;
    expect(soir.slots.find((s) => s.time === "20:00")).toMatchObject({ used: 10, left: 0, full: true });
    expect(soir.slots.find((s) => s.time === "19:00")).toMatchObject({ left: 10, full: false, tables: "table" });
    // Tables du plan : à 19 h la table 1 (2 pl.) est prise par Martin (20 h – 22 h) ; restent 2 (4 pl.) et 3 (6 pl.).
    const big = (await availability(A.ctx, est, SAT, 10)).find((a) => a.service.name === "Soir")!;
    expect(big.slots.find((s) => s.time === "19:00")!.tables).toBe("assembler");
    expect(
      (await availability(A.ctx, est, SAT, 13))
        .find((a) => a.service.name === "Soir")!
        .slots.find((s) => s.time === "19:00")!.tables,
    ).toBe("aucune");
    await createReservation(A.ctx, { ...base(), name: "Petit", phone: null, time: "20:15", covers: 1, force: true });
  });

  it("jours et exceptions : service fermé le dimanche soir, fermeture exceptionnelle", async () => {
    await expect(createReservation(A.ctx, { ...base(), day: "2026-12-06", time: "20:00" })).rejects.toThrow(
      /en dehors des services/,
    );
    await addException(A.ctx, { establishmentId: est, day: "2026-12-24", closed: true, note: "Fermeture de Noël" });
    await expect(createReservation(A.ctx, { ...base(), day: "2026-12-24", time: "12:00" })).rejects.toThrow(
      /fermé ce jour-là \(Fermeture de Noël\)/,
    );
    const d = await dayAgenda(A.ctx, est, "2026-12-24");
    expect(d.services.every((s) => s.closed)).toBe(true);
  });

  it("agenda du jour et de la semaine : couverts par service", async () => {
    const d = await dayAgenda(A.ctx, est, SAT);
    const soir = d.services.find((s) => s.service.name === "Soir")!;
    expect(soir.count).toBe(4);
    expect(soir.covers).toBe(2 + 2 + 8 + 1);
    expect(d.totals.covers).toBe(16);
    const w = await weekAgenda(A.ctx, est, "2026-11-30");
    expect(w.find((x) => x.day === SAT)).toMatchObject({ count: 5, covers: 16 });
    expect(w.find((x) => x.day === "2026-12-06")!.services.map((s) => s.service.name)).toEqual(["Midi"]);
  });

  it("statuts : arrivée, partie (table libérée), non venue, annulation avec motif, retour en confirmée", async () => {
    const [r] = await searchReservations(A.ctx, est, "Martin", "2026-12-01");
    const first = (await searchReservations(A.ctx, est, "Martin", "2026-12-01")).find((x) => x.time === "20:00")!;
    expect(r).toBeTruthy();
    await setReservationStatus(A.ctx, first.id, "arrivee", {}, new Date("2026-12-05T19:05:00Z"));
    await setReservationStatus(A.ctx, first.id, "terminee", {}, new Date("2026-12-05T20:10:00Z"));
    // Table 1 libérée : une réservation à 21 h peut la prendre.
    const late = await createReservation(A.ctx, {
      ...base(),
      name: "Tardif",
      phone: null,
      time: "21:00",
      durationMinutes: 45,
      tableIds: [t["1"]!],
      force: true,
    });
    await expect(setReservationStatus(A.ctx, first.id, "annulee", { reason: "x" })).rejects.toThrow(
      /Passage impossible/,
    );
    await expect(setReservationStatus(A.ctx, late.reservation.id, "annulee", { reason: "" })).rejects.toThrow(/motif/);
    await setReservationStatus(A.ctx, late.reservation.id, "annulee", { reason: "Client a appelé" });
    const g = await getReservation(A.ctx, late.reservation.id);
    expect(g.reservation).toMatchObject({ status: "annulee", cancelReason: "Client a appelé" });
    await setReservationStatus(A.ctx, late.reservation.id, "confirmee");
    expect((await getReservation(A.ctx, late.reservation.id)).tables.map((x) => x.label)).toEqual(["1"]);
    const nb = await getReservation(A.ctx, first.id);
    expect(nb.visits).toBe(1);
  });

  it("modification : nouvelle heure et nouvelle table, ancienne table libérée", async () => {
    const r = await createReservation(A.ctx, {
      ...base(),
      name: "Bernard",
      phone: null,
      time: "19:00",
      covers: 4,
      tableIds: [t["2"]!],
    });
    await updateReservation(A.ctx, r.reservation.id, {
      ...base(),
      name: "Bernard",
      phone: null,
      time: "19:30",
      covers: 5,
      tableIds: [t["3"]!],
    });
    const g = await getReservation(A.ctx, r.reservation.id);
    expect(g.reservation).toMatchObject({ time: "19:30", covers: 5 });
    expect(g.tables.map((x) => x.label)).toEqual(["3"]);
    const free = await freeTables(A.ctx, est, new Date("2026-12-05T18:30:00Z"), new Date("2026-12-05T19:00:00Z"));
    expect(free.find((x) => x.label === "2")!.free).toBe(true);
  });

  it("e-mail de confirmation seulement si demandé et si la boîte est active", async () => {
    await expect(createReservation(A.ctx, { ...base(), time: "12:00", sendEmail: true })).rejects.toThrow(
      /e-mail du client/,
    );
    const r = await createReservation(A.ctx, {
      ...base(),
      name: "Sans boîte",
      phone: null,
      email: "client@exemple.invalid",
      time: "12:00",
      sendEmail: true,
    });
    expect(r.emailed).toBe(false); // aucune boîte Gmail configurée dans ce test
  });

  it("droits et isolation", async () => {
    const viewer: AccessContext = { ...A.ctx, role: "viewer" };
    await expect(dayAgenda(viewer, est, SAT)).resolves.toBeTruthy();
    await expect(createReservation(viewer, { ...base(), time: "12:00" })).rejects.toThrow(PermissionDeniedError);
    await expect(dayAgenda({ ...A.ctx, role: "cuisine" }, est, SAT)).rejects.toThrow(PermissionDeniedError);
    await expect(dayAgenda(B.ctx, est, SAT)).rejects.toThrow(PermissionDeniedError);
    const [any] = await db.select().from(schema.reservations).limit(1);
    await expect(getReservation(B.ctx, any!.id)).rejects.toThrow(/introuvable/);
    await expect(createReservation(B.ctx, { ...base(), time: "12:00" })).rejects.toThrow(PermissionDeniedError);
  });
});
