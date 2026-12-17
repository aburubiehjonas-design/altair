import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment, updateCompany } from "@/lib/services/account/structure";
import { getEmployer, updateEmployer } from "@/lib/services/team/hr-documents";
import { DirectoryError, lookupCompanyForForm } from "@/lib/services/account/company-autofill";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import type { DirectoryFetcher } from "@/lib/structure/company-directory";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement (SIREN de démonstration à clé valide).
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });
const SAMPLE = {
  results: [
    {
      siren: "552032534",
      nom_raison_sociale: "EXEMPLE RESTAURATION",
      nature_juridique: "5710",
      tva: ["FR27552032534"],
      siege: {
        siret: "55203253400703",
        code_postal: "75009",
        libelle_commune: "PARIS",
        numero_voie: "1",
        type_voie: "RUE",
        libelle_voie: "FICTIVE",
        activite_principale: "56.10A",
      },
      dirigeants: [{ nom: "EXEMPLE", prenoms: "ALEX", qualite: "Président", type_dirigeant: "personne physique" }],
    },
  ],
};
const fetcher: DirectoryFetcher = async () => ({ ok: true, status: 200, json: async () => SAMPLE });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Siret");
  B = await makeTenant("Autre");
});
afterAll(async () => {
  await pool.end();
});

describe("Société remplie depuis le SIRET (v0.282)", () => {
  it("lecture de l'annuaire réservée à la direction (structure ou équipe) ; numéro inconnu : message clair", async () => {
    expect((await lookupCompanyForForm(A.ctx, "552032534", fetcher)).legalForm).toBe("SAS");
    await expect(lookupCompanyForForm(as("staff"), "552032534", fetcher)).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(
      lookupCompanyForForm(A.ctx, "552032534", async () => ({
        ok: true,
        status: 200,
        json: async () => ({ results: [] }),
      })),
    ).rejects.toBeInstanceOf(DirectoryError);
  });

  it("création et modification d'une société : TVA, représentant et siège enregistrés, audités, isolés par organisation", async () => {
    const co = await createCompany(A.ctx, {
      legalName: "Exemple Restauration",
      legalForm: "SAS",
      siren: "552032534",
      vatNumber: "fr 27 552032534",
      representativeName: "Alex EXEMPLE",
      representativeTitle: "Président",
      registeredAddress: "1 Rue Fictive, 75009 Paris",
    });
    expect(co.vatNumber).toBe("FR27552032534");
    expect(co.hrSettings).toEqual({
      representativeName: "Alex EXEMPLE",
      representativeTitle: "Président",
      registeredAddress: "1 Rue Fictive, 75009 Paris",
    });
    await expect(createCompany(A.ctx, { legalName: "Mauvaise TVA", vatNumber: "12" })).rejects.toThrow(/TVA/);

    const est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Exemple Paris" })).id;
    await updateEmployer(A.ctx, est, {
      representativeName: "Alex EXEMPLE",
      siret: "55203253400703",
      pensionFund: "Caisse fictive",
    });
    const [afterEmployer] = await db.select().from(schema.companies).where(eq(schema.companies.id, co.id));
    // Les mentions employeur ne font plus disparaître le siège (clé hors de leur formulaire) ; la qualité vidée est retirée.
    expect(afterEmployer!.hrSettings).toEqual({
      representativeName: "Alex EXEMPLE",
      registeredAddress: "1 Rue Fictive, 75009 Paris",
      pensionFund: "Caisse fictive",
    });

    const up = await updateCompany(A.ctx, co.id, {
      legalName: "Exemple Restauration SAS",
      legalForm: "SAS",
      siren: "552032534",
      vatNumber: "",
      representativeName: "Alex EXEMPLE",
      representativeTitle: "Président",
      registeredAddress: "",
    });
    expect(up.vatNumber).toBeNull();
    expect(up.isHolding).toBe(false);
    expect(up.hrSettings).toEqual({
      representativeName: "Alex EXEMPLE",
      representativeTitle: "Président",
      pensionFund: "Caisse fictive",
    });
    expect((await getEmployer(A.ctx, est)).employer.companyName).toBe("Exemple Restauration SAS");
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, co.id), eq(schema.auditLog.action, "company.update")));
    expect(audit).toHaveLength(1);

    await expect(updateCompany(B.ctx, co.id, { legalName: "Intrus" })).rejects.toThrow(/introuvable/);
    await expect(updateCompany(as("staff"), co.id, { legalName: "Intrus" })).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });
});
