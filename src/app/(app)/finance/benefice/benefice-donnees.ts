import { linesPurchasesGap, missingCosts } from "@/lib/finance/purchases-check";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import {
  PROFIT_COMPARE_MODES,
  chargesWithoutSales,
  taxBelowLines,
  comparisonPeriod,
  explainProfit,
  isProfitCompareMode,
  isProfitGranularity,
  allMissing,
} from "@/lib/finance";
import { readContext } from "@/lib/services/steering/context-data";
import { ProfitError, getDishProfits, getProfitBreakdown, type ProfitBreakdown } from "@/lib/services/finance/profit";
import { salesArrivals, salesStarts } from "@/lib/services/finance/forecast";
import { todayParis } from "@/lib/web/scope";
import { loadScope } from "../../scope-data";
import { one } from "./benefice-commun";

/** Le bénéfice raconté en quelques phrases. */
function phrasesDuBenefice(
  data: ProfitBreakdown,
  dishes: Awaited<ReturnType<typeof getDishProfits>> | null,
  compare: (typeof PROFIT_COMPARE_MODES)[number]["code"],
  partial: boolean,
) {
  return explainProfit({
    total: data.total.line,
    // Période comparée incomplète : la phrase « plus que … » ne mesurerait que l'ouverture (C19-299).
    compare:
      data.total.compare && data.comparePeriod && !partial
        ? {
            line: data.total.compare.line,
            label: PROFIT_COMPARE_MODES.find((m) => m.code === compare)!.label.toLowerCase(),
          }
        : null,
    rows: data.hourly ? [] : data.rows,
    dishes,
  });
}

/** Page Bénéfice : tout ce qu'elle affiche, lu une seule fois. */
export async function profitPageData(
  s: Awaited<ReturnType<typeof requirePage>>,
  searchParams: Promise<Record<string, string | string[] | undefined>>,
) {
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { closedDays: true });
  const granularity = isProfitGranularity(one(sp.maille))
    ? (one(sp.maille) as "hour" | "day" | "week" | "month")
    : "day";
  const compare = isProfitCompareMode(one(sp.cmp))
    ? (one(sp.cmp) as (typeof PROFIT_COMPARE_MODES)[number]["code"])
    : "same_weekday";
  const hourDate = one(sp.jour) ?? null;
  const canSales = hasPermission(s.ctx, "sales.view");

  let data: ProfitBreakdown | null = null;
  let error: string | null = null;
  if (!canSales)
    error = "Le bénéfice se calcule à partir des ventes : il faut aussi le droit « Ventes » pour l'afficher.";
  else if (!scope.error) {
    try {
      data = await getProfitBreakdown(s.ctx, scope.establishmentIds, scope.period, { granularity, compare, hourDate });
    } catch (e) {
      if (e instanceof ProfitError) error = e.message;
      else throw e;
    }
  }

  // Cartes (demande du porteur 14/12) : deux lignes par carte, l'an dernier et l'année d'avant, avec l'évolution en couleur.
  const yearMode = compare === "same_weekday" ? "same_weekday" : "same_date";
  const sideCall = async (p: { from: string; to: string }) => {
    try {
      return await getProfitBreakdown(s.ctx, scope.establishmentIds, p, { granularity: "month", compare: yearMode });
    } catch (e) {
      if (e instanceof ProfitError) return null;
      throw e;
    }
  };
  // Test de charge 20 restaurants (v0.468) : les deux années de comparaison se calculent en même temps.
  const p1 = data ? comparisonPeriod(data.period, yearMode) : null;
  // FIN-16 : météo de Paris-Montsouris et hôtels de Paris : seulement pour des restaurants d'Île-de-France.
  const IDF = ["75", "77", "78", "91", "92", "93", "94", "95"];
  const inParisArea = scope.establishments
    .filter((e) => scope.establishmentIds.includes(e.id))
    .every((e) => !e.postalCode || IDF.includes(e.postalCode.trim().slice(0, 2)));
  // Audit vitesse 360° (lot 6) : les plats et le contexte (météo, hôtels) sont lus en même temps que ces deux années.
  const [y1, y2, dishes, context, arrivals, starts, justBefore] = await Promise.all([
    data ? (compare === yearMode ? data : sideCall(data.period)) : null,
    p1 ? sideCall(p1) : null,
    data ? getDishProfits(s.ctx, scope.establishmentIds, data.period, data.total.line) : null,
    data && inParisArea
      ? readContext(s.ctx, [
          data.period,
          ...(data.comparePeriod ? [data.comparePeriod] : []),
          ...data.rows.flatMap((r) => (r.compare ? [r.compare.period] : [])),
        ])
      : null,
    data
      ? salesArrivals(s.ctx, scope.establishmentIds, data.period, todayParis())
      : { late: [], holes: [], silent: [] },
    salesStarts(s.ctx, scope.establishmentIds, p1),
    // « Période précédente » choisie : elle aussi peut contenir l'ouverture (C19-299).
    compare === "previous" ? salesStarts(s.ctx, scope.establishmentIds, data?.comparePeriod) : [],
  ]);
  // Des mois repris au comptable couvrent peut-être le début de la période : rien à signaler (C19-295).
  const booked = (d: ProfitBreakdown | null) =>
    !!d?.total.compare?.line.revenueHt.sources.some((x) => x.includes("comptes 70"));
  const yearStarts = booked(y1) ? [] : starts;
  const beforeStarts = booked(data) ? [] : justBefore;
  const partial = compare === "previous" ? beforeStarts.length > 0 : yearStarts.length > 0;
  const yearOf = (p: { from: string; to: string } | null | undefined) =>
    !p
      ? undefined
      : p.from.slice(0, 4) === p.to.slice(0, 4)
        ? p.from.slice(0, 4)
        : `${p.from.slice(0, 4)}-${p.to.slice(2, 4)}`;
  const n1 = y1?.total.compare?.line,
    n2 = y2?.total.compare?.line;
  const n1Label = yearOf(y1?.comparePeriod),
    n2Label = yearOf(y2?.comparePeriod);

  const explained = data ? phrasesDuBenefice(data, dishes, compare, partial) : [];
  const q = (over: Record<string, string>) =>
    `/finance/benefice?${new URLSearchParams({ e: scope.selection, from: scope.period.from, to: scope.period.to, maille: granularity, cmp: compare, ...(hourDate ? { jour: hourDate } : {}), ...over })}`;
  const cmpLabel = PROFIT_COMPARE_MODES.find((m) => m.code === compare)!;
  const t = data?.total;
  const idle = data
    ? [chargesWithoutSales, taxBelowLines]
        .map((f) => f(data.rows, data.total.line, granularity))
        .filter(Boolean)
        .join(" ") || null
    : null;
  const empty =
    !!data && !data.hourly && allMissing([data.total.line, n1, n2].flatMap((l) => (l ? Object.values(l) : [])));
  // C-02 (audit 21/12) : achats bien plus bas que sur la période comparée = factures pas encore arrivées.
  const gap = t ? linesPurchasesGap(t.line, t.compare?.line) : null;
  const incomplete = !!gap || (!!t && missingCosts(t.line, t.compare?.line).length > 0);
  return {
    arrivals,
    starts: yearStarts,
    beforeStarts,
    cmpLabel,
    compare,
    context,
    data,
    dishes,
    empty,
    error,
    explained,
    gap,
    granularity,
    hourDate,
    idle,
    incomplete,
    n1,
    n1Label,
    n2,
    n2Label,
    q,
    scope,
    t,
  } as const;
}
export type ProfitPageData = Awaited<ReturnType<typeof profitPageData>>;
