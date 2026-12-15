import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { savePennylaneToken } from "@/lib/services/pennylane";
import { disputeInPennylane, markPaidInPennylane } from "@/lib/services/pennylane-write";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { PennylaneError, type Fetcher } from "@/lib/pennylane/client";
import { makeTenant, resetTestDatabase } from "./helpers";

// Finance lot 6 : écritures Pennylane fictives (aucun réseau), chacune sur un appel explicite.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, inv: string, paid: string;
const TOKEN = "pl_test_0123456789abcdefWXYZ";
const res = (status: number, body = ""): Awaited<ReturnType<Fetcher>> => ({ status, headers: { get: () => null }, text: async () => body });
const puts: { path: string; body: unknown }[] = [];
let answer = 200;
const fake: Fetcher = async (url, init) => {
  const path = new URL(url).pathname.replace(/^.*\/v2/, "");
  if (path === "/me") return res(200, JSON.stringify({ user: { first_name: "T" }, company: { id: 3, name: "Bistrot SAS" } }));
  if (init.method === "PUT") { puts.push({ path, body: JSON.parse(init.body!) }); return res(answer, answer === 200 ? "{}" : ""); }
  return res(403);
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Ecrire");
  B = await makeTenant("Voisin");
  const co = (await createCompany(A.ctx, { legalName: "Bistrot SAS" })).id;
  est = (await createEstablishment(A.ctx, { companyId: co, name: "Bistrot" })).id;
  await savePennylaneToken(A.ctx, est, TOKEN, db, fake);
  const base = { organizationId: A.org.id, establishmentId: est, kind: "supplier_invoice", thirdParty: "Marée", date: "2026-12-01", amount: "120.00" };
  const rows = await db.insert(schema.pennylaneRecords).values([
    { ...base, externalId: "4501", number: "M-1", paymentStatus: "unpaid", remaining: "120.00", raw: { payment_status: "to_be_paid" } },
    { ...base, externalId: "4502", number: "M-2", paymentStatus: "paid", remaining: "0.00", raw: { payment_status: "fully_paid" } },
  ]).returning();
  [inv, paid] = [rows[0]!.id, rows[1]!.id];
});
afterAll(async () => { await pool.end(); });

describe("Finance › écrire dans Pennylane (sur un clic)", () => {
  it("contester : PUT e_invoice_status avec le motif, fiche locale « contestée », journal", async () => {
    puts.length = 0;
    await disputeInPennylane(A.ctx, inv, "incorrect_unit_prices", db, fake);
    expect(puts).toEqual([{ path: "/supplier_invoices/4501/e_invoice_status", body: { status: "disputed", reason: "incorrect_unit_prices" } }]);
    const [r] = await db.select().from(schema.pennylaneRecords).where(eq(schema.pennylaneRecords.id, inv));
    expect((r!.raw as { e_invoicing: { status: string } }).e_invoicing.status).toBe("disputed");
    expect(await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "pennylane.invoice.dispute"))).toHaveLength(1);
  });

  it("marquer payée : PUT payment_status, facture sortie de « À payer » ; déjà payée refusée sans appel", async () => {
    puts.length = 0; answer = 204;
    await markPaidInPennylane(A.ctx, inv, db, fake);
    expect(puts).toEqual([{ path: "/supplier_invoices/4501/payment_status", body: { payment_status: "paid" } }]);
    const [r] = await db.select().from(schema.pennylaneRecords).where(eq(schema.pennylaneRecords.id, inv));
    expect([r!.paymentStatus, Number(r!.remaining)]).toEqual(["paid", 0]);
    await expect(markPaidInPennylane(A.ctx, paid, db, fake)).rejects.toThrow(/déjà payée/);
    expect(puts).toHaveLength(1);
  });

  it("jeton en lecture seule : message clair, rien de changé ; droits et isolation", async () => {
    answer = 403;
    await db.update(schema.pennylaneRecords).set({ paymentStatus: "unpaid", remaining: "120.00" }).where(eq(schema.pennylaneRecords.id, inv));
    await expect(markPaidInPennylane(A.ctx, inv, db, fake)).rejects.toThrow(/lecture seule/);
    const [r] = await db.select().from(schema.pennylaneRecords).where(eq(schema.pennylaneRecords.id, inv));
    expect(r!.paymentStatus).toBe("unpaid");
    answer = 200;
    await expect(disputeInPennylane({ ...A.ctx, role: "director", permissions: new Set(["finance.view", "bank.view"] as const) }, inv, "delivery_issue", db, fake)).rejects.toThrow(PermissionDeniedError);
    await expect(disputeInPennylane(B.ctx, inv, "delivery_issue", db, fake)).rejects.toBeInstanceOf(PennylaneError);
    // @ts-expect-error motif hors liste
    await expect(disputeInPennylane(A.ctx, inv, "autre", db, fake)).rejects.toThrow(/Motif/);
  });
});
