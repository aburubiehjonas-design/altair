import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { R, p, run, trame } from "../fixtures/trame-docx";
import { TrameError, parseTrame, trameBlocks, trameDocx, trameMissing } from "@/lib/team/contract-trames";
import type { ContractData, Employer, Person } from "@/lib/team/documents";

const em: Employer = {
  companyName: "SAS Exemple",
  legalForm: "SAS",
  siren: "123456789",
  siret: null,
  apeCode: null,
  establishmentName: "Bistrot Test",
  address: "1 rue de Test, 75001 Paris",
  city: "Paris",
  representativeName: "Alex Martin",
  representativeTitle: "Président",
  representativeCivility: "Madame",
  rcsCity: "Lyon",
  urssafNumber: "117000000",
  mobilityArea: null,
  urssaf: "Île-de-France",
  pensionFund: null,
  healthInsurer: null,
  welfareFund: null,
  occupationalHealth: null,
};
const person: Person = {
  gender: "F",
  firstName: "Camille",
  lastName: "Durand",
  birthName: "Durand",
  birthDate: "1998-04-02",
  birthPlace: "Lyon",
  birthCountry: "France",
  nationality: "française",
  address: "2 rue Exemple, 75002 Paris",
  workPermitType: null,
  workPermitNumber: null,
  workPermitExpiry: null,
  socialSecurity: "2 98 04 69 123 456 78",
};
const contract = (weeklyHours: string): ContractData => ({
  id: "c",
  kind: "cdi",
  startDate: "2027-01-04",
  endDate: null,
  trialEndDate: null,
  position: "Responsable hôtesse",
  level: "II",
  step: "2",
  category: "employe",
  weeklyHours,
  hourlyRateGross: null,
  monthlyGross: "2300.00",
  cddReason: null,
  replacedPerson: null,
  mealBenefit: null,
});
const input = (h = "42", over: Partial<{ person: Person; employer: Employer }> = {}) => ({
  employer: over.employer ?? em,
  person: over.person ?? person,
  contract: contract(h),
  today: "2026-12-08",
  trameTitle: "Chef Hôtesse",
});
const text = (blocks: ReturnType<typeof trameBlocks>) =>
  blocks
    .map((b) =>
      "text" in b
        ? b.text
        : b.kind === "list"
          ? b.items.join("\n")
          : b.kind === "signatures"
            ? [...b.left, ...b.right].join("\n")
            : "",
    )
    .join("\n");

describe("trames de contrats de l'avocat (v0.268)", () => {
  it("reconnaît le poste de la trame et le relie à la liste ALTAIR", () => {
    const t = parseTrame(trame());
    expect(t).toMatchObject({
      trameTitle: "Chef Hôtesse",
      position: "Responsable hôtesse",
      classification: "Employé – Niveau II – Échelon 2",
      baseHours: "42",
      unknown: [],
      classificationMismatch: null,
    });
  });

  it("refuse une zone rouge inconnue", () => {
    expect(parseTrame(trame(p(run("Prime : "), R("[montant de la prime]")))).unknown).toEqual([
      "[montant de la prime]",
    ]);
  });

  it("remplit toutes les zones rouges (42 h)", () => {
    const t = text(trameBlocks(trame(), input()));
    expect(t).toContain("À Paris le 8 décembre 2026");
    expect(t).toContain("La Société SAS Exemple,");
    expect(t).toContain(
      "Bistrot Test, 1 rue de Test, 75001 Paris, immatriculée au RCS LYON sous le numéro 123456789, représentée par Madame Alex Martin agissant en qualité de président.",
    );
    expect(t).toContain("URSSAF Île-de-France, sous le numéro 117000000.");
    expect(t).toContain("Adresse : 2 rue Exemple, 75002 Paris");
    expect(t).toContain("Né le 2 avril 1998 à Lyon en France de nationalité française");
    expect(t).toContain("en qualité de RESPONSABLE HÔTESSE à compter du 4 janvier 2027");
    expect(t).toContain(
      "DURAND Camille est embauché en qualité de Responsable hôtesse dans la catégorie : Employé – Niveau II – Échelon 2.",
    );
    expect(t).toContain(
      "fixée à 42 heures, soit 182 heures par mois, majorations pour heures supplémentaires incluses",
    );
    expect(t).toContain("Salaire brut mensuel : 2 300,00");
    expect(t).toContain("Ce salaire brut inclut les majorations");
    expect(t).toContain("exerce ses fonctions au sein de l'établissement Bistrot Test, 1 rue de Test, 75001 Paris.");
    expect(t).toContain("application ALTAIR");
    expect(t).toContain("CDI — Responsable hôtesse — Temps plein 42 heures");
    expect(t).not.toMatch(/\[|NOM Prénom|Combo|à définir/);
  });

  it("adapte la durée : 39 h (169 h) et 35 h (151,67 h, sans heures supplémentaires incluses)", () => {
    const t39 = text(trameBlocks(trame(), input("39")));
    expect(t39).toContain(
      "fixée à 39 heures, soit 169 heures par mois, majorations pour heures supplémentaires incluses",
    );
    expect(t39).toContain("(39 heures par semaine)");
    const t35 = text(trameBlocks(trame(), input("35")));
    expect(t35).toContain("fixée à 35 heures, soit 151,67 heures par mois, conformément");
    expect(t35).not.toContain("majorations");
    expect(t35).toContain("Temps plein 35 heures");
  });

  it("bloque s'il manque une information, et hors 35, 39 ou 42 h", () => {
    const sans = { ...person, birthPlace: null, socialSecurity: null };
    expect(() => trameBlocks(trame(), input("42", { person: sans }))).toThrow(
      /Lieu de naissance du salarié.*Numéro de sécurité sociale/,
    );
    expect(trameMissing(trame(), input("42", { employer: { ...em, urssafNumber: null } }))).toEqual([
      "Numéro de cotisant URSSAF (Administration › établissement)",
    ]);
    expect(() => trameBlocks(trame(), input("24"))).toThrow(TrameError);
  });

  it("met les signatures en deux colonnes, nom du salarié sous « Le Salarié »", () => {
    const sig = trameBlocks(trame(), input()).find((b) => b.kind === "signatures");
    expect(sig).toMatchObject({
      left: ["Pour la Société", "Agissant en qualité de président"],
      right: ["Le Salarié", "DURAND Camille"],
    });
  });

  it("Word rempli : zones rouges remplacées et repassées en noir, en-tête compris", () => {
    const files = unzipSync(trameDocx(trame(), input("39")));
    const doc = strFromU8(files["word/document.xml"]!);
    expect(doc).not.toContain("FF0000");
    expect(doc).toContain("DURAND Camille");
    expect(doc).toContain("169 heures");
    expect(doc).not.toMatch(/\[[^\]<]+\]/);
    expect(strFromU8(files["word/header1.xml"]!)).toContain("CDI Responsable hôtesse");
  });
});
