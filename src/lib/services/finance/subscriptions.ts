/**
 * Suivi des abonnements payés (v0.167, FIN-SUBS-001 à 003, src/lib/finance/subscriptions.ts) : lu automatiquement dans les
 * factures d'achat (dont celles venues de Pennylane) et les charges, sans saisie. Lecture seule : « finance.view », puis
 * « purchases.view » pour les factures et « expenses.view » pour les charges ; filtrage par organisation et établissements.
 * Audit 100/100 C-07 : loyer, assurances, salaires et impôts ne sont pas des abonnements : ils sortent du total
 * et s'affichent à part (« fixed »), pour que le total montre les vrais abonnements (logiciels, téléphone, location).
 */
import { and, eq, gte, inArray, isNull, lte, ne } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { addMonthsClamped } from "@/lib/finance/recurrence";
import {
  LOOKBACK_MONTHS,
  detectSubscriptions,
  subscriptionTotals,
  type DeclaredCharge,
  type Payment,
} from "@/lib/finance/subscriptions";
import { normalizeLabelKey } from "@/lib/finance/sales-metrics-commun";
import { requireEstablishment } from "@/lib/services/core/scope";

/** Catégories de charges fixes qui ne sont pas des abonnements (C-07). */
export const NOT_SUBSCRIPTION_CATEGORIES: ReadonlySet<string> = new Set(["rent", "insurance", "payroll", "taxes"]);

export async function subscriptionsOverview(
  ctx: AccessContext,
  establishmentIds: string[],
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "finance.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const sources = { invoices: hasPermission(ctx, "purchases.view"), expenses: hasPermission(ctx, "expenses.view") };
  if (!establishmentIds.length || (!sources.invoices && !sources.expenses))
    return { list: [], totals: subscriptionTotals([]), fixed: [], fixedTotals: subscriptionTotals([]), sources };
  const since = addMonthsClamped(today, -LOOKBACK_MONTHS);
  const payments: Payment[] = [];
  const declared: DeclaredCharge[] = [];
  if (sources.invoices) {
    const P = schema.purchaseInvoices;
    const rows = await dbx
      .select({
        est: P.establishmentId,
        supplierId: P.supplierId,
        supplier: schema.suppliers.name,
        date: P.invoiceDate,
        ht: P.totalHt,
        ttc: P.totalTtc,
        kind: P.kind,
      })
      .from(P)
      .innerJoin(schema.suppliers, eq(schema.suppliers.id, P.supplierId))
      .where(
        and(
          eq(P.organizationId, ctx.organizationId),
          inArray(P.establishmentId, establishmentIds),
          isNull(P.cancelledAt),
          gte(P.invoiceDate, since),
          lte(P.invoiceDate, today),
        ),
      );
    // Les avoirs ne sont pas des paiements d'abonnement : ignorés pour la détection.
    for (const r of rows)
      if (r.kind !== "credit_note")
        payments.push({
          key: `fournisseur:${r.supplierId}`,
          label: r.supplier,
          date: String(r.date),
          ht: r.ht,
          ttc: r.ttc,
          source: "facture",
          category: null,
          establishmentId: r.est,
        });
  }
  if (sources.expenses) {
    const X = schema.expenseEntries;
    const rows = await dbx
      .select()
      .from(X)
      .where(
        and(
          eq(X.organizationId, ctx.organizationId),
          inArray(X.establishmentId, establishmentIds),
          isNull(X.deletedAt),
          lte(X.periodStart, today),
          gte(X.periodEnd, since),
        ),
      );
    for (const r of rows) {
      if (r.recurrence !== "none") {
        declared.push({
          id: r.id,
          label: r.supplier ? `${r.supplier} · ${r.label}` : r.label,
          supplier: r.supplier,
          category: r.category,
          recurrence: r.recurrence,
          amountHt: r.amountHt,
          amountTtc: r.amountTtc,
          start: String(r.periodStart),
          until: r.recurrenceUntil ? String(r.recurrenceUntil) : null,
          establishmentId: r.establishmentId,
        });
        continue;
      }
      const name = (r.supplier || r.label).trim();
      payments.push({
        key: `charge:${r.category}:${normalizeLabelKey(name)}`,
        label: name,
        date: String(r.periodStart),
        ht: r.amountHt,
        ttc: r.amountTtc,
        source: "charge",
        category: r.category,
        establishmentId: r.establishmentId,
      });
    }
    // Charges récurrentes commencées avant la fenêtre et toujours en cours.
    const older = await dbx
      .select()
      .from(X)
      .where(
        and(
          eq(X.organizationId, ctx.organizationId),
          inArray(X.establishmentId, establishmentIds),
          isNull(X.deletedAt),
          ne(X.recurrence, "none"),
          lte(X.periodEnd, since),
        ),
      );
    for (const r of older)
      if (!declared.some((d) => d.id === r.id))
        declared.push({
          id: r.id,
          label: r.supplier ? `${r.supplier} · ${r.label}` : r.label,
          supplier: r.supplier,
          category: r.category,
          recurrence: r.recurrence,
          amountHt: r.amountHt,
          amountTtc: r.amountTtc,
          start: String(r.periodStart),
          until: r.recurrenceUntil ? String(r.recurrenceUntil) : null,
          establishmentId: r.establishmentId,
        });
  }
  const all = detectSubscriptions(payments, declared, today);
  const isFixed = (x: (typeof all)[number]) => !!x.category && NOT_SUBSCRIPTION_CATEGORIES.has(x.category);
  const list = all.filter((x) => !isFixed(x));
  const fixed = all.filter(isFixed);
  return { list, totals: subscriptionTotals(list), fixed, fixedTotals: subscriptionTotals(fixed), sources };
}
