/**
 * Finance, sixième tour (C19-047 à 055) : charges qui se répètent, relecture de Pennylane, soldes illisibles, familles.
 * Données fictives, aucun réseau.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createExpense, expenseInputs, stopExpense } from "@/lib/services/finance/expenses";
import { CATEGORY_SYNC_MAX } from "@/lib/services/finance/pennylane-synchro";
import { pennylaneOverview } from "@/lib/services/finance/pennylane-apercu";
import { runPennylaneSync } from "@/lib/services/finance/pennylane";
import { savePennylaneToken } from "@/lib/services/finance/pennylane-connexion";
import { diagnosePennylane } from "@/lib/services/finance/pennylane-diagnostic";
import { payables } from "@/lib/services/finance/payables";
import { cashPosition } from "@/lib/services/finance/cash-position";
import { importSalesFile } from "@/lib/services/finance/sales";
import {
  archiveFamily,
  createSuggestedFamilies,
  listFamilies,
  listUnmappedLabels,
  setFamilyRule,
} from "@/lib/services/finance/sales-settings";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { PeriodClosedError } from "@/lib/services/finance/period-guard";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { Money } from "@/lib/finance";
import type { Fetcher } from "@/lib/pennylane/client";
import { makeTenant, resetTestDatabase } from "./helpers";
import { aLaDate } from "../aides/horloge";

aLaDate("2026-12-28T11:00:00Z");

type Json = Record<string, unknown>;
const res = (status: number, body: unknown): Awaited<ReturnType<Fetcher>> => ({
  status,
  headers: { get: () => null },
  text: async () => JSON.stringify(body),
});
const list = (items: Json[]) => res(200, { items, has_more: false, next_cursor: null });

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let co: string, est: string;
const TOKEN = "pl_tour6_0123456789abcdefWXYZ";
const OTHER = "pl_autre_0123456789abcdefWXYZ";
const now = new Date("2026-12-20T10:00:00Z");
const R = schema.pennylaneRecords;
const IC = schema.integrationConnections;

/** Pennylane fictif : listes et pièces demandées une par une. */
let suppliers: Json[] = [];
let single: Record<string, Json> = {};
let accounts: Json[] = [];
let missingLines = new Set<string>();
let singlePathGone = false;
const calls: string[] = [];
const fake: Fetcher = async (url, init) => {
  const u = new URL(url);
  const path = u.pathname.replace(/^.*\/v2/, "");
  calls.push(path);
  const token = init.headers.Authorization!.replace("Bearer ", "");
  if (token !== TOKEN && token !== OTHER) return res(401, {});
  if (path === "/me")
    return res(200, {
      user: {},
      company: token === TOKEN ? { id: 61, name: "Bistrot SAS" } : { id: 62, name: "Autre SARL" },
    });
  if (path === "/supplier_invoices") {
    const since = /"value":"(\d{4}-\d{2}-\d{2})"/.exec(u.searchParams.get("filter") ?? "")?.[1] ?? "0000";
    return list(suppliers.filter((x) => String(x.date) >= since));
  }
  if (path === "/bank_accounts") return list(accounts);
  const lines = /^\/supplier_invoices\/(\d+)\/invoice_lines$/.exec(path);
  if (lines) return missingLines.has(lines[1]!) ? res(404, {}) : list([{ label: `Ligne ${lines[1]}`, amount: "1.00" }]);
  if (/\/categories$/.test(path)) return list([]);
  const one = /^\/(supplier_invoices|bank_accounts)\/(\d+)$/.exec(path);
  if (one) {
    if (singlePathGone) return res(404, {});
    const hit =
      single[one[2]!] ?? (one[1] === "bank_accounts" ? accounts : suppliers).find((x) => String(x.id) === one[2]);
    return hit ? res(200, hit) : res(404, {});
  }
  if (path === "/customer_invoices" || path === "/transactions") return list([]);
  return res(404, {});
};
const bill = (id: number, date: string, extra: Json = {}): Json => ({
  id,
  invoice_number: `F-${id}`,
  date,
  deadline: date,
  amount: "100.00",
  currency_amount_before_tax: "90.00",
  remaining_amount_with_tax: "100.00",
  payment_status: "to_be_paid",
  currency: "EUR",
  ...extra,
});
const conn = async () => (await db.select().from(IC).where(eq(IC.establishmentId, est)))[0]!;
const sync = async () =>
  runPennylaneSync(await conn(), { userId: null, trigger: "auto" }, db, fake, now, async () => null);
const rec = async (id: number, kind = "supplier_invoice") =>
  (
    await db
      .select()
      .from(R)
      .where(and(eq(R.establishmentId, est), eq(R.kind, kind), eq(R.externalId, String(id))))
  )[0];

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour6");
  B = await makeTenant("Tour6 voisin");
  co = (await createCompany(A.ctx, { legalName: "Bistrot SAS" })).id;
  est = (await createEstablishment(A.ctx, { companyId: co, name: "Bistrot" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Arrêter une charge qui se répète (C19-047)", () => {
  const rent = () =>
    createExpense(A.ctx, {
      establishmentId: est,
      category: "rent",
      label: "Loyer",
      periodStart: "2026-01-01",
      amountHt: "3000",
      vatRate: "0.20",
      dataStatus: "real_unvalidated",
      recurrence: "monthly",
    });
  const total = async (from: string, to: string) =>
    Money.sum((await expenseInputs(A.ctx, [est], { from, to })).map((e) => Money.of(e.amountHt))).toFixed();

  it("garde le passé, même clôturé, et ne compte plus rien ensuite ; le nouveau loyer prend la suite", async () => {
    const r = await rent();
    await db.insert(schema.periodCloses).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      month: "2026-10",
      snapshot: {},
      closedBy: A.ctx.userId,
    } as typeof schema.periodCloses.$inferInsert);
    await stopExpense(A.ctx, { id: r.id, lastDay: "2026-11-30" });
    expect(await total("2026-10-01", "2026-10-31")).toBe("3000.00");
    expect(await total("2026-11-01", "2026-11-30")).toBe("3000.00");
    expect(await expenseInputs(A.ctx, [est], { from: "2026-12-01", to: "2026-12-31" })).toEqual([]);
    // Un jour d'un mois clôturé ne bouge jamais.
    await expect(stopExpense(A.ctx, { id: r.id, lastDay: "2026-10-15" })).rejects.toBeInstanceOf(PeriodClosedError);
    // La fin se repousse : 15 jours sur 30 comptent pour moitié.
    await stopExpense(A.ctx, { id: r.id, lastDay: "2026-11-15" });
    expect(await total("2026-11-01", "2026-11-30")).toBe("1500.00");
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, r.id), eq(schema.auditLog.action, "expense.stop")));
    expect(audit).toHaveLength(2);
  });

  it("refuse une date illisible, avant le début, une charge ponctuelle, un autre restaurant ou un rôle sans droit", async () => {
    await db.delete(schema.periodCloses).where(eq(schema.periodCloses.establishmentId, est));
    const r = await rent();
    const once = await createExpense(A.ctx, {
      establishmentId: est,
      category: "cleaning_maintenance",
      label: "Dépannage",
      periodStart: "2026-12-01",
      periodEnd: "2026-12-01",
      amountHt: "80",
      vatRate: "0.20",
      dataStatus: "real_unvalidated",
    });
    await expect(stopExpense(A.ctx, { id: r.id, lastDay: "2026-02-30" })).rejects.toThrow("dernier jour");
    await expect(stopExpense(A.ctx, { id: r.id, lastDay: "2025-12-31" })).rejects.toThrow("commence le 01/01/2026");
    await expect(stopExpense(A.ctx, { id: once.id, lastDay: "2026-12-31" })).rejects.toThrow("ne se répète pas");
    await expect(stopExpense(A.ctx, { id: "x", lastDay: "2026-12-31" })).rejects.toThrow("introuvable");
    await expect(stopExpense(B.ctx, { id: r.id, lastDay: "2026-12-31" })).rejects.toThrow("introuvable");
    await expect(
      stopExpense({ ...A.ctx, role: "manager", permissions: new Set(["expenses.view"]) } as typeof A.ctx, {
        id: r.id,
        lastDay: "2026-12-31",
      }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });
});

describe("Relire Pennylane sans rien oublier (C19-048 à 052)", () => {
  it("une facture introuvable ne bloque plus les lignes des autres", async () => {
    suppliers = [bill(1, "2026-12-10"), bill(2, "2026-12-09"), bill(3, "2025-06-01"), bill(4, "2026-12-01")];
    accounts = [{ id: 31, name: "Compte courant", currency: "EUR", balance: "500.00" }];
    missingLines = new Set(["1"]);
    const r = await savePennylaneToken(A.ctx, est, TOKEN, db, fake);
    expect(r.ok).toBe(true);
    expect((await rec(1))!.lines).toBeNull();
    expect((await rec(2))!.lines).toHaveLength(1);
    expect((await rec(4))!.lines).toHaveLength(1);
  });

  it("une vieille facture payée depuis sort de « À payer » ; une pièce supprimée sort des comptes", async () => {
    expect((await payables(A.ctx, [est], "2026-12-20")).map((p) => p.number).sort()).toEqual([
      "F-1",
      "F-2",
      "F-3",
      "F-4",
    ]);
    // F-3 (plus de 400 jours) est payée, F-4 est supprimée, le compte 31 est remplacé par le 32.
    single = { "3": bill(3, "2025-06-01", { payment_status: "fully_paid", remaining_amount_with_tax: "0.00" }) };
    suppliers = [bill(1, "2026-12-10"), bill(2, "2026-12-09")];
    accounts = [{ id: 32, name: "Nouveau compte", currency: "EUR", balance: "700.00" }];
    await sync();
    expect((await rec(3))!.paymentStatus).toBe("paid");
    const gone = (await rec(4))!;
    expect(gone.paymentStatus).toBe("unknown");
    expect(gone.raw).toMatchObject({ deleted_in_pennylane: true });
    expect((gone.raw as Json).archived_at).toBeTruthy();
    expect(await rec(31, "bank_account")).toBeUndefined();
    expect((await payables(A.ctx, [est], "2026-12-20")).map((p) => p.number).sort()).toEqual(["F-1", "F-2"]);
    expect((await cashPosition(A.ctx, est, "2026-12-20", 30)).figures.balance.value).toBe("700.00");
    // Revenue dans Pennylane (corbeille restaurée) : elle redevient à payer.
    suppliers = [...suppliers, bill(4, "2026-12-01")];
    await sync();
    expect((await rec(4))!.paymentStatus).toBe("unpaid");
    expect((await rec(4))!.raw).not.toHaveProperty("archived_at");
  });

  it("si même une pièce qui existe est introuvable, rien n'est retiré", async () => {
    suppliers = [bill(1, "2026-12-10")];
    singlePathGone = true;
    await sync();
    singlePathGone = false;
    expect((await rec(2))!.paymentStatus).toBe("unpaid");
    expect((await rec(2))!.raw).not.toHaveProperty("archived_at");
  });

  it("des factures jamais classées n'empêchent plus de lire les catégories des suivantes", async () => {
    suppliers = [bill(1, "2026-12-10"), bill(2, "2026-12-09")];
    const at = new Date("2030-01-01T00:00:00Z");
    await db.insert(R).values(
      Array.from({ length: CATEGORY_SYNC_MAX + 1 }, (_, i) => ({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        kind: "supplier_invoice",
        externalId: String(5000 + i),
        date: "2026-12-15",
        paymentStatus: "paid",
        lines: [],
        categories: [],
        raw: {},
        syncedAt: at,
      })),
    );
    await db
      .update(R)
      .set({ categories: null })
      .where(and(eq(R.establishmentId, est), eq(R.externalId, "2")));
    calls.length = 0;
    await sync();
    expect(calls).toContain("/supplier_invoices/2/categories");
  });

  it("un jeton refusé ou d'une autre société ne remplace jamais le bon", async () => {
    const before = await conn();
    const bad = await savePennylaneToken(A.ctx, est, "pl_faux_0123456789abcdefWXYZ", db, fake);
    expect(bad).toMatchObject({ ok: false, kept: true });
    await expect(savePennylaneToken(A.ctx, est, OTHER, db, fake)).rejects.toThrow("Autre SARL");
    const after = await conn();
    expect(after.secretEnc).toBe(before.secretEnc);
    expect(after.status).toBe("connected");
    // Même société : accepté, la société et les noms déjà lus restent.
    expect((await savePennylaneToken(A.ctx, est, TOKEN, db, fake)).ok).toBe(true);
    expect((await conn()).publicConfig).toMatchObject({ companyId: "61" });
  });

  it("la vérification complète n'efface pas ce qu'une lecture écrit en même temps", async () => {
    const slow: Fetcher = async (url, init) => {
      if (url.endsWith("/me"))
        await db
          .update(IC)
          .set({ publicConfig: { ...((await conn()).publicConfig as Json), booksWideAt: "2026-12-19" } })
          .where(eq(IC.establishmentId, est));
      return fake(url, init);
    };
    await diagnosePennylane(A.ctx, est, "2026-12-20", db, slow);
    expect((await conn()).publicConfig).toMatchObject({ booksWideAt: "2026-12-19" });
    expect((await conn()).publicConfig).toHaveProperty("lastDiagnostic");
  });
});

describe("Des chiffres qui ne mentent pas (C19-053 à 055)", () => {
  it("aucun solde lisible : donnée manquante, pas 0 €", async () => {
    accounts = [{ id: 32, name: "Compte en dollars", currency: "USD", balance: "700.00" }];
    await sync();
    const b = (await cashPosition(A.ctx, est, "2026-12-20", 30)).figures.balance;
    expect(b.value).toBeNull();
    expect(b.status).toBe("missing");
    expect(b.warnings.join()).toContain("devise étrangère");
  });

  it("même numéro chez deux fournisseurs et avoir : pas de faux écart de montant", async () => {
    const line = {
      label: "Produit",
      category: "food" as const,
      quantity: "1",
      unit: "kg" as const,
      unitPriceHt: "100",
      vatRate: "5,5",
    };
    const [x, y] = await Promise.all([
      createSupplier(A.ctx, { name: "Marée Nord" }),
      createSupplier(A.ctx, { name: "Potager Sud" }),
    ]);
    const add = (supplierId: string, invoiceNumber: string, kind: "invoice" | "credit_note", unitPriceHt = "100") =>
      createInvoice(A.ctx, {
        establishmentId: est,
        supplierId,
        invoiceNumber,
        invoiceDate: "2026-11-10",
        kind,
        lines: [{ ...line, unitPriceHt }],
      } as Parameters<typeof createInvoice>[1]);
    await add(x.id, "77", "invoice");
    await add(y.id, "77", "invoice", "40");
    await add(x.id, "AV-9", "credit_note");
    const v = {
      date: "2026-11-10",
      kind: "supplier_invoice",
      organizationId: A.ctx.organizationId,
      establishmentId: est,
    };
    await db.insert(R).values([
      { ...v, externalId: "801", number: "77", thirdParty: "MAREE NORD SARL", amount: "105.50", raw: {} },
      { ...v, externalId: "802", number: "77", thirdParty: "Potager Sud", amount: "50.00", raw: {} },
      { ...v, externalId: "803", number: "AV-9", thirdParty: "Marée Nord", amount: "-105.50", raw: {} },
      { ...v, externalId: "804", number: "77", thirdParty: "Un autre", amount: "9.00", raw: {} },
    ]);
    const o = await pennylaneOverview(A.ctx, est, "2026-12-20");
    const cmp = (id: string) => o.supplierRows.find((r) => r.externalId === id)!.cmp;
    expect([cmp("801"), cmp("802"), cmp("803"), cmp("804")]).toEqual([
      "ok",
      "amount_differs",
      "ok",
      "missing_in_altair",
    ]);
  });

  it("les produits d'une famille archivée redeviennent à classer, et « créer les familles » la restaure", async () => {
    const imp = await importSalesFile(A.ctx, {
      establishmentId: est,
      fileName: "dec.csv",
      content:
        "date;reference;categorie;montant_ttc;taux_tva;montant_ht;couverts;mode_paiement\n2026-12-03;T1;Desserts maison;11,00;10;;2;CB",
      today: "2026-12-20",
    });
    expect(imp.ok).toBe(true);
    expect(await createSuggestedFamilies(A.ctx)).toBe(5);
    const { families } = await listFamilies(A.ctx);
    const f = families.find((x) => x.name === "Desserts")!;
    await setFamilyRule(A.ctx, { kind: "category", label: "Desserts maison", familyId: f.id });
    expect((await listUnmappedLabels(A.ctx, [est], "2026-12-01")).categories).toEqual([]);
    await archiveFamily(A.ctx, f.id);
    expect((await listUnmappedLabels(A.ctx, [est], "2026-12-01")).categories).toEqual(["Desserts maison"]);
    expect(await createSuggestedFamilies(A.ctx)).toBe(1);
    expect((await listUnmappedLabels(A.ctx, [est], "2026-12-01")).categories).toEqual([]);
  });
});
