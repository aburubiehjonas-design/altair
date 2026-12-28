/** Audit 360°, chantier 06, tour 94 (C06-243 à C06-248) : devis, société de dépannage, annuaire et hotte. Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AccessContext, Permission } from "@/lib/auth/permissions";
import { pool } from "@/lib/db/pool";
import { dayWords } from "@/lib/maintenance/passage";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveContact } from "@/lib/services/administratif/administratif-annuaire";
import { recordIntervention } from "@/lib/services/compliance/maintenance-interventions";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { saveEquipmentDetails } from "@/lib/services/compliance/maintenance";
import { addQuote, decideQuote } from "@/lib/services/compliance/maintenance-devis";
import { planEquipmentVisit } from "@/lib/services/compliance/maintenance-passages";
import { addIssueNote } from "@/lib/services/compliance/maintenance-suivi";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import { addStarterEquipment, listEquipment } from "@/lib/services/haccp/haccp-materiel";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { repondre } from "@/lib/services/steering/ialtair";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const ago = (days: number) => todayParis(new Date(Date.now() - days * 86_400_000));
const dans = (days: number) => ago(-days);
const fr = (d: string) => d.split("-").reverse().join("/");
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, four: string, hotte: string, panne: string;
const bloc = async (q: string, ctx: AccessContext = A.ctx) => (await repondre(ctx, q, vue)).blocs[0]!;
const plat = (x: string) => x.replace(/[\u00a0\u202f]/g, " ");
const avec = (...droits: Permission[]): AccessContext => ({
  ...A.ctx,
  role: "director",
  permissions: new Set(droits),
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Depanneurs");
  B = await makeTenant("DepanneursVoisin");
  const co = await createCompany(A.ctx, { legalName: "Depanneurs SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
  await addStarterEquipment(A.ctx, est, [
    { name: "Four mixte", kind: "four", location: "" },
    { name: "Hotte", kind: "hotte", location: "" },
  ]);
  const rows = await listEquipment(A.ctx, [est]);
  four = rows.find((x) => x.name === "Four mixte")!.id;
  hotte = rows.find((x) => x.name === "Hotte")!.id;
  await saveEquipmentDetails(A.ctx, four, { servicePartner: "Froid Fictif", servicePhone: "0199004530" });
  panne = (await reportIssue(A.ctx, { equipmentId: four, title: "Ne chauffe plus", severity: "bloquant" }, null)).id;
  await recordIntervention(A.ctx, {
    equipmentId: hotte,
    performedOn: ago(60),
    kind: "preventive",
    provider: "Air Fictif",
    description: "Dégraissage",
    costHt: "180",
  });
});
afterAll(async () => {
  await pool.end();
});

describe("IA.LTAIR : passages et suite des devis (C06-249 à C06-251)", () => {
  it("passages prévus et faits", async () => {
    expect((await bloc("Un passage est prévu ?")).texte).toContain("Aucun passage de dépanneur");
    await planEquipmentVisit(A.ctx, hotte, dans(20));
    expect((await bloc("Un passage est prévu ?")).texte).toBe(
      `Prochain passage ${dayWords(dans(20))}, pour « Hotte ».`,
    );
    await addIssueNote(A.ctx, panne, "Pièce commandée", undefined, dans(0));
    expect((await bloc("Quand passe le dépanneur ?")).tableau!.lignes.map((x) => x[0])).toEqual([
      "Four mixte",
      "Hotte",
    ]);
    const semaine = await bloc("Un passage est prévu cette semaine ?");
    expect(semaine.sujet).toBe("pannes");
    expect(semaine.texte).toContain("Four mixte");
    expect((await bloc("Quel réparateur est venu pour la hotte ?")).texte).toContain("par Air Fictif (Dégraissage)");
    expect((await bloc("Dernière intervention sur le four")).texte).toMatch(/^Aucune intervention .* « four »/);
    expect((await bloc("Quelles interventions cette semaine ?")).texte).toMatch(/^Aucune intervention/);
    expect(JSON.stringify(await bloc("Quel réparateur est venu pour la hotte ?", B.ctx))).not.toContain("Air Fictif");
  });
  it("pannes sans devis, devis refusés, factures attendues, équipement à l'arrêt", async () => {
    expect((await bloc("Quelles pannes n'ont pas de devis ?")).texte).toBe("1 panne en cours sans devis, sur 1.");
    const { id } = await addQuote(A.ctx, { issueId: panne, repairer: "Cher Fictif", amountHt: "900" }, null);
    expect((await bloc("Quelles pannes n'ont pas de devis ?")).texte).toBe("Chaque panne en cours a un devis.");
    await decideQuote(A.ctx, { id, decision: "refuse", note: "Trop cher" });
    expect((await bloc("Quels devis ont été refusés ?")).tableau!.lignes[0]).toContain("Trop cher");
    expect((await bloc("Quelles pannes n'ont pas de devis ?")).texte).toContain("1 panne en cours sans devis");
    expect((await bloc("Factures de réparation pas encore reçues")).texte).toContain("Aucune facture");
    expect((await bloc("Quel équipement est hors service ?")).texte).toContain("1 panne bloquante");
    expect(JSON.stringify(await bloc("Quels devis ont été refusés ?", avec("maintenance.view")))).not.toContain("900");
    expect(JSON.stringify(await bloc("Quels devis ont été refusés ?", B.ctx))).not.toContain("Cher Fictif");
  });
  it("attestations de vigilance, et formation aux extincteurs", async () => {
    expect((await bloc("L'attestation URSSAF du prestataire est à jour ?")).sujet).not.toBe("a_payer");
    expect((await bloc("Quelles attestations de vigilance manquent ?", avec("maintenance.view"))).titre).not.toBe(
      "Attestations de vigilance",
    );
    expect((await bloc("Qui est formé aux extincteurs ?")).titre).toBe("Formations à la sécurité");
  });
});

describe("IA.LTAIR : dépanneurs et devis (C06-243 à C06-248)", () => {
  it("le devis d'un équipement : absent, à valider, accepté ; montants seulement pour qui les voit", async () => {
    expect((await bloc("Le devis du four est accepté ?")).texte).toContain("est refusé depuis le");
    expect((await bloc("Le devis de la hotte est accepté ?")).texte).toBe("Aucun devis n'est noté pour « Hotte ».");
    const { id } = await addQuote(A.ctx, { issueId: panne, repairer: "Froid Fictif", amountHt: "300" }, null);
    const attente = await bloc("Combien coûte le devis du four ?");
    expect(plat(attente.texte)).toMatch(/« Four mixte » attend votre accord : Froid Fictif, 300,00 € HT/);
    expect(attente.liens![0]!.href).toBe(`/maintenance/pannes/${panne}`);
    expect(plat((await bloc("Le réparateur a envoyé son devis ?")).texte)).toContain("300,00 € HT");
    await decideQuote(A.ctx, { id, decision: "valide" });
    expect((await bloc("Le devis du four est accepté ?")).texte).toContain("est accepté depuis le");
    const equipe = avec("maintenance.view");
    expect(JSON.stringify(await bloc("Combien coûte le devis du four ?", equipe))).not.toContain("300");
    expect(JSON.stringify(await bloc("Combien coûte le devis du four ?", B.ctx))).not.toContain("Froid Fictif");
  });
  it("une société nommée : numéro, dernier passage, montant", async () => {
    expect((await bloc("Donne-moi le numéro de Froid Fictif")).texte).toBe("Froid Fictif : 01 99 00 45 30.");
    expect((await bloc("Quel est le numéro d'Air Fictif ?")).texte).toContain("numéro n'est pas noté");
    expect((await bloc("Quand est venu Air Fictif ?")).texte).toContain(`le ${fr(ago(60))}, pour « Hotte »`);
    expect((await bloc("Quand est venu Froid Fictif ?")).texte).toContain("aucun passage n'est noté");
    expect(plat((await bloc("Combien on a payé Air Fictif ?")).texte)).toMatch(/^Air Fictif : 180,00 € HT/);
    expect(JSON.stringify(await bloc("Combien on a payé Air Fictif ?", avec("maintenance.view")))).not.toContain("180");
    expect(JSON.stringify(await bloc("Donne-moi le numéro de Froid Fictif", B.ctx))).not.toContain("45 30");
    // Aussi fournisseur de marchandises : ses factures d'achat répondent, et non les seules réparations.
    await createSupplier(A.ctx, { name: "Air Fictif" });
    expect(plat((await bloc("Combien on a payé Air Fictif ?")).texte)).not.toContain("180,00 € HT");
  });
  it("l'annuaire : liste et métier", async () => {
    expect((await bloc("Quel est mon plombier ?")).texte).toBe("Aucun plombier n'est noté dans votre annuaire.");
    await saveContact(A.ctx, { establishmentId: est, name: "Eau Fictive", trade: "plomberie", phone: "0199004531" });
    expect((await bloc("Quel est mon plombier ?")).texte).toBe("Eau Fictive : 01 99 00 45 31.");
    const liste = await bloc("Liste des prestataires");
    expect(liste.tableau!.lignes.map((x) => x[0])).toEqual(expect.arrayContaining(["Eau Fictive", "Froid Fictif"]));
    // « Air Fictif » est maintenant un fournisseur : il est dans le module Achats, et la réponse le dit.
    expect(liste.aSavoir!.join()).toContain("1 fournisseur");
    expect(liste.liens![0]!.href).toBe("/administratif/annuaire");
    expect(JSON.stringify(await bloc("Liste des prestataires", avec("maintenance.view")))).not.toContain("Eau Fictive");
  });
  it("la hotte : le passage de sa fiche, puis le registre quand il est plus récent", async () => {
    expect((await bloc("Quand la hotte a été dégraissée ?")).texte).toContain(
      `dernier entretien le ${fr(ago(60))}, par Air Fictif`,
    );
    await addRegisterEntry(
      A.ctx,
      {
        establishmentId: est,
        kind: "controle",
        topic: "hotte",
        performedOn: ago(3),
        organism: "Air Fictif",
        result: "conforme",
      },
      ago(0),
    );
    expect((await bloc("Quand la hotte a été dégraissée ?")).texte).toContain(fr(ago(3)));
  });
  it("la garantie d'une panne vise l'équipement en panne", async () => {
    expect((await bloc("Est-ce que la garantie couvre la panne ?")).texte).toContain("« Four mixte »");
    expect((await bloc("Quels équipements coûtent le plus cher ?")).titre).toBe("Réparations et entretien");
  });
  it("deux adresses : chaque hotte avec le nom de son établissement", async () => {
    const co = await createCompany(A.ctx, { legalName: "Seconde SAS" });
    const autre = (await createEstablishment(A.ctx, { companyId: co.id, name: "Cave Fictive" })).id;
    await addStarterEquipment(A.ctx, autre, [{ name: "Hotte bar", kind: "hotte", location: "" }]);
    await recordIntervention(A.ctx, {
      equipmentId: (await listEquipment(A.ctx, [autre]))[0]!.id,
      performedOn: ago(10),
      kind: "preventive",
      description: "Dégraissage",
    });
    const deux = await bloc("Quand la hotte a été dégraissée ?");
    expect(deux.tableau!.lignes.map((x) => x[0])).toEqual(["Cave Fictive : Hotte bar", "Bistrot Fictif : Hotte"]);
  });
});
