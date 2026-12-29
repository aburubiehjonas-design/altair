/** Finance, tour 195 : la même saisie envoyée deux fois, deux personnes au même instant (C19-505 à C19-509). */
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveAccount } from "@/lib/services/finance/bank";
import { setCategory } from "@/lib/services/finance/bank-mouvements";
import { importStatement } from "@/lib/services/finance/bank-releves";
import { archivePlanItem, savePlanItem } from "@/lib/services/finance/bank-tresorerie";
import { createCreditRequest } from "@/lib/services/finance/credit-requests";
import { createProduct } from "@/lib/services/purchasing/products";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));

let A: Awaited<ReturnType<typeof makeTenant>>, est: string, sup: string, item: string;
type Table = Parameters<typeof db.$count>[0];

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Même instant");
  const co = await createCompany(A.ctx, { legalName: "Même instant SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Même instant Paris" })).id;
  sup = (await createSupplier(A.ctx, { name: "Primeur Fictif" })).id;
  item = (await createProduct(A.ctx, { name: "Tomates", category: "food", unit: "kg", catalogPriceHt: "2" })).id;
});
afterAll(async () => {
  await pool.end();
});

/** Deux envois en même temps, puis un troisième juste après : une seule ligne, la même réponse. */
async function uneLigne(table: Table, run: () => Promise<{ id: string }>) {
  const avant = await db.$count(table);
  const r = await Promise.all([run(), run()]);
  r.push(await run());
  expect(await db.$count(table)).toBe(avant + 1);
  expect(new Set(r.map((x) => x.id)).size).toBe(1);
  return r[0]!.id;
}
const compte = (name: string) =>
  saveAccount(A.ctx, null, { establishmentId: est, name, openingBalance: "1000", openingDate: "2026-12-01" });
const flux = (amount: string) =>
  savePlanItem(A.ctx, null, {
    establishmentId: est,
    label: "Impôt sur les sociétés",
    category: "autre_sortie",
    direction: "out",
    amount,
    startDate: "2027-01-15",
    recurrence: "once",
    endDate: null,
  });

it("flux prévu envoyé deux fois : compté une fois ; un autre montant, ou le même refait après retrait, compte", async () => {
  const id = await uneLigne(schema.cashPlanItems, () => flux("900"));
  expect((await flux("450")).id).not.toBe(id);
  await archivePlanItem(A.ctx, id);
  expect((await flux("900")).id).not.toBe(id);
});

it("compte bancaire envoyé deux fois : créé une fois ; un compte d'un autre nom est créé", async () => {
  const id = await uneLigne(schema.bankAccounts, () => compte("Courant"));
  expect((await compte("Livret")).id).not.toBe(id);
});

it("demande d'avoir envoyée deux fois : une demande et une sortie de stock ; d'autres lignes du même total en font une autre", async () => {
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: sup,
    kind: "invoice",
    invoiceNumber: "F-1",
    invoiceDate: "2026-12-10",
    lines: [
      {
        category: "food",
        label: "Tomates",
        quantity: "20",
        unit: "kg",
        unitPriceHt: "2",
        vatRate: "5,5",
      },
    ],
  });
  const demande = (quantity: string, unitPriceHt: string, removeFromStock = true) =>
    createCreditRequest(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      requestDate: "2026-12-11",
      removeFromStock,
      lines: [{ itemId: item, label: "Tomates", unit: "kg", category: "food", reason: "abime", quantity, unitPriceHt }],
    });
  const id = await uneLigne(schema.creditRequests, () => demande("4", "2"));
  const sorties = await db.select().from(schema.stockLosses).where(eq(schema.stockLosses.organizationId, A.org.id));
  expect(sorties.map((s) => s.quantity)).toEqual(["4.0000"]);
  expect((await demande("2", "4")).id).not.toBe(id);
  // Sans retrait du stock : ce n'est pas la même demande.
  expect((await demande("4", "2", false)).id).not.toBe(id);
});

it("CSV et OFX du même mois importés en même temps : chaque opération compte une fois", async () => {
  const accountId = (await compte("Deux formats")).id;
  const jours = Array.from({ length: 9 }, (_, i) => i + 1);
  const csv = ["Date;Libellé;Montant", ...jours.map((j) => `0${j}/12/2026;OP ${j};-${j}0,00`)].join("\n");
  const ofx = `<OFX><BANKTRANLIST><DTEND>20261210${jours
    .map((j) => `<STMTTRN><DTPOSTED>2026120${j}<TRNAMT>-${j}0.00<FITID>F${j}<NAME>OP ${j}</STMTTRN>`)
    .join("")}</BANKTRANLIST></OFX>`;
  const r = await Promise.all([
    importStatement(A.ctx, { accountId, fileName: "a.csv", content: csv }),
    importStatement(A.ctx, { accountId, fileName: "a.ofx", content: ofx }),
  ]);
  expect(r.every((x) => x.ok)).toBe(true);
  expect(await db.$count(schema.bankTransactions, eq(schema.bankTransactions.accountId, accountId))).toBe(9);
});

it("opération rapprochée d'une facture pendant qu'un collègue la classe : elle reste un paiement de fournisseur", async () => {
  const T = schema.bankTransactions;
  const accountId = (await compte("Classement")).id;
  await importStatement(A.ctx, {
    accountId,
    fileName: "c.csv",
    content: "Date;Libellé;Montant\n12/12/2026;VIREMENT SANS NOM;-42,20",
  });
  const [op] = await db.select().from(T).where(eq(T.accountId, accountId));
  const [facture] = await db.select().from(schema.purchaseInvoices);
  let geste: Promise<PromiseSettledResult<unknown>[]> | null = null;
  await db.transaction(async (tx) => {
    await tx.update(T).set({ purchaseInvoiceId: facture!.id, category: "fournisseurs" }).where(eq(T.id, op!.id));
    geste = Promise.allSettled([setCategory(A.ctx, op!.id, "autre_sortie")]);
    await new Promise((ok) => setTimeout(ok, 300));
  });
  expect((await geste!)[0]!.status).toBe("rejected");
  expect((await db.select().from(T).where(eq(T.id, op!.id)))[0]).toMatchObject({
    category: "fournisseurs",
    purchaseInvoiceId: facture!.id,
  });
});
