/** Audit 360°, chantier 16, tours 75 et 76 : limite d'envoi de la boîte ALTAIR atteinte, le restaurant le sait. Données fictives, aucun envoi réseau. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { PLATFORM_FALLBACK_PER_HOUR, teamMailConfig, teamMailState } from "@/lib/services/core/mail";
import { retryFailedMails } from "@/lib/services/core/mail-envoi";
import { noticeAccountChange, noticeIbanChange } from "@/lib/services/account/security-alerts";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { emailCreditRequest, remindCreditRequest } from "@/lib/services/finance/credit-auto";
import { createCreditRequest } from "@/lib/services/finance/credit-requests";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { decideAbsenceRequest } from "@/lib/services/team/employee-demandes";
import { createShift, updateShift } from "@/lib/services/team/planning";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { missedNames, runPlanningNotices } from "@/lib/services/team/planning-notices";
import { createEmployee } from "@/lib/services/team/team";
import { addDays, mondayOf } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { connectPlatformMailbox, makeTenant, resetTestDatabase } from "./helpers";

const O = schema.emailOutbox,
  N = schema.notifications;
const MON = addDays(mondayOf(todayParis()), 7);
let R: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sup: string;

/** Remplit l'heure de la boîte de secours en laissant `left` places. */
async function fill(left: number) {
  await db.delete(O).where(eq(O.organizationId, R.org.id));
  await db.insert(O).values(
    Array.from({ length: PLATFORM_FALLBACK_PER_HOUR - left }, (_, i) => ({
      organizationId: R.org.id,
      kind: "planning",
      toEmail: `plein${i}@test.local`,
      subject: "Déjà parti",
      text: "t",
      status: "envoye" as const,
      sentAt: new Date(),
      via: "plateforme",
    })),
  );
}
const slot = (employeeId: string, endTime: string) => ({
  establishmentId: est,
  employeeId,
  team: "Salle",
  date: MON,
  startTime: "11:00",
  endTime,
  breakMinutes: 0,
});
const alerts = () =>
  db
    .select()
    .from(N)
    .where(and(eq(N.organizationId, R.org.id), eq(N.kind, "planning_non_prevenu")));

beforeAll(async () => {
  await resetTestDatabase();
  const P = await makeTenant("Exploitant");
  await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, P.org.id));
  await connectPlatformMailbox(P.org.id);
  R = await makeTenant("Limite");
  await db
    .update(schema.organizations)
    .set({ createdAt: new Date(Date.now() - 30 * 86_400_000) })
    .where(eq(schema.organizations.id, R.org.id));
  const co = await createCompany(R.ctx, { legalName: "Limite SAS" });
  est = (await createEstablishment(R.ctx, { companyId: co.id, name: "Bistrot Limite" })).id;
  sup = (await createSupplier(R.ctx, { name: "Primeur Fictif", email: "primeur@test.local" })).id;
});
afterAll(async () => {
  await pool.end();
});

it("planning : ceux dont l'e-mail n'est pas parti sont nommés, à la publication puis après un changement (C16-195)", async () => {
  const shifts: { id: string; employeeId: string }[] = [];
  for (const [firstName, email] of [
    ["Ana", "ana@test.local"],
    ["Bob", "bob@test.local"],
    ["Cléo", ""],
  ] as const) {
    const e = await createEmployee(R.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName,
      birthName: "Fictif",
      lastName: "Fictif",
      email,
      contract: {
        kind: "cdi",
        startDate: "2026-01-01",
        position: "Serveur",
        weeklyHours: "35",
        hourlyRateGross: "12.50",
      },
    });
    shifts.push({ id: (await createShift(R.ctx, slot(e.id, "15:00"))).id, employeeId: e.id });
  }
  await fill(1);
  const r = await setWeekPublished(R.ctx, est, MON, true);
  expect(r).toMatchObject({ emailed: 1, limit: true });
  expect(r.missed).toHaveLength(1);
  expect(r.missed[0]).toMatch(/^(Ana|Bob) Fictif$/);

  // Horaires changés sans republier : le responsable apprend que personne n'a été prévenu. Sans e-mail sur la fiche : rien de neuf.
  for (const s of shifts) await updateShift(R.ctx, s.id, slot(s.employeeId, "16:00"));
  await runPlanningNotices(new Date(Date.now() + 11 * 60_000));
  const [a, ...rest] = await alerts();
  expect(rest).toEqual([]);
  expect(a).toMatchObject({
    userId: R.userId,
    title: "Planning modifié : 2 salariés pas prévenus",
    href: `/planning?e=${est}&semaine=${MON}`,
  });
  expect(a!.body).toContain("Ana Fictif");
  expect(a!.body).toContain("Bob Fictif");
  expect(a!.body).not.toContain("Cléo");
  await settleSolvedAlerts();
  expect((await alerts())[0]!.readAt).toBeNull();
  // Semaine passée : plus rien à faire.
  await db
    .update(N)
    .set({ href: `/planning?e=${est}&semaine=2026-01-05` })
    .where(eq(N.id, a!.id));
  await settleSolvedAlerts();
  expect((await alerts())[0]!.readAt).not.toBeNull();

  // De la place à nouveau : tout le monde est prévenu, aucune alerte de plus.
  await fill(10);
  for (const s of shifts) await updateShift(R.ctx, s.id, slot(s.employeeId, "17:00"));
  await runPlanningNotices(new Date(Date.now() + 11 * 60_000));
  expect(await alerts()).toHaveLength(1);
  expect(await setWeekPublished(R.ctx, est, MON, false)).toMatchObject({ emailed: 2, missed: [], limit: false });
  expect(missedNames(["A", "B", "C", "D", "E"])).toBe("A, B, C et 2 autres");
});

it("avoir : limite atteinte dite comme telle, à l'envoi et à la relance, puis envoyé (C16-194)", async () => {
  const { id } = await createCreditRequest(R.ctx, {
    establishmentId: est,
    supplierId: sup,
    requestDate: todayParis(),
    lines: [{ label: "Tomates", unit: "kg", reason: "abime", quantity: "2", unitPriceHt: "3,20" }],
  });
  await fill(0);
  expect(await emailCreditRequest(R.ctx, id, "Limite")).toEqual({ emailed: false, reason: "limite_envoi" });
  await fill(1);
  expect(await emailCreditRequest(R.ctx, id, "Limite")).toMatchObject({ emailed: true });
  expect(await remindCreditRequest(R.ctx, id, "Limite")).toEqual({ emailed: false, reason: "limite_envoi" });
});

it("renvoi d'un e-mail en échec : possible malgré la limite, et le résultat est bien le sien (C16-196)", async () => {
  await fill(0);
  const row = (toEmail: string, status: "echec" | "en_attente") =>
    db
      .insert(O)
      .values({
        organizationId: R.org.id,
        kind: "planning",
        toEmail,
        subject: "Planning",
        text: "t",
        status,
        attempts: status === "echec" ? 5 : 0,
        via: "plateforme",
      })
      .returning();
  const [bad] = await row("lea@refus-temporaire.invalid", "echec");
  await row("tom@test.local", "en_attente");
  expect(await teamMailConfig(R.org.id)).toBeNull();
  // Celui de Tom part dans la même passe : il ne doit pas faire dire que celui de Léa est envoyé.
  expect(await retryFailedMails(R.ctx, bad!.id)).toEqual({ requeued: 1, sent: 0, failed: 1 });
});

/** E-mails de sécurité mis en file depuis le dernier remplissage. */
const waiting = async () =>
  (
    await db
      .select()
      .from(O)
      .where(and(eq(O.organizationId, R.org.id), eq(O.status, "en_attente")))
  ).map((m) => m.toEmail);

it("mot de passe ou IBAN changé : l'e-mail part même à la limite, dans une réserve qui a une fin (C16-197)", async () => {
  const lea = { organizationId: R.org.id, userId: null, email: "lea.iban@test.local", firstName: "Léa" };
  const meta = { ip: null, userAgent: null };
  await fill(0);
  expect(await teamMailState(R.org.id)).toBe("limite");
  await db.transaction((tx) => noticeIbanChange(tx, lea, "changé"));
  expect(await waiting()).toEqual(["lea.iban@test.local"]);
  expect(await db.transaction((tx) => noticeAccountChange(tx, R.userId, { kind: "mot_de_passe" }, meta))).toBe(
    R.org.id,
  );
  expect(await waiting()).toHaveLength(2);

  // Une alerte ordinaire ne touche pas à la réserve, et l'historique dit la vraie raison.
  await db.transaction((tx) =>
    dispatchNotification(tx, R.org.id, [R.userId], {
      category: "absences",
      kind: "absence_reponse",
      title: "Demande d'absence acceptée",
      body: "Congé",
      href: "/mon-planning/absences",
      email: () => ({ subject: "Réponse", text: "t" }),
    }),
  );
  expect(await waiting()).toHaveLength(2);
  const D = schema.notificationDeliveries;
  const [d] = await db
    .select()
    .from(D)
    .where(and(eq(D.organizationId, R.org.id), eq(D.channel, "email"), eq(D.title, "Demande d'absence acceptée")));
  expect(d).toMatchObject({ status: "indisponible", error: expect.stringContaining("Limite d'envoi") });

  // Réserve épuisée : la boîte d'ALTAIR n'est jamais ouverte sans fin.
  await fill(-PLATFORM_FALLBACK_PER_HOUR / 4);
  await db.transaction((tx) => noticeIbanChange(tx, lea, "changé"));
  expect(await waiting()).toEqual([]);
  await fill(1);
  expect(await teamMailState(R.org.id)).toBe("plateforme");
});

it("réponse à une absence que le salarié ne recevra pas : la personne qui décide le sait (C16-198)", async () => {
  const people = await db
    .select({ id: schema.employees.id, firstName: schema.employees.firstName })
    .from(schema.employees)
    .where(eq(schema.employees.organizationId, R.org.id));
  const ask = async (firstName: string, day: string) => {
    const [r] = await db
      .insert(schema.absenceRequests)
      .values({
        organizationId: R.org.id,
        employeeId: people.find((p) => p.firstName === firstName)!.id,
        kind: "conge_paye",
        startDate: addDays(MON, 60),
        endDate: day,
        createdBy: R.userId,
      })
      .returning();
    return r!.id;
  };
  const day = addDays(MON, 60);
  await fill(0);
  expect((await decideAbsenceRequest(R.ctx, await ask("Ana", day), false)).notTold).toBe("limite");
  expect((await decideAbsenceRequest(R.ctx, await ask("Cléo", day), false)).notTold).toBe("sans_email");
  await fill(5);
  expect((await decideAbsenceRequest(R.ctx, await ask("Bob", day), false)).notTold).toBeNull();
  expect(await waiting()).toEqual(["bob@test.local"]);
});
