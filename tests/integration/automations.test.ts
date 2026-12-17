import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createUser } from "@/lib/services/core/auth";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createLead } from "@/lib/services/marketing/commercial";
import {
  AutomationError,
  automationsOverview,
  createRule,
  deleteRule,
  previewRule,
  runAutomations,
  setPaused,
  setRuleEnabled,
} from "@/lib/services/steering/automations";
import { PermissionDeniedError, type Role } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { loadAccessContext } from "@/lib/services/core/access";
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
const bell = (userId: string) =>
  db
    .select()
    .from(schema.notifications)
    .where(and(eq(schema.notifications.userId, userId), eq(schema.notifications.kind, "automatisation")));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Auto");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Auto SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot" })).id;
  staffId = await member("serveur-auto", "staff");
  managerId = await member("gerant-auto", "manager");
  await createLead(A.ctx, {
    establishmentId: est,
    title: "Séminaire à relancer",
    contactName: "Client Test",
    nextActionOn: "2026-11-27",
    nextAction: "Rappeler",
  });
});
afterAll(async () => {
  await pool.end();
});

describe("automatisations", () => {
  it("règle : droits, destinataires membres seulement", async () => {
    await expect(
      createRule({ ...A.ctx, role: "manager" }, { name: "Relances", trigger: "relance", recipientIds: [A.ctx.userId] }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(
      createRule(A.ctx, { name: "Relances", trigger: "relance", recipientIds: [B.ctx.userId] }),
    ).rejects.toThrow(AutomationError);
    await expect(createRule(A.ctx, { name: "Relances", trigger: "relance", recipientIds: [] })).rejects.toThrow(
      /au moins une personne/,
    );
    await expect(createRule(A.ctx, { name: "X", trigger: "meteo", recipientIds: [A.ctx.userId] })).rejects.toThrow(
      /Situation/,
    );
  });

  it("passe : prévient une fois par jour, selon les droits de chacun ; heures et arrêt d'urgence", async () => {
    const rule = await createRule(A.ctx, {
      name: "Relances du jour",
      trigger: "relance",
      recipientIds: [A.ctx.userId, managerId, staffId],
      byEmail: true,
    });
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
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.organizationId, A.ctx.organizationId));
    expect(audit.map((a) => a.action)).toEqual(
      expect.arrayContaining([
        "automation.create",
        "automation.emergency_stop",
        "automation.resume",
        "automation.disable",
        "automation.delete",
      ]),
    );
  });

  it("événements : annulation du jour, groupe, devis accepté ; une seule fois, selon les droits", async () => {
    const NOW = new Date("2026-12-01T10:00:00Z"),
      DAY = "2026-12-01";
    const res = (
      name: string,
      covers: number,
      day: string,
      extra: Partial<typeof schema.reservations.$inferInsert> = {},
    ) => ({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      day,
      time: "20:00",
      startsAt: new Date(`${day}T19:00:00Z`),
      endsAt: new Date(`${day}T21:00:00Z`),
      covers,
      name,
      createdBy: A.ctx.userId,
      createdAt: new Date("2026-12-01T08:00:00Z"),
      ...extra,
    });
    await db.insert(schema.reservations).values([
      res("Annulé ce soir", 2, DAY, {
        status: "annulee",
        cancelledAt: new Date("2026-12-01T09:00:00Z"),
        cancelReason: "Malade",
      }),
      res("Annulé dans 5 jours", 2, "2026-12-06", {
        status: "annulee",
        cancelledAt: new Date("2026-12-01T09:00:00Z"),
      }),
      res("Annulé il y a longtemps", 2, DAY, { status: "annulee", cancelledAt: new Date("2026-11-25T09:00:00Z") }),
      res("Anniversaire Martin", 10, "2026-12-12", { request: "Gâteau" }),
      res("Couple", 2, "2026-12-12"),
      res("Groupe ancien", 12, "2026-12-12", { createdAt: new Date("2026-11-20T08:00:00Z") }),
    ]);
    await db.insert(schema.quotes).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      number: "DEV-2026-0099",
      title: "Mariage",
      clientName: "Famille Test",
      status: "accepte",
      issuedOn: "2026-11-20",
      validUntil: "2026-12-20",
      totalHt: "100.00",
      totalVat: "10.00",
      totalTtc: "110.00",
      acceptedAt: new Date("2026-12-01T07:00:00Z"),
      acceptedVia: "lien",
      createdBy: A.ctx.userId,
    });
    const r1 = await createRule(A.ctx, { name: "Annulations", trigger: "resa_annulee", recipientIds: [managerId] });
    const r2 = await createRule(A.ctx, { name: "Groupes", trigger: "groupe", recipientIds: [managerId] });
    const r3 = await createRule(A.ctx, {
      name: "Devis signés",
      trigger: "devis_accepte",
      recipientIds: [managerId, staffId],
    });
    const before = (await bell(managerId)).length;
    expect((await runAutomations(A.ctx.organizationId, DAY, 11, db, NOW)).notified).toBe(3);
    const titles = (await bell(managerId))
      .slice(before)
      .map((n) => n.title)
      .sort();
    expect(titles).toEqual([
      "Devis accepté : DEV-2026-0099 (Famille Test)",
      "Réservation annulée : Annulé ce soir (2 couv.)",
      "Réservation de groupe : Anniversaire Martin (10 couv.)",
    ]);
    // Le serveur n'a pas accès aux devis : rien pour lui.
    expect((await bell(staffId)).filter((n) => n.title.startsWith("Devis"))).toHaveLength(0);
    // Le lendemain, toujours dans la fenêtre de 24 h : pas de nouveau signalement.
    expect(
      (await runAutomations(A.ctx.organizationId, "2026-12-02", 8, db, new Date("2026-12-02T07:00:00Z"))).notified,
    ).toBe(0);
    for (const r of [r1, r2, r3]) await deleteRule(A.ctx, r.id);
  });

  it("direction limitée à un établissement : ni aperçu ni historique des autres établissements", async () => {
    const co = await createCompany(A.ctx, { legalName: "Auto Bis SAS" });
    const est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie" })).id;
    await createLead(A.ctx, {
      establishmentId: est2,
      title: "Mariage confidentiel",
      contactName: "Client Secret",
      nextActionOn: "2026-11-27",
    });
    const directorId = await member("direction-auto", "director");
    const [m] = await db
      .update(schema.memberships)
      .set({ allEstablishments: false })
      .where(
        and(eq(schema.memberships.userId, directorId), eq(schema.memberships.organizationId, A.ctx.organizationId)),
      )
      .returning();
    await db.insert(schema.membershipEstablishments).values({ membershipId: m!.id, establishmentId: est });
    const dir = (await loadAccessContext(directorId, A.ctx.organizationId))!;

    // Règle de toute l'organisation, qui prévient le propriétaire (accès à tout) : l'aperçu de la direction s'arrête à ses établissements.
    const wide = await createRule(dir, {
      name: "Relances partout",
      trigger: "relance",
      recipientIds: [A.ctx.userId, directorId],
    });
    const preview = await previewRule(dir, wide.id, "2026-12-05");
    const titles = preview.flatMap((p) => p.items.map((i) => i.title));
    expect(titles).toContain("Relance : Séminaire à relancer");
    expect(titles.some((t) => t.includes("Mariage confidentiel"))).toBe(false);
    // Le propriétaire, lui, voit les deux.
    const ownerView = (await previewRule(A.ctx, wide.id, "2026-12-05"))
      .find((p) => p.name === "Auto")!
      .items.map((i) => i.title);
    expect(ownerView).toEqual(
      expect.arrayContaining(["Relance : Séminaire à relancer", "Relance : Mariage confidentiel"]),
    );

    // Historique : rien de la règle de l'autre établissement, rien des déclenchements des autres pour les règles générales.
    const other = await createRule(A.ctx, {
      name: "Relances Brasserie",
      trigger: "relance",
      establishmentId: est2,
      recipientIds: [A.ctx.userId],
    });
    await runAutomations(A.ctx.organizationId, "2026-12-05", 10);
    const all = await automationsOverview(A.ctx);
    expect(all.runs.some((r) => r.run.title.includes("Mariage confidentiel"))).toBe(true);
    const mine = await automationsOverview(dir);
    expect(mine.rules.map((r) => r.id)).not.toContain(other.id);
    expect(mine.runs.length).toBeGreaterThan(0);
    expect(mine.runs.every((r) => r.run.userId === directorId)).toBe(true);
    expect(mine.runs.some((r) => r.run.title.includes("Mariage confidentiel"))).toBe(false);
    expect(mine.last7Days).toBe(mine.runs.length);
    for (const r of [wide, other]) await deleteRule(A.ctx, r.id);
  });
});
