/** Audit 360°, chantier 06, tours 245 et 247 : facture à zéro, réparateur écrit de deux façons. Données fictives. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { equipmentSheet } from "@/lib/services/compliance/maintenance";
import { maintenanceCostReport } from "@/lib/services/compliance/maintenance-couts";
import { attachInvoice } from "@/lib/services/compliance/maintenance-factures";
import { recordIntervention } from "@/lib/services/compliance/maintenance-interventions";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { repondre } from "@/lib/services/steering/ialtair";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const T = todayParis();
let A: Awaited<ReturnType<typeof makeTenant>>, est: string;
const machine = (name: string) =>
  saveEquipment(A.ctx, null, { establishmentId: est, name, kind: "four", tempTracked: false });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour244");
  const co = await createCompany(A.ctx, { legalName: "Tour SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
});
afterAll(async () => {
  await pool.end();
});

it("C06-445 : une ancienne facture à 0 € TTC, gardée sans HT, compte pour zéro et ne demande rien", async () => {
  const four = await machine("Four garanti");
  const issue = await reportIssue(A.ctx, { equipmentId: four.id, title: "Porte", severity: "genant" }, null);
  await attachInvoice(A.ctx, { issueId: issue.id, amountTtc: "0", repairer: "Chaud Fictif" }, null);
  // Enregistrée avant la correction C06-377 : le HT manquait.
  const I = schema.maintenanceInvoices;
  await db.update(I).set({ amountHt: null }).where(eq(I.issueId, issue.id));
  const r = await maintenanceCostReport(A.ctx, est, Number(T.slice(0, 4)));
  expect(r.report.total).toMatchObject({ totalHt: "0.00", count: 1, ttcOnlyCount: 0 });
  expect(r.totalFigure.warnings).toEqual([]);
  expect(await equipmentSheet(A.ctx, four.id)).toMatchObject({ interventions12: 1, priced12: 1 });
});

it("C06-447 : IA.LTAIR réunit un réparateur écrit de deux façons, comme la page des coûts", async () => {
  const [a, b] = [await machine("Four A"), await machine("Four B")];
  for (const [id, provider, costHt] of [
    [a.id, "Froid Express", "100"],
    [b.id, "FROID EXPRESS", "150"],
    [a.id, "Gaz Fictif", "180"],
  ] as const)
    await recordIntervention(A.ctx, {
      equipmentId: id,
      performedOn: T,
      kind: "curative",
      provider,
      description: "Réparation",
      costHt,
    });
  const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
  const bloc = (await repondre(A.ctx, "Quel réparateur coûte le plus cher ?", vue)).blocs[0]!;
  expect(bloc.texte.replace(/[\u00a0\u202f]/g, " ")).toMatch(/Le plus cher : « froid express », 250,00 € HT/i);
});
