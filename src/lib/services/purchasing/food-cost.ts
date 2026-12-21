/**
 * Inventaire de fin de mois et ratio matière (v0.393, lot 4 Achats).
 * Entre deux inventaires validés d'un établissement : valeur du stock par zone, consommation réelle par groupe,
 * théorique (ventes × fiches, src/lib/services/purchasing/theoretical-stock.ts), écart, et ratio matière rapporté au CA HT de caisse.
 * Lecture seule : permission stock.view (+ sales.view pour le chiffre d'affaires), filtrage organization_id, contrôle
 * d'établissement (via theoreticalGap). Aucune écriture, donc aucun audit.
 */
import { and, eq, lte, max, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { D, Money, type Reliability } from "@/lib/finance";
import { foodCostFigures, type FoodCostRow, type FoodCostSales } from "@/lib/stock/food-cost";
import { totalsByZone } from "@/lib/stock/storage-zones";
import { getInventory } from "@/lib/services/purchasing/stock";
import { theoreticalGap, uncountedCloseWarning } from "@/lib/services/purchasing/theoretical-stock";

const SOURCE_LABEL: Record<string, string> = {
  csv_altair_v1: "Fichier de ventes importé (format ALTAIR v1)",
  csv_altair_v2: "Fichier de ventes importé (format ALTAIR v2)",
  cashpad: "Caisse Cashpad",
};

const valued = (q: D, cost: D | null) => (cost === null ? null : Money.of(q.times(cost)).round());

/** Ventes HT d'un établissement sur [from ; to] (bornes incluses), agrégées en base. Ne vérifie aucun droit. */
async function salesForPeriodUnchecked(
  ctx: AccessContext,
  establishmentId: string,
  from: string,
  to: string,
  dbx: DB,
): Promise<FoodCostSales> {
  const S = schema.salesEntries,
    B = schema.salesImportBatches;
  const where = and(
    eq(S.organizationId, ctx.organizationId),
    eq(S.establishmentId, establishmentId),
    sql`${S.businessDate} >= ${from}`,
    lte(S.businessDate, to),
  );
  const [t] = await dbx
    .select({
      ht: sql<string | null>`sum(${S.amountHt})::text`,
      days: sql<number>`count(distinct ${S.businessDate})::int`,
      last: max(S.createdAt),
    })
    .from(S)
    .where(where);
  const srcs = await dbx.selectDistinct({ source: B.source }).from(S).innerJoin(B, eq(B.id, S.batchId)).where(where);
  return {
    amountHt: t?.ht == null ? null : Money.of(t.ht),
    daysWithSales: t?.days ?? 0,
    sources: srcs.map((s) => SOURCE_LABEL[s.source] ?? s.source),
    lastSyncAt: t?.last ? new Date(t.last).toISOString() : null,
  };
}

/**
 * Bilan matière entre l'inventaire initial et l'inventaire final (validés, même établissement, initial avant final).
 * Lève StockError (inventaires invalides) comme theoreticalGap.
 */
export async function foodCostReport(ctx: AccessContext, openingId: string, closingId: string, dbx: DB = defaultDb) {
  const gap = await theoreticalGap(ctx, openingId, closingId, dbx);
  const est = gap.closing.establishmentId;
  const [closingInv, openingInv] = await Promise.all([
    getInventory(ctx, closingId, dbx),
    getInventory(ctx, openingId, dbx),
  ]);
  const zoneTotals = (lines: NonNullable<typeof closingInv>["lines"]) =>
    totalsByZone(lines.map((l) => ({ zone: l.zone, value: l.line.value })));

  // Produits comptés au début mais pas à la fin : stock final inconnu, exclus des deux côtés (comme dans l'écart théorique).
  const rows: FoodCostRow[] = gap.rows
    .filter((r) => !r.uncountedAtClose)
    .map((r) => ({
      category: r.item.category,
      covered: r.covered,
      values: {
        opening: valued(r.opening, r.unitCost),
        purchased: valued(r.purchased, r.unitCost),
        closing: valued(r.closing, r.unitCost),
        ...r.values,
      },
    }));
  const canSeeSales = hasPermission(ctx, "sales.view");
  const sales = canSeeSales ? await salesForPeriodUnchecked(ctx, est, gap.period.from, gap.period.to, dbx) : null;
  const stockReliability: Reliability =
    gap.figures.actual.reliability === "none" ? "low" : gap.figures.actual.reliability;
  const figures = foodCostFigures({
    rows,
    sales,
    period: gap.period,
    periodDays: gap.periodDays,
    stockReliability,
    theoreticalMissing: gap.figures.theoretical.value === null,
    isDemo: gap.figures.actual.isDemo,
    extraStockWarnings: uncountedCloseWarning(gap.uncountedAtClose, gap.closing.countDate),
    closingIncomplete: gap.closingIncomplete,
  });
  // Produits qui expliquent l'écart : plus gros écarts inexpliqués valorisés (positifs = surconsommation).
  const topGaps = gap.rows
    .filter((r) => r.covered && r.values.unexplained && !r.values.unexplained.isZero())
    .slice(0, 8);
  return {
    gap,
    figures,
    sales,
    canSeeSales,
    topGaps,
    stock: {
      opening: {
        value: gap.opening.totalValue ? Money.of(gap.opening.totalValue) : null,
        zones: openingInv ? zoneTotals(openingInv.lines) : [],
      },
      closing: {
        value: gap.closing.totalValue ? Money.of(gap.closing.totalValue) : null,
        zones: closingInv ? zoneTotals(closingInv.lines) : [],
      },
    },
  };
}
