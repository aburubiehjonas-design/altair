// Audit 360°, chantier 11, tour 66 : contrats, avenants et courriers relus mot à mot, pour une femme, un homme et un genre non
// renseigné, avec un nom, un poste, une ville et un titre qui demandent « d' », « qu' » ou « au ».
import { describe, expect, it } from "vitest";
import { D } from "@/lib/finance";
import { aLieu, queNom } from "@/lib/format/lieu";
import { contractDoc, type ContractData, type Employer, type Person } from "@/lib/team/documents";
import {
  advanceRequestDoc,
  cdiDoc,
  extraDoc,
  hoursAmendmentDoc,
  titleAmendmentDoc,
  trialEndDoc,
  trialRenewalDoc,
  warningDoc,
  workAttestationDoc,
} from "@/lib/team/templates";
import { timesheetTitle } from "@/lib/team/timesheet";

// Données fictives uniquement.
const em: Employer = {
  companyName: "Exemple Restauration",
  legalForm: "SAS",
  siren: null,
  siret: "12345678900011",
  apeCode: "5610A",
  establishmentName: "Le Bistrot Exemple",
  address: "1 rue de l'Exemple 75000 Paris",
  city: "Le Mans",
  representativeName: "Alex Dupont",
  representativeTitle: "exploitant",
  representativeCivility: "Monsieur",
  rcsCity: "Paris",
  urssaf: "URSSAF Île-de-France",
  urssafNumber: "000000000000000000",
  pensionFund: "Caisse retraite fictive, 1 rue Fictive 75000 Paris",
  welfareFund: "Prévoyance fictive",
  healthInsurer: null,
  occupationalHealth: null,
  videoSurveillance: "oui",
};
const p: Person = {
  gender: "F",
  firstName: "Élie",
  lastName: "Aubry",
  birthName: "Martin",
  birthDate: "1995-03-01",
  birthPlace: "Lyon",
  birthCountry: null,
  nationality: "française",
  address: "2 avenue Fictive 75000 Paris",
  workPermitType: null,
  workPermitNumber: null,
  workPermitExpiry: null,
  socialSecurity: "2 95 03 69 123 456 78",
};
const base: ContractData = {
  id: "c1",
  kind: "cdi",
  startDate: "2026-02-01",
  endDate: null,
  trialEndDate: "2026-03-31",
  position: "Assistant de salle",
  level: "I",
  step: "2",
  category: "employe",
  weeklyHours: "39",
  hourlyRateGross: null,
  monthlyGross: "2100",
  cddReason: null,
  replacedPerson: null,
  mealBenefit: "nature",
};
const NOW = new Date("2026-11-28T16:20:00Z");
const text = (bs: { text?: string; items?: string[]; left?: string[]; right?: string[] }[]) =>
  bs
    .map((b) => [b.text, ...(b.items ?? []), ...(b.left ?? []), ...(b.right ?? [])].filter(Boolean).join("\n"))
    .join("\n");

function tous(gender: Person["gender"]): string {
  const q = { ...p, gender };
  const cdd = { ...base, kind: "cdd", endDate: "2026-08-31", cddReason: "remplacement", replacedPerson: "Anne Olive" };
  const extra = { ...base, kind: "extra", endDate: "2026-12-31", trialEndDate: null, weeklyHours: null };
  return [
    cdiDoc(em, q, base, { team: "Salle" }, NOW),
    cdiDoc(em, q, { ...base, weeklyHours: "24", partTimeSchedule: "lundi au jeudi, 6 h" }, { team: "Cuisine" }, NOW),
    extraDoc(em, q, extra, { team: "Salle" }, NOW),
    contractDoc(em, q, cdd),
    hoursAmendmentDoc(em, q, base, base, { ...base, id: "c2", startDate: "2026-10-01", weeklyHours: "42" }, NOW),
    titleAmendmentDoc(em, q, base, base, { ...base, id: "c3", startDate: "2026-09-01", position: "Économe" }, NOW),
    workAttestationDoc(
      em,
      q,
      { hiredOn: "2026-02-01", position: "Assistant de salle", trialEndDate: null, endDate: null },
      "2026-11-28",
      NOW,
    ),
    warningDoc(em, q, { kind: "retard", rank: 2, date: "2026-11-20", detail: "Retard de 20 minutes." }, NOW),
    trialEndDoc(em, q, base, "2026-03-10", NOW),
    trialRenewalDoc(em, q, base, NOW),
    advanceRequestDoc(
      em,
      q,
      { position: "Assistant de salle", hiredOn: "2026-02-01", amount: new D("1"), month: "2026-04" },
      NOW,
    ),
  ]
    .map((d) => text(d as Parameters<typeof text>[0]))
    .join("\n");
}

describe("contrats et courriers bien écrits", () => {
  it.each(["F", "M", null] as const)("genre %s : ni « à le », ni « de Aubry », ni accord impossible", (gender) => {
    const t = tous(gender);
    const fautes =
      t.match(
        /[^\n]{0,30}(?:\b[Àà] [Ll]e\b|\b[Dd]e (?:[AEIOUÉÈÊ]|elle)|\b[Qq]ue [AEIOUÉÈÊ]|URSSAF URSSAF|il\(e\)|libre\(e\)|s'elle|[^c]\.\))[^\n]{0,20}/g,
      ) ?? [];
    expect(fautes).toEqual([]);
    expect(t).toContain("Au Mans le 28 novembre 2026");
  });

  it("accorde le salarié et la salariée", () => {
    expect(tous("F")).toContain("communiqués à la Salariée");
    expect(tous("M")).toContain("communiqués au Salarié");
    expect(tous(null)).toContain("libre de tout engagement");
  });

  it("relevé d'heures : « du mois d'août », « du mois de mai »", () => {
    expect(timesheetTitle("2026-08")).toBe("HEURES DU MOIS D'AOÛT 2026");
    expect(timesheetTitle("2026-05")).toBe("HEURES DU MOIS DE MAI 2026");
  });

  it("« que » et « à » devant un nom", () => {
    expect(["Alice", "Hugo", "Yves", "Yanis"].map(queNom)).toEqual(["qu'Alice", "que Hugo", "qu'Yves", "que Yanis"]);
    expect(["Le Mans", "Les Ulis", "Lyon"].map(aLieu)).toEqual(["au Mans", "aux Ulis", "à Lyon"]);
  });
});
