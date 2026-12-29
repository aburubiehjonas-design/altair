import { eq, and, desc, isNull, gte, sql } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { Money, type Figure } from "@/lib/finance";
import { type PennylaneKind, awaitsProcessing } from "@/lib/pennylane/client";
import { toCollect } from "@/lib/pennylane/sale-state";
import { pluriel } from "@/lib/format/pluriel";
import { addDays } from "@/lib/reservations/rules";
import { requireEstablishment } from "@/lib/services/core/scope";
import { getPennylaneSettings } from "@/lib/services/finance/pennylane-connexion";

/* ───────── Comparaison avec ALTAIR ───────── */

const norm = (s: string | null) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

export type Comparison = "ok" | "missing_in_altair" | "paid_in_pennylane" | "amount_differs";

/** Factures fournisseurs : Pennylane ↔ ALTAIR (numéro identique, sinon même montant TTC à 5 jours près). */
export async function pennylaneOverview(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "bank.view");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const settings = await getPennylaneSettings(ctx, establishmentId, dbx);
  const isDemo = !!(
    await dbx
      .select({ d: schema.organizations.isDemo })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, ctx.organizationId))
  )[0]?.d;
  const since = addDays(today, -365);
  const R = schema.pennylaneRecords;
  const read = () =>
    dbx
      .select({
        id: R.id,
        kind: R.kind,
        externalId: R.externalId,
        number: R.number,
        label: R.label,
        thirdParty: R.thirdParty,
        date: R.date,
        dueDate: R.dueDate,
        amount: R.amount,
        remaining: R.remaining,
        paymentStatus: R.paymentStatus,
        raw: R.raw,
      })
      .from(R)
      .orderBy(desc(R.date), desc(R.externalId))
      .$dynamic();
  const mine = (kind: PennylaneKind) =>
    and(eq(R.organizationId, ctx.organizationId), eq(R.establishmentId, establishmentId), eq(R.kind, kind));
  const suppliers = await read().where(mine("supplier_invoice"));
  const customers = await read().where(mine("customer_invoice"));
  // 50 opérations affichées et leur nombre : toutes étaient lues, avec leur contenu complet (C12-344).
  const transactions = await read().where(mine("transaction")).limit(50);
  const [tx] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(R)
    .where(mine("transaction"));
  const altair = await dbx
    .select({
      id: schema.purchaseInvoices.id,
      number: schema.purchaseInvoices.invoiceNumber,
      kind: schema.purchaseInvoices.kind,
      date: schema.purchaseInvoices.invoiceDate,
      ttc: schema.purchaseInvoices.totalTtc,
      paidAt: schema.purchaseInvoices.paidAt,
      supplier: schema.suppliers.name,
    })
    .from(schema.purchaseInvoices)
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.purchaseInvoices.supplierId))
    .where(
      and(
        eq(schema.purchaseInvoices.organizationId, ctx.organizationId),
        eq(schema.purchaseInvoices.establishmentId, establishmentId),
        isNull(schema.purchaseInvoices.cancelledAt),
        gte(schema.purchaseInvoices.invoiceDate, since),
      ),
    );
  const used = new Set<string>();
  // C19-054 : deux fournisseurs peuvent avoir le même numéro de facture, et un avoir est positif dans ALTAIR mais négatif
  // dans Pennylane : ni l'un ni l'autre n'est un écart de montant.
  const byNumber = new Map<string, typeof altair>();
  for (const a of altair) byNumber.set(norm(a.number), [...(byNumber.get(norm(a.number)) ?? []), a]);
  const signedTtc = (a: (typeof altair)[number]) =>
    a.kind === "credit_note" ? Money.of(a.ttc).negate().round() : Money.of(a.ttc).round();
  const sameSupplier = (a: string, b: string | null) => {
    const [x, y] = [norm(a), norm(b)];
    return !x || !y || x.includes(y) || y.includes(x);
  };
  const supplierRows = suppliers.map((r) => {
    const sameNumber = (norm(r.number) ? (byNumber.get(norm(r.number)) ?? []) : []).filter((x) => !used.has(x.id));
    let a =
      sameNumber.find((x) => !!r.amount && signedTtc(x).equals(Money.of(r.amount).round())) ??
      sameNumber.find((x) => sameSupplier(x.supplier, r.thirdParty));
    if (!a && r.amount && r.date) {
      a = altair.find(
        (x) =>
          !used.has(x.id) &&
          x.kind === "invoice" &&
          Money.of(x.ttc).round().equals(Money.of(r.amount!).round()) &&
          Math.abs(Date.parse(x.date) - Date.parse(r.date!)) <= 5 * 86_400_000,
      );
    }
    if (a) used.add(a.id);
    let cmp: Comparison = "ok";
    if (!a) cmp = "missing_in_altair";
    else if (r.amount && !signedTtc(a).equals(Money.of(r.amount).round())) cmp = "amount_differs";
    else if (r.paymentStatus === "paid" && !a.paidAt && a.kind === "invoice") cmp = "paid_in_pennylane";
    return { ...r, altair: a ?? null, cmp };
  });
  const syncedFrom =
    suppliers
      .map((r) => r.date)
      .filter((d): d is string => !!d)
      .sort()[0] ?? null;
  const notInPennylane =
    settings.lastSync.supplier_invoice && !settings.lastSync.supplier_invoice.error && syncedFrom
      ? altair.filter((a) => !used.has(a.id) && a.date >= syncedFrom).sort((x, y) => y.date.localeCompare(x.date))
      : [];
  const lastSync = settings.lastSyncAt?.toISOString() ?? null;
  const fig = (key: string, label: string, kind: PennylaneKind, rows: typeof suppliers, formula: string): Figure => {
    const ks = settings.lastSync[kind];
    const has = !!ks && !ks.error;
    // Reste inconnu : dit, jamais compté 0 € ni en entier en silence, comme sur Factures client (C19-371).
    const { total, unknown } = toCollect(
      rows.filter((r) => !(r.kind === "supplier_invoice" && awaitsProcessing(r.raw))),
    );
    return {
      key,
      label,
      value: has ? total.toFixed() : null,
      unit: "EUR",
      status: has ? "real_unvalidated" : "missing",
      reliability: has ? "medium" : "none",
      formula,
      sources: ["Pennylane (lecture seule)"],
      period: {
        from:
          rows
            .map((r) => r.date)
            .filter((d): d is string => !!d)
            .sort()[0] ?? today,
        to: today,
      },
      lastSyncAt: lastSync,
      computedAt: new Date().toISOString(),
      validation: "not_validated",
      evidence: [],
      warnings: has
        ? [
            ...(ks.truncated ? ["Liste incomplète : plus de 5 000 pièces, seules les premières ont été lues."] : []),
            ...(unknown ? [`${pluriel(unknown, "facture")} au reste inconnu : le total est plus élevé.`] : []),
          ]
        : [ks?.error ?? "Pennylane non synchronisé."],
      isDemo,
    };
  };
  return {
    settings,
    establishment: est.name,
    figures: {
      supplierDue: fig(
        "pennylane.supplier_due",
        "Reste à payer fournisseurs (Pennylane)",
        "supplier_invoice",
        suppliers,
        "Somme du reste à payer TTC des factures fournisseurs non payées selon Pennylane",
      ),
      customerDue: fig(
        "pennylane.customer_due",
        "Reste à encaisser clients (Pennylane)",
        "customer_invoice",
        customers,
        "Somme du reste à encaisser TTC des factures clients non payées selon Pennylane",
      ),
    },
    supplierRows,
    notInPennylane,
    customers: customers.slice(0, 50),
    transactions,
    counts: { suppliers: suppliers.length, customers: customers.length, transactions: tx?.n ?? 0 },
    gaps: {
      missing: supplierRows.filter((r) => r.cmp === "missing_in_altair").length,
      paid: supplierRows.filter((r) => r.cmp === "paid_in_pennylane").length,
      amount: supplierRows.filter((r) => r.cmp === "amount_differs").length,
    },
  };
}
