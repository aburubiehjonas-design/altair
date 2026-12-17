import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  createDefaultServices,
  createReservation,
  getReminderSettings,
  runReservationReminders,
  saveReminderSettings,
} from "@/lib/services/reservations/reservations";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const TODAY = "2026-12-04",
  DAY = "2026-12-05";
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Rappels");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Rappel SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot" })).id;
  await createDefaultServices(A.ctx, est);
});
afterAll(async () => {
  await pool.end();
});

const outbox = () =>
  db
    .select()
    .from(schema.emailOutbox)
    .where(
      and(
        eq(schema.emailOutbox.organizationId, A.ctx.organizationId),
        eq(schema.emailOutbox.kind, "reservation_reminder"),
      ),
    );

describe("rappel la veille", () => {
  it("réglages : désactivé par défaut, droits, heure contrôlée", async () => {
    expect(await getReminderSettings(A.ctx, est)).toMatchObject({
      reminderEmail: false,
      reminderHour: 10,
      mailReady: false,
    });
    await expect(
      saveReminderSettings(A.ctx, { establishmentId: est, reminderEmail: true, reminderHour: 23 }),
    ).rejects.toThrow(/Heure/);
    await expect(
      saveReminderSettings(as("viewer"), { establishmentId: est, reminderEmail: true, reminderHour: 10 }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(
      saveReminderSettings(B.ctx, { establishmentId: est, reminderEmail: true, reminderHour: 10 }),
    ).rejects.toThrow();
  });

  it("envoi une seule fois, aux réservations confirmées du lendemain avec e-mail, après l'heure choisie", async () => {
    await createReservation(A.ctx, {
      establishmentId: est,
      day: DAY,
      time: "12:30",
      covers: 2,
      name: "Durand",
      email: "durand.test@example.com",
    });
    await createReservation(A.ctx, {
      establishmentId: est,
      day: DAY,
      time: "13:00",
      covers: 2,
      name: "Sans mail",
      phone: "0611223344",
    });
    await createReservation(A.ctx, {
      establishmentId: est,
      day: DAY,
      time: "12:00",
      covers: 4,
      name: "Attente",
      email: "attente.test@example.com",
      status: "en_attente",
    });
    await saveReminderSettings(A.ctx, { establishmentId: est, reminderEmail: true, reminderHour: 10 });
    // Sans boîte d'envoi : rien ne part et rien n'est marqué.
    expect(await runReservationReminders(TODAY, 11)).toEqual({ sent: 0 });
    await db.insert(schema.integrationConnections).values({
      organizationId: A.ctx.organizationId,
      provider: "gmail",
      status: "connected",
      secretEnc: seal("abcdabcdabcdabcd"),
      publicConfig: { address: "resto.test@example.com", senderName: "Le Bistrot", appUrl: "http://localhost:3000" },
    });
    expect(await runReservationReminders(TODAY, 9)).toEqual({ sent: 0 });
    expect(await runReservationReminders(TODAY, 10)).toEqual({ sent: 1 });
    expect(await runReservationReminders(TODAY, 15)).toEqual({ sent: 0 });
    const mails = await outbox();
    expect(mails.map((m) => m.toEmail)).toEqual(["durand.test@example.com"]);
    expect(mails[0]!.subject).toMatch(/Rappel : votre table demain à 12 h 30/);
  });
});
