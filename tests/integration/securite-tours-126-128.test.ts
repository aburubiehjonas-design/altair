/** Audit 360°, chantier 06, tours 126 à 128 : document unique, montants d'un PDF, questions à IA.LTAIR. Données fictives. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  archiveDuerpRisk,
  restoreDuerpRisk,
  saveDuerpRisk,
  saveDuerpUnit,
} from "@/lib/services/compliance/compliance-duerp-saisie";
import { copyDuerp } from "@/lib/services/compliance/compliance-duerp-modele";
import { recordIntervention } from "@/lib/services/compliance/maintenance-interventions";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { addQuote } from "@/lib/services/compliance/maintenance-devis";
import { attachInvoice } from "@/lib/services/compliance/maintenance-factures";
import { addStarterEquipment, listEquipment } from "@/lib/services/haccp/haccp-materiel";
import { repondre } from "@/lib/services/steering/ialtair";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false, guides: async () => HELP_GUIDES };
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, four: string, hotte: string;
const bloc = async (q: string) => (await repondre(A.ctx, q, vue)).blocs[0]!;
const plat = (x: string) => x.replace(/[\u00a0\u202f]/g, " ");
async function pdf(lines: string[]) {
  const doc = await PDFDocument.create();
  const page = doc.addPage();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  lines.forEach((t, i) => page.drawText(t, { x: 50, y: 780 - i * 18, size: 11, font }));
  return { bytes: await doc.save(), name: "piece.pdf" };
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tours126");
  const co = await createCompany(A.ctx, { legalName: "Tours SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
  await addStarterEquipment(A.ctx, est, [
    { name: "Four mixte", kind: "four", location: "" },
    { name: "Hotte", kind: "hotte", location: "" },
  ]);
  const rows = await listEquipment(A.ctx, [est]);
  four = rows.find((x) => x.name === "Four mixte")!.id;
  hotte = rows.find((x) => x.name === "Hotte")!.id;
});
afterAll(async () => {
  await pool.end();
});

it("C06-307 : sans dépense notée, le classement des réparateurs le dit", async () => {
  const b = await bloc("Quel réparateur coûte le plus cher ?");
  expect(b.titre).toBe("Réparations et entretien");
  expect(b.certitude).toBe("absente");
});

it("C06-302 : un TTC tapé qui contredit le PDF ne garde pas le HT mal lu", async () => {
  const lignes = ["Froid Fictif SARL", "Total HT 500,00 EUR", "TVA 20 % 100,00 EUR", "Total TTC 600,00 EUR"];
  const issue = async (title: string) =>
    (await reportIssue(A.ctx, { equipmentId: four, title, severity: "genant" }, null)).id;
  const un = await issue("Joint usé");
  const lu = await addQuote(A.ctx, { issueId: un, repairer: "Froid Fictif" }, await pdf(lignes));
  expect([lu.amountHt, lu.amountTtc]).toEqual(["500.00", "600.00"]);
  const deux = await issue("Porte tordue");
  const faux = await addQuote(A.ctx, { issueId: deux, repairer: "Froid Fictif", amountTtc: "1200" }, await pdf(lignes));
  expect(faux.amountHt).toBeNull();
  // Le même TTC que le PDF : la lecture est bonne, le HT est repris.
  const trois = await issue("Vitre fêlée");
  const bon = await addQuote(A.ctx, { issueId: trois, repairer: "Froid Fictif", amountTtc: "600" }, await pdf(lignes));
  expect(bon.amountHt).toBe("500.00");
  const facture = await attachInvoice(A.ctx, { issueId: deux, amountTtc: "1200" }, await pdf(lignes));
  expect(facture.amountHt).toBeNull();
});

it("C06-305 : un risque déjà réécrit ne se remet pas en double ; la copie refusée dit pourquoi", async () => {
  const u = await saveDuerpUnit(A.ctx, { establishmentId: est, name: "Cuisine" });
  const risque = { unitId: u!.id, hazard: "chute", situation: "Sol mouillé" };
  const ancien = await saveDuerpRisk(A.ctx, risque);
  await archiveDuerpRisk(A.ctx, ancien.id);
  const neuf = await saveDuerpRisk(A.ctx, { ...risque, existingMeasures: "Raclette" });
  await expect(restoreDuerpRisk(A.ctx, ancien.id)).rejects.toThrow(/déjà dans ce lieu/);
  await archiveDuerpRisk(A.ctx, neuf.id);
  await restoreDuerpRisk(A.ctx, ancien.id);
  const [r] = await db.select().from(schema.duerpRisks).where(eq(schema.duerpRisks.id, ancien.id));
  expect(r!.archivedAt).toBeNull();

  const co = await createCompany(A.ctx, { legalName: "Autre SAS" });
  const autre = (await createEstablishment(A.ctx, { companyId: co.id, name: "Annexe Fictive" })).id;
  await saveDuerpUnit(A.ctx, { establishmentId: autre, name: "Bar" });
  await expect(copyDuerp(A.ctx, est, autre)).rejects.toThrow(/la copie ne se fait que dans un document vide/);
});

it("C06-306 à C06-310 : IA.LTAIR répond sur les réparations et les risques", async () => {
  await recordIntervention(A.ctx, {
    equipmentId: hotte,
    performedOn: todayParis(),
    kind: "preventive",
    provider: "Air Fictif",
    description: "Dégraissage",
    costHt: "180",
  });
  await recordIntervention(A.ctx, {
    equipmentId: four,
    performedOn: todayParis(),
    kind: "curative",
    provider: "Froid Fictif",
    description: "Résistance",
    costHt: "240",
  });
  for (const q of ["Où déposer la facture du réparateur ?", "Comment ajouter la facture d'une réparation ?"])
    expect((await bloc(q)).titre, q).toBe("Ajouter la facture d'une réparation");
  expect((await bloc("La facture n'est pas la bonne, comment la détacher ?")).titre).toBe(
    "Une facture rattachée à la mauvaise panne",
  );
  for (const q of ["J'ai validé le mauvais devis", "Comment annuler un devis validé ?"])
    expect((await bloc(q)).titre, q).toBe("Un devis de réparation validé par erreur");
  expect((await bloc("Comment refuser un devis ?")).titre).toBe("Accepter ou refuser un devis de réparation");
  expect((await bloc("Quelles factures de réparation attendons-nous ?")).titre).toBe(
    "Factures de réparation attendues",
  );
  const cher = await bloc("Quel réparateur coûte le plus cher ?");
  expect(plat(cher.texte)).toContain("Le plus cher : « Froid Fictif », 240,00 € HT");
  const cout = await bloc("Combien a coûté le four cette année ?");
  expect(cout.titre).toBe("Frais de réparation");
  expect(plat(cout.texte)).toContain("240,00 €");
  expect((await bloc("Quel est le prix d'achat du four ?")).titre).toBe("Fiche de l'équipement");
  const vieille = await bloc("Quelle est la panne la plus ancienne ?");
  expect(vieille.titre).toBe("Panne la plus ancienne");
  expect(vieille.texte).toContain("Joint usé");
  const risques = await bloc("Quels risques n'ont pas été évalués ?");
  expect(risques.titre).toBe("Document unique et prévention");
  expect(risques.points!.join(" ")).toContain("à évaluer");
  expect((await bloc("Où sont les anciennes versions du document unique ?")).titre).toBe(
    "Document unique et prévention",
  );
});
