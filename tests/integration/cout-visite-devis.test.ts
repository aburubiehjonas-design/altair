/** Audit 360°, chantier 06, tour 96 (C06-253) : une réparation chiffrée avec sa visite n'attend plus de facture. Données fictives. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { maintenanceTodos } from "@/lib/services/administratif/administratif-entretien";
import { cancelIntervention, recordIntervention } from "@/lib/services/compliance/maintenance-interventions";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { maintenanceCostReport } from "@/lib/services/compliance/maintenance-couts";
import { addQuote, decideQuote } from "@/lib/services/compliance/maintenance-devis";
import { issueRepairs } from "@/lib/services/compliance/maintenance-repairs";
import { addStarterEquipment, listEquipment } from "@/lib/services/haccp/haccp-materiel";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const T = todayParis();
let A: Awaited<ReturnType<typeof makeTenant>>, est: string, four: string;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("CoutVisite");
  const co = await createCompany(A.ctx, { legalName: "Cout SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
  await addStarterEquipment(A.ctx, est, [{ name: "Four", kind: "four", location: "" }]);
  four = (await listEquipment(A.ctx, [est]))[0]!.id;
});
afterAll(async () => {
  await pool.end();
});

it("devis engagé tant que rien n'est réparé, puis remplacé par le coût de la visite", async () => {
  const year = Number(T.slice(0, 4));
  const engage = async () => (await maintenanceCostReport(A.ctx, est, year)).committed.length;
  const { id } = await reportIssue(A.ctx, { equipmentId: four, title: "Ne chauffe plus", severity: "bloquant" }, null);
  // Le diagnostic payé n'est pas la réparation : le devis reste à venir.
  const visite = (o: object) =>
    recordIntervention(A.ctx, {
      equipmentId: four,
      issueId: id,
      performedOn: T,
      kind: "curative",
      description: "Diagnostic",
      costHt: "80",
      ...o,
    });
  await visite({});
  const { id: devis } = await addQuote(A.ctx, { issueId: id, repairer: "Froid Fictif", amountHt: "300" }, null);
  await decideQuote(A.ctx, { id: devis, decision: "valide" });
  expect(await engage()).toBe(1);

  const reparee = await visite({ description: "Résistance changée", costHt: "290", resolveIssue: true });
  expect(await engage()).toBe(0);
  expect(await issueRepairs(A.ctx, id)).toMatchObject({ closed: true, waitingInvoice: false, pricedVisit: true });
  // Deux semaines après, l'accueil ne réclame pas de facture.
  const plusTot = new Date(Date.now() - 20 * 86_400_000);
  await db.update(schema.maintenanceIssues).set({ resolvedAt: plusTot }).where(eq(schema.maintenanceIssues.id, id));
  const factures = async () =>
    (await maintenanceTodos(A.ctx, { id: est, name: "Bistrot Fictif" }, { multi: false, today: T })).filter((t) =>
      t.key.startsWith("entretien-factures"),
    ).length;
  expect(await factures()).toBe(0);

  // Visite sans montant : le coût reste inconnu, la facture est toujours attendue.
  await cancelIntervention(A.ctx, reparee.id, "Montant faux");
  await visite({ description: "Résistance changée", costHt: "", resolveIssue: true });
  await db.update(schema.maintenanceIssues).set({ resolvedAt: plusTot }).where(eq(schema.maintenanceIssues.id, id));
  // Le diagnostic payé le même jour, avant l'accord, ne la remplace pas.
  expect(await engage()).toBe(1);
  expect(await factures()).toBe(1);
  expect(await issueRepairs(A.ctx, id)).toMatchObject({ waitingInvoice: true, closed: false });
});
