import { describe, expect, it } from "vitest";
import { D } from "@/lib/finance";
import {
  amendmentChanges,
  contractDoc,
  missingFor,
  trialRenewalBlocked,
  type ContractData,
  type Employer,
  type Person,
} from "@/lib/team/documents";
import {
  advanceRequestDoc,
  amountInWords,
  cdiDoc,
  displayName,
  extraDoc,
  hoursAmendmentDoc,
  jobFamily,
  placeAndTime,
  renewedTrialEnd,
  titleAmendmentDoc,
  effectiveTrialEnd,
  trialEndDoc,
  trialLength,
  trialNotice,
  trialRenewalDoc,
  warningDoc,
  workAttestationDoc,
} from "@/lib/team/templates";
import { renderPdf } from "@/lib/documents/pdf";

// Données fictives uniquement.
const em: Employer = {
  companyName: "Exemple Restauration",
  legalForm: "SAS",
  siren: null,
  siret: "12345678900011",
  apeCode: "5610A",
  establishmentName: "Le Bistrot Exemple",
  address: "1 rue de l'Exemple 75000 Paris",
  city: "Paris",
  representativeName: "DUPONT Alex",
  representativeTitle: "co-gérant",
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
  firstName: "Lucie",
  lastName: "Martin",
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
  position: "Serveuse",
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
const text = (bs: { kind: string; text?: string; items?: string[]; left?: string[]; right?: string[] }[]) =>
  bs.map((b) => b.text ?? b.items?.join("\n") ?? [...(b.left ?? []), ...(b.right ?? [])].join("\n")).join("\n");

describe("modèles du porteur", () => {
  it("outils : nom, lieu et heure, famille de poste, période d'essai, montant en lettres", () => {
    expect(displayName(p)).toBe("MARTIN Lucie");
    expect(placeAndTime(em, NOW)).toBe("À Paris le 28 novembre 2026 à 17h20");
    expect(jobFamily("Serveuse", "Salle")).toBe("salle");
    expect(jobFamily("Commis de cuisine", "Cuisine")).toBe("cuisine");
    expect(jobFamily("Employé polyvalent", "Salle")).toBe("polyvalent");
    expect(jobFamily("Plongeur", null)).toBe("cuisine");
    expect(trialLength("2026-02-01", "2026-03-31")).toBe("2 mois");
    expect(trialLength("2026-01-31", "2026-03-30")).toBe("2 mois");
    // Prévenance de l'employeur (L1221-25) et renouvellement signé à temps, une seule fois (C02-155, C02-156).
    expect(trialNotice("2026-03-01", "2026-03-08")).toEqual({ label: "24 heures", until: "2026-03-09" });
    expect(trialNotice("2026-03-01", "2026-03-09")).toEqual({ label: "48 heures", until: "2026-03-11" });
    expect(trialNotice("2026-03-01", "2026-04-01")).toEqual({ label: "2 semaines", until: "2026-04-15" });
    expect(trialNotice("2026-03-01", "2026-06-01")).toEqual({ label: "1 mois", until: "2026-07-01" });
    const c = { kind: "cdi", category: "employe", startDate: "2026-02-01", trialEndDate: "2026-03-31" };
    expect(effectiveTrialEnd(c, "2026-03-31")).toBe("2026-05-31");
    expect(effectiveTrialEnd(c, "2026-04-01")).toBe("2026-03-31");
    expect(effectiveTrialEnd({ ...c, trialEndDate: "2026-05-31" }, "2026-03-20")).toBe("2026-05-31");
    // Contrat commencé un 31, mois d'arrivée plus court : l'essai finit au dernier jour du mois (C02-154).
    expect(trialLength("2026-12-31", "2027-02-28")).toBe("2 mois");
    expect(renewedTrialEnd("2026-12-31", "2027-02-28")).toBe("2027-04-30");
    expect(trialLength("2026-02-01", "2026-02-15")).toBe("15 jours");
    expect(renewedTrialEnd("2026-02-01", "2026-03-31")).toBe("2026-05-31");
    expect(renewedTrialEnd("2026-02-01", "2026-02-15")).toBe("2026-03-02");
    expect(amountInWords(new D("250"))).toBe("deux-cent-cinquante euros");
    expect(amountInWords(new D("1080.50"))).toBe("mille-quatre-vingts euros et cinquante centimes");
    expect(amountInWords(new D("71"))).toBe("soixante-et-onze euros");
  });

  it("CDI 39 h : clauses du modèle, société et salariée remplies, accords au féminin, ALTAIR au lieu de l'ancien logiciel", () => {
    const t = text(cdiDoc(em, p, base, { team: "Salle" }, NOW));
    expect(t).toContain("CDI — Serveuse — Temps plein 39 heures");
    expect(t).toContain("La Société Exemple Restauration,");
    expect(t).toContain(
      "immatriculée au RCS PARIS sous le numéro 123456789, représentée par Monsieur DUPONT Alex agissant en qualité de co-gérant",
    );
    expect(t).toContain("URSSAF Île-de-France, sous le numéro 000000000000000000");
    expect(t).toContain("Née le 1er mars 1995 à Lyon, de nationalité française");
    expect(t).toContain("Numéro de sécurité sociale : 2 95 03 69 123 456 78");
    expect(t).toContain("en qualité de SERVEUSE à compter du 1er février 2026");
    expect(t).toContain(
      "La période d'essai sera d'une durée de 2 mois, renouvelable 1 fois pour 2 mois supplémentaires.",
    );
    expect(t).toContain("Développement commercial");
    expect(t).toContain("39 heures, soit 169 heures par mois, majorations pour heures supplémentaires incluses");
    expect(t).toMatch(/Salaire brut mensuel : 2\s100,00\s€/);
    expect(t).toContain("2,08 jours ouvrés");
    expect(t).toContain("La caisse de retraite dont dépendra MARTIN est Caisse retraite fictive");
    expect(t).toContain("le logiciel ALTAIR");
    expect(t).not.toMatch(/Combo/i);
    expect(t).toContain("est informée");
    expect(t).toContain("La Salariée");
    expect(t).toContain("ARTICLE 17 — OUTILS NUMÉRIQUES ET SIGNATURE ÉLECTRONIQUE");
  });

  it("CDI 35 h, 42 h et temps partiel ; missions selon le poste", () => {
    const t35 = text(cdiDoc(em, p, { ...base, weeklyHours: "35" }, { team: "Salle" }, NOW));
    expect(t35).toContain("La durée mensuelle du travail est fixée à 151,67 heures, soit 35 heures par semaine.");
    expect(t35).not.toContain("majorations pour heures supplémentaires incluses");
    const t42 = text(
      cdiDoc(em, p, { ...base, weeklyHours: "42", position: "Commis de cuisine" }, { team: "Cuisine" }, NOW),
    );
    expect(t42).toContain("42 heures, soit 182 heures par mois");
    expect(t42).toContain("Production culinaire");
    expect(t42).not.toContain("Développement commercial");
    const tp = text(
      cdiDoc(em, p, { ...base, weeklyHours: "24", position: "Employée polyvalente" }, { team: "Salle" }, NOW),
    );
    expect(tp).toContain("Temps partiel 24 heures");
    expect(tp).toContain("Bar et service des boissons");
    expect(tp).toContain("heures complémentaires");
    expect(text(cdiDoc(em, p, { ...base, trialEndDate: null }, { team: "Salle" }, NOW))).not.toContain(
      "période d'essai",
    );
  });

  it("39 h payées au taux horaire : les quatre heures majorées sont dans le salaire écrit (C02-328)", () => {
    const c = { ...base, weeklyHours: "39", monthlyGross: null, hourlyRateGross: "13" };
    // (35 + 4 × 1,10) × 52 ÷ 12 × 13 = 2 219,53, et non 13 × 169 = 2 197.
    const cdi = text(cdiDoc(em, p, c, { team: "Salle" }, NOW));
    expect(cdi).toMatch(/Salaire brut mensuel : 2\s219,53\s€/);
    expect(cdi).toContain("Ce salaire brut inclut les majorations");
    const less = { ...c, weeklyHours: "35", startDate: "2026-06-01" };
    const h = text(hoursAmendmentDoc(em, p, c, c, less, NOW));
    expect(h).toMatch(/Ancien salaire brut mensuel : 2\s219,53\s€/);
    expect(h).toMatch(/Nouveau salaire brut mensuel : 1\s971,67\s€/);
  });

  it("CDD d'usage extra : salle (chef de rang) et cuisine (chef de partie)", () => {
    const x = {
      ...base,
      kind: "extra",
      endDate: "2026-12-31",
      trialEndDate: null,
      monthlyGross: null,
      hourlyRateGross: "13.5",
      weeklyHours: null,
    };
    const salle = text(extraDoc(em, p, { ...x, position: "Chef de rang" }, { team: "Salle" }, NOW));
    expect(salle).toContain("CDD d'usage — Extra — Chef de rang");
    expect(salle).toContain("du 1er février 2026 au 31 décembre 2026");
    expect(salle).toContain("Gérer un rang de manière autonome");
    expect(salle).toMatch(/Taux horaire brut : 13,50\s€/);
    expect(salle).toContain("fixée à 8 heures");
    const cuisine = text(
      extraDoc(em, p, { ...x, position: "Chef de partie" }, { team: "Cuisine", vacationHours: "6" }, NOW),
    );
    expect(cuisine).toContain("Encadrer et former les commis de cuisine");
    expect(cuisine).toContain("fixée à 6 heures");
    expect(text(extraDoc(em, p, { ...x, position: "Commis de cuisine" }, { team: "Cuisine" }, NOW))).not.toContain(
      "Encadrer et former",
    );
  });

  it("attestation de travail : essai en cours, terminé, départ", () => {
    const info = { hiredOn: "2026-02-01", position: "Serveuse", trialEndDate: "2026-03-31", endDate: null };
    expect(text(workAttestationDoc(em, p, info, "2026-03-01", NOW))).toContain("se trouve toujours en période d'essai");
    const after = text(workAttestationDoc(em, p, info, "2026-11-28", NOW));
    expect(after).toContain("n'est plus en période d'essai, celle-ci ayant été validée à son terme");
    expect(after).toContain("Je soussigné Monsieur DUPONT Alex");
    expect(after).toContain(
      "est employée au sein de notre établissement depuis le 1er février 2026, en qualité de Serveuse",
    );
    expect(text(workAttestationDoc(em, p, { ...info, endDate: "2026-10-31" }, "2026-11-28", NOW))).toContain(
      "du 1er février 2026 au 31 octobre 2026",
    );
  });

  it("avenant à temps partiel : la répartition par jour est écrite, ou demandée (C02-127)", () => {
    const part = { ...base, id: "c2", startDate: "2026-07-01", weeklyHours: "24", monthlyGross: "1300" };
    const days = "mardi au vendredi, 6 h par jour";
    const h = text(hoursAmendmentDoc(em, p, base, base, { ...part, partTimeSchedule: days }, NOW));
    expect(h).toContain(`répartie entre les jours de la semaine comme suit : ${days}`);
    expect(h).toContain("L3123-11");
    expect(amendmentChanges(base, { ...part, partTimeSchedule: days }).join(" ")).toContain(days);
    expect(missingFor("avenant", em, p, part, base).join(" ")).toContain("L3123-6");
    expect(missingFor("avenant", em, p, { ...part, partTimeSchedule: days }, base)).toEqual([]);
    // Un avenant qui ne touche ni la durée ni la répartition n'est pas bloqué, un temps plein non plus.
    expect(missingFor("avenant", em, p, { ...part, position: "Cheffe de rang" }, part)).toEqual([]);
    expect(missingFor("avenant", em, p, { ...base, weeklyHours: "42" }, base)).toEqual([]);
    // Répartition seule modifiée : l'avenant le dit, au lieu de « Aucune modification de fond ».
    expect(
      amendmentChanges({ ...part, partTimeSchedule: days }, { ...part, partTimeSchedule: "lundi au jeudi, 6 h" }),
    ).toHaveLength(1);
  });

  it("essai non renouvelable au niveau I, échelon 1 et en CDD (C02-128)", () => {
    expect(trialRenewalBlocked(base)).toBeNull();
    expect(trialRenewalBlocked({ ...base, step: "1" })).toMatch(/art\. 13/);
    expect(trialRenewalBlocked({ ...base, kind: "cdd" })).toMatch(/durée déterminée/);
    expect(text(cdiDoc(em, p, base, { team: "Salle" }, NOW))).toContain("renouvelable 1 fois pour 2 mois");
    expect(text(cdiDoc(em, p, { ...base, step: "1" }, { team: "Salle" }, NOW))).not.toContain("renouvelable");
  });

  it("avenants : durée et rémunération, intitulé de poste", () => {
    const next = { ...base, id: "c2", startDate: "2026-07-01", weeklyHours: "42", monthlyGross: "2350" };
    const h = text(hoursAmendmentDoc(em, p, base, base, next, NOW));
    expect(h).toContain("Ancienne durée du travail : 169 heures par mois (39 heures par semaine)");
    expect(h).toContain("Nouvelle durée du travail : 182 heures par mois (42 heures par semaine)");
    expect(h).toMatch(/Nouveau salaire brut mensuel : 2\s350,00\s€/);
    expect(h).toContain("En raison de l'augmentation de sa durée du travail");
    const t = text(
      titleAmendmentDoc(
        em,
        p,
        base,
        next,
        { ...next, id: "c3", startDate: "2026-09-01", position: "Cheffe de rang" },
        NOW,
      ),
    );
    expect(t).toContain("Intitulé de poste actuel : Serveuse");
    expect(t).toContain("Nouvel intitulé de poste : Cheffe de rang");
    expect(t).toContain("fixées par l'avenant du 1er juillet 2026");
    expect(t).toContain("demeure calculée depuis le 1er février 2026");
  });

  it("courriers : avertissements, fin et renouvellement d'essai, acompte", () => {
    const r = text(
      warningDoc(em, p, { kind: "retard", rank: 2, date: "2026-11-20", detail: "retard de 40 minutes" }, NOW),
    );
    expect(r).toContain("Objet : Avertissement — Retards répétés");
    expect(r).toContain("deuxième avertissement");
    expect(r).toContain("présentée en retard");
    expect(r).toContain("le 20 novembre 2026 (retard de 40 minutes)");
    expect(r).toContain("l'application ALTAIR");
    const v = text(
      warningDoc(
        em,
        p,
        { kind: "vol", rank: 1, date: "2026-11-20", detail: "Une bouteille fictive emportée sans autorisation." },
        NOW,
      ),
    );
    expect(v).toContain("Une bouteille fictive emportée");
    expect(v).toContain("pouvant aller jusqu'au licenciement, ainsi que");
    const f = text(trialEndDoc(em, p, base, "2026-03-10", NOW));
    expect(f).toContain("d'une durée de 2 mois, devait initialement prendre fin le 31 mars 2026");
    expect(f).toContain("prendra fin le 10 mars 2026 au soir");
    // Prévenance trop courte : la lettre annonce l'indemnité au lieu d'affirmer que le délai est tenu (C02-156).
    const short = text(trialEndDoc(em, p, base, "2026-02-16", new Date("2026-02-15T10:00:00Z"), "2026-05-31"));
    expect(short).toContain("Elle a été renouvelée, avec votre accord, jusqu'au 31 mai 2026.");
    expect(short).toContain("délai de prévenance de 48 heures");
    expect(short).toContain("jusqu'au 17 février 2026, indemnité de congés payés comprise");
    expect(short).not.toContain("Conformément au délai de prévenance applicable");
    const n = text(trialRenewalDoc(em, p, base, NOW));
    expect(n).toContain("arrivant à échéance le 31 mars 2026, est renouvelée pour une durée de 2 mois");
    expect(n).toContain("Elle prendra fin le 31 mai 2026.");
    const a = text(
      advanceRequestDoc(
        em,
        p,
        { position: "Serveuse", hiredOn: "2026-02-01", amount: new D("300"), month: "2026-12" },
        NOW,
      ),
    );
    expect(a).toContain("LA SALARIÉE DEMANDERESSE");
    expect(a).toMatch(/Montant demandé : 300,00\s€/);
    expect(a).toContain("trois-cents euros");
    expect(a).toContain("Au titre du mois de : décembre 2026");
    // C02-129 : l'acompte de quinzaine est un droit (L3242-1).
    expect(a).toContain("L3242-1");
    expect(a).not.toContain("ne constitue pas un droit");
    expect(text(advanceRequestDoc(em, p, { position: null, hiredOn: null, amount: null, month: null }, NOW))).toContain(
      "……",
    );
  });

  it("chaque modèle produit un PDF valide", async () => {
    for (const blocks of [
      cdiDoc(em, p, base, { team: "Salle" }, NOW),
      extraDoc(em, p, { ...base, kind: "extra", endDate: "2026-02-01" }, { team: "Salle" }, NOW),
      warningDoc(em, p, { kind: "autre", rank: 3, date: "2026-11-20", detail: "Faits fictifs décrits ici." }, NOW),
    ]) {
      const pdf = await renderPdf(blocks, { title: "t", author: "a" });
      expect(Buffer.from(pdf.slice(0, 5)).toString()).toBe("%PDF-");
    }
  });
  it("RH-003 (audit 13/12/2026) : vidéo selon les caméras, temps partiel réparti, caisse de retraite dans le CDD", () => {
    const cdi = (e: Employer) => text(cdiDoc(e, p, base, { team: "Salle" }, NOW));
    expect(cdi(em)).toContain("CAMÉRAS DE SURVEILLANCE");
    expect(cdi({ ...em, videoSurveillance: "non" })).not.toContain("vidéosurveillance");
    expect(cdi({ ...em, videoSurveillance: null })).toContain("vidéosurveillance");
    const part = { ...base, weeklyHours: "20", monthlyGross: null, hourlyRateGross: "12" };
    expect(missingFor("contrat", em, p, part).some((m) => m.includes("L3123-6"))).toBe(true);
    const filled = { ...part, partTimeSchedule: "mardi au vendredi, 5 h par jour, de 11 h à 16 h" };
    expect(missingFor("contrat", em, p, filled)).toEqual([]);
    const t = text(cdiDoc(em, p, filled, { team: "Salle" }, NOW));
    expect(t).toContain("comme suit : mardi au vendredi, 5 h par jour, de 11 h à 16 h.");
    expect(t).toContain("7 jours ouvrés à l'avance (C. trav. L3123-11)");
    expect(
      text(contractDoc(em, p, { ...filled, kind: "cdd", endDate: "2026-06-30", cddReason: "accroissement" })),
    ).toContain("comme suit : mardi au vendredi");
    const x = {
      ...base,
      kind: "extra",
      endDate: "2026-12-31",
      trialEndDate: null,
      monthlyGross: null,
      hourlyRateGross: "13.5",
      weeklyHours: null,
    };
    const extra = text(extraDoc(em, p, x, { team: "Salle" }, NOW));
    expect(extra).toContain(
      "La caisse de retraite complémentaire dont dépendra MARTIN est Caisse retraite fictive, 1 rue Fictive 75000 Paris. L'organisme de prévoyance est Prévoyance fictive.",
    );
    expect(missingFor("contrat", { ...em, pensionFund: null }, p, x).some((m) => m.includes("L1242-12"))).toBe(true);
  });
});

describe("rédaction conforme au droit français, HCR (Jonas 13/12/2026)", () => {
  const bad = [
    /autorise la Société à collecter/,
    /cadre public comme privé/,
    /tâches ménagères/,
    /pour faute grave\./,
    /sera de nature à constituer une faute grave/,
    /demande expressément à bénéficier de cette dispense/,
    /règlement intérieur de l'établissement/,
    /adaptée ou prolongée/,
  ];
  it("CDI, extra et avertissements sans clause à risque", () => {
    const docs = [
      text(cdiDoc(em, p, base, { team: "Salle" }, NOW)),
      text(
        extraDoc(em, p, { ...base, kind: "extra", endDate: "2026-02-01" }, { team: "Salle", vacationHours: "6" }, NOW),
      ),
      text(warningDoc(em, p, { kind: "retard", date: "2026-02-10", detail: null } as never, NOW)),
      text(warningDoc(em, p, { kind: "vol", date: "2026-02-10", detail: "fait fictif" } as never, NOW)),
    ];
    for (const d of docs) for (const r of bad) expect(d, String(r)).not.toMatch(r);
    expect(docs[0]).toContain("RGPD, art. 6.1 b et c");
    expect(docs[1]).toContain("en fait la demande écrite à la Société");
  });
  it("caméras : « non » rend la clause sans objet, même dans une trame", async () => {
    const { legalWording } = await import("@/lib/team/documents");
    expect(
      legalWording("Le Salarié est informé que l'établissement est équipé de caméras de vidéo protection.", {
        videoSurveillance: "non",
      }),
    ).toBe("Sans objet : l'établissement n'est pas équipé de caméras de vidéoprotection.");
    expect(
      legalWording("Le Salarié est informé que l'établissement est équipé de caméras de vidéo protection.", {
        videoSurveillance: null,
      }),
    ).toContain("équipé de caméras");
  });
});
