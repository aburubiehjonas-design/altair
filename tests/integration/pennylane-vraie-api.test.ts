import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { getPennylaneSettings, savePennylaneToken } from "@/lib/services/finance/pennylane-connexion";
import { syncPennylane } from "@/lib/services/finance/pennylane";
import type { Fetcher } from "@/lib/pennylane/client";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit Finance 15/12/2026, lot 1 : formes réelles de l'API v2 (référence lue le 15/12/2026).
// La facture ne donne que { id, url } pour le fournisseur ; le nom se lit sur GET /suppliers/{id}.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const TOKEN = "pl_test_0123456789abcdefWXYZ";
const res = (status: number, body: unknown): Awaited<ReturnType<Fetcher>> => ({
  status,
  headers: { get: () => null },
  text: async () => JSON.stringify(body),
});
const list = (items: unknown[]) => ({ has_more: false, next_cursor: null, items });
const seen: string[] = [];
const fake: Fetcher = async (url, init) => {
  const u = new URL(url);
  const path = u.pathname.replace(/^.*\/v2/, "");
  seen.push(`${path}?${u.searchParams}`);
  if (init.headers.Authorization !== `Bearer ${TOKEN}`) return res(401, {});
  if (path === "/me") return res(200, { user: { first_name: "T" }, company: { id: 1, name: "Bistrot SAS" } });
  if (path === "/supplier_invoices")
    return res(
      200,
      list([
        {
          id: 1,
          invoice_number: "A-1",
          date: "2026-12-01",
          amount: "120.00",
          remaining_amount_with_tax: "120.00",
          payment_status: "to_be_paid",
          supplier: { id: 77, url: "https://x/suppliers/77" },
          archived_at: null,
        },
        {
          id: 2,
          invoice_number: "A-2",
          date: "2026-12-02",
          amount: "80.00",
          remaining_amount_with_tax: "80.00",
          payment_status: "to_be_paid",
          supplier: { id: 77, url: "https://x/suppliers/77" },
          archived_at: "2026-12-03T10:00:00Z",
        },
      ]),
    );
  if (path === "/suppliers/77") return res(200, { id: 77, name: "Marée du Port", establishment_no: null });
  if (/^\/(customer_invoices|transactions|bank_accounts)$/.test(path)) return res(200, list([]));
  if (/\/(invoice_lines|categories)$/.test(path)) return res(200, list([]));
  return res(403, {});
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("VraieApi");
  const co = await createCompany(A.ctx, { legalName: "Bistrot SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Pennylane : vraie API (audit Finance lot 1)", () => {
  it("F-02 : nom du fournisseur lu une fois par fournisseur ; F-19 : facture archivée jamais à payer", async () => {
    seen.length = 0;
    await savePennylaneToken(A.ctx, est, TOKEN, db, fake);
    const recs = await db
      .select()
      .from(schema.pennylaneRecords)
      .where(
        and(eq(schema.pennylaneRecords.establishmentId, est), eq(schema.pennylaneRecords.kind, "supplier_invoice")),
      );
    const by = Object.fromEntries(recs.map((r) => [r.number, [r.thirdParty, r.paymentStatus]]));
    expect(by["A-1"]).toEqual(["Marée du Port", "unpaid"]);
    expect(by["A-2"]![0]).toBe("Marée du Port");
    expect(by["A-2"]![1]).not.toBe("unpaid");
    expect(seen.filter((s) => s.startsWith("/suppliers/77"))).toHaveLength(1);
  });

  it("F-18 : après une lecture complète, la relecture filtre par date (400 jours) et garde le nom", async () => {
    expect((await getPennylaneSettings(A.ctx, est)).tokenSavedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    seen.length = 0;
    await syncPennylane(A.ctx, est, db, fake);
    const inv = seen.find((s) => s.startsWith("/supplier_invoices?"))!;
    expect(decodeURIComponent(inv)).toContain('"field":"date","operator":"gteq"');
    expect(seen.some((s) => s.startsWith("/suppliers/77"))).toBe(false); // nom déjà connu
    const [r] = await db
      .select()
      .from(schema.pennylaneRecords)
      .where(and(eq(schema.pennylaneRecords.establishmentId, est), eq(schema.pennylaneRecords.number, "A-1")));
    expect(r!.thirdParty).toBe("Marée du Port");
  });
});
