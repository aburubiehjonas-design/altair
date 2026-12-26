/** Audit 360°, chantier 16, C16-112 : les échéances RH préviennent les responsables. Données fictives uniquement. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, asc, eq, isNull } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { runRhDeadlineReminders } from "@/lib/services/team/rh-deadlines";
import { accesArrete, makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const at = (day: string) => new Date(`${day}T09:00:00Z`);
const run = (day: string) => runRhDeadlineReminders(at(day), { force: true });
const N = schema.notifications;
const bell = (unread = false) =>
  db
    .select()
    .from(N)
    .where(
      and(eq(N.organizationId, A.ctx.organizationId), eq(N.kind, "echeance_rh"), unread ? isNull(N.readAt) : undefined),
    )
    .orderBy(asc(N.createdAt));
const hire = async (firstName: string, contract: Record<string, string>, more: Record<string, unknown> = {}) =>
  (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName,
      birthName: "Fictif",
      contract: { kind: "cdi", position: "Serveur", weeklyHours: "35", hourlyRateGross: "13", ...contract },
      ...more,
    } as Parameters<typeof createEmployee>[1])
  ).id;
const setEmp = (id: string, v: Partial<typeof schema.employees.$inferInsert>) =>
  db.update(schema.employees).set(v).where(eq(schema.employees.id, id));
const setContract = (id: string, v: Partial<typeof schema.employeeContracts.$inferInsert>) =>
  db.update(schema.employeeContracts).set(v).where(eq(schema.employeeContracts.employeeId, id));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("EcheancesRh");
  const co = await createCompany(A.ctx, { legalName: "Échéances SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Échéances" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("échéances RH", () => {
  let paul: string, lina: string;
  it("DPAE : rien trop tôt, un rappel dans les 8 jours, jamais répété, réglé une fois faite", async () => {
    paul = await hire("Paul", { startDate: "2027-02-20" });
    await setEmp(paul, { medicalVisitNextDue: "2030-01-01" });
    expect((await run("2027-02-01")).reminders).toBe(0);
    expect(await runRhDeadlineReminders(at("2027-02-13"), { hour: 6 })).toEqual({ establishments: 0, reminders: 0 });
    // Accès arrêté : rien n'est contrôlé, et le jour n'est pas compté comme déjà fait à la réouverture (C16-169).
    await accesArrete(A.org.id, true);
    expect(await runRhDeadlineReminders(at("2027-02-13"))).toEqual({ establishments: 0, reminders: 0 });
    await accesArrete(A.org.id, false);
    expect(await runRhDeadlineReminders(at("2027-02-13"))).toEqual({ establishments: 1, reminders: 1 });
    expect((await run("2027-02-14")).reminders).toBe(0);
    const [n] = await bell(true);
    expect(n).toMatchObject({ title: "DPAE à faire : Paul Fictif, embauche le 20/02", href: `/rh?e=${est}` });
    await setContract(paul, { dpaeStatus: "enregistree", dpaeDeclaredOn: "2027-02-14" });
    expect((await run("2027-02-15")).reminders).toBe(0);
    expect(await bell(true)).toHaveLength(0);
  });

  it("essai : deux étapes ; le nouveau rappel remplace l'ancien et redit ce qui attend, sans nommer un titre de séjour", async () => {
    await setContract(paul, { trialEndDate: "2027-04-19" });
    expect((await run("2027-04-06")).reminders).toBe(1);
    lina = await hire("Lina", { startDate: "2026-01-05" });
    await setContract(lina, { dpaeStatus: "enregistree", dpaeDeclaredOn: "2027-02-14" });
    await setEmp(lina, { workPermitExpiry: "2027-04-30", medicalVisitNextDue: "2030-01-01" });
    expect((await run("2027-04-07")).reminders).toBe(1);
    const unread = await bell(true);
    expect(unread).toHaveLength(1);
    expect(unread[0]).toMatchObject({
      title: "Un titre de séjour expire le 30/04",
      body: "Toujours à faire : Période d'essai : Paul Fictif, fin le 19/04",
    });
    expect((await run("2027-04-13")).reminders).toBe(1);
    expect((await run("2027-05-01")).reminders).toBe(1);
    expect((await bell(true))[0]!.title).toBe("Un titre de séjour est expiré");
    expect((await run("2027-05-02")).reminders).toBe(0);
  });

  it("deux passages en même temps : un seul envoi", async () => {
    await setEmp(lina, { workPermitExpiry: "2027-06-20" });
    const r = await Promise.all([run("2027-05-03"), run("2027-05-03")]);
    expect(r[0].reminders + r[1].reminders).toBe(1);
  });

  it("jamais sa propre échéance, rien si le sujet est coupé ou la société suspendue", async () => {
    const before = (await bell()).length;
    await setEmp(lina, { userId: A.ctx.userId, workPermitExpiry: "2027-07-01" });
    expect((await run("2027-05-04")).reminders).toBe(0);
    await setEmp(lina, { userId: null });
    const org = eq(schema.organizations.id, A.ctx.organizationId);
    await db.update(schema.organizations).set({ suspendedAt: new Date() }).where(org);
    expect((await run("2027-05-04")).reminders).toBe(0);
    await db.update(schema.organizations).set({ suspendedAt: null }).where(org);
    const off = (channel: string, enabled: boolean) =>
      db
        .insert(schema.notificationPreferences)
        .values({
          organizationId: A.ctx.organizationId,
          userId: A.ctx.userId,
          category: "echeances_rh",
          channel,
          enabled,
        })
        .onConflictDoUpdate({
          target: [
            schema.notificationPreferences.organizationId,
            schema.notificationPreferences.userId,
            schema.notificationPreferences.category,
            schema.notificationPreferences.channel,
          ],
          set: { enabled },
        });
    await off("in_app", false);
    await off("push", false);
    expect((await run("2027-05-04")).reminders).toBe(0);
    expect((await bell()).length).toBe(before);
    await off("in_app", true);
    expect((await run("2027-05-05")).reminders).toBe(1);
  });
});
