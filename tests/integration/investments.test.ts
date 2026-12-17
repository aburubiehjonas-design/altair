import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  ScenarioError,
  createScenario,
  establishmentBaselines,
  last12Months,
  duplicateScenario,
  getScenario,
  listScenarios,
  setScenarioStatus,
  updateScenario,
  type ScenarioFormInput,
} from "@/lib/services/finance/investments";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { importSalesFile } from "@/lib/services/finance/sales";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, other: string;
const input = (): ScenarioFormInput => ({
  name: "Rachat test",
  kind: "rachat_fonds",
  price: "300 000",
  fees: "25 000",
  works: "40000",
  workingCapital: "15 000",
  equity: "80 000",
  loanRatePct: "4,5",
  loanYears: "7",
  revenueHt: "650 000",
  ebe: "120 000",
  adjustments: "10 000",
  ownerPay: "40 000",
  maintenanceCapex: "5 000",
});
const as = (role: AccessContext["role"], establishmentIds: string[] | null = null): AccessContext => ({
  ...A.ctx,
  role,
  establishmentIds,
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Invest");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Holding SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot" })).id;
  other = (await createEstablishment(A.ctx, { companyId: co.id, name: "Café" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("investissements", () => {
  it("création à la française, calcul identique au moteur, droits", async () => {
    const s = await createScenario(A.ctx, input());
    expect(s).toMatchObject({ price: "300000.0000", loanRatePct: "4.500", loanYears: 7, status: "etude" });
    const g = await getScenario(A.ctx, s.id);
    expect(g.sim).toMatchObject({ loan: "300000.00", monthly: "4170.05", dscr: "1.70", verdict: "confortable" });
    await expect(createScenario(A.ctx, { ...input(), loanYears: "40" })).rejects.toThrow(/Durée/);
    await expect(createScenario(A.ctx, { ...input(), price: "abc" })).rejects.toThrow(/Prix d'achat/);
    await expect(createScenario(as("manager"), input())).rejects.toThrow(PermissionDeniedError);
    await expect(listScenarios(as("chef"))).rejects.toThrow(PermissionDeniedError);
    expect(await listScenarios(as("accountant"))).toHaveLength(1);
    await expect(getScenario(B.ctx, s.id)).rejects.toThrow(ScenarioError);
  });

  it("EBE vide : gardé vide, jamais zéro", async () => {
    const s = await createScenario(A.ctx, { ...input(), name: "Sans EBE", ebe: "", revenueHt: "" });
    expect(s.ebe).toBeNull();
    expect((await getScenario(A.ctx, s.id)).sim.verdict).toBe("inconnu");
  });

  it("variante, modification, statut, journal ; établissement hors périmètre masqué", async () => {
    const s = await createScenario(A.ctx, {
      ...input(),
      name: "Travaux Café",
      kind: "travaux",
      establishmentId: other,
    });
    const v = await duplicateScenario(A.ctx, s.id);
    expect(v).toMatchObject({ name: "Travaux Café (variante)", establishmentId: other, status: "etude" });
    await updateScenario(A.ctx, v.id, {
      ...input(),
      name: "Travaux Café 10 ans",
      kind: "travaux",
      establishmentId: other,
      loanYears: 10,
    });
    await setScenarioStatus(A.ctx, v.id, "retenu");
    expect((await getScenario(A.ctx, v.id)).scenario).toMatchObject({ status: "retenu", loanYears: 10 });
    await expect(setScenarioStatus(A.ctx, v.id, "vendu")).rejects.toThrow(/Statut/);
    const restricted = as("director", [est]);
    expect((await listScenarios(restricted)).map((x) => x.name)).not.toContain("Travaux Café 10 ans");
    await expect(getScenario(restricted, v.id)).rejects.toThrow(PermissionDeniedError);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.organizationId, A.ctx.organizationId));
    expect(audit.map((a) => a.action)).toEqual(
      expect.arrayContaining(["investment.create", "investment.duplicate", "investment.update", "investment.status"]),
    );
  });

  it("chiffres des 12 derniers mois pour préremplir, selon les droits", async () => {
    expect(last12Months("2026-11-29")).toEqual({ from: "2025-11-01", to: "2026-10-31" });
    expect(last12Months("2026-01-05")).toEqual({ from: "2025-01-01", to: "2025-12-31" });
    await importSalesFile(A.ctx, {
      establishmentId: est,
      fileName: "ventes-12m.csv",
      content: [
        "date;reference;categorie;montant_ttc;taux_tva;couverts",
        "2026-10-02;T1;Cuisine;110,00;10;2",
        "2026-11-03;T2;Cuisine;220,00;10;2",
      ].join("\n"),
      today: "2026-11-29",
    });
    const b = await establishmentBaselines(A.ctx, [est, other], "2026-11-29");
    expect(b[est]).toMatchObject({
      revenueHt: expect.stringMatching(/^100(\.0+)?$/),
      from: "2025-11-01",
      to: "2026-10-31",
    });
    expect(b[other]?.revenueHt ?? null).toBeNull();
    expect(await establishmentBaselines(as("director", [other]), [est, other], "2026-11-29")).not.toHaveProperty(est);
    await expect(establishmentBaselines(as("accountant"), [est], "2026-11-29")).rejects.toThrow(PermissionDeniedError);
  });
});
