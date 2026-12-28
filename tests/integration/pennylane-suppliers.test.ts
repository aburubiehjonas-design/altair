import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { savePennylaneToken } from "@/lib/services/finance/pennylane-connexion";
import { syncPennylane } from "@/lib/services/finance/pennylane";
import { categorizeInPennylane, validateAccountingInPennylane } from "@/lib/services/finance/pennylane-write";
import { PennylaneAlreadySentError } from "@/lib/services/finance/pennylane-write-commun";
import {
  checkNewInvoice,
  createSupplierInPennylane,
  importInvoiceToPennylane,
} from "@/lib/services/finance/pennylane-write-creation";
import { unmatchTransactionInPennylane } from "@/lib/services/finance/pennylane-write-banque";
import { clearPennylaneLists, pennylaneCategories, pennylaneSuppliers } from "@/lib/services/finance/pennylane-lists";
import { invoiceDetail } from "@/lib/services/finance/invoice-detail";
import { PennylaneError, type Fetcher } from "@/lib/pennylane/client";
import { makeTenant, resetTestDatabase } from "./helpers";

// Lot 2 « Pennylane dans ALTAIR » : fournisseurs, catégories, validation, dépôt de facture. Aucun réseau.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, inv: string;
const TOKEN = "pl_test_0123456789abcdefWXYZ";
const calls: { method: string; path: string; body: unknown }[] = [];
let gets = 0;
let serveList = false;
const res = (status: number, body = ""): Awaited<ReturnType<Fetcher>> => ({
  status,
  headers: { get: () => null },
  text: async () => body,
});
const list = (items: unknown[]) => JSON.stringify({ items, has_more: false, next_cursor: null });
const fake: Fetcher = async (url, init) => {
  const path = new URL(url).pathname.replace(/^.*\/v2/, "");
  if (path === "/me")
    return res(200, JSON.stringify({ user: { first_name: "T" }, company: { id: 3, name: "Bistrot SAS" } }));
  if (init.method === "GET" || !init.method) {
    gets++;
    if (path === "/categories")
      return res(
        200,
        list([
          { id: 702, label: "Boissons", category_group: { id: 70 }, direction: "cash_out" },
          { id: 701, label: "Achats matières", category_group: { id: 70 }, direction: null },
          { id: 703, label: "Ventes salle", category_group: { id: 71 }, direction: "cash_in" },
        ]),
      );
    if (path === "/suppliers")
      return res(
        200,
        list([
          { id: 12, name: "Marée" },
          { id: 11, name: "Boucherie" },
        ]),
      );
    if (path === "/supplier_invoices" && serveList)
      return res(
        200,
        list([{ id: 4701, invoice_number: "F-7", date: "2026-12-01", amount: "60.00", accounting_status: "complete" }]),
      );
    return res(200, list([]));
  }
  const body = init.body instanceof FormData ? "form" : init.body ? JSON.parse(String(init.body)) : null;
  calls.push({ method: init.method, path, body });
  if (path === "/file_attachments") return res(201, JSON.stringify({ id: 77 }));
  if (path === "/suppliers") return res(201, JSON.stringify({ id: 601 }));
  if (path === "/supplier_invoices/import") return res(201, JSON.stringify({ id: 9101 }));
  return res(204);
};

beforeAll(async () => {
  await resetTestDatabase();
  clearPennylaneLists();
  A = await makeTenant("Fournisseurs");
  B = await makeTenant("Voisin");
  const co = (await createCompany(A.ctx, { legalName: "Bistrot SAS" })).id;
  est = (await createEstablishment(A.ctx, { companyId: co, name: "Bistrot" })).id;
  await savePennylaneToken(A.ctx, est, TOKEN, db, fake);
  const [r] = await db
    .insert(schema.pennylaneRecords)
    .values({
      organizationId: A.org.id,
      establishmentId: est,
      kind: "supplier_invoice",
      externalId: "4701",
      number: "F-7",
      thirdParty: "Marée",
      date: "2026-12-01",
      amount: "60.00",
      paymentStatus: "unpaid",
      raw: { accounting_status: "validation_needed", altair_matched_transactions: ["9901"] },
    })
    .returning();
  inv = r!.id;
});
afterAll(async () => {
  await pool.end();
});

describe("Pennylane dans ALTAIR, lot 2 : fournisseurs", () => {
  it("listes lues en direct, dépenses seulement, gardées 10 minutes, invisibles pour un autre compte", async () => {
    gets = 0;
    const cats = await pennylaneCategories(A.ctx, est, db, fake);
    expect(cats!.map((c) => c.label)).toEqual(["Achats matières", "Boissons"]);
    expect(cats![0]).toEqual({ id: "701", label: "Achats matières", groupId: "70" });
    await pennylaneCategories(A.ctx, est, db, fake);
    expect(gets).toBe(1);
    expect((await pennylaneSuppliers(A.ctx, est, db, fake))!.map((s) => s.name)).toEqual(["Boucherie", "Marée"]);
    await expect(pennylaneCategories(B.ctx, est, db, fake)).rejects.toThrow();
  });

  it("ranger, valider, défaire : une écriture chacune, fiche locale et journal", async () => {
    calls.length = 0;
    await categorizeInPennylane(A.ctx, inv, { id: "701", label: "Achats matières", groupId: "70" }, db, fake);
    await validateAccountingInPennylane(A.ctx, inv, db, fake);
    await unmatchTransactionInPennylane(A.ctx, inv, "9901", db, fake);
    expect(calls).toEqual([
      { method: "PUT", path: "/supplier_invoices/4701/categories", body: [{ id: 701, weight: "1" }] },
      { method: "PUT", path: "/supplier_invoices/4701/validate_accounting", body: null },
      { method: "DELETE", path: "/supplier_invoices/4701/matched_transactions/9901", body: null },
    ]);
    const d = await invoiceDetail(A.ctx, inv, db);
    expect(d!.categories).toEqual([{ id: "701", label: "Achats matières" }]);
    expect(d!.accountingStatus).toBe("complete");
    expect(d!.matched).toHaveLength(0);
    await expect(categorizeInPennylane(A.ctx, inv, { id: "x", label: "x", groupId: null }, db, fake)).rejects.toThrow(
      PennylaneError,
    );
    await expect(validateAccountingInPennylane(B.ctx, inv, db, fake)).rejects.toThrow();
  });

  it("déposer une facture : fichier, puis import sur une ligne (HT et TVA calculés au centime)", async () => {
    calls.length = 0;
    const id = await importInvoiceToPennylane(
      A.ctx,
      est,
      {
        file: { bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, 1, 2]), name: "facture.pdf", type: "application/pdf" },
        supplierId: "12",
        supplierName: "Marée",
        number: "M-55",
        date: "2026-12-10",
        deadline: "2027-01-09",
        amountTtc: "105,50",
        vatRate: "0.055",
      },
      db,
      fake,
    );
    expect(calls.map((c) => c.path)).toEqual(["/file_attachments", "/supplier_invoices/import"]);
    expect(calls[1]!.body).toMatchObject({
      file_attachment_id: 77,
      supplier_id: 12,
      invoice_number: "M-55",
      currency_amount_before_tax: "100.00",
      currency_tax: "5.50",
      currency_amount: "105.50",
      invoice_lines: [{ currency_amount: "105.50", currency_tax: "5.50", vat_rate: "FR_55" }],
    });
    const [r] = await db.select().from(schema.pennylaneRecords).where(eq(schema.pennylaneRecords.id, id));
    expect([r!.externalId, r!.thirdParty, r!.amount, r!.dueDate]).toEqual(["9101", "Marée", "105.5000", "2027-01-09"]);
    // Audit 60 métiers A-21 : facture à deux taux, une ligne par taux, total HT = somme des lignes.
    calls.length = 0;
    await importInvoiceToPennylane(
      A.ctx,
      est,
      {
        file: { bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, 1, 2]), name: "facture.pdf", type: "application/pdf" },
        supplierId: "12",
        supplierName: "Marée",
        number: "M-56",
        date: "2026-12-10",
        deadline: "2027-01-09",
        amountTtc: "225,50",
        vatRate: "0.055",
        second: { amountTtc: "120", vatRate: "0.2" },
      },
      db,
      fake,
    );
    expect(calls[1]!.body).toMatchObject({
      currency_amount_before_tax: "200.00",
      currency_tax: "25.50",
      currency_amount: "225.50",
      invoice_lines: [
        { currency_amount: "105.50", currency_tax: "5.50", vat_rate: "FR_55" },
        { currency_amount: "120.00", currency_tax: "20.00", vat_rate: "FR_200" },
      ],
    });
    await expect(
      importInvoiceToPennylane(
        A.ctx,
        est,
        {
          file: { bytes: new Uint8Array([1]), name: "f.pdf", type: "application/pdf" },
          supplierId: "12",
          supplierName: "Marée",
          number: null,
          date: "2026-12-10",
          deadline: "2027-01-09",
          amountTtc: "-3",
          vatRate: "0.2",
        },
        db,
        fake,
      ),
    ).rejects.toThrow(/Montant/);
  });

  it("créer un fournisseur : POST /suppliers, liste relue ensuite", async () => {
    calls.length = 0;
    gets = 0;
    expect(
      await createSupplierInPennylane(
        A.ctx,
        est,
        {
          name: " Fromagerie ",
          siret: "123 456 789 00012",
          vatNumber: null,
          email: "cmd@fromage.example",
          address: null,
        },
        db,
        fake,
      ),
    ).toBe("601");
    expect(calls[0]).toEqual({
      method: "POST",
      path: "/suppliers",
      body: { name: "Fromagerie", establishment_no: "12345678900012", emails: ["cmd@fromage.example"] },
    });
    await pennylaneSuppliers(A.ctx, est, db, fake);
    expect(gets).toBe(1);
    const acts = (await db.select().from(schema.auditLog)).map((a) => a.action);
    expect(acts).toEqual(
      expect.arrayContaining([
        "pennylane.invoice.categorize",
        "pennylane.invoice.validate_accounting",
        "pennylane.invoice.unmatch_transaction",
        "pennylane.invoice.import",
        "pennylane.supplier.create",
      ]),
    );
  });

  it("C19-040 : même fournisseur redemandé après une saisie corrigée → repris, pas créé deux fois", async () => {
    const s = { name: "Primeur", siret: null, vatNumber: null, email: null, address: null };
    calls.length = 0;
    expect(await createSupplierInPennylane(A.ctx, est, s, db, fake)).toBe("601");
    expect(await createSupplierInPennylane(A.ctx, est, { ...s, name: " Primeur " }, db, fake)).toBe("601");
    expect(calls).toHaveLength(1);
    await createSupplierInPennylane(A.ctx, est, { ...s, name: "Primeur Nord" }, db, fake);
    expect(calls).toHaveLength(2);
    // C12-326 : deux personnes à la même seconde, une seule fiche.
    const avant = calls.length;
    const sud = () => createSupplierInPennylane(A.ctx, est, { ...s, name: "Primeur Sud" }, db, fake);
    const [un, deux] = await Promise.all([sud(), sud()]);
    expect([un === deux, calls.length - avant]).toEqual([true, 1]);
    const ok = { date: "2026-12-10", deadline: "2027-01-09", amountTtc: "120,00", vatRate: "0.2" };
    expect(checkNewInvoice(ok).ttc.toFixed()).toBe("120.00");
    for (const amountTtc of ["1 234,50 €", "1\u202f234,50", "1.234,50"])
      expect(checkNewInvoice({ ...ok, amountTtc }).ttc.toFixed()).toBe("1234.50");
    expect(() => checkNewInvoice({ ...ok, amountTtc: "12 34" })).toThrow(/illisible/);
    expect(() => checkNewInvoice({ ...ok, amountTtc: "" })).toThrow(/Montant/);
    expect(() => checkNewInvoice({ ...ok, date: "2026-02-31" })).toThrow(/Date/);
  });

  it("C19-042 : fichier non déposé (coupure) → renvoi possible ; coupure pendant la création → bloquée et dite", async () => {
    const inv = {
      file: { bytes: new Uint8Array([1, 2, 3, 42]), name: "facture.pdf", type: "application/pdf" },
      supplierId: "11",
      supplierName: "Boucherie",
      number: "C19-042",
      date: "2026-12-11",
      deadline: "2027-01-10",
      amountTtc: "120,00",
      vatRate: "0.2",
    };
    const cutOn =
      (part: string): Fetcher =>
      async (url, init) => {
        if (init.method === "POST" && url.includes(part)) throw new Error("connexion coupée");
        return fake(url, init);
      };
    const noFile = await importInvoiceToPennylane(A.ctx, est, inv, db, cutOn("/file_attachments")).catch((e) => e);
    expect(noFile).toBeInstanceOf(PennylaneError);
    const cut = await importInvoiceToPennylane(A.ctx, est, inv, db, cutOn("/import")).catch((e) => e);
    expect(cut).toBeInstanceOf(PennylaneError);
    expect(cut).not.toBeInstanceOf(PennylaneAlreadySentError);
    const again = await importInvoiceToPennylane(A.ctx, est, inv, db, fake).catch((e) => e);
    expect(again).toBeInstanceOf(PennylaneAlreadySentError);
    expect(again.state).toBe("coupe");
  });

  it("relire Pennylane garde les liens posés par ALTAIR (altair_*)", async () => {
    await db
      .update(schema.pennylaneRecords)
      .set({
        raw: { accounting_status: "draft", altair_purchase_request_id: "88", altair_matched_transactions: ["5"] },
      })
      .where(eq(schema.pennylaneRecords.id, inv));
    serveList = true;
    await syncPennylane(A.ctx, est, db, fake);
    const [r] = await db.select().from(schema.pennylaneRecords).where(eq(schema.pennylaneRecords.id, inv));
    expect(r!.raw).toMatchObject({
      accounting_status: "complete",
      altair_purchase_request_id: "88",
      altair_matched_transactions: ["5"],
    });
  });
});
