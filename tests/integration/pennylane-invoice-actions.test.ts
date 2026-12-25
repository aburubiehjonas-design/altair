import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { savePennylaneToken } from "@/lib/services/finance/pennylane-connexion";
import { linkOrderInPennylane, pennylaneVatCode } from "@/lib/services/finance/pennylane-write-commandes";
import {
  markPaidInPennylane,
  markToBePaidInPennylane,
  updateInvoiceInPennylane,
} from "@/lib/services/finance/pennylane-write";
import {
  unmatchTransactionInPennylane,
  matchTransactionInPennylane,
} from "@/lib/services/finance/pennylane-write-banque";
import { invoiceDetail, invoiceFile, sniff } from "@/lib/services/finance/invoice-detail";
import { PennylaneError, type Fetcher } from "@/lib/pennylane/client";
import { makeTenant, resetTestDatabase } from "./helpers";

// v0.540 : la facture comme dans Pennylane, chaque écriture sur un appel explicite, aucun réseau.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, inv: string, tx: string, far: string;
const TOKEN = "pl_test_0123456789abcdefWXYZ";
const calls: { method: string; path: string; body: unknown }[] = [];
const res = (status: number, body = ""): Awaited<ReturnType<Fetcher>> => ({
  status,
  headers: { get: () => null },
  text: async () => body,
});
let linkStatus = 204;
const fake: Fetcher = async (url, init) => {
  const path = new URL(url).pathname.replace(/^.*\/v2/, "");
  if (path === "/me")
    return res(200, JSON.stringify({ user: { first_name: "T" }, company: { id: 3, name: "Bistrot SAS" } }));
  if (init.method === "GET" || !init.method) {
    if (path === "/supplier_invoices/4601")
      return res(
        200,
        JSON.stringify({ id: 4601, filename: "F-1.pdf", public_file_url: "https://files.example.com/f.pdf" }),
      );
    return res(404);
  }
  const body = init.body instanceof FormData ? "form" : init.body ? JSON.parse(String(init.body)) : null;
  calls.push({ method: init.method, path, body });
  if (path === "/file_attachments") return res(201, JSON.stringify({ id: 77 }));
  if (path === "/purchase_requests/imports") return res(201, JSON.stringify({ id: 88 }));
  if (path.endsWith("/linked_purchase_requests")) return res(linkStatus);
  return res(path.endsWith("4601") ? 200 : 204, path.endsWith("4601") ? "{}" : "");
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Facture");
  B = await makeTenant("Voisin");
  const co = (await createCompany(A.ctx, { legalName: "Bistrot SAS" })).id;
  est = (await createEstablishment(A.ctx, { companyId: co, name: "Bistrot" })).id;
  await savePennylaneToken(A.ctx, est, TOKEN, db, fake);
  const base = { organizationId: A.org.id, establishmentId: est };
  const rows = await db
    .insert(schema.pennylaneRecords)
    .values([
      {
        ...base,
        kind: "supplier_invoice",
        externalId: "4601",
        number: "F-1",
        thirdParty: "Marée",
        date: "2026-12-01",
        amount: "120.00",
        paymentStatus: "paid",
        remaining: "0.00",
        raw: { payment_status: "fully_paid", supplier: { id: 12 }, public_file_url: "x" },
      },
      {
        ...base,
        kind: "transaction",
        externalId: "9901",
        label: "PRLV MAREE",
        date: "2026-12-05",
        amount: "-120.00",
        raw: {},
      },
      {
        ...base,
        kind: "transaction",
        externalId: "9902",
        label: "LOYER",
        date: "2026-12-06",
        amount: "-900.00",
        raw: {},
      },
      {
        // Même montant, déjà couvert par une autre facture : jamais proposé (C19-045).
        ...base,
        kind: "transaction",
        externalId: "9903",
        label: "PRLV AUTRE",
        date: "2026-12-04",
        amount: "-120.00",
        raw: { outstanding_balance: "0.0" },
      },
    ])
    .returning();
  [inv, tx, far] = [rows[0]!.id, rows[1]!.id, rows[2]!.id];
});
afterAll(async () => {
  await pool.end();
});

describe("Finance › la facture comme dans Pennylane (v0.540)", () => {
  it("propose le paiement au même montant, pas le loyer", async () => {
    const d = await invoiceDetail(A.ctx, inv, db);
    expect(d!.candidates.map((c) => c.id)).toEqual([tx]);
    expect(d!.candidates[0]!.exact).toBe(true);
    expect(d!.candidates.some((c) => c.id === far)).toBe(false);
    expect(await invoiceDetail(B.ctx, inv, db)).toBeNull();
  });

  it("modifier : PUT des seuls champs permis, fiche locale et journal", async () => {
    calls.length = 0;
    await updateInvoiceInPennylane(
      A.ctx,
      inv,
      { number: "F-1b", date: "2026-12-02", deadline: "2026-12-31", label: "Poisson" },
      db,
      fake,
    );
    expect(calls).toEqual([
      {
        method: "PUT",
        path: "/supplier_invoices/4601",
        body: { invoice_number: "F-1b", date: "2026-12-02", label: "Poisson", deadline: "2026-12-31" },
      },
    ]);
    const [r] = await db.select().from(schema.pennylaneRecords).where(eq(schema.pennylaneRecords.id, inv));
    expect([r!.number, r!.date, r!.dueDate]).toEqual(["F-1b", "2026-12-02", "2026-12-31"]);
    await expect(
      updateInvoiceInPennylane(A.ctx, inv, { number: " ", date: "2026-12-02", deadline: null, label: null }, db, fake),
    ).rejects.toThrow(PennylaneError);
  });

  it("remettre à payer, puis rapprocher le paiement bancaire", async () => {
    calls.length = 0;
    await markToBePaidInPennylane(A.ctx, inv, db, fake);
    await matchTransactionInPennylane(A.ctx, inv, tx, db, fake);
    const [op] = await db.select().from(schema.pennylaneRecords).where(eq(schema.pennylaneRecords.id, tx));
    expect(op!.raw).toMatchObject({ attachment_required: false });
    expect(calls).toEqual([
      { method: "PUT", path: "/supplier_invoices/4601/payment_status", body: { payment_status: "to_be_paid" } },
      { method: "POST", path: "/supplier_invoices/4601/matched_transactions", body: { transaction_id: 9901 } },
    ]);
    const d = await invoiceDetail(A.ctx, inv, db);
    expect(d!.record.paymentStatus).toBe("unpaid");
    expect(d!.matched.map((t) => t.externalId)).toEqual(["9901"]);
    expect(d!.candidates).toHaveLength(0);
  });

  it("relier la commande : fichier, demande d'achat avec TVA et lignes, puis lien ; une seule fois", async () => {
    calls.length = 0;
    const order = {
      orderId: "00000000-0000-4000-8000-000000000001",
      number: "BC-12",
      orderedOn: "2026-11-29",
      expectedOn: "2026-12-01",
      pdf: { fileName: "BC-12.pdf", bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, 1, 2, 3, 4]) },
      address: { address: "1 rue du Port", postalCode: "75001", city: "Paris" },
      lines: [
        { name: "Bar", quantity: "2.500", unit: "kg", unitPriceHt: "40.00", lineHt: "100.00", vatRate: "0.0550" },
      ],
    };
    // C19-200 : la demande part, son rattachement échoue ; le nouvel essai la reprend au lieu d'en créer une seconde.
    linkStatus = 422;
    await expect(linkOrderInPennylane(A.ctx, inv, order, db, fake)).rejects.toThrow();
    linkStatus = 204;
    const sent = calls.length;
    expect(await linkOrderInPennylane(A.ctx, inv, order, db, fake)).toBe(88);
    expect(calls.splice(sent).map((c) => c.path)).toEqual(["/supplier_invoices/4601/linked_purchase_requests"]);
    expect(calls.map((c) => c.path)).toEqual([
      "/file_attachments",
      "/purchase_requests/imports",
      "/supplier_invoices/4601/linked_purchase_requests",
    ]);
    const pr = calls[1]!.body as Record<string, unknown>;
    expect(pr).toMatchObject({
      file_attachment_id: 77,
      supplier_id: 12,
      purchase_order_number: "BC-12",
      currency_amount_before_tax: "100.00",
      currency_tax: "5.50",
      currency_amount: "105.50",
    });
    expect((pr.purchase_request_lines as unknown[])[0]).toMatchObject({
      quantity: 2.5,
      unit: "kilogram",
      vat_rate: "FR_55",
    });
    expect(calls[2]!.body).toEqual({ purchase_request_id: 88 });
    await expect(linkOrderInPennylane(A.ctx, inv, order, db, fake)).rejects.toThrow(/déjà reliée/);
    const acts = (await db.select().from(schema.auditLog)).map((a) => a.action);
    expect(acts).toEqual(
      expect.arrayContaining([
        "pennylane.invoice.update",
        "pennylane.invoice.mark_to_be_paid",
        "pennylane.invoice.match_transaction",
        "pennylane.invoice.link_order",
      ]),
    );
  });

  it("fichier : relu chez Pennylane, seulement un vrai PDF ou une image", async () => {
    const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
    const out = await invoiceFile(A.ctx, inv, db, fake, async () => pdf);
    expect(out).toMatchObject({ type: "application/pdf", fileName: "F-1.pdf" });
    expect(await invoiceFile(A.ctx, inv, db, fake, async () => new TextEncoder().encode("<html>xxxx"))).toBeNull();
    expect(sniff(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(pennylaneVatCode("0.20")).toBe("FR_200");
    expect(pennylaneVatCode("0.07")).toBeNull();
  });

  it("C19-202 : une facture retirée de Pennylane n'est plus ni payée ni rapprochée depuis ALTAIR", async () => {
    const R = schema.pennylaneRecords;
    const [gone] = await db
      .insert(R)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        kind: "supplier_invoice",
        externalId: "4699",
        date: "2026-12-01",
        amount: "120.00",
        paymentStatus: "unpaid",
        raw: { archived_at: "2026-12-06T08:00:00Z", altair_matched_transactions: ["9901"] },
      })
      .returning({ id: R.id });
    const detail = await invoiceDetail(A.ctx, gone!.id);
    expect(detail).toMatchObject({ cancelled: true, candidates: [] });
    const before = calls.length;
    await expect(markPaidInPennylane(A.ctx, gone!.id, db, fake)).rejects.toThrow(/annulée ou retirée/);
    expect(calls).toHaveLength(before);
    await unmatchTransactionInPennylane(A.ctx, gone!.id, "9901", db, fake);
    expect(calls.at(-1)).toMatchObject({ method: "DELETE" });
  });
});
