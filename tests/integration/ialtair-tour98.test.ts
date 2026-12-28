/** Audit 360°, chantier 06, tour 98 (C06-256 à C06-259) : réparations, matériel et prévention demandés autrement. Données fictives. */
import { afterAll, beforeAll, expect, it } from "vitest";
import type { AccessContext } from "@/lib/auth/permissions";
import { pool } from "@/lib/db/pool";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { recordIntervention } from "@/lib/services/compliance/maintenance-interventions";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { addQuote, decideQuote } from "@/lib/services/compliance/maintenance-devis";
import { addStarterEquipment, listEquipment } from "@/lib/services/haccp/haccp-materiel";
import { repondre } from "@/lib/services/steering/ialtair";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const T = todayParis(),
  jour = T.split("-").reverse().join("/");
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let A: Awaited<ReturnType<typeof makeTenant>>, panneHotte: string, hotte: string;
const bloc = async (q: string, ctx: AccessContext = A.ctx) => (await repondre(ctx, q, vue)).blocs[0]!;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour98");
  const co = await createCompany(A.ctx, { legalName: "Tour SAS" });
  const est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
  await addStarterEquipment(A.ctx, est, [
    { name: "Four mixte", kind: "four", location: "" },
    { name: "Hotte", kind: "hotte", location: "" },
  ]);
  const rows = await listEquipment(A.ctx, [est]);
  hotte = rows.find((x) => x.name === "Hotte")!.id;
  const four = rows.find((x) => x.name === "Four mixte")!.id;
  const panneFour = (
    await reportIssue(A.ctx, { equipmentId: four, title: "Ne chauffe plus", severity: "bloquant" }, null)
  ).id;
  await addQuote(A.ctx, { issueId: panneFour, repairer: "Froid Fictif", amountHt: "300" }, null);
  panneHotte = (await reportIssue(A.ctx, { equipmentId: hotte, title: "Moteur bruyant", severity: "mineur" }, null)).id;
  const { id } = await addQuote(A.ctx, { issueId: panneHotte, repairer: "Air Fictif", amountHt: "500" }, null);
  await decideQuote(A.ctx, { id, decision: "valide" });
});
afterAll(async () => {
  await pool.end();
});

it("un devis se retrouve aussi par le nom de la société, sans jamais être décidé ici", async () => {
  const b = await bloc("Refuse le devis de Froid Fictif");
  expect(b.texte).toMatch(/« Four mixte » attend votre accord : Froid Fictif/);
  expect(b.aSavoir!.join(" ")).toContain("jamais ici");
});

it("la facture attendue disparaît dès que la réparation est chiffrée", async () => {
  for (const q of ["Quelles réparations n'ont pas de facture ?", "J'attends encore une facture de réparateur ?"])
    expect((await bloc(q)).texte).toBe("1 devis accepté attend sa facture.");
  await recordIntervention(A.ctx, {
    equipmentId: hotte,
    issueId: panneHotte,
    performedOn: T,
    kind: "curative",
    provider: "Air Fictif",
    description: "Moteur changé",
    costHt: "480",
    resolveIssue: true,
  });
  expect((await bloc("Quelles réparations n'ont pas de facture ?")).texte).toContain("Aucune facture");
});

it("l'état d'un équipement, qui l'a réparé, qui l'entretient", async () => {
  expect((await bloc("Le four marche ?")).texte).toContain("« Four mixte » est encore noté en panne");
  expect((await bloc("La hotte est réparée ?")).texte).toContain(`« Moteur bruyant » a été réparée le ${jour}`);
  expect((await bloc("Qui a réparé la hotte ?")).texte).toContain("par Air Fictif (Moteur changé)");
  expect((await bloc("Qui nettoie la hotte ?")).texte).toContain("Air Fictif");
  expect((await bloc("Il faut réviser le four quand ?")).titre).toBe("Entretien de l'équipement");
  // Un plat ou une promotion qui « marche » reste une question de ventes.
  for (const q of ["Les burgers marchent ?", "La promo du midi marche ?"]) expect((await bloc(q)).sujet).toBe("ca");
});

it("les coûts et la fréquence des pannes nomment l'équipement", async () => {
  const cher = (await bloc("Quel équipement coûte le plus cher ?")).texte.replace(/[\u00a0\u202f]/g, " ");
  expect(cher).toContain("Le plus cher : « Hotte », 480,00 € HT");
  expect((await bloc("Combien ont coûté les pannes ce mois-ci ?")).titre).toBe("Réparations et entretien");
  expect((await bloc("Quel équipement tombe le plus en panne ?")).titre).toBe("Pannes signalées");
});

it("un métier cherché ouvre l'annuaire, un poste non", async () => {
  expect((await bloc("Il me faut un électricien")).texte).toBe("Aucun électricien n'est noté dans votre annuaire.");
  expect((await bloc("On cherche un serveur")).titre).not.toBe("Coordonnées utiles");
});

it("les papiers à garder et la date du document unique", async () => {
  expect((await bloc("Est-ce que je dois garder les factures de réparation ?")).titre).toBe("Garder les factures");
  expect((await bloc("Combien de temps garder les bons d'intervention ?")).titre).toBe(
    "Garder les rapports de sécurité",
  );
  expect((await bloc("Quand ai-je mis à jour le document unique ?")).titre).toBe("Document unique et prévention");
  expect((await bloc("Quand faut-il mettre à jour le DUERP ?")).sujet).toBe("definition");
});

it("une société qui partage un mot avec un restaurant reste une société (C06-260)", async () => {
  const co = await createCompany(A.ctx, { legalName: "Seconde SAS" });
  await createEstablishment(A.ctx, { companyId: co.id, name: "Volume Air" });
  expect((await bloc("Le devis d'Air Fictif est accepté ?")).texte).toContain("Bistrot Fictif : Hotte");
  expect((await bloc("Quand est venu Air Fictif ?")).texte).toContain("Air Fictif, dernier passage");
  // Le restaurant écrit en entier reste un restaurant.
  expect((await bloc("Quelles interventions au Volume Air cette année ?")).texte).toMatch(/^Aucune intervention/);
});
