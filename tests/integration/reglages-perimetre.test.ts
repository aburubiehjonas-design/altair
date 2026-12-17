import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import {
  createCompany,
  createEstablishment,
  createHolding,
  listCompanies,
  updateCompany,
} from "@/lib/services/account/structure";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit Réglages RG-01 (16/12/2026) : un accès limité ne voit que les sociétés de ses établissements, jamais les participations.
let A: Awaited<ReturnType<typeof makeTenant>>;
let brasserie: string, cafe: string, holding: string, cafeEst: string;
const limited = (): AccessContext => ({ ...A.ctx, role: "admin", establishmentIds: [cafeEst] });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Perimetre");
  brasserie = (await createCompany(A.ctx, { legalName: "Brasserie Fictive SAS" })).id;
  cafe = (await createCompany(A.ctx, { legalName: "Café Fictif SARL" })).id;
  holding = (await createCompany(A.ctx, { legalName: "Holding Fictive SAS", isHolding: true })).id;
  await createEstablishment(A.ctx, { companyId: brasserie, name: "Brasserie" });
  cafeEst = (await createEstablishment(A.ctx, { companyId: cafe, name: "Café" })).id;
  await createHolding(A.ctx, { parentCompanyId: holding, childCompanyId: cafe, ownershipPct: "60" });
});
afterAll(async () => {
  await pool.end();
});

describe("Sociétés visibles selon le périmètre (RG-01)", () => {
  it("accès à tous les établissements : toutes les sociétés et les participations", async () => {
    const r = await listCompanies(A.ctx);
    expect(r.companies.map((c) => c.legalName)).toEqual([
      "Brasserie Fictive SAS",
      "Café Fictif SARL",
      "Holding Fictive SAS",
    ]);
    expect(r.holdings).toHaveLength(1);
  });

  it("accès limité au Café : seulement sa société, aucune participation", async () => {
    const r = await listCompanies(limited());
    expect(r.companies.map((c) => c.legalName)).toEqual(["Café Fictif SARL"]);
    expect(r.holdings).toEqual([]);
  });

  it("accès limité : ne modifie pas une autre société ni les participations du groupe", async () => {
    await expect(updateCompany(limited(), brasserie, { legalName: "Renommée" })).rejects.toThrow(/introuvable/);
    expect((await updateCompany(limited(), cafe, { legalName: "Café Fictif SARL" })).id).toBe(cafe);
    await expect(
      createHolding(limited(), { parentCompanyId: holding, childCompanyId: brasserie, ownershipPct: "100" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("accès limité sans établissement : aucune société", async () => {
    expect((await listCompanies({ ...A.ctx, role: "admin", establishmentIds: [] })).companies).toEqual([]);
  });
});
