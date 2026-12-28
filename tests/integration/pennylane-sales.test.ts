import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { savePennylaneToken } from "@/lib/services/finance/pennylane-connexion";
import {
  createCustomerInPennylane,
  createCustomerInvoiceInPennylane,
  customerInvoiceAction,
  saleTotals,
} from "@/lib/services/finance/pennylane-write-ventes";
import { listCustomerInvoices } from "@/lib/services/finance/customer-invoices";
import { clearPennylaneLists, pennylaneCustomers } from "@/lib/services/finance/pennylane-lists";
import { PennylaneError, type Fetcher } from "@/lib/pennylane/client";
import { saleState } from "@/lib/pennylane/sale-state";
import { makeTenant, resetTestDatabase } from "./helpers";

// Lot 4 « Pennylane dans ALTAIR » : ventes (factures client). Aucun réseau.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const TOKEN = "pl_test_0123456789abcdefWXYZ";
const calls: { method: string; path: string; body: unknown }[] = [];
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
    if (path === "/customers")
      return res(
        200,
        list([
          { id: 9, name: "Traiteur SA", customer_type: "company", emails: ["a@b.example"] },
          { id: 8, first_name: "Léa", last_name: "Martin", customer_type: "individual", emails: [] },
        ]),
      );
    return res(200, list([]));
  }
  calls.push({ method: init.method, path, body: init.body ? JSON.parse(String(init.body)) : null });
  if (path === "/customers") return res(201, JSON.stringify({ id: 651 }));
  if (path === "/customer_invoices") return res(201, JSON.stringify({ id: 7101, status: "draft", draft: true }));
  if (path.endsWith("/finalize")) return res(200, JSON.stringify({ id: 7101, invoice_number: "F-2026-12" }));
  return res(204);
};

beforeAll(async () => {
  await resetTestDatabase();
  clearPennylaneLists();
  A = await makeTenant("Ventes");
  B = await makeTenant("Voisin");
  const co = (await createCompany(A.ctx, { legalName: "Bistrot SAS" })).id;
  est = (await createEstablishment(A.ctx, { companyId: co, name: "Bistrot" })).id;
  await savePennylaneToken(A.ctx, est, TOKEN, db, fake);
});
afterAll(async () => {
  await pool.end();
});

describe("Pennylane dans ALTAIR, lot 4 : ventes", () => {
  it("totaux au centime, ligne par ligne", () => {
    const t = saleTotals([
      { label: "Menu", quantity: "3", unitPriceHt: "33.33", vatRate: "0.1" },
      { label: "Vin", quantity: "2", unitPriceHt: "25", vatRate: "0.2" },
    ]);
    expect([t.ht.toFixed(), t.tax.toFixed(), t.ttc.toFixed()]).toEqual(["149.99", "20.00", "169.99"]);
  });

  it("clients lus en direct (entreprise et particulier) ; nouveau client avec adresse", async () => {
    expect((await pennylaneCustomers(A.ctx, est, db, fake))!.map((c) => c.name)).toEqual(["Léa Martin", "Traiteur SA"]);
    calls.length = 0;
    await expect(
      createCustomerInPennylane(
        A.ctx,
        est,
        {
          type: "company",
          name: "X",
          firstName: null,
          lastName: null,
          email: null,
          address: { address: "", postalCode: "75001", city: "Paris" },
        },
        db,
        fake,
      ),
    ).rejects.toThrow(/Adresse/);
    expect(
      await createCustomerInPennylane(
        A.ctx,
        est,
        {
          type: "individual",
          name: "",
          firstName: "Paul",
          lastName: "Durand",
          email: "p@d.example",
          address: { address: "2 rue Haute", postalCode: "75002", city: "Paris" },
        },
        db,
        fake,
      ),
    ).toBe("651");
    expect(calls[0]!.body).toEqual({
      customer_type: "individual",
      first_name: "Paul",
      last_name: "Durand",
      emails: ["p@d.example"],
      billing_address: { address: "2 rue Haute", postal_code: "75002", city: "Paris", country_alpha2: "FR" },
    });
  });

  it("C12-326 : deux personnes facturent le même nouveau client à la même seconde : une fiche, une facture", async () => {
    let customers = 0,
      invoices = 0,
      refuse = true;
    const slow: Fetcher = async (url, init) => {
      if (init.method !== "POST") return fake(url, init);
      await new Promise((ok) => setTimeout(ok, 60));
      if (url.endsWith("/customers"))
        return refuse ? res(422, "{}") : res(201, JSON.stringify({ id: 900 + ++customers }));
      return res(201, JSON.stringify({ id: 9500 + ++invoices }));
    };
    const client = (name: string) => ({
      type: "company" as const,
      name,
      firstName: null,
      lastName: null,
      email: null,
      address: { address: "4 rue Fictive", postalCode: "75003", city: "Paris" },
    });
    const facturer = async (name: string) =>
      createCustomerInvoiceInPennylane(
        A.ctx,
        est,
        {
          customerId: await createCustomerInPennylane(A.ctx, est, client(name), db, slow),
          customerName: name,
          date: "2026-12-01",
          deadline: "2026-12-31",
          label: null,
          draft: true,
          lines: [{ label: "Repas", quantity: "1", unitPriceHt: "100", vatRate: "0.1" }],
        },
        db,
        slow,
      );
    // Fiche refusée par Pennylane : chacun a son refus, personne n'attend pour rien.
    const refused = await Promise.allSettled([facturer("Traiteur Neuf"), facturer("Traiteur Neuf")]);
    expect(refused.map((x) => x.status)).toEqual(["rejected", "rejected"]);
    refuse = false;
    const both = await Promise.allSettled([facturer("Traiteur Neuf"), facturer("Traiteur Neuf")]);
    expect([customers, invoices]).toEqual([1, 1]);
    const second = both.find((x) => x.status === "rejected") as PromiseRejectedResult;
    expect(second.reason).toMatchObject({ state: "fait" });
    // Un autre client à la même seconde n'est pas gêné.
    await Promise.all([facturer("Client Un"), facturer("Client Deux")]);
    expect([customers, invoices]).toEqual([3, 3]);
  });

  it("brouillon, finaliser, envoyer une seule fois, payée", async () => {
    calls.length = 0;
    const id = await createCustomerInvoiceInPennylane(
      A.ctx,
      est,
      {
        customerId: "9",
        customerName: "Traiteur SA",
        date: "2026-12-17",
        deadline: "2027-01-16",
        label: "Privatisation",
        draft: true,
        lines: [
          { label: "Menu groupe", quantity: "20", unitPriceHt: "45,00", vatRate: "0.1" },
          { label: "", quantity: "", unitPriceHt: "", vatRate: "0.1" },
        ],
      },
      db,
      fake,
    );
    expect(calls[0]!.body).toMatchObject({
      customer_id: 9,
      draft: true,
      invoice_lines: [
        { label: "Menu groupe", quantity: 20, raw_currency_unit_price: "45.00", unit: "piece", vat_rate: "FR_100" },
      ],
    });
    let [r] = await listCustomerInvoices(A.ctx, [est], db);
    expect([r!.id, r!.amount, saleState(r!)]).toEqual([id, "990.0000", "brouillon"]);
    await expect(customerInvoiceAction(A.ctx, id, "send", db, fake)).rejects.toThrow(/Finalisez/);
    await customerInvoiceAction(A.ctx, id, "finalize", db, fake);
    await customerInvoiceAction(A.ctx, id, "send", db, fake);
    await expect(customerInvoiceAction(A.ctx, id, "send", db, fake)).rejects.toThrow(/déjà envoyée/);
    await customerInvoiceAction(A.ctx, id, "paid", db, fake);
    expect(calls.slice(1).map((c) => `${c.method} ${c.path}`)).toEqual([
      "PUT /customer_invoices/7101/finalize",
      "POST /customer_invoices/7101/send_by_email",
      "PUT /customer_invoices/7101/mark_as_paid",
    ]);
    [r] = await db.select().from(schema.pennylaneRecords).where(eq(schema.pennylaneRecords.id, id));
    expect([r!.number, r!.paymentStatus, saleState(r!)]).toEqual(["F-2026-12", "paid", "payee"]);
    await expect(customerInvoiceAction(B.ctx, id, "paid", db, fake)).rejects.toThrow(PennylaneError);
    expect(await listCustomerInvoices(B.ctx, [est], db)).toEqual([]);
    const acts = (await db.select().from(schema.auditLog)).map((a) => a.action);
    expect(acts).toEqual(
      expect.arrayContaining([
        "pennylane.customer.create",
        "pennylane.customer_invoice.create",
        "pennylane.customer_invoice.finalize",
        "pennylane.customer_invoice.send",
        "pennylane.customer_invoice.paid",
      ]),
    );
  });

  it("facture annulée dans Pennylane : ni envoyée au client, ni marquée payée (C19-188)", async () => {
    calls.length = 0;
    const [r] = await db
      .insert(schema.pennylaneRecords)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        kind: "customer_invoice",
        externalId: "7190",
        date: "2026-12-01",
        amount: "120.00",
        paymentStatus: "unknown",
        raw: { archived_at: "2026-12-04T10:00:00Z", deleted_in_pennylane: true },
      })
      .returning();
    expect(saleState(r!)).toBe("annulee");
    for (const a of ["send", "paid", "finalize"] as const)
      await expect(customerInvoiceAction(A.ctx, r!.id, a, db, fake)).rejects.toThrow(/annulée/);
    expect(calls).toEqual([]);
    await db.delete(schema.pennylaneRecords).where(eq(schema.pennylaneRecords.id, r!.id));
  });

  it("OPS-20 : envoi coupé après création chez Pennylane → pas de doublon ; refus net de Pennylane → renvoi possible", async () => {
    const inv = {
      customerId: "9",
      customerName: "Traiteur SA",
      date: "2026-12-18",
      deadline: "2027-01-17",
      label: "Coupure",
      draft: true,
      lines: [{ label: "Repas", quantity: "3", unitPriceHt: "12,00", vatRate: "0.1" }],
    };
    const cut: Fetcher = async (url, init) => {
      if (init.method === "POST" && url.includes("/customer_invoices")) throw new Error("connexion coupée");
      return fake(url, init);
    };
    await expect(createCustomerInvoiceInPennylane(A.ctx, est, inv, db, cut)).rejects.toThrow(/ne répond pas/);
    await expect(createCustomerInvoiceInPennylane(A.ctx, est, inv, db, fake)).rejects.toThrow(
      /peut-être déjà chez Pennylane/,
    );
    const other = { ...inv, label: "Refus" };
    const refuse: Fetcher = async (url, init) =>
      init.method === "POST" && url.includes("/customer_invoices") ? res(422, '{"error":"x"}') : fake(url, init);
    await expect(createCustomerInvoiceInPennylane(A.ctx, est, other, db, refuse)).rejects.toThrow(PennylaneError);
    const ok = await createCustomerInvoiceInPennylane(A.ctx, est, other, db, fake);
    expect(ok).toBeTruthy();
    await expect(createCustomerInvoiceInPennylane(A.ctx, est, other, db, fake)).rejects.toThrow(/déjà d.être créée/);
  });

  it("refuse une ligne incomplète ou une échéance avant la date", async () => {
    const base = { customerId: "9", customerName: "T", label: null, draft: true };
    await expect(
      createCustomerInvoiceInPennylane(
        A.ctx,
        est,
        {
          ...base,
          date: "2026-12-17",
          deadline: "2026-12-01",
          lines: [{ label: "a", quantity: "1", unitPriceHt: "1", vatRate: "0.1" }],
        },
        db,
        fake,
      ),
    ).rejects.toThrow(/Date/);
    // C11-131 : une quantité illisible est nommée ; « Ligne incomplète » reste pour un champ vide.
    for (const [quantity, message] of [
      ["", /Ligne incomplète/],
      ["x", /Quantité illisible/],
    ] as const)
      await expect(
        createCustomerInvoiceInPennylane(
          A.ctx,
          est,
          {
            ...base,
            date: "2026-12-17",
            deadline: "2026-12-31",
            lines: [{ label: "a", quantity, unitPriceHt: "1", vatRate: "0.1" }],
          },
          db,
          fake,
        ),
      ).rejects.toThrow(message);
  });
});
