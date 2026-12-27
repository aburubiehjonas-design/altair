/**
 * Tableau de bord des achats (lot Achats 1, v0.407) : ce que le restaurant a dépensé cette semaine et ce mois,
 * comparé à la semaine d'avant et au même mois N-1, par fournisseur, par famille, les 10 produits qui coûtent le plus,
 * douze mois d'historique et les commandes envoyées pas encore reçues.
 * Source unique : les bons réceptionnés dans ALTAIR (quantités et prix livrés, frais de livraison du bon). Estimation de
 * gestion : Pennylane reste la comptabilité officielle. Aucune écriture.
 * Chaque fonction publique : permission, filtrage organization_id, contrôle d'établissement.
 */
import { and, eq, gte, inArray, isNotNull, lte, min, or, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { allFor } from "@/lib/db/concurrency";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { pluriel } from "@/lib/format/pluriel";
import { Money, type Figure, type Period } from "@/lib/finance";
import {
  byFamily,
  bySupplier,
  dashboardPeriods,
  inPeriod,
  periodCovered,
  topProducts,
  totalIn,
  withPrevious,
  type DashboardPeriods,
  type ReceivedFee,
  type ReceivedLine,
} from "@/lib/purchasing/dashboard";
import { unpricedLinesSql } from "@/lib/purchasing/unpriced-sql";
import { requireEstablishment } from "@/lib/services/core/scope";
import { beforeUnitChange } from "@/lib/services/purchasing/purchases-commun";

export const DASHBOARD_SOURCE =
  "Bons de commande réceptionnés dans ALTAIR Achats (quantités et prix livrés, frais de livraison)";

export async function purchaseDashboard(
  ctx: AccessContext,
  establishmentIds: string[],
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "purchases.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const periods = dashboardPeriods(today);
  const [org] = await dbx
    .select({ isDemo: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.organizationId));
  const isDemo = !!org?.isDemo;
  if (!establishmentIds.length)
    return build(periods, [], [], [], null, null, { ht: Money.zero(), count: 0, unpriced: 0 }, isDemo);

  const received = and(
    eq(schema.purchaseOrders.organizationId, ctx.organizationId),
    inArray(schema.purchaseOrders.establishmentId, establishmentIds),
    eq(schema.purchaseOrders.status, "received"),
  );
  const lines = schema.purchaseOrderLines;
  const receivedLines = and(received, eq(lines.organizationId, ctx.organizationId), isNotNull(lines.receivedLineHt));
  const between = (p: Period) =>
    and(gte(schema.purchaseOrders.receivedDate, p.from), lte(schema.purchaseOrders.receivedDate, p.to));
  // Deux ans de réceptions, c'est des milliers de lignes : les totaux n'ont besoin que de la somme de chaque jour. Le détail
  // (fournisseur, famille, produit) ne sert qu'au mois en cours et au même mois N-1.
  const [firsts, dayRows, lineRows, feeRows, [pending]] = await allFor(dbx, [
    () =>
      dbx
        .select({ d: min(schema.purchaseOrders.receivedDate) })
        .from(schema.purchaseOrders)
        .where(received)
        .groupBy(schema.purchaseOrders.establishmentId),
    () =>
      dbx
        .select({
          date: schema.purchaseOrders.receivedDate,
          lineHt: sql<string>`SUM(${lines.receivedLineHt})::text`,
          // Commandé et reçu à 0 € : prix inconnu, le total ne le compte pas (C03-293).
          unpriced: sql<number>`(COUNT(*) FILTER (WHERE ${lines.receivedQuantity} > 0 AND ${lines.unitPriceHt} = 0
            AND COALESCE(${lines.receivedUnitPriceHt}, 0) = 0))::int`,
        })
        .from(lines)
        .innerJoin(schema.purchaseOrders, eq(schema.purchaseOrders.id, lines.orderId))
        .where(and(receivedLines, between({ from: periods.from, to: today })))
        .groupBy(schema.purchaseOrders.receivedDate),
    () =>
      dbx
        .select({
          date: schema.purchaseOrders.receivedDate,
          supplierId: schema.purchaseOrders.supplierId,
          supplierName: schema.suppliers.name,
          itemId: schema.purchaseItems.id,
          itemName: schema.purchaseItems.name,
          family: schema.purchaseItems.family,
          unit: schema.purchaseItems.unit,
          quantity: lines.receivedQuantity,
          lineHt: lines.receivedLineHt,
          oldUnit: beforeUnitChange(
            schema.purchaseItems.unitConvertedAt,
            schema.purchaseOrders.receivedDate,
            schema.purchaseOrders.updatedAt,
          ),
        })
        .from(lines)
        .innerJoin(schema.purchaseOrders, eq(schema.purchaseOrders.id, lines.orderId))
        .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.purchaseOrders.supplierId))
        .innerJoin(schema.purchaseItems, eq(schema.purchaseItems.id, lines.itemId))
        .where(and(receivedLines, or(between(periods.month), between(periods.monthLastYear)))),
    () =>
      dbx
        .select({
          date: schema.purchaseOrders.receivedDate,
          supplierId: schema.purchaseOrders.supplierId,
          supplierName: schema.suppliers.name,
          feeHt: schema.purchaseOrders.deliveryFeeHt,
        })
        .from(schema.purchaseOrders)
        .innerJoin(schema.suppliers, eq(schema.suppliers.id, schema.purchaseOrders.supplierId))
        .where(
          and(
            received,
            between({ from: periods.from, to: today }),
            sql`${schema.purchaseOrders.deliveryFeeHt} <> 0`,
            // Rien de livré : pas de frais (même règle que `orderAmountHt`).
            sql`${schema.purchaseOrders.receivedHt} IS DISTINCT FROM 0`,
          ),
        ),
    () =>
      dbx
        .select({
          total: sql<string>`COALESCE(SUM(${schema.purchaseOrders.totalHt}), 0)`,
          count: sql<number>`COUNT(*)::int`,
          // Prix inconnus : comptés 0 € dans le total commandé, la page le dit (C03-324).
          unpriced: sql<number>`COALESCE(SUM(${unpricedLinesSql()}), 0)::int`,
        })
        .from(schema.purchaseOrders)
        .where(
          and(
            eq(schema.purchaseOrders.organizationId, ctx.organizationId),
            inArray(schema.purchaseOrders.establishmentId, establishmentIds),
            inArray(schema.purchaseOrders.status, ["sent", "confirmed"]),
          ),
        ),
  ]);
  // Première réception de chaque établissement : le groupe n'est comparable que depuis la dernière d'entre elles (C03-237).
  const starts = firsts.flatMap((r) => (r.d ? [r.d] : [])).sort();
  const days: DayTotal[] = dayRows.map((r) => ({ date: r.date!, lineHt: r.lineHt, unpriced: r.unpriced }));
  const monthLines: ReceivedLine[] = lineRows.map((r) => ({
    ...r,
    date: r.date!,
    quantity: r.quantity ?? "0",
    lineHt: r.lineHt!,
  }));
  const fees: ReceivedFee[] = feeRows.map((r) => ({ ...r, date: r.date! }));
  return build(
    periods,
    days,
    monthLines,
    fees,
    starts[0] ?? null,
    starts.at(-1) ?? null,
    { ht: Money.of(pending?.total ?? "0"), count: pending?.count ?? 0, unpriced: pending?.unpriced ?? 0 },
    isDemo,
  );
}

/** Montant HT des lignes reçues un jour donné. */
type DayTotal = Pick<ReceivedLine, "date" | "lineHt"> & {
  /** Lignes reçues sans prix connu. */
  unpriced: number;
};

function build(
  periods: DashboardPeriods,
  /** Totaux par jour, sur toute la profondeur lue. */
  days: DayTotal[],
  /** Lignes détaillées du mois en cours et du même mois N-1 seulement. */
  lines: ReceivedLine[],
  fees: ReceivedFee[],
  firstReception: string | null,
  /** Tous les établissements reçoivent leurs commandes dans ALTAIR depuis ce jour. */
  fullSince: string | null,
  /** Commandes parties, pas encore reçues ; `unpriced` = produits au prix inconnu, hors du montant. */
  pending: { ht: Money; count: number; unpriced: number },
  isDemo: boolean,
) {
  const computedAt = new Date().toISOString();
  const fig = (key: string, label: string, p: Period, formula: string): Figure => {
    const covered = periodCovered(p, fullSince);
    const started = !!firstReception && firstReception <= p.to;
    const value = started ? totalIn(days, fees, p).toFixed() : null;
    const warnings = !firstReception
      ? [
          "Aucune commande réceptionnée dans ALTAIR pour le moment : les achats apparaissent dès la première réception validée.",
        ]
      : !started
        ? [
            `Aucune réception dans ALTAIR à cette date (première réception le ${firstReception.split("-").reverse().join("/")}).`,
          ]
        : !covered && periodCovered(p, firstReception)
          ? [
              `Un établissement ne reçoit ses commandes dans ALTAIR que depuis le ${fullSince!.split("-").reverse().join("/")} : total incomplet avant cette date.`,
            ]
          : !covered
            ? [
                `Période incomplète : première réception dans ALTAIR le ${firstReception.split("-").reverse().join("/")}.`,
              ]
            : [];
    const unpriced = days.reduce((n, d) => (inPeriod(d.date, p) ? n + d.unpriced : n), 0);
    if (unpriced && started)
      warnings.push(
        `${pluriel(unpriced, "produit reçu", "produits reçus")} sans prix : le total ne ${unpriced > 1 ? "les" : "le"} compte pas.`,
      );
    return {
      key,
      label,
      value,
      unit: "EUR",
      status: value === null ? "missing" : "real_unvalidated",
      reliability: value === null ? "none" : covered ? "medium" : "low",
      formula,
      sources: [DASHBOARD_SOURCE],
      period: p,
      lastSyncAt: null,
      computedAt,
      validation: "not_validated",
      evidence: [],
      warnings: [
        ...warnings,
        ...(value !== null
          ? ["Montants saisis à la réception, non rapprochés de la comptabilité : Pennylane fait foi."]
          : []),
      ],
      isDemo,
    };
  };
  const formula =
    "Σ HT des lignes reçues (quantité livrée × prix livré) + frais de livraison HT des bons réceptionnés sur la période";
  // Une comparaison n'a de sens que sur une période entièrement couverte : sinon « Donnée manquante » (jamais un faux 0).
  const previous = (f: Figure) =>
    periodCovered(f.period, fullSince)
      ? f
      : { ...f, value: null, status: "missing" as const, reliability: "none" as const };
  // Comparaison du mois par fournisseur, famille et produit : seulement si le même mois N-1 est entièrement couvert.
  const n1 = periodCovered(periods.monthLastYear, fullSince);
  return {
    periods,
    firstReception,
    isDemo,
    week: fig("purchases_week", "Achats de la semaine", periods.week, formula),
    previousWeek: previous(
      fig("purchases_previous_week", "Mêmes jours la semaine d'avant", periods.previousWeek, formula),
    ),
    weekLastYear: previous(fig("purchases_week_n1", "Mêmes jours 52 semaines avant", periods.weekLastYear, formula)),
    month: fig("purchases_month", "Achats du mois", periods.month, formula),
    monthLastYear: previous(fig("purchases_month_n1", "Mêmes jours du même mois N-1", periods.monthLastYear, formula)),
    year: fig("purchases_year", "Achats depuis le 1er janvier", periods.year, formula),
    yearLastYear: previous(fig("purchases_year_n1", "Même période N-1", periods.yearLastYear, formula)),
    pending,
    bySupplier: withPrevious(
      bySupplier(lines, fees, periods.month),
      (r) => r.key,
      n1 ? new Map(bySupplier(lines, fees, periods.monthLastYear).map((r) => [r.key, r.ht])) : null,
    ),
    byFamily: withPrevious(
      byFamily(lines, periods.month),
      (r) => r.key,
      n1 ? new Map(byFamily(lines, periods.monthLastYear).map((r) => [r.key, r.ht])) : null,
    ),
    top: withPrevious(
      topProducts(lines, periods.month, 10),
      (r) => r.itemId,
      n1
        ? new Map(topProducts(lines, periods.monthLastYear, Number.MAX_SAFE_INTEGER).map((r) => [r.itemId, r.ht]))
        : null,
    ),
    months: periods.months.map((p) => ({
      period: p,
      ht: firstReception && firstReception <= p.to ? totalIn(days, fees, p) : null,
    })),
  };
}
