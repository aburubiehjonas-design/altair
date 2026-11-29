import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createUser } from "@/lib/services/auth";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { createLead } from "@/lib/services/commercial";
import { AutomationError, automationsOverview, createRule, deleteRule, previewRule, runAutomations, setPaused, setRuleEnabled } from "@/lib/services/automations";
import { PermissionDeniedError, type Role } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, staffId: string, managerId: string;
const TODAY = "2026-11-28";
async function member(name: string, role: Role) {
  const userId = await createUser({ email: `${name}@test.local`, displayName: name, password: "MotDePasseTest-123" });
  await db.insert(schema.memberships).values({ userId, organizationId: A.ctx.organizationId, role });
  return userId;
}
const bell = (userId: string) => db.select().from(schema.notifications).where(and(eq(schema.notifications.userId, userId), eq(schema.notifications.kind, "automatisation")));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Auto");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Auto SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot" })).id;
  staffId = await member("serveur-auto", "staff");
  managerId = await member("gerant-auto", "manager");
  await createLead(A.ctx, { establishmentId: est, title: "Séminaire à relancer", contactName: "Client Test", nextActionOn: "2026-11-27", nextAction: "Rappeler" });
});
afterAll(async () => { await pool.end(); });

describe("automatisations", () => {
  it("règle : droits, destinataires membres seulement", async () => {
    await expect(createRule({ ...A.ctx, role: "manager" }, { name: "Relances", trigger: "relance", recipientIds: [A.ctx.userId] })).rejects.toThrow(PermissionDeniedError);
    await expect(createRule(A.ctx, { name: "Relances", trigger: "relance", recipientIds: [B.ctx.userId] })).rejects.toThrow(AutomationError);
    await expect(createRule(A.ctx, { name: "Relances", trigger: "relance", recipientIds: [] })).rejects.toThrow(/au moins une personne/);
    await expect(createRule(A.ctx, { name: "X", trigger: "meteo", recipientIds: [A.ctx.userId] })).rejects.toThrow(/Situation/);
  });

  it("passe : prévient une fois par jour, selon les droits de chacun ; heures et arrêt d'urgence", async () => {
    const rule = await createRule(A.ctx, { name: "Relances du jour", trigger: "relance", recipientIds: [A.ctx.userId, managerId, staffId], byEmail: true });
    const preview = await previewRule(A.ctx, rule.id, TODAY);
    expect(preview.find((p) => p.name === "gerant-auto")!.items).toHaveLength(1);
    expect(await runAutomations(A.ctx.organizationId, TODAY, 23)).toMatchObject({ outsideHours: true, notified: 0 });
    const first = await runAutomations(A.ctx.organizationId, TODAY, 10);
    expect(first).toMatchObject({ notified: 2, emailed: 0 }); // propriétaire et gérant ; le serveur n'a pas accès aux devis ; pas de boîte d'envoi
    expect(await bell(managerId)).toHaveLength(1);
    expect(await bell(staffId)).toHaveLength(0);
    expect((await runAutomations(A.ctx.organizationId, TODAY, 11)).notified).toBe(0);
    expect((await runAutomations(A.ctx.organizationId, "2026-11-29", 9)).notified).toBe(2);

    await expect(setPaused(A.ctx, true, "")).rejects.toThrow(/pourquoi/);
    await setPaused(A.ctx, true, "Trop de messages");
    expect(await runAutomations(A.ctx.organizationId, "2026-11-30", 9)).toMatchObject({ paused: true, notified: 0 });
    await setPaused(A.ctx, false, null);
    await setRuleEnabled(A.ctx, rule.id, false);
    expect((await runAutomations(A.ctx.organizationId, "2026-11-30", 9)).notified).toBe(0);

    const o = await automationsOverview(A.ctx);
    expect(o.runs.length).toBe(4);
    expect(o.state.paused).toBe(false);
    await expect(automationsOverview(B.ctx)).resolves.toMatchObject({ rules: [] });
    await deleteRule(A.ctx, rule.id);
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.organizationId, A.ctx.organizationId));
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(["automation.create", "automation.emergency_stop", "automation.resume", "automation.disable", "automation.delete"]));
  });
});
