import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createUser } from "@/lib/services/auth";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { createEmployee } from "@/lib/services/team";
import { createShift } from "@/lib/services/planning";
import { saveChecklistTemplate, submitChecklist } from "@/lib/services/haccp-routines";
import { CHECKLIST_ESCALATION_KIND, CHECKLIST_LATE_KIND, remindLateChecklists, runChecklistReminders } from "@/lib/services/service-reminders";
import { parisHHMM } from "@/lib/team/clock";
import type { AccessContext } from "@/lib/auth/permissions";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, closedEst: string, lea: AccessContext, chef: AccessContext;
let openId: string, barId: string;
const today = todayParis();

/** Instant « aujourd'hui à HH:MM, heure de Paris » (heure d'hiver ou d'été). */
function parisAt(hhmm: string) {
  for (const off of ["+01:00", "+02:00"]) {
    const d = new Date(`${today}T${hhmm}:00${off}`);
    if (parisHHMM(d) === hhmm) return d;
  }
  throw new Error("heure introuvable");
}

const notes = (userId: string) => db.select().from(schema.notifications).where(and(eq(schema.notifications.organizationId, A.ctx.organizationId), eq(schema.notifications.userId, userId)));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Rappels");
  const co = await createCompany(A.ctx, { legalName: "Rappels SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  closedEst = (await createEstablishment(A.ctx, { companyId: co.id, name: "Fermé aujourd'hui" })).id;
  const userId = await createUser({ email: "lea@rappels.test", displayName: "Lea", password: "MotDePasseTest-123" });
  await db.insert(schema.memberships).values({ userId, organizationId: A.ctx.organizationId, role: "cuisine" });
  const emp = await createEmployee(A.ctx, { establishmentId: est, team: "Cuisine", firstName: "Lea", birthName: "Test", contract: { kind: "cdi", startDate: "2026-01-01", position: "Cuisine", weeklyHours: "35", hourlyRateGross: "13" } });
  await db.update(schema.employees).set({ userId }).where(eq(schema.employees.id, emp.id));
  await createShift(A.ctx, { establishmentId: est, employeeId: emp.id, date: today, startTime: "07:30", endTime: "15:00" });
  lea = { userId, organizationId: A.ctx.organizationId, role: "cuisine", establishmentIds: null };
  const chefId = await createUser({ email: "chef@rappels.test", displayName: "Chef", password: "MotDePasseTest-123" });
  await db.insert(schema.memberships).values({ userId: chefId, organizationId: A.ctx.organizationId, role: "chef" });
  chef = { userId: chefId, organizationId: A.ctx.organizationId, role: "chef", establishmentIds: null };
  openId = (await saveChecklistTemplate(A.ctx, null, { establishmentId: est, name: "Ouverture cuisine", items: ["Frigos relevés"], moment: "ouverture", team: "Cuisine", dueBy: "10:00" })).id;
  barId = (await saveChecklistTemplate(A.ctx, null, { establishmentId: est, name: "Mise en place bar", items: ["Glaçons"], team: "Bar", dueBy: "11:00" })).id;
  await saveChecklistTemplate(A.ctx, null, { establishmentId: closedEst, name: "Ouverture", items: ["Frigos"], dueBy: "08:00" });
});
afterAll(async () => { await pool.end(); });

describe("rappels automatiques des check-lists en retard", () => {
  it("rien avant l'heure limite", async () => {
    expect(await remindLateChecklists(A.ctx.organizationId, est, parisAt("09:30"))).toEqual({ reminded: 0, escalated: 0 });
  });
  it("à l'heure limite : rappel à la personne désignée par le planning, une seule fois", async () => {
    expect(await remindLateChecklists(A.ctx.organizationId, est, parisAt("10:05"))).toEqual({ reminded: 1, escalated: 0 });
    expect(await remindLateChecklists(A.ctx.organizationId, est, parisAt("10:20"))).toEqual({ reminded: 0, escalated: 0 });
    const n = await notes(lea.userId);
    expect(n.map((x) => [x.kind, x.title, x.href])).toEqual([[CHECKLIST_LATE_KIND, "Check-list à faire : Ouverture cuisine", `/haccp/checklists/${openId}`]]);
    expect(n[0]!.body).toContain("10:00");
  });
  it("30 minutes plus tard : relance aux responsables (haccp.manage), pas à la cuisine", async () => {
    const r = await remindLateChecklists(A.ctx.organizationId, est, parisAt("10:31"));
    expect(r.escalated).toBe(2); // propriétaire et chef
    const owner = await notes(A.ctx.userId);
    expect(owner.map((x) => [x.kind, x.title])).toEqual([[CHECKLIST_ESCALATION_KIND, "Check-list en retard : Ouverture cuisine"]]);
    expect(owner[0]!.body).toContain("Lea T.");
    expect((await notes(chef.userId)).length).toBe(1);
    expect((await notes(lea.userId)).length).toBe(1);
  });
  it("personne de l'équipe au planning : les responsables sont prévenus dès l'heure limite", async () => {
    const r = await remindLateChecklists(A.ctx.organizationId, est, parisAt("11:01"));
    expect(r).toEqual({ reminded: 0, escalated: 2 });
    const bar = (await notes(A.ctx.userId)).find((x) => x.href === `/haccp/checklists/${barId}`)!;
    expect(bar.body).toContain("Bar : personne au planning");
  });
  it("une check-list faite n'est plus rappelée ; un établissement sans planning ce jour-là non plus", async () => {
    await submitChecklist(A.ctx, { templateId: barId, answers: [{ answer: "oui" }] });
    await db.delete(schema.notifications).where(eq(schema.notifications.organizationId, A.ctx.organizationId));
    // Ouverture cuisine toujours en retard : rappel et relance reviennent (nouvelle notification après suppression), bar faite : rien.
    const r = await remindLateChecklists(A.ctx.organizationId, est, parisAt("12:00"));
    expect(r).toEqual({ reminded: 1, escalated: 2 });
    expect((await notes(A.ctx.userId)).every((x) => x.href === `/haccp/checklists/${openId}`)).toBe(true);
    expect(await remindLateChecklists(A.ctx.organizationId, closedEst, parisAt("12:00"))).toEqual({ reminded: 0, escalated: 0 });
  });
  it("le planificateur parcourt les établissements sans doublon", async () => {
    expect(await runChecklistReminders(parisAt("12:15"))).toEqual({ reminded: 0, escalated: 0 });
  });
});
