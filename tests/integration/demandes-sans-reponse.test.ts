/** Audit 360°, chantier 16, C16-113 : une demande sans réponse est rappelée une fois. Données fictives uniquement. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, desc, eq, isNull } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { decideAbsenceRequest } from "@/lib/services/team/employee-demandes";
import { decideAdvance } from "@/lib/services/team/payroll-deductions";
import { runRequestReminders } from "@/lib/services/team/request-reminders";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, emp: string;
const now = new Date(),
  today = todayParis(now);
const N = schema.notifications;
const bell = (unread = true) =>
  db
    .select()
    .from(N)
    .where(and(eq(N.organizationId, A.ctx.organizationId), unread ? isNull(N.readAt) : undefined))
    .orderBy(desc(N.createdAt));
const ask = async (hoursAgo: number, startIn: number) =>
  (
    await db
      .insert(schema.absenceRequests)
      .values({
        organizationId: A.ctx.organizationId,
        employeeId: emp,
        kind: "conge_paye",
        startDate: addDays(today, startIn),
        endDate: addDays(today, startIn + 1),
        createdBy: A.ctx.userId,
        createdAt: new Date(now.getTime() - hoursAgo * 3_600_000),
      })
      .returning({ id: schema.absenceRequests.id })
  )[0]!.id;
const run = () => runRequestReminders(now);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("SansReponse");
  const co = await createCompany(A.ctx, { legalName: "Sans réponse SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Attente" })).id;
  emp = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Paul",
      birthName: "Fictif",
      contract: { kind: "cdi", startDate: "2026-01-05", position: "Serveur", weeklyHours: "35", hourlyRateGross: "13" },
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("demandes sans réponse", () => {
  it("accès arrêté ou société suspendue : le rappel attend la reprise et la demande reste non lue (C16-161)", async () => {
    const O = schema.organizations;
    const set = (v: Partial<typeof O.$inferInsert>) => db.update(O).set(v).where(eq(O.id, A.ctx.organizationId));
    const id = await ask(80, 20);
    await db.insert(N).values({
      organizationId: A.ctx.organizationId,
      userId: A.ctx.userId,
      kind: "absence_demande",
      title: "Demande d'absence : Paul Fictif",
      href: "/equipe/demandes",
    });
    for (const v of [{ serviceStoppedAt: now }, { serviceStoppedAt: null, suspendedAt: now }]) {
      await set(v);
      expect(await run()).toBe(0);
      expect(await bell()).toHaveLength(1);
    }
    await set({ suspendedAt: null });
    expect(await run()).toBe(1);
    await decideAbsenceRequest(A.ctx, id, false);
    await db.delete(N).where(eq(N.organizationId, A.ctx.organizationId));
  });

  it("absence proche demandée le matin : rappel le lendemain, pas le soir même (C16-188)", async () => {
    const id = await ask(0, 1);
    const at = (h: string) => new Date(`${today}T${h}:00Z`);
    await db
      .update(schema.absenceRequests)
      .set({ createdAt: at("06:00") })
      .where(eq(schema.absenceRequests.id, id));
    expect(await runRequestReminders(at("18:30"), { hour: 20 })).toBe(0);
    expect(await runRequestReminders(new Date(at("08:00").getTime() + 86_400_000), { hour: 9 })).toBe(1);
    await decideAbsenceRequest(A.ctx, id, false);
    await db.delete(N).where(eq(N.organizationId, A.ctx.organizationId));
  });

  it("absence : un rappel après trois jours, une seule fois, réglé par la réponse", async () => {
    const id = await ask(73, 20);
    await ask(48, 40);
    expect(await runRequestReminders(now, { hour: 5 })).toBe(0);
    expect(await run()).toBe(1);
    expect(await run()).toBe(0);
    const [n, ...others] = await bell();
    expect(others).toHaveLength(0);
    expect(n).toMatchObject({
      kind: "absence_demande",
      title: "Demande d'absence : Paul Fictif",
      href: "/equipe/demandes",
    });
    expect(n!.body).toMatch(/^Sans réponse depuis le \d\d\/\d\d · Congé/);
    await decideAbsenceRequest(A.ctx, id, false);
    expect(await bell()).toHaveLength(0);
  });

  it("absence toute proche : dès le lendemain ; passée, trop ancienne ou déjà traitée : rien", async () => {
    // À midi, quelle que soit l'heure de l'essai : « hier » se lit au calendrier.
    const noon = new Date(`${today}T11:00:00Z`);
    const before = (hours: number) => (now.getTime() - noon.getTime()) / 3_600_000 + hours;
    const atNoon = () => runRequestReminders(noon);
    await ask(before(4), 1);
    await ask(before(100), -5);
    await ask(before(24 * 20), 30);
    expect(await atNoon()).toBe(0);
    await ask(before(16), 2);
    const both = await Promise.all([atNoon(), atNoon()]);
    expect(both[0] + both[1]).toBe(1);
    expect((await bell())[0]!.body).toMatch(/^Sans réponse depuis le \d\d\/\d\d · /);
  });

  it("acompte : le rappel remplace la demande non lue", async () => {
    const [r] = await db
      .insert(schema.payrollDeductions)
      .values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        employeeId: emp,
        kind: "acompte",
        monthFrom: today.slice(0, 7),
        monthTo: today.slice(0, 7),
        amount: "150.00",
        requestedByEmployee: true,
        createdAt: new Date(now.getTime() - 80 * 3_600_000),
      })
      .returning({ id: schema.payrollDeductions.id });
    expect(await run()).toBe(1);
    const mine = (await bell()).filter((n) => n.kind === "acompte_demande");
    expect(mine).toHaveLength(1);
    expect(mine[0]!.body).toMatch(/^Sans réponse depuis le \d\d\/\d\d · 150/);
    await decideAdvance(A.ctx, r!.id, false);
    expect((await bell()).filter((n) => n.kind === "acompte_demande")).toHaveLength(0);
  });

  it("sujet coupé par tous : rien n'est noté ni écrit, le rappel part quand il est rallumé (C16-200)", async () => {
    const P = schema.notificationPreferences,
      D = schema.notificationDeliveries;
    const id = await ask(80, 20);
    await db.insert(P).values(
      (["in_app", "email", "push"] as const).map((channel) => ({
        organizationId: A.ctx.organizationId,
        userId: A.ctx.userId,
        category: "absences",
        channel,
        enabled: false,
      })),
    );
    const rows = async () => (await db.select({ id: D.id }).from(D)).length;
    const before = await rows();
    expect(await run()).toBe(0);
    expect(await rows()).toBe(before);
    await db.delete(P).where(eq(P.userId, A.ctx.userId));
    expect(await run()).toBe(1);
    expect(await run()).toBe(0);
    await decideAbsenceRequest(A.ctx, id, false);
  });
});
