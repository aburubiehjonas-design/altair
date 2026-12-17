import { describe, expect, it } from "vitest";
import {
  departmentOf,
  legalFormLabel,
  lookupCompanyFacts,
  parseCompanyFacts,
  urssafForDepartment,
  vatFromSiren,
} from "@/lib/structure/company-facts";
import { DirectoryError, type DirectoryFetcher } from "@/lib/structure/company-directory";

// Réponse réduite de l'annuaire, champs tels que relevés le 08/12/2026 (recherche-entreprises.api.gouv.fr/search?q=55203253400646).
const SAMPLE = {
  results: [
    {
      siren: "552032534",
      nom_complet: "DANONE",
      nom_raison_sociale: "DANONE",
      nature_juridique: "5599",
      date_creation: "1955-01-01",
      tranche_effectif_salarie: "42",
      etat_administratif: "A",
      date_fermeture: null,
      tva: ["FR27552032534"],
      siege: {
        siret: "55203253400703",
        adresse: "59-61 RUE LA FAYETTE 75009 PARIS",
        numero_voie: "59",
        type_voie: "RUE",
        libelle_voie: "LA FAYETTE",
        code_postal: "75009",
        libelle_commune: "PARIS",
        departement: "75",
        activite_principale: "70.10Z",
        liste_idcc: ["9999"],
        etat_administratif: "A",
      },
      matching_etablissements: [
        {
          siret: "55203253400646",
          adresse: "17 BOULEVARD HAUSSMANN 75009 PARIS",
          code_postal: "75009",
          libelle_commune: "PARIS",
          activite_principale: "56.10A",
          liste_idcc: ["9999", "1979"],
          liste_enseignes: ["LE PETIT BISTROT"],
          etat_administratif: "A",
        },
      ],
      dirigeants: [
        {
          siren: "344366315",
          denomination: "ERNST & YOUNG AUDIT",
          qualite: "Commissaire aux comptes titulaire",
          type_dirigeant: "personne morale",
        },
        {
          nom: "BERNARD DE SAINT AFFRIQUE",
          prenoms: "ANTOINE MARIE",
          qualite: "Directeur Général",
          type_dirigeant: "personne physique",
        },
      ],
    },
  ],
};

describe("fiche société depuis le SIRET (v0.282)", () => {
  it("SIRET d'un établissement : société, TVA publiée, établissement, enseigne, convention, représentant (hors commissaire aux comptes), URSSAF", () => {
    const f = parseCompanyFacts(SAMPLE, "55203253400646")!;
    expect(f).toMatchObject({
      siret: "55203253400646",
      siren: "552032534",
      legalName: "DANONE",
      legalForm: "SA",
      vatNumber: "FR27552032534",
      vatComputed: false,
      createdOn: "1955-01-01",
      headcount: "1 000 à 1 999 salariés",
      registeredAddress: "59 Rue La Fayette, 75009 Paris",
      tradeName: "Le Petit Bistrot",
      addressLine: "17 Boulevard Haussmann",
      postalCode: "75009",
      city: "Paris",
      department: "75",
      apeCode: "56.10A",
      idcc: "1979",
      closed: false,
      companyClosed: false,
      urssaf: "URSSAF Île-de-France",
    });
    expect(f.representative).toEqual({
      name: "Antoine BERNARD DE SAINT AFFRIQUE",
      title: "Directeur Général",
      isCompany: false,
    });
  });
  it("SIREN : le siège ; représentant société (holding présidente) ; TVA calculée si non publiée", () => {
    const j = {
      results: [
        {
          ...SAMPLE.results[0],
          tva: undefined,
          nature_juridique: "5710",
          dirigeants: [
            {
              siren: "900000000",
              denomination: "AJM HOLDING",
              qualite: "Président",
              type_dirigeant: "personne morale",
            },
          ],
        },
      ],
    };
    const f = parseCompanyFacts(j, "552032534")!;
    expect(f).toMatchObject({
      siret: "55203253400703",
      legalForm: "SAS",
      vatNumber: "FR27552032534",
      vatComputed: true,
      idcc: null,
      tradeName: null,
    });
    expect(f.representative).toEqual({ name: "Ajm Holding", title: "Président", isCompany: true });
  });
  it("numéro absent de la réponse : null", () => {
    expect(parseCompanyFacts(SAMPLE, "73282932000074")).toBeNull();
    expect(parseCompanyFacts(SAMPLE, "732829320")).toBeNull();
    expect(parseCompanyFacts(null, "55203253400646")).toBeNull();
  });
  it("TVA, forme juridique, département et URSSAF", () => {
    expect(vatFromSiren("552032534")).toBe("FR27552032534");
    expect(vatFromSiren("404833048")).toBe("FR83404833048");
    expect(legalFormLabel("5499")).toBe("SARL");
    expect(legalFormLabel("5720")).toBe("SASU");
    expect(legalFormLabel("5470")).toBe("SARL");
    expect(legalFormLabel("7210")).toBeNull();
    expect(departmentOf("20090")).toBe("2A");
    expect(departmentOf("20200")).toBe("2B");
    expect(departmentOf("97400")).toBe("974");
    expect(urssafForDepartment("69")).toBe("URSSAF Rhône-Alpes");
    expect(urssafForDepartment("48")).toBe("CCSS de la Lozère");
    expect(urssafForDepartment("974")).toBe("CGSS de La Réunion");
    expect(urssafForDepartment("99")).toBeNull();
  });
  it("recherche : numéro invalide refusé sans appel ; seul le numéro est envoyé ; erreurs claires", async () => {
    const urls: string[] = [];
    const ok: DirectoryFetcher = async (u) => {
      urls.push(u);
      return { ok: true, status: 200, json: async () => SAMPLE };
    };
    await expect(lookupCompanyFacts("12345678901234", ok)).rejects.toBeInstanceOf(DirectoryError);
    expect(urls).toHaveLength(0);
    expect((await lookupCompanyFacts("552 032 534 00646", ok))!.siret).toBe("55203253400646");
    expect((await lookupCompanyFacts("552032534", ok))!.siret).toBe("55203253400703");
    expect(urls[0]).toBe("https://recherche-entreprises.api.gouv.fr/search?q=55203253400646&page=1&per_page=5");
    await expect(
      lookupCompanyFacts("55203253400646", async () => ({ ok: false, status: 429, json: async () => ({}) })),
    ).rejects.toThrow(/sollicité/);
    await expect(
      lookupCompanyFacts("55203253400646", async () => {
        throw new Error("net");
      }),
    ).rejects.toThrow(/injoignable/);
  });
});
