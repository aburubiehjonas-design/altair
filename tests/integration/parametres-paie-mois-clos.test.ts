import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { closePeriod } from "@/lib/services/finance/period-close";
import {
  deletePayrollParameterVersion,
  PayrollParametersError,
  savePayrollParameters,
} from "@/lib/services/team/payroll-cost";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * ARC-32 (audit d'architecture, v0.620) : une version des paramètres de masse salariale s'applique jusqu'à la suivante.
 * La créer, la modifier ou la supprimer dans une plage qui touche un mois clôturé changerait le coût d'un mois figé : refusé.
 */
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("ParamsClos");
  const co = await createCompany(A.ctx, { legalName: "ParamsClos SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Clos" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Libre" })).id;
  // Versions posées AVANT la clôture : janvier et septembre.
  await savePayrollParameters(A.ctx, { establishmentId: est, effectiveFrom: "2026-01-01", employerChargePct: "42" });
  await savePayrollParameters(A.ctx, { establishmentId: est, effectiveFrom: "2026-09-01", employerChargePct: "44" });
  await closePeriod(A.ctx, { establishmentId: est, month: "2026-10", today: "2026-12-02" });
});
afterAll(async () => {
  await pool.end();
});

const versionOf = async (from: string) =>
  (
    await db
      .select()
      .from(schema.payrollParameters)
      .where(and(eq(schema.payrollParameters.establishmentId, est), eq(schema.payrollParameters.effectiveFrom, from)))
  )[0];

describe("paramètres de masse salariale et mois clôturés (ARC-32)", () => {
  it("refuse une nouvelle version dont la plage touche octobre clôturé", async () => {
    await expect(
      savePayrollParameters(A.ctx, { establishmentId: est, effectiveFrom: "2026-10-15", employerChargePct: "50" }),
    ).rejects.toThrow(PayrollParametersError);
    await expect(
      savePayrollParameters(A.ctx, { establishmentId: est, effectiveFrom: "2026-10-15", employerChargePct: "50" }),
    ).rejects.toThrow(/clôtur/);
    expect(await versionOf("2026-10-15")).toBeUndefined();
  });

  it("refuse de modifier la version de septembre, qui couvre octobre", async () => {
    await expect(
      savePayrollParameters(A.ctx, { establishmentId: est, effectiveFrom: "2026-09-01", employerChargePct: "46" }),
    ).rejects.toThrow(PayrollParametersError);
    expect((await versionOf("2026-09-01"))!.employerChargePct).toMatch(/^44/);
  });

  it("refuse de supprimer une version qui couvre un mois clôturé", async () => {
    const v = (await versionOf("2026-09-01"))!;
    await expect(deletePayrollParameterVersion(A.ctx, { id: v.id, reason: "erreur" })).rejects.toThrow(
      PayrollParametersError,
    );
    expect(await versionOf("2026-09-01")).toBeDefined();
  });

  it("accepte une version après le mois clôturé, puis sa modification et sa suppression", async () => {
    await savePayrollParameters(A.ctx, { establishmentId: est, effectiveFrom: "2026-11-01", employerChargePct: "45" });
    await savePayrollParameters(A.ctx, {
      establishmentId: est,
      effectiveFrom: "2026-11-01",
      employerChargePct: "45.5",
    });
    const v = (await versionOf("2026-11-01"))!;
    expect(v.employerChargePct).toMatch(/^45\.5/);
    await deletePayrollParameterVersion(A.ctx, { id: v.id, reason: "essai" });
    expect(await versionOf("2026-11-01")).toBeUndefined();
  });

  it("un autre établissement sans clôture n'est pas bloqué", async () => {
    const r = await savePayrollParameters(A.ctx, {
      establishmentId: est2,
      effectiveFrom: "2026-10-15",
      employerChargePct: "40",
    });
    expect(r.establishmentId).toBe(est2);
  });
});
