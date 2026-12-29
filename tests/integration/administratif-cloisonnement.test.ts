/**
 * Administratif, geste par geste : le numéro d'une fiche d'un autre restaurant, ou d'un autre client, ne donne rien (audit
 * 360°, chantier 05, tour 80). Complète `administratif-un-seul-restaurant` : étapes de vente, QCM, objectifs, formations,
 * partages, équipements, pannes, contacts. Chaque geste est ensuite réussi par la direction : le refus ne vient donc pas
 * d'une saisie incomplète. Données fictives.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { count, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { DomainError } from "@/lib/errors";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import * as annuaire from "@/lib/services/administratif/administratif-annuaire";
import { lastMonths } from "@/lib/services/administratif/administratif-board";
import { depositPiece } from "@/lib/services/administratif/administratif-documents";
import * as formations from "@/lib/services/administratif/administratif-formations";
import * as objectifs from "@/lib/services/administratif/administratif-objectifs";
import * as envois from "@/lib/services/administratif/administratif-objectifs-envois";
import * as postes from "@/lib/services/administratif/administratif-postes";
import { quizResults } from "@/lib/services/administratif/administratif-qcm";
import * as registreBase from "@/lib/services/administratif/administratif-registre";
import * as registreAccidents from "@/lib/services/administratif/administratif-registre-accidents";
import * as registreEquipements from "@/lib/services/administratif/administratif-registre-equipements";
import * as registrePdf from "@/lib/services/administratif/administratif-registre-pdf";
import { supplierVigilance, workGear, workGearPdf } from "@/lib/services/administratif/administratif-remises";
import { safetyPoints } from "@/lib/services/administratif/administratif-securite";
import { createAdminShare, revokeAdminShare } from "@/lib/services/administratif/administratif-share";
import * as ventes from "@/lib/services/administratif/administratif-ventes";
import * as maintenanceBase from "@/lib/services/compliance/maintenance";
import * as maintenanceEtat from "@/lib/services/compliance/maintenance-etat";
import * as maintenanceInterventions from "@/lib/services/compliance/maintenance-interventions";
import * as maintenanceLecture from "@/lib/services/compliance/maintenance-lecture";
import * as maintenanceSignalements from "@/lib/services/compliance/maintenance-signalements";
import { addQuote, decideQuote, releaseQuote, withdrawQuote } from "@/lib/services/compliance/maintenance-devis";
import { planEquipmentVisit } from "@/lib/services/compliance/maintenance-passages";
import { addIssueNote } from "@/lib/services/compliance/maintenance-suivi";
import { addControlVisit, addHandover, addRegisterEntry } from "@/lib/services/compliance/registers";
import { correctRegisterEntry } from "@/lib/services/compliance/registers-corrections";
import { addStarterEquipment, saveEquipment, setEquipmentArchived } from "@/lib/services/haccp/haccp-materiel";
import { createEmployee } from "@/lib/services/team/team";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const registre = { ...registreBase, ...registreAccidents, ...registreEquipements, ...registrePdf };
const maintenance = {
  ...maintenanceBase,
  ...maintenanceEtat,
  ...maintenanceInterventions,
  ...maintenanceLecture,
  ...maintenanceSignalements,
};

const T = todayParis();
const month = T.slice(0, 7);
const step = { title: "Accueil fictif", instruction: "Saluer chaque table.", timing: "", phrase: "" };
const contact = { name: "Froid Fictif", trade: "froid" as const, phone: "01 99 00 45 30" };
const training = { category: "sst" as const, doneOn: T, title: "", provider: "Organisme fictif", validUntil: "" };
const gear = { topic: "chaussures", performedOn: T, title: "", nextDueOn: "", size: "" };
const accident = {
  occurredOn: T,
  occurredTime: "00:00",
  personName: "Personne Fictive",
  place: "Cuisine",
  circumstances: "Coupure légère",
  injury: "Doigt",
};
const question = { text: "Que dit-on à l'arrivée ?", stepId: null, answers: ["Bonjour", "Rien", "Plus tard", "Non"] };
let owner: AccessContext, voisin: AccessContext, etranger: AccessContext;
/** Restaurant visé, et celui où chacun a le droit d'écrire. */
let vise: string, chezVoisin: string, chezEtranger: string;
const ids = {} as Record<
  | "step"
  | "contact"
  | "training"
  | "device"
  | "accident"
  | "entry"
  | "equipment"
  | "issue"
  | "quote"
  | "quote2"
  | "share"
  | "sheet"
  | "person",
  string
>;

async function peupler(ctx: AccessContext, establishmentId: string) {
  const person = await createEmployee(ctx, {
    establishmentId,
    team: "Cuisine",
    firstName: "Sacha",
    birthName: "Fictif",
    lastName: "Fictif",
  });
  ids.person = person.id;
  await ventes.saveStep(ctx, establishmentId, { ...step, title: "Première étape" });
  ids.step = (await ventes.salesGuide(ctx, establishmentId)).steps.at(-1)!.id;
  ids.contact = (await annuaire.saveContact(ctx, { ...contact, establishmentId, name: "Plomberie Fictive" })).id;
  ids.training = (
    await formations.addSafetyTraining(ctx, { ...training, establishmentId, employeeId: person.id }, T)
  ).id;
  ids.device = (
    await registre.addSafetyDevice(ctx, {
      establishmentId,
      kind: "extincteur",
      location: "Bar",
      detail: "",
      installedOn: null,
    })
  ).id;
  ids.accident = (await registre.addAccident(ctx, { ...accident, establishmentId }, T)).id;
  ids.entry = (
    await addRegisterEntry(ctx, { establishmentId, kind: "controle", topic: "extincteurs", performedOn: T }, T)
  ).id;
  ids.equipment = (
    await saveEquipment(ctx, null, {
      establishmentId,
      name: "Four",
      kind: "four",
      location: "Cuisine",
      tempTracked: false,
    })
  ).id;
  ids.issue = (
    await maintenance.reportIssue(
      ctx,
      { establishmentId, equipmentId: ids.equipment, title: "Ne chauffe plus", description: "", severity: "genant" },
      new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1]),
    )
  ).id;
  ids.quote = (await addQuote(ctx, { issueId: ids.issue, repairer: "Réparateur fictif", amountHt: "100" }, null)).id;
  ids.quote2 = (await addQuote(ctx, { issueId: ids.issue, repairer: "Second fictif", amountHt: "120" }, null)).id;
  ids.sheet = (
    await postes.saveJobSheet(ctx, {
      establishmentId,
      title: "Plongeur",
      team: "Cuisine",
      positions: [],
      mission: "Laver",
      sections: {},
    })
  ).id;
  await depositPiece(
    ctx,
    { establishmentId, piece: "bail" },
    { fileName: "bail.pdf", bytes: new Uint8Array(Buffer.from("%PDF-1.4 fictif")) },
  );
  await createAdminShare(ctx, partage(establishmentId));
  ids.share = (
    await db
      .select({ id: schema.inspectionShares.id })
      .from(schema.inspectionShares)
      .where(eq(schema.inspectionShares.establishmentId, establishmentId))
  )[0]!.id;
}
const partage = (establishmentId: string) => ({
  establishmentId,
  control: "libre",
  pieces: ["bail"],
  period: lastMonths(3),
  hours: 24,
  consent: false,
  authorName: "Test",
  origin: "https://altair.example",
});

beforeAll(async () => {
  await resetTestDatabase();
  owner = (await makeTenant("Deux Restaurants")).ctx;
  const co = await createCompany(owner, { legalName: "Deux SAS" });
  chezVoisin = (await createEstablishment(owner, { companyId: co.id, name: "Bistrot À Moi" })).id;
  vise = (await createEstablishment(owner, { companyId: co.id, name: "Bistrot D'à Côté" })).id;
  voisin = { ...owner, establishmentIds: [chezVoisin] };
  etranger = (await makeTenant("Autre Client")).ctx;
  const autre = await createCompany(etranger, { legalName: "Autre SAS" });
  chezEtranger = (await createEstablishment(etranger, { companyId: autre.id, name: "Ailleurs" })).id;
  await peupler(owner, vise);
});
afterAll(async () => {
  await pool.end();
});

type Gestes = Record<string, (c: AccessContext) => Promise<unknown>>;
/** Gestes qui nomment le restaurant visé. */
const parRestaurant: Gestes = {
  etape: (c) => ventes.saveStep(c, vise, step),
  etapeMonte: (c) => ventes.moveStep(c, vise, ids.step, -1),
  qcmReglages: (c) => ventes.saveQuizSettings(c, vise, { size: 10, days: [1], positions: ["Serveur"] }, false),
  qcmQuestion: (c) => ventes.saveQuestion(c, vise, question),
  qcmTirage: (c) => ventes.redrawQuiz(c, vise),
  objectif: (c) => objectifs.saveObjective(c, vise, { month, revenueTtc: "11000", revenueHt: "10000", covers: "" }, T),
  contact: (c) => annuaire.saveContact(c, { ...contact, establishmentId: vise }),
  formation: (c) =>
    formations.addSafetySession(
      c,
      { ...training, category: "incendie", establishmentId: vise, employeeIds: [ids.person] },
      T,
    ),
  remise: (c) => addHandover(c, { ...gear, establishmentId: vise, employeeId: ids.person }, [], T),
  controle: (c) => addControlVisit(c, { establishmentId: vise, topic: "gaz", performedOn: T }, [], T),
  equipement: (c) => addStarterEquipment(c, vise, [{ name: "Hotte", kind: "hotte", location: "Cuisine" }]),
  fichesManquantes: (c) => postes.createMissingSheets(c, vise),
  partage: (c) => createAdminShare(c, partage(vise)),
};
/** Gestes qui ne nomment que la fiche. */
const parFiche: Gestes = {
  contact: (c) => annuaire.saveContact(c, { ...contact, name: "Autre nom", establishmentId: vise }, ids.contact),
  contactRetire: (c) => annuaire.archiveContact(c, ids.contact),
  contactRemis: (c) => annuaire.restoreContact(c, ids.contact),
  formation: (c) => formations.updateSafetyTraining(c, ids.training, { ...training, provider: "Autre organisme" }, T),
  formationAnnulee: (c) => formations.setSafetyTrainingCancelled(c, ids.training, true),
  accident: (c) => registre.correctAccident(c, ids.accident, { ...accident, place: "Salle" }, T),
  appareilRetire: (c) => registre.archiveSafetyDevice(c, ids.device),
  appareilRemis: (c) => registre.restoreSafetyDevice(c, ids.device),
  ligne: (c) => correctRegisterEntry(c, ids.entry, { topic: "extincteurs", performedOn: addDays(T, -1) }, T),
  equipementFiche: (c) => maintenance.saveEquipmentDetails(c, ids.equipment, { brand: "Marque fictive" }),
  equipementVisite: (c) => planEquipmentVisit(c, ids.equipment, addDays(T, 3)),
  devisAjoute: (c) => addQuote(c, { issueId: ids.issue, repairer: "Autre fictif", amountHt: "90" }, null),
  devisRetire: (c) => withdrawQuote(c, { id: ids.quote2, reason: "Saisi par erreur" }),
  devisValide: (c) => decideQuote(c, { id: ids.quote, decision: "valide" }),
  devisLibere: (c) => releaseQuote(c, { id: ids.quote, reason: "Réparateur indisponible" }),
  panneNote: (c) => addIssueNote(c, ids.issue, "Rappeler demain"),
  panneStatut: (c) => maintenance.setIssueStatus(c, { id: ids.issue, status: "en_cours" }),
  panneEntretien: (c) =>
    maintenance.recordIntervention(c, {
      equipmentId: ids.equipment,
      kind: "preventive",
      performedOn: T,
      description: "Fait",
    }),
  equipementRetire: (c) => setEquipmentArchived(c, ids.equipment, true),
  partageCoupe: (c) => revokeAdminShare(c, vise, ids.share),
  etapeRetiree: (c) => ventes.removeStep(c, vise, ids.step),
};
/** Le restaurant envoyé est bien le sien, mais la fiche est celle du voisin : le piège le plus facile à oublier. */
const melange = (chezLui: string): Gestes => ({
  etape: (c) => ventes.saveStep(c, chezLui, step, ids.step),
  etapeRetiree: (c) => ventes.removeStep(c, chezLui, ids.step),
  partageCoupe: (c) => revokeAdminShare(c, chezLui, ids.share),
  contact: (c) => annuaire.saveContact(c, { ...contact, establishmentId: chezLui }, ids.contact),
  poste: (c) =>
    postes.saveJobSheet(
      c,
      { establishmentId: chezLui, title: "Pris", team: "Salle", positions: [], mission: "Laver", sections: {} },
      ids.sheet,
    ),
  formation: (c) =>
    formations.addSafetyTraining(c, { ...training, establishmentId: chezLui, employeeId: ids.person }, T),
  remise: (c) => addHandover(c, { ...gear, establishmentId: chezLui, employeeId: ids.person }, [], T),
  accident: (c) =>
    registre.addAccident(c, { ...accident, establishmentId: chezLui, personName: "", employeeId: ids.person }, T),
  panne: (c) =>
    maintenance.reportIssue(
      c,
      { establishmentId: chezLui, equipmentId: ids.equipment, title: "Essai", description: "", severity: "genant" },
      null,
    ),
});
const lectures: Gestes = {
  etapes: (c) => ventes.salesGuide(c, vise),
  tableauQcm: (c) => ventes.quizBoard(c, vise),
  noteQcm: (c) => ventes.quizNotePdf(c, vise),
  notes: (c) => quizResults(c, vise),
  objectif: (c) => objectifs.objectiveMonth(c, vise, month, T),
  semaine: (c) => objectifs.weekReview(c, vise, T, T),
  bilan: (c) => objectifs.monthReview(c, vise, month, T),
  pdf: (c) => envois.objectivePdf(c, vise, "bilan", month, T),
  reglages: (c) => envois.objectiveSendingSettings(c, vise),
  contacts: (c) => annuaire.contactDirectory(c, vise),
  contactsRetires: (c) => annuaire.retiredContacts(c, vise),
  registre: (c) => registre.safetyRegisterPdf(c, vise, T),
  accidents: (c) => registre.accidentsPdf(c, vise, T),
  points: (c) => safetyPoints(c, vise, { rh: true, today: T }),
  remises: (c) => workGear(c, vise, T),
  remisesPdf: (c) => workGearPdf(c, vise, T),
  vigilance: (c) => supplierVigilance(c, vise, T),
  poste: (c) => postes.jobSheetPdf(c, ids.sheet),
  pannes: (c) => maintenance.listIssues(c, vise),
  panne: (c) => maintenance.getIssue(c, ids.issue),
  photo: (c) => maintenance.readIssuePhoto(c, ids.issue),
};
const traces = async () => (await db.select({ n: count() }).from(schema.auditLog))[0]!.n;

/** Refus net et lisible : ni réussite, ni erreur technique. */
async function refuse(nom: string, geste: () => Promise<unknown>) {
  const e = await geste().then(
    () => "accepté",
    (x: unknown) => x,
  );
  expect(e instanceof PermissionDeniedError || e instanceof DomainError, `${nom} : ${String(e)}`).toBe(true);
  expect(String((e as Error).message), nom).not.toMatch(/Sacha|D'à Côté|Plomberie|Deux/);
}

describe("Administratif : cloisonnement geste par geste", () => {
  it.each(["voisin", "étranger"])("%s : aucune écriture, aucune lecture, aucune trace", async (qui) => {
    const c = qui === "voisin" ? voisin : etranger;
    const avant = await traces();
    const tous = { ...melange(qui === "voisin" ? chezVoisin : chezEtranger) };
    for (const [nom, g] of Object.entries(parRestaurant)) await refuse(`restaurant, ${nom}`, () => g(c));
    for (const [nom, g] of Object.entries(parFiche)) await refuse(`fiche, ${nom}`, () => g(c));
    for (const [nom, g] of Object.entries(tous)) await refuse(`mélange, ${nom}`, () => g(c));
    for (const [nom, g] of Object.entries(lectures)) await refuse(`lecture, ${nom}`, () => g(c));
    expect(await traces()).toBe(avant);
  });
  it("la direction réussit les mêmes gestes : les refus ne viennent pas de la saisie", async () => {
    const echecs: string[] = [];
    for (const [nom, g] of [...Object.entries(lectures), ...Object.entries(parRestaurant), ...Object.entries(parFiche)])
      await g(owner).catch((e: Error) => echecs.push(`${nom} : ${e.message}`));
    expect(echecs).toEqual([]);
  });
});
