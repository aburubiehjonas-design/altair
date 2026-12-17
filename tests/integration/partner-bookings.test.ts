import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createRoom, saveLayout } from "@/lib/services/reservations/floor-plan";
import { createDefaultServices, setReservationStatus } from "@/lib/services/reservations/reservations";
import {
  connectPartner,
  disconnectPartner,
  getPartnerOverview,
  importPartnerFile,
  ingestPartnerBookings,
  runPartnerBookingSyncs,
  syncPartner,
} from "@/lib/services/reservations/partner-bookings";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, tableId: string;
const NOW = new Date("2026-12-03T10:00:00Z");
const R = schema.reservations;
const rows = () => db.select().from(R).where(eq(R.establishmentId, est));
const tf = (o: Record<string, unknown> = {}) => ({
  partner: "thefork" as const,
  externalRef: "TF-1",
  state: "confirmee" as const,
  day: "2026-12-05",
  time: "20:00",
  covers: 4,
  name: "Lefèvre",
  firstName: "Claire",
  email: "claire@example.com",
  ...o,
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Plateformes");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Plateformes SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  await createDefaultServices(A.ctx, est);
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
  [{ id: tableId }] = (await db
    .select({ id: schema.floorItems.id })
    .from(schema.floorItems)
    .where(eq(schema.floorItems.establishmentId, est))) as [{ id: string }];
});
afterAll(async () => {
  await pool.end();
});

describe("réservations des plateformes dans l'agenda", () => {
  it("droits et cloisonnement", async () => {
    await expect(ingestPartnerBookings({ ...A.ctx, role: "chef" }, est, [tf()], "fichier", NOW)).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(ingestPartnerBookings(B.ctx, est, [tf()], "fichier", NOW)).rejects.toThrow(PermissionDeniedError);
    await expect(connectPartner({ ...A.ctx, role: "chef" }, est, "thefork", NOW)).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(getPartnerOverview(B.ctx, est)).rejects.toThrow(PermissionDeniedError);
  });

  it("création sans doublon, avec origine, référence, fiche client et sans e-mail", async () => {
    const [s1] = await ingestPartnerBookings(
      A.ctx,
      est,
      [tf(), tf({ externalRef: "TF-X", state: "annulee" })],
      "fichier",
      NOW,
    );
    expect(s1).toMatchObject({ created: 1, skipped: 1 });
    const [s2] = await ingestPartnerBookings(A.ctx, est, [tf()], "fichier", NOW);
    expect(s2).toMatchObject({ created: 0, unchanged: 1 });
    const r = await rows();
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({
      source: "thefork",
      externalRef: "TF-1",
      status: "confirmee",
      name: "Claire Lefèvre",
      covers: 4,
      confirmationSentAt: null,
    });
    expect(r[0]!.customerId).not.toBeNull();
    expect(
      await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.organizationId, A.ctx.organizationId)),
    ).toHaveLength(0);
  });

  it("modification chez la plateforme : la table est gardée si le créneau ne change pas", async () => {
    const [r] = await rows();
    await db.insert(schema.reservationTables).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      reservationId: r!.id,
      tableId,
      startsAt: r!.startsAt,
      endsAt: r!.endsAt,
    });
    await ingestPartnerBookings(A.ctx, est, [tf({ covers: 3 })], "fichier", NOW);
    const [u] = await rows();
    expect(u!.covers).toBe(3);
    const t = await db
      .select()
      .from(schema.reservationTables)
      .where(and(eq(schema.reservationTables.reservationId, r!.id)));
    expect(t.filter((x) => !x.releasedAt)).toHaveLength(1);
    await ingestPartnerBookings(A.ctx, est, [tf({ covers: 3, time: "21:00" })], "fichier", NOW);
    expect((await rows())[0]!.time).toBe("21:00");
  });

  it("annulation, réouverture, et client déjà installé jamais modifié", async () => {
    const [c] = await ingestPartnerBookings(A.ctx, est, [tf({ state: "annulee" })], "fichier", NOW);
    expect(c!.cancelled).toBe(1);
    expect((await rows())[0]).toMatchObject({ status: "annulee", cancelReason: "Annulée sur TheFork" });
    await ingestPartnerBookings(A.ctx, est, [tf({ time: "21:00" })], "fichier", NOW);
    const [r] = await rows();
    expect(r!.status).toBe("confirmee");
    await setReservationStatus(A.ctx, r!.id, "arrivee", {}, NOW);
    const [s] = await ingestPartnerBookings(A.ctx, est, [tf({ state: "annulee" })], "fichier", NOW);
    expect(s).toMatchObject({ skipped: 1, cancelled: 0 });
    expect((await rows())[0]!.status).toBe("arrivee");
  });

  it("fichier de secours : refusé en entier à la moindre erreur", async () => {
    const bad = await importPartnerFile(
      A.ctx,
      est,
      "plateforme;reference;date;heure;couverts;nom\nopentable;OT-1;2026-12-06;12:30;2;Moreau\nopentable;OT-2;2026-13-06;12:30;2;Bad\n",
      NOW,
    );
    expect(bad.ok).toBe(false);
    const ok = await importPartnerFile(
      A.ctx,
      est,
      "plateforme;reference;date;heure;couverts;nom\nopentable;OT-1;2026-12-06;12:30;2;Moreau\n",
      NOW,
    );
    expect(ok.ok && ok.summaries[0]).toMatchObject({ partner: "opentable", created: 1 });
  });

  it("connecteur (transport de test) : relier, lire, planificateur, arrêter", async () => {
    const s = await connectPartner(A.ctx, est, "google", NOW);
    expect(s).toMatchObject({ partner: "google", created: 2, skipped: 1 });
    expect((await syncPartner(A.ctx, est, "google", NOW)).unchanged).toBe(2);
    const run = await runPartnerBookingSyncs(NOW);
    expect(run).toMatchObject({ connections: 1, changed: 0 });
    const ov = await getPartnerOverview(A.ctx, est, NOW);
    expect(ov.partners.find((p) => p.code === "google")).toMatchObject({ connected: true, upcoming: 2 });
    expect(ov.imports.some((i) => i.origin === "demo")).toBe(true);
    await disconnectPartner(A.ctx, est, "google");
    expect((await runPartnerBookingSyncs(NOW)).connections).toBe(0);
    expect((await rows()).filter((r) => r.source === "google")).toHaveLength(2);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.organizationId, A.ctx.organizationId),
          eq(schema.auditLog.action, "reservation.partner_import"),
        ),
      );
    expect(audit.length).toBeGreaterThan(3);
  });

  it("sans transport de test : API non confirmée, aucune connexion", async () => {
    const prev = process.env.ALTAIR_BOOKING_PARTNERS_TRANSPORT;
    delete process.env.ALTAIR_BOOKING_PARTNERS_TRANSPORT;
    try {
      await expect(connectPartner(A.ctx, est, "thefork", NOW)).rejects.toThrow(/API non confirmée/);
    } finally {
      process.env.ALTAIR_BOOKING_PARTNERS_TRANSPORT = prev;
    }
  });
});
