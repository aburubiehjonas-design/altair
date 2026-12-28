import { expect, it } from "vitest";
import type { Block } from "@/lib/documents/pdf";
import { D } from "@/lib/finance";
import {
  amendmentDoc,
  attestationDoc,
  certificateDoc,
  contractDoc,
  type ContractData,
  type Employer,
  type Person,
} from "@/lib/team/documents";
import * as T from "@/lib/team/templates";
import { timesheetDays } from "@/lib/team/timesheet";

/**
 * Texte entier des documents remis aux salariés (contrats, avenants, lettres, reçus), pour une femme et pour un homme. Un mot ou
 * une mise en page qui change, même par erreur dans une fonction voisine, se voit ici avant d'être signé par quelqu'un.
 * Changement voulu : relire la différence, puis `pnpm exec vitest run tests/unit/documents-rh-texte-entier.test.ts -u`.
 * Personnes et entreprise fictives.
 */
const em: Employer = {
  companyName: "Exemple Restauration",
  legalForm: "SAS",
  siren: "987654321",
  siret: "98765432100011",
  apeCode: "5610A",
  establishmentName: "Le Bistrot Exemple",
  address: "1 rue de l'Exemple 75000 Paris",
  city: "Paris",
  representativeName: "DUPONT Alex",
  representativeTitle: "co-gérant",
  representativeCivility: "Monsieur",
  rcsCity: "Nanterre",
  urssaf: "URSSAF Île-de-France",
  urssafNumber: "117000000000",
  pensionFund: "Retraite Exemple",
  welfareFund: "Prévoyance Exemple",
  healthInsurer: "Mutuelle Exemple",
  occupationalHealth: "Santé Exemple",
  videoSurveillance: "oui",
};
const homme: Person = {
  gender: "M",
  firstName: "Paul",
  lastName: "Exemple",
  birthName: "Exemple",
  birthDate: "1990-05-12",
  birthPlace: "Tunis",
  birthCountry: "Tunisie",
  nationality: "tunisienne",
  address: "3 avenue Fictive 75000 Paris",
  workPermitType: "Carte de séjour",
  workPermitNumber: "X1",
  workPermitExpiry: "2028-05-12",
  socialSecurity: null,
};
const femme: Person = { ...homme, gender: "F", firstName: "Lucie", birthName: "Fictif" };
const cdi: ContractData = {
  id: "c1",
  kind: "cdi",
  startDate: "2026-02-01",
  endDate: null,
  trialEndDate: "2026-03-31",
  position: "Chef de rang",
  level: "II",
  step: "1",
  category: "employe",
  weeklyHours: "39",
  hourlyRateGross: null,
  monthlyGross: "2100",
  cddReason: null,
  replacedPerson: null,
  mealBenefit: "nature",
};
const partiel: ContractData = {
  ...cdi,
  id: "c2",
  startDate: "2026-07-01",
  position: "Commis de cuisine",
  weeklyHours: "24.5",
  monthlyGross: null,
  hourlyRateGross: "13.5",
  partTimeSchedule: "lundi à jeudi",
};
const cdd: ContractData = {
  ...partiel,
  id: "c3",
  kind: "cdd",
  endDate: "2026-12-31",
  trialEndDate: "2026-07-14",
  cddReason: "remplacement",
  replacedPerson: "Camille Exemple",
};
const extra: ContractData = {
  ...cdi,
  kind: "extra",
  startDate: "2026-12-05",
  endDate: "2026-12-05",
  trialEndDate: null,
  weeklyHours: null,
  monthlyGross: null,
  hourlyRateGross: "13.5",
};
const NOW = new Date("2026-11-28T16:20:00Z");
const JOUR = "2026-11-28";

const documents = (p: Person): Record<string, Block[]> => ({
  "Contrat à durée indéterminée": T.cdiDoc(em, p, cdi, { team: "Salle", mobilityArea: "Paris" }, NOW),
  "Contrat à temps partiel": T.cdiDoc(em, p, partiel, { team: "Cuisine" }, NOW),
  "Contrat d'extra": T.extraDoc(em, p, extra, { team: "Salle", vacationHours: "6,5" }, NOW),
  "Contrat à durée déterminée": contractDoc(em, p, cdd),
  "Contrat simple": contractDoc(em, p, cdi),
  "Avenant de durée": T.hoursAmendmentDoc(em, p, cdi, cdi, partiel, NOW),
  "Avenant de poste": T.titleAmendmentDoc(em, p, cdi, partiel, { ...partiel, position: "Second de cuisine" }, NOW),
  "Avenant simple": amendmentDoc(em, p, cdi, cdi, partiel, 1),
  "Avertissement pour retards": T.warningDoc(em, p, { kind: "retard", rank: 1, date: "2026-11-20", detail: "x" }, NOW),
  "Avertissement pour vol": T.warningDoc(em, p, { kind: "vol", rank: 2, date: "2026-11-20", detail: "x" }, NOW),
  "Autre avertissement": T.warningDoc(em, p, { kind: "autre", rank: 3, date: "2026-11-20", detail: "x" }, NOW),
  "Fin d'essai": T.trialEndDoc(em, p, cdi, "2026-03-10", NOW),
  "Essai renouvelé": T.trialRenewalDoc(em, p, cdi, NOW),
  "Attestation de travail": T.workAttestationDoc(
    em,
    p,
    { hiredOn: "2026-02-01", position: "Chef de rang", trialEndDate: null, endDate: null },
    JOUR,
    NOW,
  ),
  "Attestation simple": attestationDoc(
    em,
    p,
    { hiredOn: "2026-02-01", position: "Chef de rang", kind: "cdi", endDate: "2026-10-31", left: true },
    JOUR,
  ),
  "Certificat de travail": certificateDoc(
    em,
    p,
    [{ from: "2026-02-01", to: "2026-10-31", position: "Chef de rang", classification: "niveau II, échelon 1" }],
    "2026-10-31",
    JOUR,
    true,
  ),
  "Demande d'acompte": T.advanceRequestDoc(
    em,
    p,
    { position: "Chef de rang", hiredOn: "2026-02-01", amount: new D("250.5"), month: "2026-12" },
    NOW,
  ),
  "Solde de tout compte": T.finalSettlementDoc(
    em,
    p,
    {
      hiredOn: "2026-02-01",
      endDate: "2026-10-31",
      position: "Chef de rang",
      contractKind: "cdi",
      amounts: { salaire: new D("2100"), conges: new D("310.25") },
    },
    NOW,
  ),
  "Relevé d'heures": T.timesheetDoc(
    em,
    p,
    "2026-10",
    timesheetDays("2026-10", [], [], [{ date: "2026-10-12", kind: "conge_paye", part: "journee" }]),
    { contractLabel: "CDI", position: "Chef de rang" },
    NOW,
  ),
});
/** Une ligne par paragraphe : le texte d'abord, puis la mise en page. */
const lisible = (docs: Record<string, Block[]>) =>
  Object.entries(docs)
    .map(([titre, blocs]) =>
      [
        `===== ${titre} =====`,
        ...blocs.map((b) => {
          const { kind, ...reste } = b as { kind: string; text?: string };
          const { text, ...forme } = reste;
          return `[${kind}] ${text ?? ""}${Object.keys(forme).length ? ` ${JSON.stringify(forme)}` : ""}`.trimEnd();
        }),
      ].join("\n"),
    )
    .join("\n\n") + "\n";

it.each([
  ["une salariée", femme, "documents-rh-salariee.txt"],
  ["un salarié", homme, "documents-rh-salarie.txt"],
])("documents pour %s", async (_, p, fichier) => {
  const texte = lisible(documents(p));
  expect(texte).not.toMatch(/undefined|NaN|\[object/);
  await expect(texte).toMatchFileSnapshot(`./textes/${fichier}`);
});
