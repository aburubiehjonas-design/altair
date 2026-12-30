import { describe, expect, it } from "vitest";
import { D } from "@/lib/finance";
import type { Block } from "@/lib/documents/pdf";
import type { ContractData, Employer, Person } from "@/lib/team/documents";
import {
  advanceRequestDoc,
  amountInWords,
  cdiDoc,
  extraDoc,
  finalSettlementDoc,
  hoursAmendmentDoc,
  jobFamily,
  placeAndTime,
  settlementTotal,
  timesheetDoc,
  titleAmendmentDoc,
  trialEndDoc,
  trialRenewalDoc,
  warningDoc,
  workAttestationDoc,
} from "@/lib/team/templates";

// Données fictives uniquement.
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
  urssafNumber: null,
  pensionFund: null,
  welfareFund: null,
  healthInsurer: null,
  occupationalHealth: null,
  videoSurveillance: "oui",
};
const homme: Person = {
  gender: "M",
  firstName: "Paul",
  lastName: "Durand",
  birthName: "Durand",
  birthDate: "1990-05-12",
  birthPlace: "Tunis",
  birthCountry: "Tunisie",
  nationality: "tunisienne",
  address: "3 avenue Fictive 75000 Paris",
  workPermitType: null,
  workPermitNumber: null,
  workPermitExpiry: null,
  socialSecurity: null,
};
const femme: Person = { ...homme, gender: "F", firstName: "Lucie", nationality: "tunisienne" };
const inconnu: Person = { ...homme, gender: null, firstName: "Camille" };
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
const NOW = new Date("2026-11-28T16:20:00Z");
const texte = (bs: Block[]) =>
  (bs as { text?: string; items?: string[]; left?: string[]; right?: string[]; rows?: string[][] }[])
    .map(
      (b) =>
        b.text ??
        b.items?.join("\n") ??
        b.rows?.map((r) => r.join(" | ")).join("\n") ??
        [...(b.left ?? []), ...(b.right ?? [])].join("\n"),
    )
    .join("\n");

const extra: ContractData = { ...cdi, kind: "extra", trialEndDate: null, monthlyGross: null, weeklyHours: null };
const suivant: ContractData = { ...cdi, id: "c2", startDate: "2026-07-01", weeklyHours: "42", monthlyGross: "2350" };
const tous = (p: Person): Record<string, string> => ({
  cdi: texte(cdiDoc(em, p, cdi, { team: "Salle" }, NOW)),
  extra: texte(extraDoc(em, p, { ...extra, hourlyRateGross: "13.5" }, { team: "Salle" }, NOW)),
  duree: texte(hoursAmendmentDoc(em, p, cdi, cdi, suivant, NOW)),
  intitule: texte(titleAmendmentDoc(em, p, cdi, cdi, { ...suivant, position: "Maître d'hôtel" }, NOW)),
  avertissement: texte(warningDoc(em, p, { kind: "retard", rank: 1, date: "2026-11-20", detail: "" }, NOW)),
  finEssai: texte(trialEndDoc(em, p, cdi, "2026-03-10", NOW)),
  renouvellement: texte(trialRenewalDoc(em, p, cdi, NOW)),
  attestation: texte(
    workAttestationDoc(
      em,
      p,
      { hiredOn: "2026-02-01", position: "Chef de rang", trialEndDate: null, endDate: null },
      "2026-11-28",
      NOW,
    ),
  ),
  acompte: texte(advanceRequestDoc(em, p, { position: null, hiredOn: null, amount: null, month: null }, NOW)),
  solde: texte(
    finalSettlementDoc(
      em,
      p,
      { hiredOn: "2026-02-01", endDate: "2026-11-30", position: "Chef de rang", contractKind: "cdi", amounts: {} },
      NOW,
    ),
  ),
});

describe("les modèles RH s'accordent avec la personne, dans chacun des dix documents", () => {
  it("un homme : aucune forme féminine", () => {
    const docs = tous(homme);
    for (const [nom, t] of Object.entries(docs))
      expect(t, nom).not.toMatch(/la salariée|soussignée|DEMANDERESSE|\bNée\b/i);
    expect(docs.cdi).toContain("Né le 12 mai 1990 à Tunis (Tunisie), de nationalité tunisienne");
    expect(docs.cdi).toContain("s'est déclaré libre de tout engagement");
    expect(docs.cdi).toContain("s'il prenait son poste sous l'effet de l'alcool");
    expect(docs.cdi).toContain("une parfaite maîtrise de lui-même");
    expect(docs.duree).toContain("Le Salarié est lié à la Société");
    expect(docs.avertissement).toContain("vous vous êtes présenté en retard");
    expect(docs.finEssai).toContain("Vous avez été engagé au sein");
    expect(docs.acompte).toContain("LE SALARIÉ DEMANDEUR");
    expect(docs.solde).toContain("Je soussigné DURAND Paul, employé par");
    expect(docs.solde).toContain("remis à l'intéressé avec");
  });

  it("une femme : la salariée partout, et « si elle » qui ne s'élide pas", () => {
    const docs = tous(femme);
    for (const [nom, t] of Object.entries(docs)) expect(t, nom).not.toMatch(/\b(le|du|au) Salarié(?!e)/);
    expect(docs.cdi).toContain("Née le 12 mai 1990");
    expect(docs.cdi).toContain("si elle prenait son poste sous l'effet de l'alcool");
    expect(docs.cdi).toContain("une parfaite maîtrise d'elle-même");
    expect(docs.duree).toContain("La Salariée est liée à la Société");
    expect(docs.solde).toContain("Je soussignée DURAND Lucie, employée par");
  });

  it("civilité non renseignée : les deux formes, jamais un genre choisi au hasard", () => {
    const docs = tous(inconnu);
    expect(docs.cdi).toContain("Né(e) le 12 mai 1990");
    expect(docs.cdi).toContain("s'est déclaré(e) libre");
    expect(docs.cdi).toContain("s'il/elle prenait son poste");
    expect(docs.cdi).toContain("fautif(ve)");
    expect(docs.finEssai).toContain("Vous avez été engagé(e)");
    expect(docs.solde).toContain("remis à l'intéressé(e)");
  });
});

describe("les modèles RH disent ce qui manque, sans l'inventer", () => {
  it("société : SIREN d'abord, SIRET à défaut, et rien quand les deux manquent", () => {
    const cdiDe = (e: Partial<Employer>, p: Person = homme) =>
      texte(cdiDoc({ ...em, ...e }, p, cdi, { team: "Salle" }, NOW));
    expect(cdiDe({})).toContain("immatriculée au RCS NANTERRE sous le numéro 987654321,");
    expect(cdiDe({ siren: null, siret: "12345678900011", rcsCity: null })).toContain(
      "immatriculée au RCS PARIS sous le numéro 123456789,",
    );
    expect(cdiDe({ siren: null, siret: null })).not.toContain("immatriculée");
    // Organisme connu, numéro inconnu : la phrase s'arrête à l'organisme.
    expect(cdiDe({})).toContain("à l'organisme suivant : URSSAF Île-de-France.");
    expect(cdiDe({ urssaf: null })).not.toContain("à l'organisme suivant");
    expect(cdiDe({ representativeName: null, representativeCivility: null })).toContain("représentée par ____________");
    expect(cdiDe({}, { ...homme, address: null })).toContain("Adresse : ____________");
    expect(cdiDe({})).toContain("Numéro de sécurité sociale : en cours d'attribution");
    // Ni retraite ni prévoyance connues : pas d'article ; une seule des deux : seulement celle-là.
    expect(cdiDe({})).not.toContain("RETRAITE & PRÉVOYANCE");
    const retraite = cdiDe({ pensionFund: "Caisse fictive" });
    expect(retraite).toContain("La caisse de retraite dont dépendra DURAND est Caisse fictive.");
    expect(retraite).not.toContain("régime de prévoyance complémentaire auprès");
    const prevoyance = cdiDe({ welfareFund: "Prévoyance fictive" });
    expect(prevoyance).toContain("auprès de Prévoyance fictive");
    expect(prevoyance).not.toContain("La caisse de retraite dont");
  });

  it("naissance : lieu, pays et nationalité seulement s'ils sont connus", () => {
    const ne = (p: Partial<Person>) => texte(cdiDoc(em, { ...homme, ...p }, cdi, { team: "Salle" }, NOW));
    expect(ne({ birthPlace: null, birthCountry: null, nationality: null })).toContain("\nNé le 12 mai 1990\n");
    expect(ne({ birthDate: null })).not.toMatch(/\bNé le/);
  });

  it("salaire et durée absents : des blancs à remplir, jamais un montant", () => {
    const t = texte(
      cdiDoc(em, homme, { ...cdi, monthlyGross: null, hourlyRateGross: null, weeklyHours: null }, { team: null }, NOW),
    );
    expect(t).toContain("Salaire brut mensuel : ____________ €");
    expect(t).toContain("La durée du travail est fixée par le planning communiqué par l'Employeur");
    expect(t).not.toContain("majorations applicables aux heures supplémentaires");
    const e = texte(extraDoc(em, homme, { ...extra, endDate: null }, { team: "Salle" }, NOW));
    expect(e).toContain("Taux horaire brut : ____________ €");
    expect(e).toContain("conclu pour la journée du 1er février 2026.");
    expect(e).toContain("La caisse de retraite complémentaire dont dépendra DURAND est ____________.");
  });

  it("taux horaire seul : le salaire du mois est calculé et le taux rappelé", () => {
    const t = texte(cdiDoc(em, homme, { ...cdi, monthlyGross: null, hourlyRateGross: "13" }, { team: "Salle" }, NOW));
    expect(t).toMatch(/taux horaire brut de 13,00\s€/);
    expect(texte(cdiDoc(em, homme, { ...cdi, hourlyRateGross: "13" }, { team: "Salle" }, NOW))).not.toContain(
      "taux horaire brut de",
    );
  });

  it("extra : durée de la vacation lue seulement si c'est un nombre d'heures", () => {
    const de = (h: string | null) =>
      texte(extraDoc(em, homme, extra, { team: "Salle", vacationHours: h }, NOW)).match(/fixée à (.*) heures/)?.[1];
    expect(de("6.5")).toBe("6,5");
    expect(de("10")).toBe("10");
    expect(de("beaucoup")).toBe("8");
    expect(de("123")).toBe("8");
    expect(de(null)).toBe("8");
  });
});

describe("les courriers RH", () => {
  it("chaque avertissement porte son rang et son objet", () => {
    const de = (kind: "retard" | "vol" | "autre", rank: 1 | 2 | 3) =>
      texte(warningDoc(em, homme, { kind, rank, date: "2026-11-20", detail: "fait fictif." }, NOW));
    expect(de("vol", 1)).toContain("constitue un premier avertissement");
    expect(de("vol", 1)).toContain("Objet : Avertissement — Vol\n");
    expect(de("autre", 3)).toContain("constitue un troisième avertissement");
    expect(de("autre", 3)).toContain("Objet : Avertissement\n");
    // Le point final de la description ne casse pas la parenthèse ; sans description, pas de parenthèse vide.
    expect(de("retard", 1)).toContain("le 20 novembre 2026 (fait fictif), sans");
    expect(tous(homme).avertissement).toContain("le 20 novembre 2026, sans justification");
  });

  it("fin d'essai : prolongation pour absence, au singulier comme au pluriel", () => {
    const de = (days: number) =>
      texte(trialEndDoc(em, homme, cdi, "2027-01-15", NOW, null, { end: "2026-04-10", days }));
    expect(de(1)).toContain("prolongée de 1 jour, durée");
    expect(de(10)).toContain("prolongée de 10 jours, durée de la suspension de votre contrat, jusqu'au 10 avril 2026.");
    // Prolongé, l'essai ne va plus « au-delà de son terme initial » : il va au-delà de son terme.
    expect(de(10)).toContain("au-delà de son terme.");
    expect(texte(trialEndDoc(em, homme, cdi, "2027-01-15", NOW))).toContain("au-delà de son terme initial.");
    expect(texte(trialEndDoc(em, homme, { ...cdi, kind: "cdd" }, "2027-01-15", NOW))).toContain(
      "un contrat de travail à durée déterminée",
    );
  });

  it("avenant de durée : « en raison de l'augmentation » seulement quand la durée augmente", () => {
    const vers = (h: string) =>
      texte(hoursAmendmentDoc(em, homme, cdi, cdi, { ...suivant, weeklyHours: h, monthlyGross: null }, NOW));
    expect(vers("42")).toContain("En raison de l'augmentation de sa durée du travail, la rémunération du salarié");
    expect(vers("35")).toContain("\nLa rémunération du salarié est modifiée");
    expect(vers("35")).not.toContain("inclut les majorations");
    expect(vers("39")).not.toContain("En raison de l'augmentation");
    expect(vers("42")).toContain("Nouveau salaire brut mensuel : ____________ €");
  });

  it("avenant d'intitulé : renvoie au contrat de départ quand il n'y a pas eu d'avenant", () => {
    const t = tous(homme).intitule;
    expect(t).toContain("fixées par le contrat de travail du 1er février 2026, restent inchangées");
    expect(t).toContain("du contrat de travail initial, non modifiées");
  });
});

describe("reçu pour solde de tout compte", () => {
  const recu = (amounts: Record<string, D>, contractKind = "cdi") =>
    texte(
      finalSettlementDoc(
        em,
        homme,
        { hiredOn: "2026-02-01", endDate: "2026-11-30", position: "Chef de rang", contractKind, amounts },
        NOW,
      ),
    );

  it("additionne les montants saisis et ne montre que ces lignes", () => {
    const t = recu({ salaire: new D("1850.40"), conges: new D("612.35") });
    // 1 850,40 + 612,35 = 2 462,75.
    expect(t).toMatch(
      /la somme brute de 2\s462,75\s€ \(deux-mille-quatre-cent-soixante-deux euros et soixante-quinze centimes\)/,
    );
    expect(t).toMatch(/Total \| 2\s462,75\s€/);
    expect(t).toMatch(/congés payés \| 612,35\s€/);
    expect(t).not.toContain("licenciement ou de rupture");
    expect(t).not.toContain("Projet : montants");
  });

  it("sans montant : un projet avec toutes les lignes en blanc, aucun total à zéro", () => {
    expect(settlementTotal({})).toBeNull();
    const t = recu({});
    expect(t).toContain("Projet : montants à reporter du dernier bulletin de paie");
    expect(t).toContain("Indemnité de licenciement ou de rupture | ……………… €");
    expect(t).toContain("Total | ……………… €");
    expect(t).not.toMatch(/0,00/);
  });

  it("nomme le bon contrat", () => {
    expect(recu({})).toContain("contrat de travail à durée indéterminée,");
    expect(recu({}, "extra")).toContain("contrat de travail à durée déterminée d'usage,");
    expect(recu({}, "cdd")).toContain("contrat de travail à durée déterminée,");
  });
});

describe("montants en toutes lettres (orthographe rectifiée)", () => {
  it.each([
    ["0.50", "zéro euro et cinquante centimes"],
    ["1", "un euro"],
    ["1.01", "un euro et un centime"],
    ["19", "dix-neuf euros"],
    ["20", "vingt euros"],
    ["21", "vingt-et-un euros"],
    ["61", "soixante-et-un euros"],
    ["70", "soixante-dix euros"],
    ["72", "soixante-douze euros"],
    ["80", "quatre-vingts euros"],
    ["81", "quatre-vingt-un euros"],
    ["91", "quatre-vingt-onze euros"],
    ["99", "quatre-vingt-dix-neuf euros"],
    ["100", "cent euros"],
    ["101", "cent-un euros"],
    ["200", "deux-cents euros"],
    ["999", "neuf-cent-quatre-vingt-dix-neuf euros"],
    ["1000", "mille euros"],
    ["2000", "deux-mille euros"],
    // « cent » et « vingt » ne prennent pas de s devant « mille ».
    ["80000", "quatre-vingt-mille euros"],
    ["200000", "deux-cent-mille euros"],
  ])("%s €", (montant, lettres) => {
    expect(amountInWords(new D(montant))).toBe(lettres);
  });
});

describe("poste, lieu et relevé", () => {
  it.each([
    ["Barman", null, "salle"],
    ["Maître d'hôtel", null, "salle"],
    ["Hôtesse", null, "salle"],
    ["Pâtissier", null, "cuisine"],
    ["Second", null, "cuisine"],
    ["Chef", null, "cuisine"],
    ["Apprenti", "Cuisine", "cuisine"],
    ["Apprenti", "Bar", "salle"],
    ["Apprenti", null, "polyvalent"],
  ])("%s, équipe %s : %s", (poste, equipe, famille) => {
    expect(jobFamily(poste, equipe)).toBe(famille);
  });

  it("ville du Mans : « Au Mans », et un blanc quand la ville manque", () => {
    expect(placeAndTime({ ...em, city: "Le Mans" }, NOW)).toBe("Au Mans le 28 novembre 2026 à 17h20");
    expect(placeAndTime({ ...em, city: null }, NOW)).toContain("____________");
  });

  it("le relevé d'heures nomme le mois, la personne et le restaurant", () => {
    const t = texte(
      timesheetDoc(em, homme, "2026-11", [], { contractLabel: null, position: "Chef de rang", until: null }, NOW),
    );
    expect(t).toMatch(/novembre 2026 · DURAND Paul · Chef de rang/i);
    expect(t).toContain("Exemple Restauration · Le Bistrot Exemple, 1 rue de l'Exemple 75000 Paris");
  });
});
