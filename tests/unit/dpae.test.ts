import { describe, expect, it } from "vitest";
import {
  DPAE_NOT_APPLICABLE,
  apresEmbauche,
  bornInFrance,
  dpaeBlocking,
  dpaeContractNature,
  dpaeDoc,
  dpaeLines,
  dpaeMissing,
  isBirthDepartment,
  trialDays,
  type DpaeContract,
  type DpaePerson,
} from "@/lib/team/dpae";
import { dpaeTransportStatus } from "@/lib/integrations/dpae";
import { dossierItems } from "@/lib/team/dossier";
import type { Employer } from "@/lib/team/documents";

// Données fictives uniquement.
const em: Employer = {
  companyName: "Exemple SAS",
  legalForm: "SAS",
  siren: "123456789",
  siret: "12345678900007",
  apeCode: "56.10A",
  establishmentName: "Exemple Paris",
  address: "1 rue Exemple, 75000 Paris",
  city: "Paris",
  representativeName: "Alex Exemple",
  representativeTitle: "Gérant",
  urssaf: "Île-de-France",
  pensionFund: null,
  healthInsurer: null,
  welfareFund: null,
  occupationalHealth: "Service de santé Exemple",
};
const p: DpaePerson = {
  gender: "F",
  firstName: "Léa",
  lastName: "Fictive",
  birthName: "Fictive",
  birthDate: "1995-03-01",
  birthPlace: "Lyon",
  birthCountry: "France",
  birthDepartment: "69",
  nationality: "française",
  address: null,
  workPermitType: null,
  workPermitNumber: null,
  workPermitExpiry: null,
  socialSecurity: "2 95 03 69 123 456 78",
};
const c: DpaeContract = {
  id: "c1",
  kind: "cdi",
  startDate: "2026-12-07",
  endDate: null,
  trialEndDate: "2027-02-06",
  position: "Serveuse",
  level: null,
  step: null,
  category: "employe",
  weeklyHours: "35",
  hourlyRateGross: "12.5",
  monthlyGross: null,
  cddReason: null,
  replacedPerson: null,
  mealBenefit: null,
  hireTime: "09:30",
};

describe("DPAE préparée depuis la fiche", () => {
  it("fiche complète : aucune rubrique manquante, toutes les valeurs reprises", () => {
    expect(dpaeMissing(em, p, c)).toEqual([]);
    const lines = Object.fromEntries(dpaeLines(em, p, c).map((l) => [l.label, l.value]));
    expect(lines).toMatchObject({
      SIRET: "12345678900007",
      "Code APE": "56.10A",
      "Nom de famille (naissance)": "FICTIVE",
      "Nom d'usage": "Sans objet",
      Sexe: "Féminin",
      "Département de naissance": "69",
      "Heure d'embauche": "09 h 30",
      "Date de fin du contrat": "Sans objet (CDI)",
      "Emploi occupé": "Serveuse",
    });
    expect(lines["Nature du contrat"]).toMatch(/^CDI/);
    expect(lines["Période d'essai"]).toBe("62 jours (jusqu'au 06/02/2027)");
  });

  it("rubriques manquantes listées, jamais inventées ; le NIR seul ne bloque pas", () => {
    const m = dpaeMissing(
      { ...em, siret: null, occupationalHealth: null },
      { ...p, gender: "X", birthDepartment: null, socialSecurity: null },
      { ...c, kind: "cdd", hireTime: null },
    );
    expect(m.join("|")).toMatch(/SIRET/);
    expect(m.join("|")).toMatch(/santé au travail/);
    expect(m.join("|")).toMatch(/Sexe/);
    expect(m.join("|")).toMatch(/Département de naissance/);
    expect(m.join("|")).toMatch(/Heure d'embauche/);
    expect(m.join("|")).toMatch(/Date de fin/);
    expect(dpaeBlocking(m).some((x) => x.startsWith("Numéro de sécurité sociale"))).toBe(false);
    expect(dpaeBlocking(dpaeMissing(em, { ...p, socialSecurity: null }, c))).toEqual([]);
    const lines = Object.fromEntries(
      dpaeLines(em, { ...p, socialSecurity: null }, { ...c, hireTime: null }).map((l) => [l.label, l.value]),
    );
    expect(lines["N° de sécurité sociale"]).toBeNull();
    expect(lines["Heure d'embauche"]).toBeNull();
  });

  it("né à l'étranger : département 99, pas de département à saisir", () => {
    const abroad = { ...p, birthCountry: "Maroc", birthDepartment: null };
    expect(bornInFrance(abroad)).toBe(false);
    expect(bornInFrance({ birthCountry: "  FRANCE " })).toBe(true);
    expect(dpaeMissing(em, abroad, c)).toEqual([]);
    const lines = Object.fromEntries(dpaeLines(em, abroad, c).map((l) => [l.label, l.value]));
    expect(lines["Département de naissance"]).toMatch(/^99/);
    expect(lines["Pays de naissance"]).toBe("Maroc");
  });

  it("nature du contrat, essai, départements, contrats sans DPAE", () => {
    expect(dpaeContractNature("extra").code).toBe("CDD");
    expect(dpaeContractNature("saisonnier").code).toBe("CDD");
    expect(dpaeContractNature("cdi").code).toBe("CDI");
    expect(trialDays("2026-12-07", null)).toBeNull();
    expect(trialDays("2026-12-07", "2026-12-07")).toBe(1);
    expect(trialDays("2026-03-28", "2026-03-30")).toBe(3);
    for (const ok of ["01", "75", "2A", "2B", "971", "976", "99"]) expect(isBirthDepartment(ok), ok).toBe(true);
    for (const ko of ["00", "96", "979", "7", "ABC"]) expect(isBirthDepartment(ko), ko).toBe(false);
    expect(Object.keys(DPAE_NOT_APPLICABLE).sort()).toEqual(["dirigeant", "stage"]);
  });

  it("le document n'est jamais présenté comme un accusé, et dit « Donnée manquante » pour un vide", () => {
    const blocks = dpaeDoc(em, { ...p, nationality: null }, c, new Date("2026-12-01T10:00:00Z"));
    const text = JSON.stringify(blocks);
    expect(text).toMatch(/n'est pas un accusé de réception/);
    expect(text).toMatch(/Donnée manquante/);
    expect(text).toMatch(/Ranger l'accusé de réception/);
  });

  it("aucun envoi à l'URSSAF : toujours en préparation, même avec des identifiants", () => {
    expect(dpaeTransportStatus({}).mode).toBe("preparation");
    expect(dpaeTransportStatus({ DPAE_URSSAF_LOGIN: "x", DPAE_URSSAF_PASSWORD: "y" }).mode).toBe("preparation");
    expect(
      dpaeTransportStatus({ DPAE_URSSAF_LOGIN: "x", DPAE_URSSAF_PASSWORD: "y", DPAE_URSSAF_ENABLED: "oui" }).mode,
    ).toBe("preparation");
  });

  it("dossier : DPAE préparée = à surveiller, accusé rangé = présent", () => {
    const base = {
      today: "2026-12-01",
      hasEmail: true,
      hasNir: true,
      hasIban: true,
      hasEmergency: true,
      nationality: null,
      workPermitType: null,
      workPermitExpiry: null,
      medicalVisitDate: null,
      signedKinds: [],
      pendingKinds: [],
      hasContract: false,
      contractEnd: null,
    };
    const st = (cats: string[]) =>
      dossierItems({ ...base, fileCategories: cats }).find((i) => i.code === "dpae")!.status;
    expect(st([])).toBe("manquant");
    expect(st(["dpae_preparee"])).toBe("alerte");
    expect(st(["dpae_preparee", "dpae"])).toBe("ok");
    // C02-257 : un stagiaire a une convention et une attestation, ni DPAE, ni visite, ni solde de tout compte.
    const codes = (contractKind: string, x = {}) =>
      dossierItems({ ...base, contractKind, contractEnd: "2026-11-30", fileCategories: [], ...x }).map(
        (i) => `${i.code} ${i.status}`,
      );
    const person = ["identite manquant", "nir ok", "iban ok", "email ok", "urgence ok"];
    expect(codes("stage")).toEqual(["contrat manquant", ...person, "fin_stage manquant"]);
    expect(codes("stage", { fileCategories: ["contrat", "attestation"], medicalVisitDate: "2026-10-01" })).toEqual([
      "contrat ok",
      ...person,
      "visite ok",
      "fin_stage ok",
    ]);
    expect(codes("dirigeant")).toEqual(person);
    expect(codes("apprentissage")).toEqual([
      "contrat manquant",
      "dpae manquant",
      ...person,
      "visite manquant",
      "stc manquant",
    ]);
  });
});

describe("rappel après une embauche", () => {
  it("ne réclame pas de DPAE pour un stagiaire ni un dirigeant non salarié", () => {
    expect(apresEmbauche("cdi")).toBe("Pensez à la DPAE avant le premier jour.");
    expect(apresEmbauche("stage")).toContain("convention de stage avant le premier jour");
    expect(apresEmbauche("dirigeant")).toBe(DPAE_NOT_APPLICABLE.dirigeant);
  });

  it("chaque information absente est nommée, une par une", () => {
    expect(dpaeMissing(em, p, { ...c, hireTime: "09:00" })).toEqual([]);
    expect(dpaeMissing(em, { ...p, birthPlace: null }, c)).toContain("Commune de naissance du salarié");
    expect(dpaeMissing(em, { ...p, birthDate: null }, c)).toContain("Date de naissance du salarié");
    expect(dpaeMissing(em, { ...p, birthDepartment: null }, c)).toContain("Département de naissance du salarié");
    expect(dpaeMissing(em, { ...p, birthCountry: "Italie", birthDepartment: null }, c)).not.toContain(
      "Département de naissance du salarié",
    );
    expect(dpaeMissing({ ...em, apeCode: null }, p, c)).toContain(
      "Code APE de l'établissement (Réglages › Mes restaurants)",
    );
    expect(dpaeMissing(em, p, { ...c, kind: "cdd", endDate: null })).toContain("Date de fin du contrat");
    expect(dpaeMissing(em, p, { ...c, hireTime: null })).toContain("Heure d'embauche (onglet Contrats)");
  });
});
