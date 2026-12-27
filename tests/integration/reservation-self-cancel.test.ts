import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createDefaultServices } from "@/lib/services/reservations/reservations-services";
import {
  createReservation,
  getReservation,
  searchReservations,
  setReservationStatus,
  updateReservation,
} from "@/lib/services/reservations/reservations";
import { dayAgenda, weekAgenda } from "@/lib/services/reservations/reservations-agenda";
import { getReminderSettings, saveSelfCancelSettings } from "@/lib/services/reservations/reservations-salle";
import {
  SELF_CANCEL_REASON,
  SelfServiceError,
  publicCancelReservation,
  publicReservationView,
} from "@/lib/services/reservations/reservation-self-service";
import { dropPastMails } from "@/lib/services/core/mail-perimes";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { mondayOf } from "@/lib/reservations/rules";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const DAY = "2026-12-05";
const BEFORE = new Date("2026-12-04T10:00:00Z");
const meta = { ip: "203.0.113.7", userAgent: "test" };
const prevUrl = process.env.APP_URL;

beforeAll(async () => {
  process.env.APP_URL = "https://altair.test";
  await resetTestDatabase();
  A = await makeTenant("Annulation");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Annul SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot" })).id;
  await createDefaultServices(A.ctx, est);
  await db.insert(schema.integrationConnections).values({
    organizationId: A.ctx.organizationId,
    provider: "gmail",
    status: "connected",
    secretEnc: seal("abcdabcdabcdabcd"),
    publicConfig: { address: "resto.test@example.com", senderName: "Le Bistrot", appUrl: "http://localhost:3000" },
  });
});
afterAll(async () => {
  process.env.APP_URL = prevUrl;
  await pool.end();
});

const mails = (kind: string) =>
  db
    .select()
    .from(schema.emailOutbox)
    .where(and(eq(schema.emailOutbox.organizationId, A.ctx.organizationId), eq(schema.emailOutbox.kind, kind)));

describe("annulation par le client depuis le lien de l'e-mail", () => {
  it("jeton personnel unique ; lien d'annulation dans l'e-mail de confirmation", async () => {
    const { reservation: r } = await createReservation(A.ctx, {
      establishmentId: est,
      day: DAY,
      time: "20:00",
      covers: 2,
      name: "Durand",
      email: "durand.test@example.com",
      sendEmail: true,
    });
    expect(r.manageToken).toMatch(/^[0-9a-f]{64}$/);
    const [m] = await mails("reservation_confirmation");
    expect(m!.text).toContain(`https://altair.test/ma-reservation/${r.manageToken}`);
    // C13-027 : aucune lecture de l'équipe ne rend ce jeton, qui permet d'annuler sans compte.
    const viewer = { ...A.ctx, role: "viewer" as const };
    const reads = await Promise.all([
      dayAgenda(viewer, est, DAY),
      weekAgenda(viewer, est, mondayOf(DAY)),
      getReservation(viewer, r.id),
      searchReservations(viewer, est, "Durand", DAY),
    ]);
    for (const read of reads) {
      expect(JSON.stringify(read)).toContain("Durand");
      expect(JSON.stringify(read)).not.toContain(r.manageToken);
    }
  });

  it("page client : réservation visible, annulation possible ; jeton inconnu → introuvable", async () => {
    const [r] = await db.select().from(schema.reservations).where(eq(schema.reservations.name, "Durand"));
    // Un mois après la venue, le lien ne dit plus qui est venu ni ce qui a été demandé (C13-230).
    const plusTard = (jour: string) => publicReservationView(r!.manageToken, new Date(`${jour}T12:00:00Z`));
    expect((await plusTard("2027-01-03"))!.name).toBe("Durand");
    expect(await plusTard("2027-01-06")).toMatchObject({ restaurant: "Bistrot", name: null, request: null });
    const v = await publicReservationView(r!.manageToken, BEFORE);
    expect(v).toMatchObject({
      restaurant: "Bistrot",
      name: "Durand",
      covers: 2,
      status: "confirmee",
      state: { canCancel: true },
    });
    expect(v).not.toHaveProperty("internalNote");
    // Même numéro que la page de réservation (fiche publique), sinon celui de l'établissement, sinon aucun.
    const phone = async () => (await publicReservationView(r!.manageToken, BEFORE))!.phone;
    expect(await phone()).toBeNull();
    await db
      .update(schema.establishments)
      .set({ contactPhone: "+33140000001" })
      .where(eq(schema.establishments.id, est));
    expect(await phone()).toBe("+33140000001");
    await db
      .insert(schema.seoProfiles)
      .values({ organizationId: A.ctx.organizationId, establishmentId: est, phone: "+33140000000" });
    expect(await phone()).toBe("+33140000000");
    expect(await publicReservationView("0".repeat(64), BEFORE)).toBeNull();
    expect(await publicReservationView("pas-un-jeton", BEFORE)).toBeNull();
    // Moins de 2 h avant 20 h (19 h UTC en décembre) : trop tard.
    expect((await publicReservationView(r!.manageToken, new Date("2026-12-05T17:30:00Z")))!.state).toMatchObject({
      canCancel: false,
      reason: "trop_tard",
    });
  });

  it("annulation : statut, motif, audit sans auteur, équipe prévenue, e-mail au client, une seule fois", async () => {
    const [r] = await db.select().from(schema.reservations).where(eq(schema.reservations.name, "Durand"));
    await expect(publicCancelReservation(r!.manageToken, meta, new Date("2026-12-05T18:00:00Z"))).rejects.toThrow(
      SelfServiceError,
    );
    await publicCancelReservation(r!.manageToken, meta, BEFORE);
    const [after] = await db.select().from(schema.reservations).where(eq(schema.reservations.id, r!.id));
    expect(after).toMatchObject({ status: "annulee", cancelReason: SELF_CANCEL_REASON });
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, r!.id), eq(schema.auditLog.action, "reservation.status")));
    expect(audit).toHaveLength(1);
    expect(audit[0]!.userId).toBeNull();
    const n = await db
      .select()
      .from(schema.notifications)
      .where(
        and(
          eq(schema.notifications.organizationId, A.ctx.organizationId),
          eq(schema.notifications.kind, "reservation_annulee_client"),
        ),
      );
    expect(n.length).toBeGreaterThan(0);
    expect(await mails("reservation_annulation")).toHaveLength(1);
    await expect(publicCancelReservation(r!.manageToken, meta, BEFORE)).rejects.toThrow(/déjà annulée/);
  });

  it("demande modifiée puis refusée par le restaurant : l'e-mail dit vrai et garde le lien du client", async () => {
    const who = { establishmentId: est, day: DAY, covers: 2, name: "Petit", email: "petit.test@example.com" };
    const { reservation: r } = await createReservation(A.ctx, { ...who, time: "12:30", status: "en_attente" });
    const edited = { ...who, time: "13:00", status: "en_attente" as const, sendEmail: true };
    await updateReservation(A.ctx, r.id, edited, undefined, BEFORE);
    const [changed] = await mails("reservation_modification");
    expect(changed!.subject).toMatch(/^Demande de réservation modifiée/);
    expect(changed!.text).toContain("pas encore confirmée");
    expect(changed!.text).toContain(`https://altair.test/ma-reservation/${r.manageToken}`);
    const refusal = { reason: "Complet", notify: true, bookingLink: "https://altair.test/reserver/page-test" };
    await setReservationStatus(A.ctx, r.id, "annulee", refusal, BEFORE);
    const refused = (await mails("reservation_annulation")).find((m) => m.toEmail === who.email);
    expect(refused!.subject).toMatch(/^Demande de réservation non acceptée/);
    expect(refused!.text).toContain("https://altair.test/reserver/page-test");
  });

  it("modifiée sans e-mail alors que la confirmation attend encore : le client reçoit la bonne heure (C16-291)", async () => {
    const who = { establishmentId: est, day: DAY, covers: 2, name: "Attente", email: "faute.test@example.com" };
    const sent = async (token: string) =>
      (await db.select().from(schema.emailOutbox).where(eq(schema.emailOutbox.organizationId, A.ctx.organizationId)))
        .filter((m) => m.text.includes(token))
        .map((m) => [m.kind, m.toEmail, /13\s?h\s?15/.test(m.text), m.status]);
    const { reservation: r } = await createReservation(A.ctx, { ...who, time: "12:15", sendEmail: true });
    // Heure et adresse corrigées, case « prévenir le client » non cochée.
    const right = { ...who, email: "juste.test@example.com", time: "13:15" };
    expect((await updateReservation(A.ctx, r.id, right, undefined, BEFORE)).emailed).toBe(true);
    await dropPastMails(A.ctx.organizationId, db, new Date());
    expect((await sent(r.manageToken!)).sort()).toEqual([
      ["reservation_confirmation", "faute.test@example.com", false, "echec"],
      ["reservation_modification", "juste.test@example.com", true, "en_attente"],
    ]);
    // Note interne seule : rien de plus.
    const noted = { ...right, internalNote: "Près de la fenêtre" };
    expect((await updateReservation(A.ctx, r.id, noted, undefined, BEFORE)).emailed).toBe(false);
    // Tout est déjà parti : la case non cochée est respectée.
    await db.update(schema.emailOutbox).set({ status: "envoye" }).where(eq(schema.emailOutbox.status, "en_attente"));
    expect((await updateReservation(A.ctx, r.id, { ...noted, time: "13:00" }, undefined, BEFORE)).emailed).toBe(false);
    expect(await sent(r.manageToken!)).toHaveLength(2);
  });

  it("réglage : désactivable par la direction, délai contrôlé, isolement", async () => {
    await expect(
      saveSelfCancelSettings(
        { ...A.ctx, role: "viewer" },
        { establishmentId: est, selfCancelEnabled: false, selfCancelMinutes: 120 },
      ),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(
      saveSelfCancelSettings(B.ctx, { establishmentId: est, selfCancelEnabled: false, selfCancelMinutes: 120 }),
    ).rejects.toThrow();
    await expect(
      saveSelfCancelSettings(A.ctx, { establishmentId: est, selfCancelEnabled: true, selfCancelMinutes: 45 }),
    ).rejects.toThrow(/Délai/);
    await saveSelfCancelSettings(A.ctx, { establishmentId: est, selfCancelEnabled: false, selfCancelMinutes: 1440 });
    expect(await getReminderSettings(A.ctx, est)).toMatchObject({
      selfCancelEnabled: false,
      selfCancelMinutes: 1440,
      linkReady: true,
    });
    const { reservation: r } = await createReservation(A.ctx, {
      establishmentId: est,
      day: DAY,
      time: "12:30",
      covers: 3,
      name: "Martin",
      email: "martin.test@example.com",
    });
    expect((await publicReservationView(r.manageToken, BEFORE))!.state).toMatchObject({
      canCancel: false,
      reason: "desactivee",
    });
    await expect(publicCancelReservation(r.manageToken, meta, BEFORE)).rejects.toThrow(SelfServiceError);
  });
});
