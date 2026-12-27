/** Finance, tour 104 : factures marquées payées à l'import d'un relevé (C19-321, C19-322). */
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveAccount } from "@/lib/services/finance/bank";
import { importStatement } from "@/lib/services/finance/bank-releves";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, est: string, compte: string, n: number;
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Rapprochements");
  const co = await createCompany(A.ctx, { legalName: "Rapprochements fictifs SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Rapprochements" })).id;
  n = 0;
});
beforeEach(async () => {
  const account = { establishmentId: est, name: `Compte ${++n}`, openingBalance: "0", openingDate: "2026-11-01" };
  compte = (await saveAccount(A.ctx, null, account)).id;
});
afterAll(async () => {
  await pool.end();
});

const facture = async (supplierId: string, invoiceNumber: string, invoiceDate: string, unitPriceHt: string) =>
  (
    await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId,
      invoiceNumber,
      invoiceDate,
      dueDate: "2026-12-10",
      lines: [{ label: "Fictif", category: "food", quantity: "10", unit: "kg", unitPriceHt, vatRate: "20" }],
    } as never)
  ).id;
const importer = (...rows: string[]) =>
  importStatement(A.ctx, {
    accountId: compte,
    fileName: "r.csv",
    content: ["Date;Libellé;Montant", ...rows].join("\n"),
  });
const liee = async (label: string) => {
  const T = schema.bankTransactions;
  const [t] = await db.select().from(T).where(eq(T.label, label));
  return t!.purchaseInvoiceId;
};

it("« LOYER PARIS » du même montant ne marque pas payée la facture de « Primeurs de Paris »", async () => {
  const s = (await createSupplier(A.ctx, { name: "Primeurs de Paris" })).id;
  const f = await facture(s, "PP-1001", "2026-12-08", "10.00");
  await importer("10/12/2026;PRLV LOYER PARIS;-120,00");
  expect(await liee("PRLV LOYER PARIS")).toBeNull();
  await importer("11/12/2026;PRLV PRIMEURS PARIS;-120,00");
  expect(await liee("PRLV PRIMEURS PARIS")).toBe(f);
});

it("deux factures du même montant : le numéro écrit dans le libellé décide, quel que soit l'ordre des lignes", async () => {
  const s = (await createSupplier(A.ctx, { name: "Marée Fictive" })).id;
  const a = await facture(s, "MF-2001", "2026-12-07", "20.00");
  const b = await facture(s, "MF-2002", "2026-12-08", "20.00");
  await importer("10/12/2026;PRLV MAREE;-240,00", "10/12/2026;PRLV MAREE MF-2002;-240,00");
  expect(await liee("PRLV MAREE MF-2002")).toBe(b);
  expect(await liee("PRLV MAREE")).toBe(a);
});
