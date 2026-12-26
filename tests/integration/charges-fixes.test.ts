import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createExpense } from "@/lib/services/finance/expenses";
import { importSalesFile } from "@/lib/services/finance/sales";
import { fixedChargesOfMonth } from "@/lib/services/finance/fixed-charges";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const nov = { from: "2026-11-01", to: "2026-11-30" };

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Fixes");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Fixes SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Fixes Paris" })).id;
  const base = { establishmentId: est, dataStatus: "real_unvalidated" as const, recurrence: "monthly" as const };
  await createExpense(A.ctx, {
    ...base,
    category: "rent",
    label: "Loyer (bail)",
    periodStart: "2026-10-01",
    amountHt: "3000",
    vatRate: "0.20",
  });
  await createExpense(A.ctx, {
    ...base,
    category: "energy",
    label: "Eau",
    periodStart: "2026-11-01",
    amountHt: "90",
    vatRate: "0.055",
  });
  const csv = [
    "date;reference;categorie;montant_ttc;taux_tva;montant_ht;couverts;mode_paiement",
    "2026-11-03;T1;Cuisine;1100,00;10;;20;CB",
    "2026-11-04;T2;Cuisine;2200,00;10;;30;CB",
  ].join("\n");
  const imp = await importSalesFile(A.ctx, {
    establishmentId: est,
    fileName: "nov.csv",
    content: csv,
    today: "2026-11-29",
  });
  expect(imp.ok).toBe(true);
});
afterAll(async () => {
  await pool.end();
});

describe("charges fixes du mois (v0.568)", () => {
  it("CA par jour, charges fixes saisies par poste et résultat du mois", async () => {
    const d = await fixedChargesOfMonth(A.ctx, [est], nov);
    expect(d.result.revenueHt.value).toBe("3000.00");
    const sold = d.result.dailyRevenueHt.filter((x) => x.amountHt !== "0.00");
    expect(sold).toEqual([
      { date: "2026-11-03", amountHt: "1000.00" },
      { date: "2026-11-04", amountHt: "2000.00" },
    ]);
    const rent = d.rows.find((r) => r.category === "rent")!;
    const energy = d.rows.find((r) => r.category === "energy")!;
    expect(rent.amountHt).toBe("3000.00");
    expect(energy.amountHt).toBe("90.00");
    expect(rent.pennylane).toEqual([]);
    expect(d.fixedTotalHt).toBe("3090.00");
    expect(d.manual.map((m) => m.label).sort()).toEqual(["Eau", "Loyer (bail)"]);
    expect(d.pennylaneConnected).toBe(false);
    expect(d.rows.find((r) => r.category === "insurance")!.amountHt).toBeNull();
  });
  it("une facture Pennylane d'un restaurant ne dit pas « remplacée » la saisie d'un autre (C12-144)", async () => {
    const co = await createCompany(A.ctx, { legalName: "Deux SAS" });
    const autre = (await createEstablishment(A.ctx, { companyId: co.id, name: "Fixes Lyon" })).id;
    const saisie = await createExpense(A.ctx, {
      establishmentId: autre,
      dataStatus: "real_unvalidated",
      recurrence: "monthly",
      category: "rent",
      label: "Loyer de Lyon",
      periodStart: "2026-11-01",
      amountHt: "1000",
      vatRate: "0.20",
    });
    await db.insert(schema.pennylaneRecords).values({
      organizationId: A.ctx.organizationId,
      establishmentId: autre,
      kind: "supplier_invoice",
      externalId: "loyer-lyon",
      thirdParty: "Bailleur fictif",
      date: "2026-11-05",
      amount: "1440",
      raw: { currency_amount_before_tax: "1200.00", currency: "EUR" },
      categories: [{ id: "c1", label: "Loyer", weight: "1", groupId: null }],
    });
    const d = await fixedChargesOfMonth(A.ctx, [est, autre], nov);
    // Lyon : la facture remplace la saisie. Paris : la saisie compte toujours, en entier.
    expect(d.replacedManualIds).toEqual([saisie.id]);
    const rent = d.rows.find((r) => r.category === "rent")!;
    expect(rent).toMatchObject({ amountHt: "4200.00", manual: true });
    expect(rent.pennylane.map((x) => x.supplier)).toEqual(["Bailleur fictif"]);
    const lyon = await fixedChargesOfMonth(A.ctx, [autre], nov);
    expect(lyon.rows.find((r) => r.category === "rent")).toMatchObject({ amountHt: "1200.00", manual: false });
    const paris = await fixedChargesOfMonth(A.ctx, [est], nov);
    expect(paris.replacedManualIds).toEqual([]);
  });
  it("une autre organisation ne lit pas cet établissement", async () => {
    await expect(fixedChargesOfMonth(B.ctx, [est], nov)).rejects.toThrow();
  });
  it("sans droit Finance : refusé", async () => {
    const cook = { ...A.ctx, role: "staff" as const };
    await expect(fixedChargesOfMonth(cook, [est], nov)).rejects.toBeInstanceOf(PermissionDeniedError);
  });
});
