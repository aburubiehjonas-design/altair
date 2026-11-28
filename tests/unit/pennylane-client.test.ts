import { describe, expect, it } from "vitest";
import { explainStatus, mapRecord, parseMe, pennylaneList, type Fetcher } from "@/lib/pennylane/client";

const page = (status: number, body: unknown): Awaited<ReturnType<Fetcher>> => ({ status, headers: { get: () => null }, text: async () => JSON.stringify(body) });

describe("client Pennylane (lecture seule)", () => {
  it("parcourt les pages par curseur et envoie le jeton en Bearer", async () => {
    const calls: { url: string; auth: string }[] = [];
    const f: Fetcher = async (url, init) => {
      calls.push({ url, auth: init.headers.Authorization! });
      return new URL(url).searchParams.get("cursor") ? page(200, { items: [{ id: 3 }], has_more: false, next_cursor: null }) : page(200, { items: [{ id: 1 }, { id: 2 }], has_more: true, next_cursor: "c2" });
    };
    const r = await pennylaneList("tok_abcdefghijklmnopqrstuvwxyz", "/supplier_invoices", f);
    expect(r).toMatchObject({ truncated: false });
    expect(r.items.map((x) => x.id)).toEqual([1, 2, 3]);
    expect(calls).toHaveLength(2);
    expect(calls[0]!.auth).toBe("Bearer tok_abcdefghijklmnopqrstuvwxyz");
    expect(calls[0]!.url).toContain("/api/external/v2/supplier_invoices?limit=100");
    expect(calls[1]!.url).toContain("cursor=c2");
  });

  it("explique les erreurs en français", async () => {
    await expect(pennylaneList("t", "/transactions", async () => page(403, {}))).rejects.toThrow(/Droit manquant/);
    expect(explainStatus(401)).toMatch(/Jeton refusé/);
    await expect(pennylaneList("t", "/x", async () => page(200, { data: [] }))).rejects.toThrow(/items/);
  });

  it("lit /me et une facture avec des champs variables, sans flottant", () => {
    expect(parseMe({ user: { first_name: "Jo", last_name: "A" }, company: { id: 12, name: "SAS Test" } })).toEqual({ companyId: "12", companyName: "SAS Test", userName: "Jo A" });
    const r = mapRecord("supplier_invoice", { id: 55, invoice_number: "F-9", label: "Facture X", date: "2026-11-02", deadline: "2026-12-02", amount: "1234.50", remaining_amount_with_tax: "0.00", supplier: { name: "Metro" } });
    expect(r).toMatchObject({ externalId: "55", number: "F-9", date: "2026-11-02", dueDate: "2026-12-02", amount: "1234.5000", remaining: "0.0000", paymentStatus: "paid", thirdParty: "Metro" });
    expect(mapRecord("customer_invoice", { id: "a", amount: 10.1, paid: false })).toMatchObject({ amount: "10.1000", paymentStatus: "unpaid" });
    expect(mapRecord("transaction", { id: 1, amount: "-12.30", date: "2026-11-03T10:00:00Z" })).toMatchObject({ amount: "-12.3000", date: "2026-11-03", paymentStatus: "unknown", dueDate: null });
    expect(mapRecord("supplier_invoice", { label: "sans id" })).toBeNull();
    expect(mapRecord("supplier_invoice", { id: 1, amount: "abc" })!.amount).toBeNull();
  });
});
