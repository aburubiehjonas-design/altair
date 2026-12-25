import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { categoryBreakdown, treasury } from "@/lib/services/finance/bank-tresorerie";
import { deleteAccount, deleteImport, importStatement, listImports } from "@/lib/services/finance/bank-releves";
import { listAccounts, saveAccount, setAccountArchived } from "@/lib/services/finance/bank";
import { listTransactions, setInvoicePaid } from "@/lib/services/finance/bank-mouvements";
import { dashboardTiles } from "@/lib/services/steering/dashboard";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, acc: string, inv: string, inv2: string;
const TODAY = "2026-12-20";
const csv = (rows: string[]) => ["Date;Libellé;Montant;Solde", ...rows].join("\n");
const line = (price: string) => ({
  label: "Saumon",
  category: "food" as const,
  quantity: "10",
  unit: "kg" as const,
  unitPriceHt: price,
  vatRate: "5,5",
  trackPrice: true,
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Releve");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Relevé SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Relais" })).id;
  const metro = (await createSupplier(A.ctx, { name: "Metro France", paymentTermsDays: 30 })).id;
  inv = (
    await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: metro,
      invoiceNumber: "F-1",
      invoiceDate: "2026-12-01",
      dueDate: "2026-12-05",
      lines: [line("20.00")],
    })
  ).id; // 211,00 TTC
  inv2 = (
    await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: metro,
      invoiceNumber: "F-2",
      invoiceDate: "2026-12-01",
      lines: [line("30.00")],
    })
  ).id; // 316,50 TTC
  acc = (
    await saveAccount(A.ctx, null, {
      establishmentId: est,
      name: "Compte courant",
      openingBalance: "1000,00",
      openingDate: "2026-12-01",
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("suppression d'un relevé bancaire", () => {
  it("les opérations d'un relevé supprimé disparaissent du solde, de la banque et du tableau de bord ; la facture rapprochée redevient à payer", async () => {
    const r = await importStatement(A.ctx, {
      accountId: acc,
      fileName: "decembre.csv",
      content: csv(["05/12/2026;PRLV METRO FRANCE;-211,00;", "10/12/2026;REMISE CARTE;5000,00;"]),
    });
    expect(r).toMatchObject({ ok: true, inserted: 2, matched: 1 });
    await setInvoicePaid(A.ctx, inv2, "2026-12-08"); // payée à la main : jamais touchée
    expect((await listAccounts(A.ctx, est))[0]!.balance).toBe("5789.00");
    expect((await dashboardTiles(A.ctx, [est], est, TODAY)).bank?.balance).toBe("5789.00");

    const [imp] = await listImports(A.ctx, est);
    expect(imp).toMatchObject({ fileName: "decembre.csv", operations: 2, account: "Compte courant" });
    await expect(deleteImport(B.ctx, imp!.id)).rejects.toThrow();
    await expect(deleteImport({ ...A.ctx, role: "staff" }, imp!.id)).rejects.toThrow(PermissionDeniedError);

    expect(await deleteImport(A.ctx, imp!.id)).toMatchObject({ removed: 2, invoicesReopened: 1 });
    expect(await listImports(A.ctx, est)).toEqual([]);
    expect((await listAccounts(A.ctx, est))[0]!.balance).toBe("1000.00");
    expect((await dashboardTiles(A.ctx, [est], est, TODAY)).bank?.balance).toBe("1000.00");
    expect((await listTransactions(A.ctx, { establishmentId: est })).total).toBe(0);
    const invs = await db
      .select({ id: schema.purchaseInvoices.id, paidAt: schema.purchaseInvoices.paidAt })
      .from(schema.purchaseInvoices)
      .where(eq(schema.purchaseInvoices.establishmentId, est));
    expect(Object.fromEntries(invs.map((i) => [i.id, i.paidAt]))).toEqual({ [inv]: null, [inv2]: "2026-12-08" });
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "bank.import_delete"));
    expect(audit).toHaveLength(1);

    // Le même fichier peut être réimporté.
    expect(
      await importStatement(A.ctx, {
        accountId: acc,
        fileName: "decembre.csv",
        content: csv(["05/12/2026;PRLV METRO FRANCE;-211,00;", "10/12/2026;REMISE CARTE;5000,00;"]),
      }),
    ).toMatchObject({ ok: true, inserted: 2 });
  });

  it("un compte archivé ne compte plus nulle part ; un compte supprimé emporte ses relevés et opérations", async () => {
    await setAccountArchived(A.ctx, acc, true);
    expect((await listTransactions(A.ctx, { establishmentId: est })).total).toBe(0);
    expect(await categoryBreakdown(A.ctx, est, "2026-12-01", TODAY)).toEqual([]);
    expect((await treasury(A.ctx, est, TODAY, 30)).hasData).toBe(false);
    expect((await dashboardTiles(A.ctx, [est], est, TODAY)).bank?.balance).toBeNull();

    await expect(deleteAccount(B.ctx, acc)).rejects.toThrow();
    expect(await deleteAccount(A.ctx, acc)).toMatchObject({ removed: 2, imports: 1, invoicesReopened: 1 });
    expect(await listAccounts(A.ctx, est, { includeArchived: true })).toEqual([]);
    expect(
      await db.select().from(schema.bankTransactions).where(eq(schema.bankTransactions.establishmentId, est)),
    ).toEqual([]);
  });
});
