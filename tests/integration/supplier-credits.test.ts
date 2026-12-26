/** Avoirs fournisseurs et sorties habituelles dans les deux prévisions de trésorerie, sans Pennylane (C19-017, C19-019). */
import { afterAll, beforeAll, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { saveAccount } from "@/lib/services/finance/bank";
import { setInvoicePaid } from "@/lib/services/finance/bank-mouvements";
import { statementHistory, treasury } from "@/lib/services/finance/bank-tresorerie";
import { cashPosition } from "@/lib/services/finance/cash-position";
import { addDays } from "@/lib/reservations/rules";
import { makeTenant, resetTestDatabase } from "./helpers";

const TODAY = "2026-12-07";
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, acc: string, credit: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Avoirs");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Avoirs SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  const metro = (await createSupplier(A.ctx, { name: "Metro" })).id;
  const primeur = (await createSupplier(A.ctx, { name: "Primeur" })).id;
  const add = async (supplierId: string, invoiceNumber: string, kind: "invoice" | "credit_note", price: string) =>
    (
      await createInvoice(A.ctx, {
        establishmentId: est,
        supplierId,
        invoiceNumber,
        kind,
        invoiceDate: "2026-12-01",
        dueDate: "2026-12-20",
        lines: [
          {
            label: "Saumon",
            category: "food",
            quantity: "10",
            unit: "kg",
            unitPriceHt: price,
            vatRate: "5,5",
            trackPrice: false,
          },
        ],
      })
    ).id;
  await add(metro, "F-1", "invoice", "30.00"); // 316,50 TTC
  credit = await add(metro, "A-1", "credit_note", "10.00"); // 105,50 TTC
  await add(primeur, "A-2", "credit_note", "20.00"); // 211,00 TTC, aucune facture à diminuer
  const r = await saveAccount(A.ctx, null, {
    establishmentId: est,
    name: "Compte courant",
    openingBalance: "5000",
    openingDate: "2026-06-01",
    alertThreshold: "0",
  } as Parameters<typeof saveAccount>[2]);
  acc = typeof r === "string" ? r : (r as { id: string }).id;
});
afterAll(async () => {
  await pool.end();
});

it("un avoir diminue la facture du même fournisseur, jamais plus, dans les deux prévisions", async () => {
  const t = await treasury(A.ctx, est, TODAY, 30);
  if (!t.hasData) throw new Error("données attendues");
  expect(t.invoices.map((i) => [i.label, i.amount])).toEqual([["Metro · facture F-1 · avoir A-1 déduit", "-211.00"]]);
  expect(t.figures.end.value).toBe("4789.00"); // 5 000 − (316,50 − 105,50)
  expect(t.figures.payables.warnings.join(" ")).toMatch(/déduits : 105,50 €.*non comptés : 211,00 €/);
  const p = await cashPosition(A.ctx, est, TODAY, 30);
  expect(p.due.map((d) => [d.label, d.amount])).toEqual([["Metro · F-1 · avoir A-1 déduit", "-211.00"]]);
  expect(p.figures.payables.value).toBe("211.00");
  expect(p.figures.end.value).toBe("4789.00");
});

it("un avoir marqué utilisé n'est plus déduit", async () => {
  await setInvoicePaid(A.ctx, credit, TODAY);
  const t = await treasury(A.ctx, est, TODAY, 30);
  expect(t.hasData && t.figures.end.value).toBe("4683.50"); // 5 000 − 316,50
  await setInvoicePaid(A.ctx, credit, null);
});

it("relevés importés : ventes estimées et salaires vont ensemble, sinon un message le dit", async () => {
  const tx = (bookingDate: string, amount: string, category: string, n: number) => ({
    organizationId: A.ctx.organizationId,
    establishmentId: est,
    accountId: acc,
    bookingDate,
    label: `${category} ${n}`,
    amount,
    category,
    rowHash: `${category}-${bookingDate}-${n}`,
  });
  const rows = [];
  for (let k = 1; k <= 56; k++) rows.push(tx(addDays(TODAY, -k), "100.00", "ventes_cb", k));
  await db.insert(schema.bankTransactions).values(rows as (typeof schema.bankTransactions.$inferInsert)[]);
  const before = await treasury(A.ctx, est, TODAY, 30);
  if (!before.hasData) throw new Error("données attendues");
  expect(before.salesTotal).toBe("3000.00"); // 30 jours × 100
  expect(before.missingOutflows).toEqual(expect.arrayContaining(["Salaires"]));

  const pay = ["2026-08-31", "2026-09-30", "2026-10-31", "2026-11-30"].map((d, k) => tx(d, "-1500.00", "salaires", k));
  await db.insert(schema.bankTransactions).values(pay as (typeof schema.bankTransactions.$inferInsert)[]);
  const after = await treasury(A.ctx, est, TODAY, 30);
  if (!after.hasData) throw new Error("données attendues");
  expect(after.habitualTotal).toBe("-1500.00"); // salaires du 31 décembre
  // 5 000 + 56 × 100 − 4 × 1 500 + 3 000 − 1 500 − 211
  expect(after.figures.end.value).toBe("5889.00");
  expect(after.missingOutflows).not.toContain("Salaires");
  await expect(statementHistory(B.ctx, est, "2026-01-01", TODAY)).rejects.toThrow();
});
