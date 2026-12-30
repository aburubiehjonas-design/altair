/** Audit 360°, chantier 04, tours 203 et 204 : alertes réglées, étiquettes au-delà de vingt, photo coupée en route. Données fictives. */
import { createCanvas } from "@napi-rs/canvas";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { todayParis } from "@/lib/web/scope";
import { addDaysIso } from "@/lib/reports/period";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import type { PresenceIssue } from "@/lib/seo/presence";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { notify } from "@/lib/services/core/feedback";
import { uploadMedia } from "@/lib/services/marketing/media";
import { presenceCorrigee } from "@/lib/services/marketing/presence";
import { segmentCounts } from "@/lib/services/marketing/marketing";
import { publicCancelReservation } from "@/lib/services/reservations/reservation-self-service";
import { createReservation, setReservationStatus } from "@/lib/services/reservations/reservations";
import { createDefaultServices } from "@/lib/services/reservations/reservations-services";
import { makeTenant, resetTestDatabase } from "./helpers";

const N = schema.notifications;
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>, est: string;
const open = async (kind: string) =>
  (
    await db
      .select({ title: N.title })
      .from(N)
      .where(and(eq(N.kind, kind), isNull(N.readAt)))
  ).map((n) => n.title);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Alertes réglées", "owner", ["haccp", "rh", "achats", "marketing"]);
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Alertes SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot" })).id;
  await createDefaultServices(A.ctx, est);
});
afterAll(async () => {
  await pool.end();
});

describe("alertes qui restaient après coup", () => {
  it("réservation annulée par le client puis remise : seule son alerte s'efface (C04-473)", async () => {
    const day = addDaysIso(todayParis(), 5);
    const book = async (name: string) =>
      (await createReservation(A.ctx, { establishmentId: est, day, time: "20:00", covers: 2, name })).reservation;
    const [remise, partie] = [await book("Durand"), await book("Petit")];
    for (const r of [remise, partie]) await publicCancelReservation(r.manageToken!, { ip: null, userAgent: null });
    expect(await open("reservation_annulee_client")).toHaveLength(2);
    await setReservationStatus(A.ctx, remise.id, "confirmee");
    await settleSolvedAlerts();
    expect(await open("reservation_annulee_client")).toEqual(["Réservation annulée par le client : Petit, 2 pers."]);
  });

  it("fiche en ligne corrigée : l'alerte du lundi s'efface à la relecture, pas si Google ou Facebook est muet (C04-474)", async () => {
    const issue = (code: string, weight: number) => ({ code, weight, label: code }) as unknown as PresenceIssue;
    await notify(db, A.org.id, [A.ctx.userId!], {
      kind: "presence_a_corriger",
      title: "1 information à corriger en ligne",
      href: `/referencement/presence?e=${est}`,
    });
    expect(await presenceCorrigee(A.ctx, est, [issue("google.phone", 3)])).toBe(0);
    expect(await presenceCorrigee(A.ctx, est, [issue("facebook.lecture", 0)])).toBe(0);
    await expect(presenceCorrigee(B.ctx, est, [])).rejects.toThrow(PermissionDeniedError);
    expect(await open("presence_a_corriger")).toHaveLength(1);
    await presenceCorrigee(A.ctx, est, [issue("google.menu", 1)]);
    expect(await open("presence_a_corriger")).toEqual([]);
  });
});

it("newsletter : une étiquette au-delà des vingt plus fréquentes peut être choisie (C04-476)", async () => {
  for (let i = 0; i < 3; i++) {
    const { reservation: r } = await createReservation(A.ctx, {
      establishmentId: est,
      day: addDaysIso(todayParis(), 6),
      time: "20:00",
      covers: 2,
      name: `Client ${i}`,
      email: `client${i}@example.com`,
    });
    await db
      .update(schema.customers)
      .set({ consentEmail: true, tags: Array.from({ length: 10 }, (_, k) => `étiquette ${i * 10 + k}`) })
      .where(eq(schema.customers.id, r.customerId!));
  }
  const counts = await segmentCounts(A.ctx, est, todayParis());
  expect(Object.keys(counts).filter((k) => k.startsWith("tag:")).length).toBe(30);
});

it("photo coupée en route : refusée par le serveur aussi (C04-472)", async () => {
  const c = createCanvas(300, 300);
  c.getContext("2d").fillRect(0, 0, 200, 120);
  const bytes = new Uint8Array(await c.encode("jpeg", 90));
  await expect(
    uploadMedia(A.ctx, { bytes: bytes.slice(0, Math.floor(bytes.length * 0.7)), title: "Coupée" }),
  ).rejects.toThrow("Photo arrivée incomplète");
  expect((await uploadMedia(A.ctx, { bytes, title: "Entière" })).created).toBe(true);
});
