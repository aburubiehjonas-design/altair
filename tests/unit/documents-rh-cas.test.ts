import { describe, expect, it } from "vitest";
import {
  amendmentChanges,
  amendmentDoc,
  attestationDoc,
  certificateDoc,
  contractDoc,
  contractMentionsMissing,
  frDate,
  isPartTime,
  legalWording,
  missingFor,
  monthlyPay,
  type ContractData,
  type Employer,
  type Person,
} from "@/lib/team/documents";

/**
 * Documents RH : cas limites et variantes (audit d'architecture ARC-24, v0.622) — genre non renseigné, informations
 * facultatives absentes, chaque nature de contrat, chaque changement d'avenant. Données fictives.
 */
const em: Employer = {
  companyName: "Essai SAS",
  legalForm: "SAS",
  siren: "123456789",
  siret: "12345678900011",
  apeCode: "5610A",
  establishmentName: "Essai Bistrot",
  address: "1 rue de l'Essai, 75001 Paris",
  city: "Paris",
  representativeName: "Alex Martin",
  representativeTitle: "Président",
  urssaf: "Île-de-France",
  urssafNumber: "750000000000",
  pensionFund: "Caisse retraite",
  healthInsurer: "Mutuelle",
  welfareFund: "Prévoyance",
  occupationalHealth: "Santé travail",
};
const bare: Employer = {
  ...em,
  legalForm: null,
  siren: null,
  siret: null,
  apeCode: null,
  address: null,
  city: null,
  representativeName: null,
  representativeTitle: null,
  urssaf: null,
  urssafNumber: null,
  pensionFund: null,
  healthInsurer: null,
  welfareFund: null,
  occupationalHealth: null,
};
const person = (over: Partial<Person> = {}): Person => ({
  gender: "F",
  firstName: "Camille",
  lastName: "Durand",
  birthName: "Durand",
  birthDate: "1990-03-01",
  birthPlace: "Lyon",
  birthCountry: "France",
  nationality: "française",
  address: "2 rue Test",
  workPermitType: null,
  workPermitNumber: null,
  workPermitExpiry: null,
  ...over,
});
const contract = (over: Partial<ContractData> = {}): ContractData => ({
  id: "c1",
  kind: "cdi",
  startDate: "2026-01-05",
  endDate: null,
  trialEndDate: null,
  position: "Serveur",
  level: "I",
  step: "2",
  category: "employe",
  weeklyHours: "35",
  hourlyRateGross: "12.50",
  monthlyGross: null,
  cddReason: null,
  replacedPerson: null,
  mealBenefit: null,
  ...over,
});
/** Tout le texte des blocs (paragraphes, listes, signatures), pour chercher une mention. */
const text = (blocks: object[]) =>
  blocks
    .map((b) => JSON.stringify(b))
    .join("\n")
    .replace(/\\n/g, "\n");

describe("dates et salaires", () => {
  it("frDate : vide, 1er du mois, autre jour", () => {
    expect(frDate(null)).toBe("");
    expect(frDate(undefined)).toBe("");
    expect(frDate("2026-05-01")).toBe("1er mai 2026");
    expect(frDate("2026-12-19")).toBe("19 décembre 2026");
  });

  it("monthlyPay : mensuel prioritaire, horaire × heures, rien sans heures", () => {
    expect(monthlyPay(contract({ monthlyGross: "2000" })).gross?.toString()).toBe("2000");
    const h = monthlyPay(contract());
    expect(h.hours?.toString()).toBe("151.67");
    expect(h.gross?.toString()).toBe("1895.88");
    const none = monthlyPay(contract({ weeklyHours: null }));
    expect(none).toEqual({ hours: null, gross: null });
    expect(monthlyPay(contract({ hourlyRateGross: null })).gross).toBeNull();
  });

  it("temps partiel : moins de 35 h seulement pour CDI, CDD, saisonnier", () => {
    expect(isPartTime({ kind: "cdi", weeklyHours: "24" })).toBe(true);
    expect(isPartTime({ kind: "cdi", weeklyHours: "35" })).toBe(false);
    expect(isPartTime({ kind: "extra", weeklyHours: "10" })).toBe(false);
    expect(isPartTime({ kind: "cdd", weeklyHours: null })).toBe(false);
  });
});

describe("informations manquantes", () => {
  it("mentions employeur : tout manque, puis rien", () => {
    expect(contractMentionsMissing(bare)).toHaveLength(5);
    expect(contractMentionsMissing(em)).toEqual([]);
    expect(contractMentionsMissing({ ...em, siret: null })).toEqual([]);
    expect(contractMentionsMissing({ ...em, city: null })).toEqual(["adresse de l'établissement"]);
  });

  it("missingFor : contrat complet, puis chaque manque", () => {
    expect(missingFor("contrat", em, person(), contract())).toEqual([]);
    // Alphabet que le PDF ne sait pas écrire : signalé au lieu de « ?? » sur le contrat ; « Łukasz » passe.
    expect(missingFor("contrat", em, { ...person(), firstName: "伟" }, contract())).toEqual([
      expect.stringContaining("lettres latines"),
    ]);
    expect(missingFor("contrat", em, { ...person(), firstName: "Łukasz" }, contract())).toEqual([]);
    const all = missingFor(
      "contrat",
      bare,
      person({ birthDate: null, address: null }),
      contract({ weeklyHours: null, hourlyRateGross: null }),
    );
    expect(all).toEqual(
      expect.arrayContaining([
        expect.stringContaining("représentant"),
        expect.stringContaining("SIRET"),
        expect.stringContaining("Adresse de l'établissement"),
        expect.stringContaining("Ville"),
        expect.stringContaining("Date de naissance"),
        expect.stringContaining("Adresse du salarié"),
        expect.stringContaining("Durée hebdomadaire"),
        expect.stringContaining("Rémunération"),
      ]),
    );
    // Un extra n'a pas de durée hebdomadaire obligatoire.
    expect(missingFor("contrat", em, person(), contract({ kind: "extra", weeklyHours: null }))).toEqual([]);
    // Temps partiel sans répartition, CDD sans caisse de retraite.
    expect(missingFor("contrat", em, person(), contract({ weeklyHours: "20" }))).toEqual([
      expect.stringContaining("Répartition des heures"),
    ]);
    expect(missingFor("contrat", em, person(), contract({ weeklyHours: "20", partTimeSchedule: "lundi 4 h" }))).toEqual(
      [],
    );
    expect(missingFor("contrat", { ...em, pensionFund: null }, person(), contract({ kind: "cdd" }))).toEqual([
      expect.stringContaining("Caisse de retraite"),
    ]);
    // Une attestation ne demande ni la ville ni la naissance.
    expect(missingFor("attestation", em, person({ birthDate: null }), null)).toEqual([]);
    expect(missingFor("avenant", em, person(), null)).toEqual([]);
  });
});

describe("contrat", () => {
  it("CDI : titre, congés payés, rupture, repas en nature", () => {
    const t = text(contractDoc(em, person(), contract({ mealBenefit: "nature" })));
    expect(t).toContain("Contrat de travail à durée indéterminée");
    expect(t).toContain("Congés payés");
    expect(t).toContain("avantage en nature");
    expect(t).toContain("préavis");
    expect(t).not.toContain("indemnité de fin de contrat");
    expect(t).toContain("La Salariée est engagée");
  });

  it("CDD de remplacement : motif, terme, indemnité de fin de contrat, période d'essai", () => {
    const t = text(
      contractDoc(
        em,
        person({ gender: "M", firstName: "Paul" }),
        contract({
          kind: "cdd",
          cddReason: "remplacement",
          replacedPerson: "Jean Absent",
          endDate: "2026-03-31",
          trialEndDate: "2026-01-12",
          mealBenefit: "indemnite",
        }),
      ),
    );
    expect(t).toContain("Contrat de travail à durée déterminée");
    expect(t).toContain("en remplacement de Jean Absent");
    expect(t).toContain("31 mars 2026");
    expect(t).toContain("indemnité de fin de contrat");
    expect(t).toContain("indemnité compensatrice de nourriture");
    expect(t).toContain("Le Salarié est engagé");
  });

  it("extra et saisonnier : pas d'indemnité de fin de contrat", () => {
    const extra = text(
      contractDoc(em, person(), contract({ kind: "extra", weeklyHours: null, endDate: "2026-01-05" })),
    );
    expect(extra).toContain("d'usage (extra)");
    expect(extra).toContain("L. 1242-2, 3°");
    expect(extra).not.toContain("indemnité de fin de contrat");
    const saison = text(contractDoc(em, person(), contract({ kind: "saisonnier", endDate: "2026-09-30" })));
    expect(saison).toContain("saisonnier");
    expect(saison).not.toContain("indemnité de fin de contrat");
  });

  it("genre non renseigné, employeur sans mentions facultatives, salaire mensuel", () => {
    const t = text(
      contractDoc(
        bare,
        person({ gender: null, birthName: "Martin", birthDate: null, nationality: null, address: null }),
        contract({ monthlyGross: "2100", level: null, step: null }),
      ),
    );
    expect(t).toContain("son représentant légal");
    expect(t).toContain("né(e) Martin");
    expect(t).toContain("salaire mensuel brut");
    expect(t).not.toContain("Fait en deux exemplaires originaux, à");
  });

  it("titre de séjour cité avec son numéro et sa date", () => {
    const t = text(
      contractDoc(
        em,
        person({ workPermitType: "Carte de séjour", workPermitNumber: "AB123", workPermitExpiry: "2027-06-30" }),
        contract(),
      ),
    );
    expect(t).toContain("titulaire du titre Carte de séjour n° AB123 valable jusqu'au 30 juin 2027");
  });
});

describe("avenant", () => {
  it("liste seulement ce qui change", () => {
    const prev = contract();
    expect(amendmentChanges(prev, contract())).toEqual([]);
    const next = contract({
      position: "Chef de rang",
      level: "II",
      step: "1",
      weeklyHours: "39",
      hourlyRateGross: "13",
      kind: "cdd",
      endDate: "2026-06-30",
      mealBenefit: "nature",
    });
    const changes = amendmentChanges(prev, next);
    expect(changes.map((c) => c.split(" :")[0])).toEqual([
      "Emploi",
      "Classification",
      "Durée du travail",
      "Rémunération",
      "Terme du contrat",
      "Nature du contrat",
      "Repas",
    ]);
  });

  it("rémunération mensuelle, durée d'abord absente, repas retiré", () => {
    const changes = amendmentChanges(
      contract({ weeklyHours: null, hourlyRateGross: null, monthlyGross: null, mealBenefit: "indemnite" }),
      contract({ monthlyGross: "2300", mealBenefit: null }),
    );
    expect(changes.join("\n")).toContain("non précisé");
    expect(changes.join("\n")).toContain("brut par mois");
    expect(changes.join("\n")).toContain("Repas : aucun.");
  });

  it("document d'avenant numéroté", () => {
    const blocks = amendmentDoc(em, person(), contract(), contract(), contract({ position: "Barman" }), 2);
    expect(text(blocks)).toContain("Avenant n° 2");
    expect(text(blocks)).toContain("Barman");
  });
});

describe("attestation et certificat", () => {
  it("attestation : salarié parti ou encore présent", () => {
    const left = text(
      attestationDoc(
        em,
        person(),
        { hiredOn: "2025-01-01", position: "Serveur", kind: "cdd", endDate: "2025-06-30", left: true },
        "2026-12-19",
      ),
    );
    expect(left).toContain("du 1er janvier 2025 au 30 juin 2025");
    const present = text(
      attestationDoc(
        bare,
        person({ birthDate: null }),
        { hiredOn: "2025-01-01", position: "Serveur", kind: "cdi", endDate: null, left: false },
        "2026-12-19",
      ),
    );
    expect(present).toContain("contrat à durée indéterminée");
    expect(present).toContain("____________________");
  });

  it("certificat de travail : périodes et portabilité", () => {
    const withP = text(
      certificateDoc(
        em,
        person(),
        [
          { from: "2025-01-01", to: "2025-06-30", position: "Commis", classification: "niveau I" },
          { from: "2025-07-01", to: "2025-12-31", position: "Cuisinier", classification: "niveau II" },
        ],
        "2025-12-31",
        "2026-01-02",
        true,
      ),
    );
    expect(withP).toContain("Commis");
    expect(withP).toContain("Cuisinier");
    expect(withP).toContain("31 décembre 2025");
    const without = text(certificateDoc(bare, person(), [], "2025-12-31", "2026-01-02", false));
    expect(without).toContain("____________________");
  });
});

describe("rédaction conforme", () => {
  it("remplace chaque clause visée et garde le reste", () => {
    const src = [
      "En signant le présent contrat, le Salarié autorise la Société à collecter, enregistrer et stocker ces données qui ne seront traitées que dans la mesure nécessaire",
      "il est expressément accepté par le Salarié qu'il pourra effectuer toutes tâches ménagères qui pourraient lui être confiées",
      "s'engage ainsi à ne pas dénigrer la Société ni aucune société du Groupe, dans un cadre public comme privé.",
      "Tout manquement à cette obligation sera de nature à constituer une faute grave pouvant justifier la rupture du contrat de travail.",
      "sanctions pouvant aller jusqu'au licenciement pour faute grave.",
    ];
    const out = src.map((s) => legalWording(s, {}));
    expect(out[0]).toContain("RGPD, art. 6.1 b et c");
    expect(out[1]).toContain("tâches de nettoyage et de rangement liées à son poste");
    expect(out[2]).toContain("liberté d'expression");
    expect(out[3]).toContain("sanction disciplinaire");
    expect(out[4]).toBe("sanctions pouvant aller jusqu'au licenciement.");
    expect(legalWording("Texte ordinaire.", {})).toBe("Texte ordinaire.");
  });

  it("clause vidéo retirée seulement quand l'établissement répond « non »", () => {
    const clause = "La salariée est informée que l'établissement est équipé de caméras de vidéoprotection.";
    expect(legalWording(clause, { videoSurveillance: "non" })).toContain("Sans objet");
    expect(legalWording(clause, { videoSurveillance: "oui" })).toBe(clause);
    expect(legalWording(clause, { videoSurveillance: null })).toBe(clause);
  });
});
