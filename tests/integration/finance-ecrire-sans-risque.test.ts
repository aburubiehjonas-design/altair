import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { savePennylaneToken } from "@/lib/services/finance/pennylane-connexion";
import { categorizeInPennylane, updateInvoiceInPennylane } from "@/lib/services/finance/pennylane-write";
import { createCustomerInvoiceInPennylane } from "@/lib/services/finance/pennylane-write-ventes";
import { importInvoiceToPennylane } from "@/lib/services/finance/pennylane-write-creation";
import { unmatchTransactionInPennylane } from "@/lib/services/finance/pennylane-write-banque";
import { PennylaneError, type Fetcher } from "@/lib/pennylane/client";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit Finance du 18/12, lot 2 « Écrire sans risque » (v0.600) : FI-07, FI-08, FI-14, FI-15, FI-16, FI-18. Aucun réseau.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const calls: { method: string; path: string; body: unknown }[] = [];
let importStatus = 201;
let importDelay = 0;
const res = (status: number, body = ""): Awaited<ReturnType<Fetcher>> => ({
  status,
  headers: { get: () => null },
  text: async () => body,
});
const list = (items: unknown[]) => JSON.stringify({ items, has_more: false, next_cursor: null });
let fileIds = 80;
const fake: Fetcher = async (url, init) => {
  const path = new URL(url).pathname.replace(/^.*\/v2/, "");
  if (path === "/me") return res(200, JSON.stringify({ user: { first_name: "T" }, company: { id: 5, name: "SAS" } }));
  if (init.method === "GET" || !init.method) return res(200, list([]));
  const body = init.body instanceof FormData ? "form" : init.body ? JSON.parse(String(init.body)) : null;
  calls.push({ method: init.method, path, body });
  if (path === "/file_attachments") return res(201, JSON.stringify({ id: ++fileIds }));
  if (path === "/supplier_invoices/import") {
    if (importDelay) await new Promise((r) => setTimeout(r, importDelay));
    return importStatus === 201 ? res(201, JSON.stringify({ id: 9300 + calls.length })) : res(importStatus, "{}");
  }
  if (path === "/customer_invoices")
    // Pennylane arrondit la TVA sur le total : un centime de moins que la somme des lignes.
    return res(
      201,
      JSON.stringify({ id: 7100, invoice_number: "F-1", currency_amount: "36.29", currency_tax: "6.05" }),
    );
  return res(204);
};
const invoice = (over: Record<string, unknown> = {}) => ({
  file: { bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, 9, 9, 9]), name: "f.pdf", type: "application/pdf" },
  supplierId: "12",
  supplierName: "Marée",
  number: "R-1",
  date: "2026-12-10",
  deadline: "2027-01-09",
  amountTtc: "50",
  vatRate: "0.2",
  ...over,
});
let recordIds = 5000;
async function record(raw: Record<string, unknown>, categories: unknown = null, label: string | null = null) {
  const [r] = await db
    .insert(schema.pennylaneRecords)
    .values({
      organizationId: A.org.id,
      establishmentId: est,
      kind: "supplier_invoice",
      externalId: String(++recordIds),
      number: "F-9",
      label,
      thirdParty: "Marée",
      date: "2026-12-01",
      amount: "60.00",
      paymentStatus: "unpaid",
      categories: categories as never,
      raw,
    })
    .returning();
  return r!;
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Écrire");
  const co = (await createCompany(A.ctx, { legalName: "Bistrot SAS" })).id;
  est = (await createEstablishment(A.ctx, { companyId: co, name: "Bistrot" })).id;
  await savePennylaneToken(A.ctx, est, "pl_test_0123456789abcdefWXYZ", db, fake);
});
afterAll(async () => {
  await pool.end();
});

describe("Audit Finance lot 2 : écrire sans risque", () => {
  it("FI-07 : une facture ventilée par le comptable n'est remise sur une catégorie qu'avec confirmation", async () => {
    const r = await record({}, [
      { id: "701", label: "Viande", weight: "0.6", groupId: null },
      { id: "702", label: "Poisson", weight: "0.4", groupId: null },
    ]);
    const cat = { id: "701", label: "Viande", groupId: null };
    calls.length = 0;
    await expect(categorizeInPennylane(A.ctx, r.id, cat, db, fake)).rejects.toThrow(/ventilée/);
    expect(calls).toHaveLength(0);
    await categorizeInPennylane(A.ctx, r.id, cat, db, fake, { replaceSplit: true });
    expect(calls.map((c) => c.path)).toEqual([`/supplier_invoices/${r.externalId}/categories`]);
  });

  it("FI-08 : deux clics simultanés ne créent qu'une facture, la clé suit la facture chez Pennylane", async () => {
    calls.length = 0;
    importDelay = 50;
    const both = await Promise.allSettled([
      importInvoiceToPennylane(A.ctx, est, invoice(), db, fake),
      importInvoiceToPennylane(A.ctx, est, invoice(), db, fake),
    ]);
    importDelay = 0;
    expect(both.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const refused = both.find((x) => x.status === "rejected") as PromiseRejectedResult;
    expect(refused.reason).toBeInstanceOf(PennylaneError);
    const imports = calls.filter((c) => c.path === "/supplier_invoices/import");
    expect(imports).toHaveLength(1);
    expect((imports[0]!.body as { external_reference: string }).external_reference).toMatch(/^altair-[0-9a-f]{32}$/);
  });

  it("FI-18 : après un import refusé, le fichier déjà déposé est réutilisé ; jamais celui d'une facture créée", async () => {
    const inv = invoice({ file: { bytes: new Uint8Array([1, 2, 3, 4]), name: "g.pdf", type: "application/pdf" } });
    calls.length = 0;
    importStatus = 422;
    await expect(importInvoiceToPennylane(A.ctx, est, inv, db, fake)).rejects.toThrow(PennylaneError);
    importStatus = 201;
    const firstFile = fileIds;
    await importInvoiceToPennylane(A.ctx, est, { ...inv, number: "R-2" }, db, fake);
    expect(calls.filter((c) => c.path === "/file_attachments")).toHaveLength(1);
    const imports = calls.filter((c) => c.path === "/supplier_invoices/import");
    expect((imports[1]!.body as { file_attachment_id: number }).file_attachment_id).toBe(firstFile);
    // Même fichier pour une autre facture : il est redéposé (le premier porte déjà une facture).
    calls.length = 0;
    await importInvoiceToPennylane(A.ctx, est, { ...inv, number: "R-3" }, db, fake);
    expect(calls.map((c) => c.path)).toEqual(["/file_attachments", "/supplier_invoices/import"]);
  });

  it("FI-15 : « Défaire » le dernier paiement retire la marque rapprochée", async () => {
    const r = await record({ reconciled: true, altair_matched_transactions: ["1", "2"] });
    await unmatchTransactionInPennylane(A.ctx, r.id, "1", db, fake);
    const R = schema.pennylaneRecords;
    const get = async () =>
      (
        await db
          .select()
          .from(R)
          .where(and(eq(R.id, r.id)))
      )[0]!.raw as Record<string, unknown>;
    expect((await get()).reconciled).toBe(true);
    await unmatchTransactionInPennylane(A.ctx, r.id, "2", db, fake);
    expect(await get()).toMatchObject({ reconciled: false, altair_matched_transactions: [] });
  });

  it("FI-14 : un libellé vidé l'est aussi dans ALTAIR", async () => {
    const r = await record({}, null, "Ancien libellé");
    await updateInvoiceInPennylane(
      A.ctx,
      r.id,
      { number: "F-9", date: "2026-12-01", deadline: null, label: "" },
      db,
      fake,
    );
    const R = schema.pennylaneRecords;
    const [after] = await db.select().from(R).where(eq(R.id, r.id));
    expect(after!.label).toBeNull();
    expect(calls.at(-1)!.body).toMatchObject({ label: null });
  });

  it("FI-16 : la facture client garde les montants rendus par Pennylane", async () => {
    const id = await createCustomerInvoiceInPennylane(
      A.ctx,
      est,
      {
        customerId: "9",
        customerName: "Client",
        date: "2026-12-17",
        deadline: "2027-01-16",
        label: null,
        draft: false,
        lines: [
          { label: "Café", quantity: "3", unitPriceHt: "3,33", vatRate: "0.2" },
          { label: "Thé", quantity: "7", unitPriceHt: "2,89", vatRate: "0.2" },
        ],
      },
      db,
      fake,
    );
    const R = schema.pennylaneRecords;
    const [r] = await db.select().from(R).where(eq(R.id, id));
    expect([r!.amount, r!.tax, r!.remaining]).toEqual(["36.2900", "6.0500", "36.2900"]);
  });
});
