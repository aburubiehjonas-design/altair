import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { archiveDuerpRisk, saveDuerpRisk, saveDuerpUnit } from "@/lib/services/compliance/compliance-duerp-saisie";
import { publishDuerp } from "@/lib/services/compliance/compliance-duerp-versions";
import { recordIntervention } from "@/lib/services/compliance/maintenance-interventions";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { addQuote, decideQuote } from "@/lib/services/compliance/maintenance-devis";
import { createExpense, deleteExpense } from "@/lib/services/finance/expenses";
import { createForecastEvent } from "@/lib/services/finance/forecast-calendar";
import { adjustLoyalty, redeemReward, saveProgram } from "@/lib/services/marketing/loyalty";
import { createCampaign } from "@/lib/services/marketing/marketing";
import { addPlatformCost } from "@/lib/services/platform/platform-costs";
import { addTransport } from "@/lib/services/team/employee-file";
import { saveShiftTemplate } from "@/lib/services/team/planning-rapide";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));

// Audit 360° C12-015 : double appui, ou nouvel essai après une coupure alors que le premier envoi était passé. Hors RH
// (double-geste-rh.test.ts), la ligne était enregistrée autant de fois. Données fictives.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, emp: string, equipment: string;
type Table = Parameters<typeof db.$count>[0];

/** Deux envois en même temps, puis un troisième juste après : une seule ligne, aucun refus, la même réponse. */
async function uneLigne<T>(
  table: Table,
  run: () => Promise<T>,
  cle: (r: T) => unknown = (r) => (r as { id: string }).id,
) {
  const avant = await db.$count(table);
  const r = await Promise.all([run(), run()]);
  r.push(await run());
  expect(await db.$count(table)).toBe(avant + 1);
  expect(new Set(r.map(cle)).size).toBe(1);
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Double geste gestion");
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, A.userId));
  const co = await createCompany(A.ctx, { legalName: "Double geste SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Double geste Paris" })).id;
  emp = (await createEmployee(A.ctx, { establishmentId: est, team: "Salle", firstName: "Léa", birthName: "Fictive" }))
    .id;
  const [e] = await db
    .insert(schema.equipment)
    .values({ organizationId: A.org.id, establishmentId: est, name: "Four fictif", kind: "autre", createdBy: A.userId })
    .returning({ id: schema.equipment.id });
  equipment = e!.id;
});
afterAll(async () => {
  await pool.end();
});

describe("un geste répété n'enregistre qu'une ligne (gestion)", () => {
  const loyer = () => ({
    establishmentId: est,
    category: "rent" as const,
    label: "Loyer fictif",
    periodStart: "2026-12-01",
    amountHt: "1200",
    vatRate: "0.20",
    dataStatus: "real_unvalidated" as const,
    recurrence: "monthly" as const,
  });

  it("charge : le loyer n'est compté qu'une fois ; un autre montant ou la même saisie plus tard compte bien", async () => {
    await uneLigne(schema.expenseEntries, () => createExpense(A.ctx, loyer()));
    await createExpense(A.ctx, { ...loyer(), amountHt: "1300" });
    expect(await db.$count(schema.expenseEntries)).toBe(2);
    await db.update(schema.expenseEntries).set({ createdAt: sql`now() - interval '2 minutes'` });
    await createExpense(A.ctx, loyer());
    expect(await db.$count(schema.expenseEntries)).toBe(3);
  });

  it("événement de prévision", () =>
    uneLigne(schema.forecastEvents, () =>
      createForecastEvent(A.ctx, {
        label: "Concert fictif",
        establishmentId: est,
        fromDay: "2026-12-28",
        toDay: "2026-12-28",
        impactPct: "20",
      }),
    ));

  it("panne, intervention et devis : une ligne, une seule alerte", async () => {
    await uneLigne(schema.maintenanceIssues, () =>
      reportIssue(A.ctx, { equipmentId: equipment, title: "Ne chauffe plus", severity: "bloquant" }, null),
    );
    const [panne] = await db.select({ id: schema.maintenanceIssues.id }).from(schema.maintenanceIssues);
    await uneLigne(schema.maintenanceQuotes, () =>
      addQuote(A.ctx, { issueId: panne!.id, repairer: "Réparateur fictif", amountHt: "300" }, null),
    );
    await uneLigne(schema.maintenanceInterventions, () =>
      recordIntervention(A.ctx, {
        equipmentId: equipment,
        performedOn: "2026-12-01",
        kind: "curative",
        description: "Résistance changée",
        costHt: "300",
      }),
    );
  });

  it("indemnité de transport", async () => {
    await uneLigne(schema.employeeTransportAllowances, () =>
      addTransport(A.ctx, emp, { kind: "transports_publics", monthlyAmount: "43,15", startDate: "2026-12-01" }),
    );
  });

  it("DUERP : un risque, une version", async () => {
    const u = await saveDuerpUnit(A.ctx, { establishmentId: est, name: "Cuisine" });
    await uneLigne(schema.duerpRisks, () =>
      saveDuerpRisk(A.ctx, { unitId: u.id, hazard: "brulure", situation: "Friteuse", gravity: "3", probability: "2" }),
    );
    const publier = (note: string) => publishDuerp(A.ctx, est, { note, authorName: "Direction fictive" });
    await uneLigne(schema.duerpVersions, () => publier("Création"));
    expect((await publier("Nouvel équipement")).versionNo).toBe(2);
  });

  it("campagne e-mail : une seule fiche", async () => {
    await uneLigne(schema.marketingCampaigns, () =>
      createCampaign(A.ctx, {
        establishmentId: est,
        title: "Carte d'hiver",
        segment: "accord",
        subject: "Notre carte d'hiver",
        body: "Bonjour {prénom},\n\nNouvelle carte vendredi.",
      }),
    );
  });

  it("fidélité : les visites ajoutées à la main ne le sont qu'une fois", async () => {
    await saveProgram(A.ctx, {
      establishmentId: est,
      visitsPerReward: 10,
      rewardLabel: "Dessert",
      active: true,
      startsOn: "2026-01-01",
    } as never);
    const [c] = await db
      .insert(schema.customers)
      .values({ organizationId: A.org.id, lastName: "Fictif" })
      .returning({ id: schema.customers.id });
    await uneLigne(
      schema.loyaltyEvents,
      () => adjustLoyalty(A.ctx, { establishmentId: est, customerId: c!.id, visits: 2, reason: "Oubli" }, "2026-12-23"),
      (r) => JSON.stringify(r),
    );
    // Une seule récompense gagnée, remise deux fois en même temps : la seconde est refusée, le solde reste à zéro.
    await adjustLoyalty(A.ctx, { establishmentId: est, customerId: c!.id, visits: 8, reason: "Reprise" }, "2026-12-23");
    const remise = () => redeemReward(A.ctx, { establishmentId: est, customerId: c!.id }, "2026-12-23");
    const r = await Promise.allSettled([remise(), remise()]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await db.$count(schema.loyaltyEvents, eq(schema.loyaltyEvents.kind, "recompense"))).toBe(1);
  });

  it("shift prédéfini et coût d'ALTAIR", async () => {
    await uneLigne(schema.shiftTemplates, () =>
      saveShiftTemplate(A.ctx, null, { establishmentId: est, name: "Midi", startTime: "10:00", endTime: "15:00" }),
    );
    await uneLigne(schema.platformCosts, () =>
      addPlatformCost(A.userId, {
        label: "Serveur fictif",
        category: "serveur",
        amount: "12,50",
        period: "mois",
        startedOn: "2026-12-01",
      }),
    );
  });

  // C12-025 : la ligne supprimée reste en base ; la saisie refaite aussitôt recevait « enregistré » sans rien enregistrer.
  it("supprimée puis ressaisie dans la minute : la nouvelle compte bien", async () => {
    const charge = () => createExpense(A.ctx, { ...loyer(), label: "Loyer ressaisi" });
    const c1 = await charge();
    await deleteExpense(A.ctx, { id: c1.id, reason: "Erreur de saisie" });
    const c2 = await charge();
    expect(c2.id).not.toBe(c1.id);
    expect(c2.deletedAt).toBeNull();

    const u = await saveDuerpUnit(A.ctx, { establishmentId: est, name: "Plonge fictive" });
    const risque = () =>
      saveDuerpRisk(A.ctx, { unitId: u.id, hazard: "chute", situation: "Sol mouillé", gravity: "2", probability: "2" });
    const r1 = await risque();
    await archiveDuerpRisk(A.ctx, r1.id);
    expect((await risque()).id).not.toBe(r1.id);

    const panne = await reportIssue(A.ctx, { equipmentId: equipment, title: "Joint fictif", severity: "mineur" }, null);
    const devis = () => addQuote(A.ctx, { issueId: panne.id, repairer: "Réparateur fictif", amountHt: "120" }, null);
    const d1 = await devis();
    await decideQuote(A.ctx, { id: d1.id, decision: "refuse", note: "Trop cher" });
    expect((await devis()).id).not.toBe(d1.id);
  });
});
