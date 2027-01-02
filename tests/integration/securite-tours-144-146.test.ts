/** Audit 360°, chantier 06, tours 144 à 146 : année mal tapée, contrôle libre, questions de sécurité. Données fictives. */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addMonthsClamped } from "@/lib/finance/recurrence";
import { yearTooFar } from "@/lib/format/echeance-loin";
import { db, pool, schema } from "@/lib/db/pool";
import { HELP_GUIDES } from "@/lib/help";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { depositPiece, editDocument, setDocumentDates } from "@/lib/services/administratif/administratif-documents";
import { addSafetyTraining } from "@/lib/services/administratif/administratif-formations";
import { addDocumentDetailed } from "@/lib/services/finance/business-docs";
import { saveDuerpRisk, saveDuerpUnit } from "@/lib/services/compliance/compliance-duerp-saisie";
import { recordIntervention } from "@/lib/services/compliance/maintenance-interventions";
import { saveEquipmentDetails } from "@/lib/services/compliance/maintenance";
import { visitDay } from "@/lib/services/compliance/maintenance-passages";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import { addStarterEquipment } from "@/lib/services/haccp/haccp-materiel";
import { repondre } from "@/lib/services/steering/ialtair";
import { createEmployee } from "@/lib/services/team/team";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const T = todayParis();
const ans = (n: number) => addMonthsClamped(T, n * 12);
const TROP_LOIN = /Vérifiez l'année/;
const file = { fileName: "rapport.pdf", bytes: new TextEncoder().encode("%PDF-1.4\n% rapport fictif\n") };
let A: Awaited<ReturnType<typeof makeTenant>>;
let company: string;
let est: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tours144");
  company = (await createCompany(A.ctx, { legalName: "Tours SAS" })).id;
  est = (await createEstablishment(A.ctx, { companyId: company, name: "Bistrot Année" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("C06-344 : une année mal tapée n'éteint plus un rappel", () => {
  it("dix ans passent, un jour de plus non", () => {
    expect(yearTooFar("2026-12-28", "2036-12-28")).toBeNull();
    expect(yearTooFar("2026-12-28", "2036-12-29")).toMatch(/29\/12\/2036.*10 ans/);
    expect(yearTooFar("2026-12-28", null)).toBeNull();
    expect(yearTooFar("2026-12-28", "2028-01-01", 1)).toMatch(/un an au plus/);
  });

  it("registre de sécurité", async () => {
    const line = (nextDueOn: string) =>
      addRegisterEntry(
        A.ctx,
        { establishmentId: est, kind: "controle", topic: "extincteurs", performedOn: T, nextDueOn },
        T,
      );
    await expect(line(ans(46))).rejects.toThrow(TROP_LOIN);
    // La révision d'un extincteur, tous les dix ans, reste possible.
    await expect(line(ans(10))).resolves.toBeTruthy();
  });

  it("intervention, fiche de l'appareil et passage prévu", async () => {
    await addStarterEquipment(A.ctx, est, [{ name: "Hotte fictive", kind: "hotte", location: "" }]);
    const [hood] = await db.select().from(schema.equipment).where(eq(schema.equipment.establishmentId, est));
    const id = hood!.id;
    const visit = (nextDueOn: string) =>
      recordIntervention(A.ctx, {
        equipmentId: id,
        performedOn: T,
        kind: "preventive",
        description: "Entretien",
        nextDueOn,
      });
    await expect(visit(ans(46))).rejects.toThrow(TROP_LOIN);
    await expect(visit(ans(1))).resolves.toBeTruthy();

    await expect(saveEquipmentDetails(A.ctx, id, { installedOn: ans(36) })).rejects.toThrow(/futur/);
    await expect(saveEquipmentDetails(A.ctx, id, { warrantyUntil: ans(46) })).rejects.toThrow(TROP_LOIN);
    await saveEquipmentDetails(A.ctx, id, { installedOn: ans(-1), warrantyUntil: ans(5) });

    // Une ancienne fiche déjà fausse se corrige pour le reste, sans être bloquée.
    await db
      .update(schema.equipment)
      .set({ installedOn: ans(36), warrantyUntil: null })
      .where(eq(schema.equipment.id, id));
    await expect(saveEquipmentDetails(A.ctx, id, { installedOn: ans(36), brand: "Fictive" })).resolves.toBeTruthy();

    expect(() => visitDay(ans(10), T)).toThrow(TROP_LOIN);
    expect(visitDay(addDays(T, 30), T)).toBe(addDays(T, 30));
  });

  it("formation et action du document unique", async () => {
    const lou = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "salle",
      firstName: "Lou",
      birthName: "Fictif",
    });
    const training = (validUntil: string) =>
      addSafetyTraining(A.ctx, { establishmentId: est, employeeId: lou.id, category: "sst", doneOn: T, validUntil }, T);
    await expect(training(ans(46))).rejects.toThrow(TROP_LOIN);
    await expect(training(ans(2))).resolves.toBeTruthy();

    const unit = await saveDuerpUnit(A.ctx, { establishmentId: est, name: "Cuisine" });
    const risk = (actionDue: string) =>
      saveDuerpRisk(A.ctx, {
        unitId: unit.id,
        hazard: "chute",
        situation: "Sol mouillé",
        plannedAction: "Poser un tapis",
        actionDue,
      });
    await expect(risk(ans(46))).rejects.toThrow(TROP_LOIN);
    await expect(risk(addDays(T, 20))).resolves.toBeTruthy();
  });

  it("rapport de contrôle déposé, puis corrigé ; un bail garde sa longue échéance", async () => {
    const depot = (expiresOn: string) =>
      depositPiece(A.ctx, { establishmentId: est, piece: "elec", issuedOn: T, expiresOn }, file);
    await expect(depot(ans(46))).rejects.toThrow(TROP_LOIN);
    const { id } = await depot(ans(1));
    await expect(setDocumentDates(A.ctx, id, { issuedOn: T, expiresOn: ans(46) })).rejects.toThrow(TROP_LOIN);
    await expect(
      editDocument(A.ctx, id, { title: "Rapport", issuedOn: T, expiresOn: ans(46) } as never),
    ).rejects.toThrow(TROP_LOIN);
    await expect(
      depositPiece(
        A.ctx,
        { establishmentId: est, piece: "autre", title: "Bail fictif", issuedOn: T, expiresOn: ans(20) },
        file,
      ),
    ).resolves.toBeTruthy();
  });
});

it("C06-345 : un contrôle rangé en document libre s'inscrit au registre dès son renouvellement", async () => {
  const seul = (await createEstablishment(A.ctx, { companyId: company, name: "Bistrot Libre" })).id;
  const { id } = await addDocumentDetailed(
    A.ctx,
    {
      establishmentId: seul,
      category: "controle",
      title: "Vérification électrique",
      sensitivity: "confidentiel",
      issuedOn: addDays(T, -500),
      expiresOn: null,
    },
    file,
  );
  await depositPiece(
    A.ctx,
    { establishmentId: seul, piece: `doc:${id}`, issuedOn: addDays(T, -3) },
    { fileName: "nouveau.pdf", bytes: new TextEncoder().encode("%PDF-1.4\n% nouveau rapport fictif\n") },
  );
  const R = schema.registerEntries;
  const lines = await db.select().from(R).where(eq(R.establishmentId, seul));
  expect(lines.map((l) => l.performedOn)).toContain(addDays(T, -3));
});

const SALLE = "Un feu dans la salle";
const AILLEURS = "Le salarié d'une autre entreprise blessé chez vous";
const COUPLE = "Des violences dans le couple";
it.each([
  // C06-346 : les contrôles de sécurité, et non les tâches HACCP du jour.
  ["Quels contrôles sont en retard ?", "Contrôles de sécurité"],
  ["Mes prochains contrôles", "Contrôles de sécurité"],
  ["Quels contrôles HACCP sont en retard ?", "!Contrôles de sécurité"],
  ["Quel est le prochain contrôle URSSAF ?", "!Contrôles de sécurité"],
  // C06-347 et C06-348.
  ["L'eau coule sur le tableau électrique", "~électri"],
  ["Une fuite d'eau en cuisine", "!Un vol au restaurant"],
  ["Une bombe aérosol a explosé dans la cuisine", "~a éclaté"],
  ["La bombe glacée se vend bien ?", "!Un récipient sous pression a éclaté"],
  // C06-349 : un feu dans la salle.
  ["Une bougie est tombée sur la nappe et ça brûle", SALLE],
  ["Le rideau brûle", SALLE],
  ["La nappe a pris feu", SALLE],
  ["Le rideau a pris", SALLE],
  ["Le torchon a pris feu", "Un feu en cuisine"],
  ["Le rideau brûle en cuisine", "Un feu en cuisine"],
  ["Il me faut combien de nappes ?", `!${SALLE}`],
  ["Une cliente s'est brûlée avec une bougie", `!${SALLE}`],
  // C06-350 : qui déclare l'accident.
  ["Le livreur s'est blessé en déchargeant chez moi", AILLEURS],
  ["Le salarié d'un prestataire s'est blessé chez moi", AILLEURS],
  ["Mon salarié s'est blessé", "Accident au travail"],
  ["Le livreur est en retard", `!${AILLEURS}`],
  // C06-351 : violences.
  ["Violence d'un client envers une serveuse", "Une personne violente"],
  ["Ma serveuse est battue par son mari", COUPLE],
  ["On a été cambriolés cette nuit", "Un vol au restaurant"],
  // C06-352 : la salle et les travaux.
  ["Puis-je mettre des bougies sur les tables ?", "Bougies, flambage et flammes en salle"],
  ["Combien de bougies en stock ?", "!Bougies, flambage et flammes en salle"],
  ["Le carrelage de la plonge est glissant", "Un sol qui glisse"],
  ["Puis-je monter sur le toit ?", "Un escabeau, une échelle ou un toit"],
  ["Mon échelle de remises", "!Un escabeau, une échelle ou un toit"],
  ["Où garder le registre de sécurité ?", "Où garder le registre de sécurité"],
  ["Comment noter un électricien dans l'annuaire ?", "!Noter le passage d'un technicien"],
])("IA.LTAIR : %s", async (q, attendu) => {
  const vue = {
    view: viewOf({ modulePacks: PACKS.map((p) => p.code) }),
    isDemo: false,
    guides: async () => HELP_GUIDES,
  };
  const { titre } = (await repondre(A.ctx, q, vue)).blocs[0]!;
  if (attendu.startsWith("!")) expect(titre).not.toBe(attendu.slice(1));
  else if (attendu.startsWith("~")) expect(titre.toLowerCase()).toContain(attendu.slice(1));
  else expect(titre).toBe(attendu);
});
