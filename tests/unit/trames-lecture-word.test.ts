import { describe, expect, it } from "vitest";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { R, p, run, trame } from "../fixtures/trame-docx";
import {
  TRAME_WEEKLY_HOURS,
  paragraphs,
  parseTrame,
  trameBlocks,
  trameDocx,
  trameMissing,
} from "@/lib/team/contract-trames";
import type { ContractData, Employer, Person } from "@/lib/team/documents";

// Données et trames fictives uniquement.
const em: Employer = {
  companyName: "SAS Exemple",
  legalForm: "SAS",
  siren: null,
  siret: "12345678900011",
  apeCode: null,
  establishmentName: "Bistrot Test",
  address: "1 rue de Test, 75001 Paris",
  city: "Paris",
  representativeName: "Alex Martin",
  representativeTitle: null,
  representativeCivility: "Monsieur",
  rcsCity: null,
  urssafNumber: "117000000",
  mobilityArea: null,
  urssaf: "URSSAF Rhône",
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
const contrat = {
  id: "c",
  kind: "cdi",
  startDate: "2027-01-04",
  endDate: null,
  trialEndDate: null,
  position: "Responsable hôtesse",
  level: "II",
  step: "2",
  category: "employe",
  weeklyHours: "42",
  hourlyRateGross: null,
  monthlyGross: "2300.00",
  cddReason: null,
  replacedPerson: null,
  mealBenefit: null,
} as ContractData;
const saisie = (o: { e?: Partial<Employer>; p?: Partial<Person>; c?: Partial<ContractData> } = {}) => ({
  employer: { ...em, ...o.e },
  person: { ...person, ...o.p },
  contract: { ...contrat, ...o.c },
  today: "2026-12-08",
  trameTitle: "Chef Hôtesse",
});
const lignes = (o: Parameters<typeof saisie>[0] = {}, extra = "") =>
  trameBlocks(trame(extra), saisie(o)).flatMap((b) =>
    "text" in b && typeof b.text === "string" ? [b.text] : b.kind === "list" ? b.items : [],
  );
const word = (xml: string) => zipSync({ "word/document.xml": strToU8(xml) });

describe("lecture d'un paragraphe Word", () => {
  const lire = (xml: string) => paragraphs(`<w:body>${xml}<w:sectPr><w:p/></w:sectPr></w:body>`);
  it("texte, gras, couleur, taille, tabulations et retours à la ligne", () => {
    const [un, deux] = lire(
      `<w:p><w:r><w:rPr><w:b/><w:color w:val="ff0000"/><w:sz w:val="28"/></w:rPr><w:t>A &amp; B</w:t><w:tab/><w:t xml:space="preserve"> C</w:t><w:br/><w:t/><w:t>D</w:t></w:r></w:p>` +
        `<w:p><w:r><w:rPr><w:b w:val="false"/><w:color w:val="auto"/></w:rPr><w:t>&lt;x&gt; &quot;y&quot; &apos;z&apos;</w:t></w:r><w:r></w:r></w:p>`,
    );
    expect(un!.runs).toHaveLength(1);
    expect(un!.runs[0]).toMatchObject({ red: true, bold: true, color: "FF0000", size: 28 });
    expect(un!.runs[0]!.text.replace(/\s+/g, " ")).toBe("A & B C D");
    expect(deux!.runs).toEqual([{ text: `<x> "y" 'z'`, red: false, bold: false, color: "AUTO", size: null }]);
  });
  it("puces, retrait et alignement", () => {
    const mise = lire(
      [
        `<w:pPr><w:numPr><w:ilvl w:val="0"/></w:numPr></w:pPr>`,
        `<w:pPr><w:ind w:left="720"/></w:pPr>`,
        `<w:pPr><w:jc w:val="center"/></w:pPr>`,
        `<w:pPr><w:jc w:val="right"/></w:pPr>`,
        `<w:pPr><w:jc w:val="both"/></w:pPr>`,
      ]
        .map((x) => `<w:p>${x}<w:r><w:t>x</w:t></w:r></w:p>`)
        .join(""),
    ).map(({ list, indent, align }) => [list, indent, align]);
    expect(mise).toEqual([
      [true, false, "left"],
      [false, true, "left"],
      [false, false, "center"],
      [false, false, "right"],
      [false, false, "left"],
    ]);
  });
  it("passage anormalement long : refusé au-delà de 20 000 caractères", () => {
    const de = (n: number) => () => lire(`<w:p><w:r><w:t>${"a".repeat(n)}</w:t></w:r></w:p>`);
    expect(de(20_000)()[0]!.runs[0]!.text).toHaveLength(20_000);
    expect(de(20_001)).toThrow(/anormalement long/);
  });
});

describe("contrôle d'une trame au dépôt", () => {
  it("fichier qui n'est pas un Word, sans document, sans poste, ou trop chargé", () => {
    expect(() => parseTrame(strToU8("pas un zip"))).toThrow(/Word|illisible|docx/i);
    expect(() => parseTrame(zipSync({ "autre.xml": strToU8("<x/>") }))).toThrow("pas un document Word (.docx)");
    expect(() => parseTrame(word(`<w:body>${p(run("Bonjour"))}</w:body>`))).toThrow("Poste introuvable");
    expect(() => parseTrame(word(`<w:body>${"<w:p/>".repeat(30_001)}</w:body>`))).toThrow("trop chargé");
    expect(() => parseTrame(word(`<w:body>${"<w:p/>".repeat(30_000)}</w:body>`))).toThrow("Poste introuvable");
  });
  const poste = (titre: string, classe: string) =>
    parseTrame(
      word(
        `<w:body>${p(R("NOM Prénom"), run(" est embauchée en qualité de "), R(titre), run(" dans la catégorie : "), R(classe))}${p(run("fixée à 39 heures, soit"))}</w:body>`,
      ),
    );
  it("classification différente de la liste ALTAIR : signalée, avec celle attendue", () => {
    expect(poste("Chef Hôtesse", "Employé – Niveau II – Échelon 2")).toMatchObject({
      classificationMismatch: null,
      baseHours: "39",
    });
    expect(poste("Chef Hôtesse", "Employé – Niveau I – Échelon 1")).toMatchObject({
      classification: "Employé – Niveau I – Échelon 1",
      classificationMismatch: "Employé – Niveau II – Échelon 2",
    });
  });
  it("poste hors de la liste ALTAIR : gardé tel quel, sans classification inventée", () => {
    expect(poste("Fauconnier", "Employé – Niveau I – Échelon 1")).toMatchObject({
      trameTitle: "Fauconnier",
      position: null,
      classificationMismatch: null,
    });
  });
});

describe("remplissage", () => {
  it("SIRET à défaut de SIREN, RCS et titre de la trame gardés quand la société ne dit rien d'autre", () => {
    const t = lignes().join("\n");
    expect(t).toContain("immatriculée au RCS PARIS sous le numéro 123456789, représentée par Monsieur Alex Martin");
    expect(t).toContain("agissant en qualité de co-gérant");
    expect(t).toContain("Les cotisations sont versées à : URSSAF Rhône, sous le numéro 117000000.");
  });
  it("poste qui commence par une voyelle : « d'Assistant », apostrophe comme dans la trame", () => {
    const droite = lignes({ c: { position: "Assistant manager" } }).join("\n");
    expect(droite).toContain("est embauché en qualité d'Assistant manager dans");
    expect(droite).toContain("en qualité d'ASSISTANT MANAGER à compter");
    const courbe = lignes(
      { c: { position: "Assistant manager" } },
      p(run("L’engagement en qualité de "), R("Chef Hôtesse")),
    ).join("\n");
    expect(courbe).toContain("L’engagement en qualité d’Assistant manager");
  });
  it("chaque information absente est nommée, une seule fois", () => {
    const manque = (o: Parameters<typeof saisie>[0]) => trameMissing(trame(), saisie(o));
    expect(manque({})).toEqual([]);
    expect(manque({ e: { siret: null } })).toEqual(["SIREN de la société ou SIRET de l'établissement"]);
    expect(manque({ e: { city: " " } })).toEqual(["Ville de l'établissement (Réglages › Mes restaurants)"]);
    expect(manque({ e: { urssaf: " " } })).toEqual(["URSSAF de rattachement (Réglages › Mes restaurants)"]);
    expect(manque({ e: { representativeName: null } })).toEqual([
      "Nom du représentant de l'employeur (Réglages › Mes restaurants)",
    ]);
    // Demandée deux fois dans la trame (en-tête et lieu de travail), dite une fois.
    expect(manque({ e: { address: null } })).toEqual(["Adresse de l'établissement"]);
    expect(manque({ p: { address: null } })).toEqual(["Adresse du salarié"]);
    expect(manque({ p: { birthDate: null, birthCountry: null, nationality: null } })).toEqual([
      "Date de naissance du salarié",
      "Pays de naissance du salarié",
      "Nationalité du salarié",
    ]);
    expect(manque({ c: { step: null } })).toEqual(["Niveau et échelon du contrat"]);
    expect(manque({ c: { level: null } })).toEqual(["Niveau et échelon du contrat"]);
    expect(manque({ c: { monthlyGross: null } })).toEqual(["Rémunération du contrat"]);
    expect(manque({ c: { weeklyHours: null } })[0]).toContain("35, 39 ou 42 heures");
    expect(TRAME_WEEKLY_HOURS).toEqual(["35", "39", "42"]);
  });
  it("zone inconnue : le contrat est refusé, et la zone est citée", () => {
    const t = trame(p(run("Prime : "), R("[montant de la prime]")));
    expect(trameMissing(t, saisie())).toEqual(["Zone inconnue de la trame : [montant de la prime]"]);
    expect(() => trameBlocks(t, saisie())).toThrow("ne sait pas remplir : [montant de la prime].");
    expect(() => trameDocx(t, saisie())).toThrow("ne sait pas remplir : [montant de la prime].");
    expect(() => trameDocx(trame(), saisie({ p: { address: null } }))).toThrow(
      "Informations manquantes : Adresse du salarié.",
    );
  });
  it("Word rempli à 35 h : le paragraphe des majorations disparaît, les caractères spéciaux restent lisibles", () => {
    const doc = strFromU8(
      unzipSync(trameDocx(trame(), saisie({ c: { weeklyHours: "35" }, e: { companyName: "Dupont & <Fils>" } })))[
        "word/document.xml"
      ]!,
    );
    expect(doc).not.toContain("Ce salaire brut inclut");
    expect(doc).toContain("Dupont &amp; &lt;Fils&gt;");
    expect(doc).toContain("151,67 heures");
    expect(paragraphs(doc).some((x) => x.runs.some((r) => r.text === "Dupont & <Fils>"))).toBe(true);
  });
  it("catégorie agent de maîtrise écrite en toutes lettres", () => {
    expect(lignes({ c: { category: "agent_maitrise", level: "IV", step: "1" } }).join("\n")).toContain(
      "dans la catégorie : Agent de maîtrise – Niveau IV – Échelon 1.",
    );
  });
});

it("alignement du modèle gardé dans le document : seulement s'il n'est pas à gauche", () => {
  const paragraphe = (jc: string, texte: string) =>
    `<w:p><w:pPr><w:jc w:val="${jc}"/></w:pPr><w:r><w:t>${texte}</w:t></w:r></w:p>`;
  const blocs = trameBlocks(
    trame(paragraphe("right", "Fait à droite.") + paragraphe("left", "Fait à gauche.")),
    saisie(),
  );
  const aligne = (texte: string) => blocs.find((b) => b.kind === "para" && b.text === texte);
  expect(aligne("Fait à droite.")).toMatchObject({ align: "right" });
  expect(aligne("Fait à gauche.")).toEqual({ kind: "para", text: "Fait à gauche." });
});
