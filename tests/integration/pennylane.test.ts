import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import {
  disconnectPennylane,
  getPennylaneSettings,
  savePennylaneToken,
} from "@/lib/services/finance/pennylane-connexion";
import { pennylaneOverview } from "@/lib/services/finance/pennylane-apercu";
import { syncPennylane } from "@/lib/services/finance/pennylane";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import type { Fetcher } from "@/lib/pennylane/client";
import { makeTenant, resetTestDatabase } from "./helpers";
import { aLaDate } from "../aides/horloge";

aLaDate("2026-12-28T11:00:00Z");

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, inv1: string;
const TOKEN = "pl_test_0123456789abcdefWXYZ";
const line = (price: string) => ({
  label: "Saumon",
  category: "food" as const,
  quantity: "10",
  unit: "kg" as const,
  unitPriceHt: price,
  vatRate: "5,5",
  trackPrice: true,
});
const res = (status: number, body: unknown): Awaited<ReturnType<Fetcher>> => ({
  status,
  headers: { get: () => null },
  text: async () => JSON.stringify(body),
});
const seen: string[] = [];
const fake: Fetcher = async (url, init) => {
  const path = new URL(url).pathname.replace(/^.*\/v2/, "");
  seen.push(`${init.headers.Authorization}|${path}`);
  if (init.headers.Authorization !== `Bearer ${TOKEN}`) return res(401, {});
  if (path === "/me") return res(200, { user: { first_name: "Test" }, company: { id: 1, name: "Bistrot SAS" } });
  if (path === "/supplier_invoices")
    return res(200, {
      has_more: false,
      next_cursor: null,
      items: [
        {
          id: 1,
          invoice_number: "f-1",
          date: "2026-11-20",
          amount: "211.00",
          remaining_amount_with_tax: "0.00",
          payment_status: "paid",
        },
        {
          id: 2,
          invoice_number: "F-2",
          date: "2026-11-28",
          amount: "300.00",
          remaining_amount_with_tax: "300.00",
          payment_status: "to_be_paid",
        },
        {
          id: 3,
          invoice_number: "X-9",
          date: "2026-11-25",
          amount: "99.00",
          remaining_amount_with_tax: "99.00",
          payment_status: "to_be_paid",
        },
      ],
    });
  if (path === "/customer_invoices")
    return res(200, {
      has_more: false,
      next_cursor: null,
      items: [
        {
          id: 10,
          invoice_number: "C-1",
          date: "2026-11-15",
          amount: "500.00",
          remaining_amount: "500.00",
          paid: false,
        },
      ],
    });
  return res(403, {});
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Penny");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Bistrot SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  const metro = (await createSupplier(A.ctx, { name: "Metro France", paymentTermsDays: 30 })).id;
  inv1 = (
    await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: metro,
      invoiceNumber: "F-1",
      invoiceDate: "2026-11-20",
      lines: [line("20.00")],
    })
  ).id; // 211,00 TTC
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: metro,
    invoiceNumber: "F-2",
    invoiceDate: "2026-11-28",
    lines: [line("30.00")],
  }); // 316,50 TTC
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: metro,
    invoiceNumber: "F-3",
    invoiceDate: "2026-11-27",
    lines: [line("10.00")],
  }); // absente de Pennylane
});
afterAll(async () => {
  await pool.end();
});

describe("Pennylane en lecture seule", () => {
  it("droits : seul le propriétaire connecte, aucun autre client n'accède à l'établissement", async () => {
    await expect(savePennylaneToken({ ...A.ctx, role: "director" }, est, TOKEN, db, fake)).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(savePennylaneToken(B.ctx, est, TOKEN, db, fake)).rejects.toThrow(PermissionDeniedError);
    await expect(savePennylaneToken(A.ctx, est, "court", db, fake)).rejects.toThrow(/invalide/);
  });

  it("un jeton refusé passe en erreur sans rien lire", async () => {
    const r = await savePennylaneToken(A.ctx, est, "mauvais_jeton_0123456789abc", db, fake);
    expect(r).toMatchObject({ ok: false, synced: null });
    expect((await getPennylaneSettings(A.ctx, est)).status).toBe("error");
  });

  it("connexion : jeton chiffré, lecture des listes, droit manquant signalé par liste, uniquement des GET", async () => {
    seen.length = 0;
    const r = await savePennylaneToken(A.ctx, est, TOKEN, db, fake);
    expect(r).toMatchObject({ ok: true, companyName: "Bistrot SAS" });
    expect(r.synced).toMatchObject({
      supplier_invoice: { count: 3, error: null },
      customer_invoice: { count: 1, error: null },
      transaction: { count: 0 },
    });
    expect(r.synced!.transaction!.error).toMatch(/Droit manquant/);
    const [c] = await db
      .select()
      .from(schema.integrationConnections)
      .where(
        and(
          eq(schema.integrationConnections.organizationId, A.ctx.organizationId),
          eq(schema.integrationConnections.provider, "pennylane"),
        ),
      );
    expect(c!.secretEnc).not.toContain(TOKEN);
    expect(JSON.stringify(c!.publicConfig)).not.toContain(TOKEN);
    const s = await getPennylaneSettings(A.ctx, est);
    expect(s).toMatchObject({ status: "connected", companyName: "Bistrot SAS", tokenHint: "WXYZ", hasToken: true });
    // Lignes des factures récentes lues à part (contrôle des prix commandés) ; un refus arrête cette lecture sans erreur globale.
    expect(seen.map((x) => x.split("|")[1])).toEqual([
      "/me",
      "/supplier_invoices",
      "/customer_invoices",
      "/transactions",
      "/bank_accounts",
      "/supplier_invoices/2/invoice_lines",
      "/supplier_invoices/2/categories",
      // v0.572.1 : chiffre d'affaires du comptable (balance), arrêté à la première erreur du faux Pennylane.
      "/trial_balance",
    ]);
    expect(
      (await db.select().from(schema.integrationConnections).where(eq(schema.integrationConnections.id, c!.id)))[0]!
        .publicConfig,
    ).toMatchObject({ lastLineSync: { read: 0, pending: 3 } });
    // FIN-03 : deux lectures lancées en même temps : la seconde est refusée clairement.
    // La première lecture est retenue à son premier appel à Pennylane (verrou pris) tant que la seconde n'a pas été refusée.
    let started!: () => void;
    let release!: () => void;
    const inFlight = new Promise<void>((r) => (started = r));
    const gate = new Promise<void>((r) => (release = r));
    const held: Fetcher = async (url, init) => {
      started();
      await gate;
      return fake(url, init);
    };
    const first = syncPennylane(A.ctx, est, db, held);
    await inFlight;
    await expect(syncPennylane(A.ctx, est, db, fake)).rejects.toThrow(/déjà en cours/);
    release();
    await first;
    // Une deuxième lecture met à jour sans doublon.
    await syncPennylane(A.ctx, est, db, fake);
    expect(
      (await db.select().from(schema.pennylaneRecords).where(eq(schema.pennylaneRecords.establishmentId, est))).length,
    ).toBe(4);
  });

  it("comparaison avec les factures d'ALTAIR et chiffres Pennylane", async () => {
    const viewer = { ...A.ctx, role: "viewer" as const };
    await expect(syncPennylane(viewer, est, db, fake)).rejects.toThrow(PermissionDeniedError);
    const o = await pennylaneOverview(viewer, est, "2026-11-30");
    const by = Object.fromEntries(o.supplierRows.map((r) => [r.number, r.cmp]));
    expect(by).toEqual({ "f-1": "paid_in_pennylane", "F-2": "amount_differs", "X-9": "missing_in_altair" });
    expect(o.supplierRows.find((r) => r.number === "f-1")!.altair!.id).toBe(inv1);
    expect(o.notInPennylane.map((a) => a.number)).toEqual(["F-3"]);
    expect(o.figures.supplierDue).toMatchObject({ value: "399.00", status: "real_unvalidated" });
    expect(o.figures.customerDue.value).toBe("500.00");
    expect(o.gaps).toEqual({ missing: 1, paid: 1, amount: 1 });
  });

  it("déconnexion : jeton et toutes les pièces lues effacés en une fois, journalisé avec le nombre de pièces", async () => {
    // Restes d'une ancienne connexion sur un 2e établissement (sans jeton) et pièces d'une autre organisation.
    const co = (
      await db.select().from(schema.companies).where(eq(schema.companies.organizationId, A.ctx.organizationId))
    )[0]!;
    const est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "La Cantine" })).id;
    await db.insert(schema.pennylaneRecords).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est2,
      kind: "supplier_invoice",
      externalId: "old-1",
    });
    const coB = await createCompany(B.ctx, { legalName: "Autre SAS" });
    const estB = (await createEstablishment(B.ctx, { companyId: coB.id, name: "Ailleurs" })).id;
    await db.insert(schema.pennylaneRecords).values({
      organizationId: B.ctx.organizationId,
      establishmentId: estB,
      kind: "supplier_invoice",
      externalId: "b-1",
    });

    await expect(disconnectPennylane(B.ctx, est)).rejects.toThrow(PermissionDeniedError);
    await expect(disconnectPennylane({ ...A.ctx, role: "director" }, est)).rejects.toThrow(PermissionDeniedError);
    expect(
      (await db.select().from(schema.pennylaneRecords).where(eq(schema.pennylaneRecords.establishmentId, est))).length,
    ).toBe(4);

    const r = await disconnectPennylane(A.ctx, est);
    expect(r.recordsDeleted).toBe(5);
    const s = await getPennylaneSettings(A.ctx, est);
    expect(s).toMatchObject({ status: "disabled", hasToken: false, companyName: null, tokenHint: null, lastSync: {} });
    const [c] = await db
      .select()
      .from(schema.integrationConnections)
      .where(
        and(
          eq(schema.integrationConnections.organizationId, A.ctx.organizationId),
          eq(schema.integrationConnections.provider, "pennylane"),
        ),
      );
    expect(c!.secretEnc).toBeNull();
    expect(
      (
        await db
          .select()
          .from(schema.pennylaneRecords)
          .where(eq(schema.pennylaneRecords.organizationId, A.ctx.organizationId))
      ).length,
    ).toBe(0);
    // L'autre organisation garde ses pièces.
    expect(
      (
        await db
          .select()
          .from(schema.pennylaneRecords)
          .where(eq(schema.pennylaneRecords.organizationId, B.ctx.organizationId))
      ).length,
    ).toBe(1);
    const [audit] = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.organizationId, A.ctx.organizationId),
          eq(schema.auditLog.action, "pennylane.disconnect"),
        ),
      );
    expect(audit!.after).toMatchObject({
      establishmentId: est,
      tokenErased: true,
      recordsDeleted: 5,
      fromThisEstablishment: 4,
      leftovers: 1,
    });
    const o = await pennylaneOverview(A.ctx, est, "2026-11-30");
    expect(o.figures.supplierDue.value).toBeNull();
    await expect(syncPennylane(A.ctx, est, db, fake)).rejects.toThrow(/pas connecté/);
  });

  it("déconnexion par un membre limité à un établissement : les restes des établissements hors de son périmètre sont gardés", async () => {
    const [est2] = await db
      .select({ id: schema.establishments.id })
      .from(schema.establishments)
      .where(
        and(
          eq(schema.establishments.organizationId, A.ctx.organizationId),
          eq(schema.establishments.name, "La Cantine"),
        ),
      );
    await db.insert(schema.pennylaneRecords).values([
      { organizationId: A.ctx.organizationId, establishmentId: est, kind: "supplier_invoice", externalId: "mine-1" },
      {
        organizationId: A.ctx.organizationId,
        establishmentId: est2!.id,
        kind: "supplier_invoice",
        externalId: "other-1",
      },
    ]);
    const limited = { ...A.ctx, role: "admin" as const, establishmentIds: [est] };
    await expect(disconnectPennylane(limited, est2!.id)).rejects.toThrow();
    const r = await disconnectPennylane(limited, est);
    expect(r.recordsDeleted).toBe(1);
    const left = await db
      .select()
      .from(schema.pennylaneRecords)
      .where(eq(schema.pennylaneRecords.organizationId, A.ctx.organizationId));
    expect(left.map((x) => x.externalId)).toEqual(["other-1"]);
  });
});
