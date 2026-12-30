import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { savePennylaneToken } from "@/lib/services/finance/pennylane-connexion";
import {
  categorizeTransactionInPennylane,
  matchInvoiceToTransaction,
  unmatchInvoiceFromTransaction,
} from "@/lib/services/finance/pennylane-write-banque";
import { listOperations, operationDetail, operationRecord } from "@/lib/services/finance/bank-operations";
import { invoiceDetail } from "@/lib/services/finance/invoice-detail";
import { clearPennylaneLists, pennylaneAllCategories, pennylaneRelie } from "@/lib/services/finance/pennylane-lists";
import { type Fetcher } from "@/lib/pennylane/client";
import { makeTenant, resetTestDatabase } from "./helpers";

// Lot 3 « Pennylane dans ALTAIR » : la banque (opérations à justifier, catégorie, justification). Aucun réseau.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, txOut: string, txIn: string, sup: string, cus: string;
const TOKEN = "pl_test_0123456789abcdefWXYZ";
const calls: { method: string; path: string; body: unknown }[] = [];
let matched: unknown[] = [];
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
    if (path === "/transactions/8801/matched_invoices") return res(200, list(matched));
    if (path === "/categories")
      return res(
        200,
        list([
          { id: 701, label: "Achats matières", category_group: { id: 70 }, direction: "cash_out" },
          { id: 703, label: "Ventes salle", category_group: { id: 71 }, direction: "cash_in" },
        ]),
      );
    return res(404);
  }
  calls.push({ method: init.method, path, body: init.body ? JSON.parse(String(init.body)) : null });
  return res(204);
};

beforeAll(async () => {
  await resetTestDatabase();
  clearPennylaneLists();
  A = await makeTenant("Banque");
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
        kind: "transaction",
        externalId: "8801",
        label: "PRLV MAREE",
        date: "2026-12-10",
        amount: "-60.00",
        raw: { attachment_required: true },
      },
      {
        ...base,
        kind: "transaction",
        externalId: "8802",
        label: "REMISE CB",
        date: "2026-12-11",
        amount: "500.00",
        raw: { attachment_required: false },
      },
      {
        ...base,
        kind: "supplier_invoice",
        externalId: "4701",
        number: "F-7",
        thirdParty: "Marée",
        date: "2026-12-01",
        amount: "60.00",
        raw: {},
      },
      {
        // Même montant, déjà rapprochée d'un autre paiement : jamais proposée (C19-045).
        ...base,
        kind: "supplier_invoice",
        externalId: "4702",
        number: "F-8",
        thirdParty: "Marée",
        date: "2026-12-02",
        amount: "60.00",
        raw: { reconciled: true },
      },
      {
        ...base,
        kind: "customer_invoice",
        externalId: "3301",
        number: "C-1",
        thirdParty: "Traiteur",
        date: "2026-12-05",
        amount: "500.00",
        raw: {},
      },
    ])
    .returning();
  const id = (x: string) => rows.find((r) => r.externalId === x)!.id;
  [txOut, txIn, sup, cus] = [id("8801"), id("8802"), id("4701"), id("3301")];
});
afterAll(async () => {
  await pool.end();
});

describe("Pennylane dans ALTAIR, lot 3 : la banque", () => {
  it("liste : à justifier d'abord, recherche, autre compte refusé", async () => {
    const a = await listOperations(A.ctx, est, { filter: "a_justifier" }, db);
    expect(a.rows.map((r) => r.label)).toEqual(["PRLV MAREE"]);
    expect(a.toJustify).toBe(1);
    const all = await listOperations(A.ctx, est, { filter: "toutes", q: "remise" }, db);
    expect(all.rows.map((r) => r.id)).toEqual([txIn]);
    for (const q of ["maree prlv", "prlv  marée"])
      expect(
        (await listOperations(A.ctx, est, { filter: "toutes", q }, db)).rows.map((r) => r.id),
        q,
      ).toEqual([txOut]);
    await expect(listOperations(B.ctx, est, { filter: "toutes" }, db)).rejects.toThrow();
  });

  it("candidates : facture fournisseur pour une sortie, facture client pour une entrée", async () => {
    const o = await operationDetail(A.ctx, txOut, db, fake);
    expect(o!.out).toBe(true);
    expect(o!.candidates.map((c) => c.id)).toEqual([sup]);
    expect(o!.matched).toEqual([]);
    const i = await operationDetail(A.ctx, txIn, db, fake);
    expect(i!.candidates.map((c) => c.id)).toEqual([cus]);
    expect(await operationDetail(B.ctx, txOut, db, fake)).toBeNull();
  });

  it("la fiche seule et « relié ou non » n'interrogent jamais Pennylane, et restent dans la société (C10-186)", async () => {
    // Sans `fake`, tout appel à Pennylane échouerait ici.
    expect((await operationRecord(A.ctx, txOut, db))?.id).toBe(txOut);
    expect(await operationRecord(B.ctx, txOut, db)).toBeNull();
    expect(await operationRecord(A.ctx, "pas-un-numero", db)).toBeNull();
    expect(await pennylaneRelie(A.ctx, est, db)).toBe(true);
    await expect(pennylaneRelie(B.ctx, est, db)).rejects.toThrow();
  });

  it("ni avoir ni facture annulée ou en brouillon pour un achat ; l'avoir fournisseur justifie son remboursement (C19-187)", async () => {
    const base = { organizationId: A.org.id, establishmentId: est, thirdParty: "Marée", date: "2026-12-03" };
    const inv = (externalId: string, kind: string, amount: string, raw: Record<string, unknown> = {}) => ({
      ...base,
      externalId,
      kind,
      amount,
      raw,
    });
    const rows = await db
      .insert(schema.pennylaneRecords)
      .values([
        inv("4710", "supplier_invoice", "-60.00"),
        inv("4711", "supplier_invoice", "60.00", { is_credit_note: true }),
        inv("4712", "supplier_invoice", "60.00", { archived_at: "2026-12-04T10:00:00Z" }),
        inv("3310", "customer_invoice", "500.00", { status: "cancelled" }),
        inv("3311", "customer_invoice", "500.00", { draft: true }),
        inv("8810", "transaction", "60.00"),
      ])
      .returning();
    const id = (x: string) => rows.find((r) => r.externalId === x)!.id;
    expect((await operationDetail(A.ctx, txOut, db, fake))!.candidates.map((c) => c.id)).toEqual([sup]);
    expect((await operationDetail(A.ctx, txIn, db, fake))!.candidates.map((c) => c.id)).toEqual([cus]);
    const refund = (await operationDetail(A.ctx, id("8810"), db, fake))!;
    expect(refund.candidates.map((c) => c.id).sort()).toEqual([id("4710"), id("4711")].sort());
    expect(refund.candidates.every((c) => c.credit && c.exact)).toBe(true);
    // C19-204 : même règle depuis la facture ; l'avoir attend une entrée, l'achat une sortie.
    for (const x of ["4710", "4711"])
      expect((await invoiceDetail(A.ctx, id(x), db))!.candidates.map((c) => c.id)).toEqual([id("8810")]);
    expect((await invoiceDetail(A.ctx, sup, db))!.candidates.map((c) => c.id)).toEqual([txOut]);
    calls.length = 0;
    await expect(matchInvoiceToTransaction(A.ctx, txOut, id("4712"), db, fake)).rejects.toThrow(/annulée/);
    expect(calls).toEqual([]);
    for (const r of rows) await db.delete(schema.pennylaneRecords).where(eq(schema.pennylaneRecords.id, r.id));
  });

  it("justifier, défaire, ranger : une écriture chacune, journalisée", async () => {
    calls.length = 0;
    await matchInvoiceToTransaction(A.ctx, txOut, sup, db, fake);
    await matchInvoiceToTransaction(A.ctx, txIn, cus, db, fake);
    await unmatchInvoiceFromTransaction(A.ctx, txOut, { type: "supplier", id: "4701" }, db, fake);
    const cats = await pennylaneAllCategories(A.ctx, est, db, fake);
    await categorizeTransactionInPennylane(
      A.ctx,
      txOut,
      cats!.find((c) => c.id === "701")!,
      db,
      fake,
    );
    expect(calls).toEqual([
      { method: "POST", path: "/supplier_invoices/4701/matched_transactions", body: { transaction_id: 8801 } },
      { method: "POST", path: "/customer_invoices/3301/matched_transactions", body: { transaction_id: 8802 } },
      { method: "DELETE", path: "/supplier_invoices/4701/matched_transactions/8801", body: null },
      { method: "PUT", path: "/transactions/8801/categories", body: [{ id: 701, weight: "1" }] },
    ]);
    const [t] = await db.select().from(schema.pennylaneRecords).where(eq(schema.pennylaneRecords.id, txOut));
    expect((t!.raw as Record<string, unknown>).attachment_required).toBe(false);
    // C19-043 : sans paiement restant, la facture n'est plus dite rapprochée.
    const [i] = await db.select().from(schema.pennylaneRecords).where(eq(schema.pennylaneRecords.id, sup));
    expect(i!.raw).toMatchObject({ reconciled: false, altair_matched_transactions: [] });
    expect(t!.categories).toEqual([{ id: "701", label: "Achats matières", weight: "1", groupId: "70" }]);
    await expect(matchInvoiceToTransaction(A.ctx, txOut, txIn, db, fake)).rejects.toThrow(/Facture introuvable/);
    await expect(matchInvoiceToTransaction(B.ctx, txOut, sup, db, fake)).rejects.toThrow();
    matched = [{ id: 4701, type: "supplier", url: "x" }];
    const o = await operationDetail(A.ctx, txOut, db, fake);
    expect(o!.matched).toEqual([{ type: "supplier", id: "4701", recordId: sup, label: "Marée · F-7" }]);
    expect(o!.candidates).toHaveLength(0);
    const acts = (await db.select().from(schema.auditLog)).map((a) => a.action);
    expect(acts).toEqual(
      expect.arrayContaining([
        "pennylane.transaction.match_invoice",
        "pennylane.transaction.unmatch_invoice",
        "pennylane.transaction.categorize",
      ]),
    );
  });
});
