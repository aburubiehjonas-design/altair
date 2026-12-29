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
import { createEmployee } from "@/lib/services/team/team";
import { teamNames } from "@/lib/services/team/team-lecture";
import { signatureLog } from "@/lib/services/team/planning-signatures";
import { suggestionsFromInvoice, suggestionsFromOrder } from "@/lib/services/finance/credit-requests-propositions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit Réglages RG-01 (16/12/2026) : un accès limité ne voit que les sociétés de ses établissements, jamais les participations.
let A: Awaited<ReturnType<typeof makeTenant>>;
let brasserie: string, cafe: string, holding: string, cafeEst: string, brasserieEst: string;
const limited = (): AccessContext => ({ ...A.ctx, role: "admin", establishmentIds: [cafeEst] });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Perimetre");
  brasserie = (await createCompany(A.ctx, { legalName: "Brasserie Fictive SAS" })).id;
  cafe = (await createCompany(A.ctx, { legalName: "Café Fictif SARL" })).id;
  holding = (await createCompany(A.ctx, { legalName: "Holding Fictive SAS", isHolding: true })).id;
  brasserieEst = (await createEstablishment(A.ctx, { companyId: brasserie, name: "Brasserie" })).id;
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

// Audit multi-établissements du 23/12/2026 : 1 643 adresses ouvertes en gérant d'un seul restaurant, données de l'autre marquées.
describe("Données d'un autre établissement", () => {
  it("équipes proposées et preuves de signature : seulement celles des établissements accessibles", async () => {
    const person = (establishmentId: string, team: string) =>
      createEmployee(A.ctx, { establishmentId, team, firstName: "Fictif", birthName: team });
    const other = await person(brasserieEst, "Écailler");
    await person(cafeEst, "Bar");
    expect(await teamNames(A.ctx)).toEqual(["Bar", "Écailler"]);
    expect(await teamNames(limited())).toEqual(["Bar"]);
    await pool.query(
      `INSERT INTO planning_signatures (organization_id, establishment_id, employee_id, user_id, period, week_start, period_end, content_hash, signature_png, ip)
      VALUES ($1, $2, $3, $4, 'semaine', '2026-12-14', '2026-12-20', 'x', '\\x00', '203.0.113.7')`,
      [A.ctx.organizationId, brasserieEst, other.id, A.userId],
    );
    expect(await signatureLog(A.ctx, other.id)).toHaveLength(1);
    expect(await signatureLog(limited(), other.id)).toEqual([]);
    expect((await signatureLog(A.ctx, other.id))[0]).toMatchObject({ ip: "203.0.113.7" });
    // Chef et contrôleur : la date et l'empreinte, pas l'adresse de connexion ni l'appareil personnel (C02-133).
    for (const role of ["chef", "controller"] as const)
      expect((await signatureLog({ ...A.ctx, role }, other.id))[0]).toMatchObject({
        ip: null,
        userAgent: null,
        account: null,
        hash: "x",
      });
  });

  it("demande d'avoir depuis une commande ou une facture d'un autre établissement : introuvable, sans page d'erreur", async () => {
    const q = async (sql: string, v: unknown[]) => (await pool.query<{ id: string }>(sql, v)).rows[0]!.id;
    const org = A.ctx.organizationId;
    const supplier = await q(
      `INSERT INTO suppliers (organization_id, name, created_by) VALUES ($1, 'Fictif', $2) RETURNING id`,
      [org, A.userId],
    );
    const order = await q(
      `INSERT INTO purchase_orders (organization_id, establishment_id, supplier_id, expected_date, status, created_by) VALUES ($1, $2, $3, '2026-12-20', 'received', $4) RETURNING id`,
      [org, brasserieEst, supplier, A.userId],
    );
    expect(await suggestionsFromOrder(A.ctx, order)).not.toBeNull();
    expect(await suggestionsFromOrder(limited(), order)).toBeNull();
    expect(await suggestionsFromInvoice(limited(), "00000000-0000-4000-8000-000000000000")).toBeNull();
  });
});
