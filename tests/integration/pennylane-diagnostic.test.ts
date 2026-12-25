import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { getPennylaneSettings, savePennylaneToken } from "@/lib/services/finance/pennylane-connexion";
import { diagnosePennylane } from "@/lib/services/finance/pennylane-diagnostic";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import type { Fetcher } from "@/lib/pennylane/client";
import { makeTenant, resetTestDatabase } from "./helpers";

// Finance lot 0 (14/12/2026) : vérification complète du jeton, chaque donnée une fois, rien n'est écrit dans Pennylane.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const TOKEN = "pl_diag_0123456789abcdefWXYZ";
const res = (status: number, body: unknown): Awaited<ReturnType<Fetcher>> => ({
  status,
  headers: { get: () => null },
  text: async () => JSON.stringify(body),
});
const list = (items: unknown[]) => ({ has_more: false, next_cursor: null, items });
const calls: string[] = [];
// Formes documentées le 14/12/2026 : lignes sans quantité ni prix unitaire, balance refusée (droit non coché).
const fake: Fetcher = async (url, init) => {
  const u = new URL(url);
  const path = u.pathname.replace(/^.*\/v2/, "");
  calls.push(`${path}?${u.searchParams}`);
  if (init.headers.Authorization !== `Bearer ${TOKEN}`) return res(401, {});
  if (path === "/me") return res(200, { user: { first_name: "Test" }, company: { id: 7, name: "Bistrot SAS" } });
  if (path === "/supplier_invoices")
    return res(
      200,
      list([
        {
          id: 42,
          invoice_number: "F-1",
          date: "2026-12-01",
          deadline: "2026-12-31",
          amount: "120.00",
          currency_amount_before_tax: "100.00",
          remaining_amount_with_tax: "120.00",
          payment_status: "to_be_paid",
          supplier: { id: 1, url: "x" },
          public_file_url: "https://example.invalid/f.pdf",
          e_invoicing: null,
        },
      ]),
    );
  if (path === "/supplier_invoices/42/invoice_lines")
    return res(
      200,
      list([{ id: 1, label: "Saumon", currency_amount_before_tax: "100.00", vat_rate: "FR_55", amount: "105.50" }]),
    );
  if (path === "/supplier_invoices/42/payments") return res(200, list([]));
  if (path === "/supplier_invoices/42/matched_transactions") return res(200, list([]));
  if (path === "/supplier_invoices/42/categories") return res(200, list([{ id: 5, label: "Food", weight: "1" }]));
  if (path === "/suppliers/1") return res(200, { id: 1, name: "Marée du Port", establishment_no: null });
  if (path === "/customer_invoices") return res(200, list([]));
  if (path === "/transactions") return res(200, list([{ id: 9, date: "2026-12-02", label: "CB", amount: "-12.00" }]));
  if (path === "/bank_accounts") return res(200, list([{ id: 3, name: "Courant", balance: "1000.00" }]));
  if (path === "/fiscal_years") return res(200, list([{ id: 1, start: "2026-01-01", finish: "2026-12-31" }]));
  return res(403, {});
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Diag");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Bistrot SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  await savePennylaneToken(A.ctx, est, TOKEN, db, fake);
});
afterAll(async () => {
  await pool.end();
});

describe("vérification complète de Pennylane (Finance lot 0)", () => {
  it("chaque donnée a son état, gardé avec la connexion, sans aucune valeur lue", async () => {
    calls.length = 0;
    const d = await diagnosePennylane(A.ctx, est, "2026-12-14", db, fake);
    const st = Object.fromEntries(d.checks.map((c) => [c.code, c.status]));
    expect(st).toMatchObject({
      me: "ok",
      supplier_invoices: "ok",
      invoice_pdf: "ok",
      invoice_lines: "ok",
      line_quantities: "partial",
      payments: "empty",
      matched_transactions: "empty",
      categories: "ok",
      e_invoicing: "ok",
      customer_invoices: "empty",
      transactions: "ok",
      bank_accounts: "ok",
      trial_balance: "denied",
      fiscal_years: "ok",
      suppliers: "ok",
    });
    expect(d.checks.find((c) => c.code === "trial_balance")?.detail).toContain("« Balance générale »");
    expect(d.checks.find((c) => c.code === "line_quantities")?.detail).toContain("PDF");
    // Une seule pièce demandée par liste ; balance sur l'année en cours ; GET uniquement (le faux serveur ne connaît que GET).
    expect(calls).toContain("/supplier_invoices?limit=1");
    expect(calls).toContain("/suppliers/1?"); // audit F-02 : le nom du fournisseur n'est pas dans la facture
    expect(calls).toContain("/trial_balance?period_start=2026-01-01&period_end=2026-12-14&limit=5");
    const s = await getPennylaneSettings(A.ctx, est);
    expect(s.diagnostic?.checks).toHaveLength(15);
    expect(JSON.stringify(s.diagnostic)).not.toContain("Saumon");
    const [a] = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.organizationId, A.ctx.organizationId),
          eq(schema.auditLog.action, "pennylane.diagnostic"),
        ),
      );
    expect(a).toBeTruthy();
  });

  it("jeton refusé : tout est marqué en erreur sans insister", async () => {
    const refuse: Fetcher = async () => res(401, {});
    calls.length = 0;
    const d = await diagnosePennylane(A.ctx, est, "2026-12-14", db, refuse);
    expect(d.checks.every((c) => c.status === "error")).toBe(true);
    expect(d.checks).toHaveLength(15);
  });

  it("droits : un salarié ne lance pas la vérification ; une autre organisation n'y accède pas", async () => {
    await expect(diagnosePennylane({ ...A.ctx, role: "staff" }, est, "2026-12-14", db, fake)).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
    await expect(diagnosePennylane(B.ctx, est, "2026-12-14", db, fake)).rejects.toThrow();
  });
});
