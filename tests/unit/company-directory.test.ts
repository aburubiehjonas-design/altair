import { describe, expect, it } from "vitest";
import {
  lookupSiret,
  parseDirectoryResponse,
  DirectoryError,
  type DirectoryFetcher,
} from "@/lib/structure/company-directory";
import { googleOAuthConfig, pkceChallenge } from "@/lib/services/account/google-account";

// Réponse réduite, champs tels que relevés le 30/11/2026 sur un appel réel de l'annuaire.
const SAMPLE = {
  results: [
    {
      siren: "552032534",
      nom_complet: "DANONE",
      nom_raison_sociale: "DANONE",
      nature_juridique: "5599",
      siege: {
        siret: "55203253400703",
        adresse: "59-61 RUE LA FAYETTE 75009 PARIS",
        numero_voie: "59",
        type_voie: "RUE",
        libelle_voie: "LA FAYETTE",
        code_postal: "75009",
        libelle_commune: "PARIS",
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
          etat_administratif: "F",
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
  total_results: 1,
  page: 1,
  per_page: 10,
  total_pages: 1,
};

describe("annuaire public des entreprises", () => {
  it("lit l'établissement demandé (pas le siège), sans code postal dans l'adresse, convention hors 9999, dirigeant personne physique", () => {
    const r = parseDirectoryResponse(SAMPLE, "55203253400646")!;
    expect(r).toMatchObject({
      siren: "552032534",
      legalName: "DANONE",
      addressLine: "17 Boulevard Haussmann",
      postalCode: "75009",
      city: "Paris",
      apeCode: "56.10A",
      idcc: "1979",
      closed: true,
    });
    expect(r.leader).toEqual({ name: "Antoine Bernard De Saint Affrique", title: "Directeur Général" });
  });
  it("siège : adresse reconstruite depuis numéro, type et libellé de voie ; 9999 = aucune convention", () => {
    const r = parseDirectoryResponse(SAMPLE, "55203253400703")!;
    expect(r).toMatchObject({ addressLine: "59 Rue La Fayette", idcc: null, apeCode: "70.10Z", closed: false });
  });
  it("SIRET absent de la réponse : null ; réponse mal formée : null", () => {
    expect(parseDirectoryResponse(SAMPLE, "73282932000074")).toBeNull();
    expect(parseDirectoryResponse({ foo: 1 }, "55203253400646")).toBeNull();
    expect(parseDirectoryResponse(null, "55203253400646")).toBeNull();
  });
  it("recherche : SIRET invalide refusé sans appel, seul le SIRET part dans l'adresse, erreurs claires", async () => {
    const urls: string[] = [];
    const f: DirectoryFetcher = async (u) => {
      urls.push(u);
      return { ok: true, status: 200, json: async () => SAMPLE };
    };
    await expect(lookupSiret("123", f)).rejects.toBeInstanceOf(DirectoryError);
    expect(urls).toHaveLength(0);
    expect((await lookupSiret("552 032 534 00646", f))!.siret).toBe("55203253400646");
    expect(urls[0]).toBe("https://recherche-entreprises.api.gouv.fr/search?q=55203253400646&page=1&per_page=5");
    await expect(
      lookupSiret("55203253400646", async () => ({ ok: false, status: 429, json: async () => ({}) })),
    ).rejects.toThrow(/sollicité/);
    await expect(
      lookupSiret("55203253400646", async () => {
        throw new Error("réseau");
      }),
    ).rejects.toThrow(/injoignable/);
  });
});

describe("connexion Google en un clic : configuration", () => {
  it("en attente tant que l'application Google n'est pas déclarée ; adresse de retour sur le domaine public", () => {
    const key = "a".repeat(64);
    expect(
      googleOAuthConfig({
        ALTAIR_ENCRYPTION_KEY: key,
        APP_URL: "https://altair.example.fr",
      } as unknown as NodeJS.ProcessEnv),
    ).toMatchObject({ ok: false });
    expect(
      googleOAuthConfig({
        ALTAIR_ENCRYPTION_KEY: key,
        GOOGLE_OAUTH_CLIENT_ID: "id",
        GOOGLE_OAUTH_CLIENT_SECRET: "s",
      } as unknown as NodeJS.ProcessEnv),
    ).toMatchObject({ ok: false, reason: expect.stringMatching(/APP_URL/) });
    expect(
      googleOAuthConfig({
        ALTAIR_ENCRYPTION_KEY: key,
        GOOGLE_OAUTH_CLIENT_ID: "id",
        GOOGLE_OAUTH_CLIENT_SECRET: "s",
        APP_URL: "https://altair.example.fr/",
      } as unknown as NodeJS.ProcessEnv),
    ).toEqual({
      ok: true,
      clientId: "id",
      clientSecret: "s",
      redirectUri: "https://altair.example.fr/connect/oauth/google/retour",
    });
  });
  it("PKCE S256 : valeur de référence de la RFC 7636", () => {
    expect(pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe(
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    );
  });
});
