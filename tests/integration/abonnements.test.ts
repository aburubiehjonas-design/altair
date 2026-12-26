import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createExpense } from "@/lib/services/finance/expenses";
import { subscriptionsOverview } from "@/lib/services/finance/subscriptions";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const TODAY = "2026-12-01";
const line = (label: string, price: string) => ({
  label,
  category: "telecom_software" as const,
  quantity: "1",
  unit: "pièce" as const,
  unitPriceHt: price,
  vatRate: "20",
  trackPrice: false,
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Abonnements");
  B = await makeTenant("AbonnementsVoisin");
  const co = await createCompany(A.ctx, { legalName: "Abonnements SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  const soft = (await createSupplier(A.ctx, { name: "Logiciel Resa" })).id;
  for (const [i, d] of ["2026-08-03", "2026-09-03", "2026-10-03", "2026-11-03"].entries()) {
    await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: soft,
      invoiceNumber: `R-${i}`,
      invoiceDate: d,
      lines: [line("Abonnement mensuel", i === 3 ? "49.00" : "45.00")],
    });
  }
  const meat = (await createSupplier(A.ctx, { name: "Boucherie" })).id;
  for (const [i, d] of ["2026-08-04", "2026-09-04", "2026-10-04", "2026-11-04"].entries()) {
    await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: meat,
      invoiceNumber: `B-${i}`,
      invoiceDate: d,
      lines: [{ ...line("Viande", ["410", "980", "300", "650"][i]!), category: "food" as const }],
    });
  }
  for (const d of ["2026-09-10", "2026-10-10", "2026-11-10"]) {
    await createExpense(A.ctx, {
      establishmentId: est,
      category: "telecom_software",
      label: "Box internet",
      supplier: "Opérateur",
      periodStart: d,
      periodEnd: d,
      amountHt: "35",
      vatRate: "20",
      dataStatus: "real_unvalidated",
    });
  }
  await createExpense(A.ctx, {
    establishmentId: est,
    category: "rent",
    label: "Loyer",
    periodStart: "2026-01-01",
    periodEnd: "2026-01-31",
    amountHt: "2500",
    vatRate: "20",
    dataStatus: "real_unvalidated",
    recurrence: "monthly",
  });
});
afterAll(async () => {
  await pool.end();
});

describe("Abonnements payés (FIN-SUBS-001 à 003)", () => {
  it("repérés dans les factures et les charges ; fournisseur aux montants variables exclu ; totaux", async () => {
    const r = await subscriptionsOverview(A.ctx, [est], TODAY);
    expect(r.list.map((x) => [x.label, x.origin, x.frequency, x.monthlyHt])).toEqual([
      ["Logiciel Resa", "facture", "monthly", "49.00"],
      ["Opérateur", "charge", "monthly", "35.00"],
    ]);
    expect(r.list.find((x) => x.label === "Logiciel Resa")).toMatchObject({
      increasePct: "8.9",
      nextDate: "2026-12-03",
      status: "actif",
    });
    // C-07 : le loyer n'est pas un abonnement, il est listé à part et hors du total.
    expect(r.totals).toMatchObject({ count: 2, monthlyHt: "84.00", yearlyHt: "1008.00", increases: 1 });
    expect(r.fixed.map((x) => [x.label, x.origin, x.monthlyHt])).toEqual([["Loyer", "declare", "2500.00"]]);
    expect(r.fixedTotals).toMatchObject({ count: 1, monthlyHt: "2500.00" });
  });

  it("droits : sans « finance.view » refusé ; autre organisation refusée ; établissement limité", async () => {
    await expect(subscriptionsOverview({ ...A.ctx, role: "chef" } as AccessContext, [est], TODAY)).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(subscriptionsOverview(B.ctx, [est], TODAY)).rejects.toThrow();
    await expect(
      subscriptionsOverview({ ...A.ctx, role: "manager", establishmentIds: [] }, [est], TODAY),
    ).rejects.toThrow();
    expect((await subscriptionsOverview({ ...A.ctx, role: "manager" }, [est], TODAY)).list).toHaveLength(2);
  });
});
