import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createUser } from "@/lib/services/core/auth";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createLead } from "@/lib/services/marketing/commercial";
import {
  createRule,
  decideApproval,
  listApprovals,
  previewRule,
  runAutomations,
} from "@/lib/services/steering/automations";
import { loadAccessContext } from "@/lib/services/core/access";
import type { Role } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement. Samedi 28 novembre 2026 ; heures de Paris (UTC+1).
const TODAY = "2026-11-28";
const at = (hhmm: string) => new Date(`${TODAY}T${hhmm}:00+01:00`);
const bell = (userId: string, kind = "automatisation") =>
  db
    .select()
    .from(schema.notifications)
    .where(and(eq(schema.notifications.userId, userId), eq(schema.notifications.kind, kind)));

async function tenant(name: string) {
  const T = await makeTenant(name);
  const co = await createCompany(T.ctx, { legalName: `${name} SAS` });
  const est = (await createEstablishment(T.ctx, { companyId: co.id, name: `${name} bistrot` })).id;
  await createLead(T.ctx, {
    establishmentId: est,
    title: "Séminaire à relancer",
    contactName: "Client Test",
    nextActionOn: "2026-11-27",
    nextAction: "Rappeler",
  });
  await createLead(T.ctx, {
    establishmentId: est,
    title: "Mariage Durand",
    contactName: "Client Test",
    nextActionOn: "2026-11-28",
    nextAction: "Envoyer le menu",
  });
  const member = async (who: string, role: Role) => {
    const userId = await createUser({
      email: `${who}-${name.toLowerCase()}@test.local`,
      displayName: who,
      password: "MotDePasseTest-123",
    });
    await db.insert(schema.memberships).values({ userId, organizationId: T.ctx.organizationId, role });
    return userId;
  };
  return { ...T, est, member };
}

beforeAll(async () => {
  await resetTestDatabase();
});
afterAll(async () => {
  await pool.end();
});

describe("AUTO-ADV-001 : conditions (jours, plage horaire, mot-clé)", () => {
  it("validation des conditions saisies", async () => {
    const T = await tenant("Valid");
    await expect(
      createRule(T.ctx, {
        name: "Règle X",
        trigger: "relance",
        recipientIds: [T.ctx.userId],
        conditions: { hourFrom: "11:00" },
      }),
    ).rejects.toThrow(/heure de début et de fin/);
    await expect(
      createRule(T.ctx, {
        name: "Règle X",
        trigger: "relance",
        recipientIds: [T.ctx.userId],
        conditions: { weekdays: ["8"] },
      }),
    ).rejects.toThrow(/Jour/);
    await expect(
      createRule(T.ctx, { name: "Règle X", trigger: "relance", recipientIds: [T.ctx.userId], delayMinutes: 99999 }),
    ).rejects.toThrow(/Délai/);
    const r = await createRule(T.ctx, {
      name: "Règle X",
      trigger: "relance",
      recipientIds: [T.ctx.userId],
      conditions: { weekdays: ["1", "2", "3", "4", "5", "6", "7"], hourFrom: "", hourTo: "", keyword: " " },
    });
    expect(r.conditions).toEqual({}); // tous les jours = aucune condition
  });

  it("jour non coché ou hors plage : rien ; dans la plage, seulement les situations qui contiennent le mot", async () => {
    const T = await tenant("Cond");
    const monday = await createRule(T.ctx, {
      name: "Lundi seulement",
      trigger: "relance",
      recipientIds: [T.ctx.userId],
      conditions: { weekdays: ["1"] },
    });
    const noon = await createRule(T.ctx, {
      name: "Midi, mariages",
      trigger: "relance",
      recipientIds: [T.ctx.userId],
      conditions: { hourFrom: "11:00", hourTo: "14:00", keyword: "MARIAGE" },
    });
    expect((await runAutomations(T.ctx.organizationId, TODAY, 10, db, at("10:00"))).notified).toBe(0);
    expect((await runAutomations(T.ctx.organizationId, TODAY, 12, db, at("12:00"))).notified).toBe(1);
    const runs = await db
      .select()
      .from(schema.automationRuns)
      .where(eq(schema.automationRuns.organizationId, T.ctx.organizationId));
    expect(runs.map((r) => [r.ruleId, r.title])).toEqual([[noon.id, "Relance : Mariage Durand"]]);
    expect(runs.some((r) => r.ruleId === monday.id)).toBe(false);
    // L'aperçu applique aussi le mot-clé.
    expect((await previewRule(T.ctx, noon.id, TODAY, db, at("12:00")))[0]!.items.map((i) => i.title)).toEqual([
      "Relance : Mariage Durand",
    ]);
  });
});

describe("AUTO-ADV-002 : délai", () => {
  it("signalée seulement après 30 minutes de présence ; disparue avant, oubliée", async () => {
    const T = await tenant("Delai");
    await createRule(T.ctx, {
      name: "Relances persistantes",
      trigger: "relance",
      recipientIds: [T.ctx.userId],
      delayMinutes: "30",
    });
    expect((await runAutomations(T.ctx.organizationId, TODAY, 10, db, at("10:00"))).notified).toBe(0);
    expect(
      await db
        .select()
        .from(schema.automationPending)
        .where(eq(schema.automationPending.organizationId, T.ctx.organizationId)),
    ).toHaveLength(2);
    expect((await runAutomations(T.ctx.organizationId, TODAY, 10, db, at("10:15"))).notified).toBe(0);
    // Le mariage est réglé entre-temps : il sort de la file d'attente.
    await db
      .update(schema.leads)
      .set({ nextActionOn: "2026-12-15" })
      .where(and(eq(schema.leads.organizationId, T.ctx.organizationId), eq(schema.leads.title, "Mariage Durand")));
    expect((await runAutomations(T.ctx.organizationId, TODAY, 10, db, at("10:30"))).notified).toBe(1);
    expect((await bell(T.ctx.userId)).map((n) => n.title)).toEqual(["Relance : Séminaire à relancer"]);
    expect(
      await db
        .select()
        .from(schema.automationPending)
        .where(eq(schema.automationPending.organizationId, T.ctx.organizationId)),
    ).toHaveLength(1);
  });
});

describe("AUTO-ADV-003 : validation avant de prévenir", () => {
  it("la personne qui valide reçoit d'abord ; refus motivé ; validation : chaque destinataire selon ses droits", async () => {
    const T = await tenant("Valide");
    const manager = await T.member("gerant", "manager");
    const staff = await T.member("serveur", "staff");
    await expect(
      createRule(T.ctx, {
        name: "Règle X",
        recipientIds: [T.ctx.userId],
        trigger: "stock",
        approverId: T.ctx.userId,
        action: "draft_purchase_order",
      } as never),
    ).rejects.toThrow(/réservée aux règles qui préviennent/);
    const rule = await createRule(T.ctx, {
      name: "Relances validées",
      trigger: "relance",
      recipientIds: [T.ctx.userId, staff],
      approverId: manager,
    });
    expect((await runAutomations(T.ctx.organizationId, TODAY, 10, db, at("10:00"))).notified).toBe(2);
    expect(await bell(T.ctx.userId)).toHaveLength(0); // personne n'est prévenu avant validation
    expect((await bell(manager, "automatisation_a_valider")).map((n) => n.title)).toEqual([
      "Relances validées : 2 situation(s) à valider",
    ]);
    expect((await runAutomations(T.ctx.organizationId, TODAY, 11, db, at("11:00"))).notified).toBe(0); // une fois par jour

    const mctx = (await loadAccessContext(manager, T.ctx.organizationId))!;
    const { pending } = await listApprovals(mctx);
    expect(pending).toHaveLength(2);
    expect((await listApprovals(T.ctx)).pending).toHaveLength(0);
    const [first, second] = pending;
    await expect(decideApproval(T.ctx, first!.a.id, "approve", null, TODAY)).rejects.toThrow(/introuvable/);
    await expect(decideApproval(mctx, first!.a.id, "reject", "", TODAY)).rejects.toThrow(/pourquoi/);
    expect(await decideApproval(mctx, first!.a.id, "reject", "Déjà rappelé", TODAY)).toEqual({ delivered: 0 });
    expect(await decideApproval(mctx, second!.a.id, "approve", null, TODAY, db, at("11:05"))).toEqual({ delivered: 1 }); // le serveur n'a pas accès aux devis
    expect((await bell(T.ctx.userId)).map((n) => n.title)).toEqual([second!.a.title]);
    expect(await bell(staff)).toHaveLength(0);
    await expect(decideApproval(mctx, second!.a.id, "approve", null, TODAY)).rejects.toThrow(/déjà été traitée/);
    const audit = await db
      .select({ action: schema.auditLog.action })
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.organizationId, T.ctx.organizationId),
          eq(schema.auditLog.entityType, "automation_approval"),
        ),
      );
    expect(audit.map((a) => a.action).sort()).toEqual(["automation.approve", "automation.reject"]);
    const after = await listApprovals(mctx);
    expect(after.done.map((d) => d.a.status).sort()).toEqual(["approved", "rejected"]);
    expect(rule.approverId).toBe(manager);
  });
});
