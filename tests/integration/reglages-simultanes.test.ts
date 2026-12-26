import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { answerKey, PRODUCTION_FAMILIES } from "@/lib/haccp/ccp";
import type { MetaFetcher } from "@/lib/social/meta";
import type { DirectoryFetcher } from "@/lib/structure/company-directory";
import { prefillEstablishmentFromSiret } from "@/lib/services/account/company-autofill";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { fillPostingFields } from "@/lib/services/compliance/compliance-postings";
import { saveClosure } from "@/lib/services/haccp/haccp-now";
import { savePmsCcpAnswers } from "@/lib/services/haccp/haccp-pms";
import { getInstagramProfile, saveMetaConnection } from "@/lib/services/marketing/social-connexion";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));

// Audit 360° (C12-053) : deux enregistrements en même temps dans un même réglage. Données fictives, aucun appel extérieur.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Réglages");
  const co = await createCompany(A.ctx, { legalName: "Réglages SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot fictif" })).id;
});
afterAll(() => pool.end());

describe("réglages enregistrés en même temps (C12-053)", () => {
  it("fermetures HACCP : les quatre restent", async () => {
    const jours = ["2027-01-04", "2027-02-01", "2027-03-01", "2027-04-05"];
    await Promise.all(jours.map((j) => saveClosure(A.ctx, est, { from: j, to: j })));
    const S = schema.haccpDaySettings;
    const [r] = await db.select().from(S).where(eq(S.establishmentId, est));
    expect(r!.closures.map((c) => c.from).sort()).toEqual(jours);
  });

  it("méthode HACCP : les réponses de chaque famille restent", async () => {
    const reponses = (code: string) =>
      Object.fromEntries(
        PRODUCTION_FAMILIES.find((f) => f.code === code)!.steps.map((s) => [
          answerKey(code, s.step),
          [true, false, false, false],
        ]),
      );
    const familles = PRODUCTION_FAMILIES.slice(0, 4).map((f) => f.code);
    await Promise.all(
      familles.map((family) =>
        savePmsCcpAnswers(A.ctx, { establishmentId: est, family, answers: reponses(family) } as never),
      ),
    );
    const P = schema.haccpPmsProfiles;
    const [r] = await db.select().from(P).where(eq(P.establishmentId, est));
    expect(Object.keys(r!.ccpAnswers ?? {}).sort()).toEqual(familles.flatMap((f) => Object.keys(reponses(f))).sort());
  });

  it("affiche complétée par trois personnes : les trois champs restent", async () => {
    const champs = { service: "Service fictif", adresse: "2 rue Fictive", telephone: "01 00 00 00 01" };
    await Promise.all(
      Object.entries(champs).map(([key, value]) =>
        fillPostingFields(A.ctx, est, [{ code: "medecine_travail", key, value }]),
      ),
    );
    const P = schema.postingRecords;
    const [r] = await db
      .select()
      .from(P)
      .where(and(eq(P.establishmentId, est), eq(P.code, "medecine_travail")));
    expect(r!.values).toMatchObject(champs);
  });

  it("champ déjà rempli par un collègue : sa réponse est gardée et signalée (C05-115)", async () => {
    const code = "medecine_travail";
    const out = await fillPostingFields(A.ctx, est, [
      { code, key: "telephone", value: "01 99 00 00 99" },
      { code: "mediation", key: "mediateur", value: "Médiateur fictif" },
    ]);
    expect(out).toEqual({ saved: 1, kept: [expect.stringMatching(/Téléphone/)] });
    const again = await fillPostingFields(A.ctx, est, [{ code, key: "telephone", value: "01 99 00 00 99" }]);
    expect(again).toMatchObject({ saved: 0 });
    const P = schema.postingRecords;
    const [r] = await db
      .select()
      .from(P)
      .where(and(eq(P.establishmentId, est), eq(P.code, code)));
    expect(r!.values).toMatchObject({ telephone: "01 00 00 00 01" });
  });
});

describe("saisie faite pendant une réponse extérieure (C12-053)", () => {
  it("adresse saisie pendant la recherche du SIRET : gardée", async () => {
    const E = schema.establishments;
    const annuaire: DirectoryFetcher = async () => {
      await db.update(E).set({ addressLine: "9 rue Saisie", city: "Exempleville" }).where(eq(E.id, est));
      return {
        ok: true,
        status: 200,
        json: async () => ({
          results: [
            {
              siren: "552032534",
              nom_raison_sociale: "FICTIF SAS",
              matching_etablissements: [
                {
                  siret: "55203253400646",
                  numero_voie: "17",
                  type_voie: "BOULEVARD",
                  libelle_voie: "ANNUAIRE",
                  code_postal: "75009",
                  libelle_commune: "PARIS",
                  activite_principale: "56.10A",
                  etat_administratif: "A",
                },
              ],
              dirigeants: [],
            },
          ],
        }),
      };
    };
    const r = await prefillEstablishmentFromSiret(A.ctx, est, "55203253400646", db, annuaire);
    const [e] = await db.select().from(E).where(eq(E.id, est));
    expect(e).toMatchObject({ siret: "55203253400646", addressLine: "9 rue Saisie", city: "Exempleville" });
    expect(r.filled).not.toContain("addressLine");
  });

  it("page Facebook changée pendant la recherche d'Instagram : la nouvelle page reste", async () => {
    const IC = schema.integrationConnections;
    const page = (id: string, ig: boolean) => ({
      status: 200,
      text: async () =>
        JSON.stringify({
          id,
          name: `Page ${id}`,
          ...(ig ? { instagram_business_account: { id: `9${id}`, username: `ig${id}` } } : {}),
        }),
    });
    const sansInstagram: MetaFetcher = async (url) => page(/111111|222222/.exec(url)![0], false);
    await saveMetaConnection(A.ctx, est, "EAAfictifUn0123456789abcdef0123456", "111111", db, sansInstagram);
    await db.update(IC).set({ lastSyncAt: null }).where(eq(IC.establishmentId, est));
    let change = false;
    const meta: MetaFetcher = async () => {
      if (!change) {
        change = true;
        await saveMetaConnection(A.ctx, est, "EAAfictifDeux0123456789abcdef01234", "222222", db, sansInstagram);
      }
      return page("111111", true);
    };
    expect(await getInstagramProfile(A.ctx, est, db, meta)).toBeNull();
    const [c] = await db.select().from(IC).where(eq(IC.establishmentId, est));
    expect(c).toMatchObject({ status: "connected", publicConfig: { pageId: "222222", igUserId: null } });
  });
});
