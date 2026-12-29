import { lateStartsNotice } from "@/lib/home/late-sales";
import { salesArrivals, salesStarts } from "@/lib/services/finance/forecast";
import { pennylaneAnswers } from "@/lib/services/finance/pennylane-commun";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { chargesWithoutSales, isProfitGranularity, allMissing } from "@/lib/finance";
import { dishesToReview, moneyLinks, myMoney, type MoneyLinks } from "@/lib/services/team/my-money";
import { todayParis } from "@/lib/web/scope";
import {
  missingCosts,
  missingCostsText,
  purchasesGap,
  uncountedCosts,
  uncountedCostsText,
} from "@/lib/finance/purchases-check";
import { loadScope } from "../../scope-data";
import { one, flatColumn, afterTaxCard, briefOf } from "./mon-argent-commun";

type Argent = Awaited<ReturnType<typeof myMoney>>;
type Annee = Argent["years"][number];

/** « En bref » : le résumé, puis ce qui le rend incomplet (ventes commencées en cours de période, coûts manquants). */
function argentEnBref({
  cur,
  y1,
  b,
  starts,
  scope,
  afterTax,
}: {
  cur: Annee | undefined;
  y1: Annee | undefined;
  b: Argent["breakdown"] | undefined;
  starts: Awaited<ReturnType<typeof salesStarts>>;
  scope: Awaited<ReturnType<typeof loadScope>>;
  afterTax: ReturnType<typeof afterTaxCard> | null;
}) {
  // C19-237 : des coûts connus l'an dernier ne le sont pas encore : la hausse du bénéfice n'est pas une bonne nouvelle.
  const unknown = b ? missingCosts(b.total.line, b.total.compare?.line) : [];
  // C19-295 : l'an dernier, les ventes n'ont commencé qu'en cours de période : pas de « +305 % ».
  const started =
    cur && y1 && !y1.withBooks
      ? lateStartsNotice(
          starts,
          new Map(scope.establishments.filter((e) => scope.establishmentIds.includes(e.id)).map((e) => [e.id, e.name])),
        )
      : null;
  const brief = cur ? briefOf(cur, started ? undefined : y1, afterTax?.cur ?? null) : [];
  if (brief.length && started) brief.push(`En ${y1!.label}, ${started.charAt(0).toLowerCase()}${started.slice(1)}`);
  const estime = !!b && b.total.line.profitBeforeTax.value !== null;
  if (brief.length && unknown.length) brief.push(missingCostsText(unknown, estime));
  // C19-292 : un coût jamais noté, ni cette année ni la précédente, est dit aussi.
  const uncounted = b ? uncountedCosts(b.total.line, b.total.compare?.line) : [];
  if (brief.length && uncounted.length) brief.push(uncountedCostsText(uncounted, estime));
  return { brief, unknown };
}

/** Achats comparés à l'an dernier, à ventes égales. */
function ecartDAchats(cur: Annee, y1: Annee) {
  const amt = (y: Annee, k: string) => y.cards.find((c) => c.key === k)?.amount.value ?? null;
  return purchasesGap(
    { purchasesHt: amt(cur, "purchases"), revenueHt: amt(cur, "revenue") },
    { purchasesHt: amt(y1, "purchases"), revenueHt: amt(y1, "revenue") },
  );
}

/** Page Mon argent : tout ce qu'elle affiche, lu une seule fois. */
export async function myMoneyPageData(
  s: Awaited<ReturnType<typeof requirePage>>,
  searchParams: Promise<Record<string, string | string[] | undefined>>,
) {
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { closedDays: true });
  const granularity = isProfitGranularity(one(sp.maille))
    ? (one(sp.maille) as "hour" | "day" | "week" | "month")
    : "day";
  const hourDate = one(sp.jour) ?? null;
  const canSales = hasPermission(s.ctx, "sales.view");

  const error = !canSales ? "Ces chiffres partent des ventes : il faut aussi le droit « Ventes »." : null;
  const show = canSales && !scope.error;
  // Ces lectures ne dépendent pas les unes des autres : demandées ensemble (C10-099).
  const dishes = show ? dishesToReview(s.ctx, todayParis()) : null;
  const [data, pennylaneOn, arrivals] = await Promise.all([
    show ? myMoney(s.ctx, scope.establishmentIds, scope.period, { granularity, hourDate }) : null,
    hasPermission(s.ctx, "bank.view") && pennylaneAnswers(s.ctx),
    show
      ? salesArrivals(s.ctx, scope.establishmentIds, scope.period, todayParis())
      : { late: [], holes: [], silent: [] },
    dishes,
  ]);
  const canAccounting = hasPermission(s.ctx, "accounting.view");
  const compared = data?.years[1];
  const [links, starts]: [MoneyLinks | null, Awaited<ReturnType<typeof salesStarts>>] = await Promise.all([
    data ? moneyLinks(s.ctx, scope.establishmentIds, data, todayParis(), undefined, dishes!) : null,
    compared && !compared.withBooks ? salesStarts(s.ctx, scope.establishmentIds, compared.period) : [],
  ]);

  const q = (over: Record<string, string>) =>
    `/finance/mon-argent?${new URLSearchParams({ e: scope.selection, from: scope.period.from, to: scope.period.to, maille: granularity, ...(hourDate ? { jour: hourDate } : {}), ...over })}`;
  const [cur, y1, y2] = data?.years ?? [];
  const b = data?.breakdown;
  const withLosses = !!data?.canSeeLosses && granularity !== "hour";
  const avg =
    b && !b.hourly
      ? {
          payroll: flatColumn(
            b.rows.map((r) => r.line),
            (l) => l.payroll,
          ),
          cogs: flatColumn(
            b.rows.map((r) => r.line),
            (l) => l.costOfGoods,
          ),
        }
      : undefined;
  const idle = b ? chargesWithoutSales(b.rows, b.total.line, granularity) : null;
  const afterTax = cur && b ? afterTaxCard(cur, b.total.line, b.total.compare?.line ?? null) : null;
  const { brief, unknown } = argentEnBref({ cur, y1, b, starts, scope, afterTax });
  // C-02 (audit 21/12) : achats bien plus bas que d'habitude = factures sans doute pas encore arrivées.
  const gap = cur && y1 ? ecartDAchats(cur, y1) : null;
  const incomplete = !!gap || unknown.length > 0;
  const empty =
    !!data &&
    !!b &&
    !b.hourly &&
    allMissing([
      ...data.years.flatMap((y) => y.cards.map((c) => c.amount)),
      ...Object.values(b.total.line),
      ...Object.values(b.total.compare?.line ?? {}),
    ]);
  const unit =
    granularity === "day" ? "Jour" : granularity === "week" ? "Semaine" : granularity === "month" ? "Mois" : "Heure";
  return {
    afterTax,
    arrivals,
    avg,
    b,
    brief,
    canAccounting,
    cur,
    data,
    empty,
    error,
    gap,
    granularity,
    hourDate,
    idle,
    incomplete,
    links,
    pennylaneOn,
    q,
    scope,
    unit,
    withLosses,
    y1,
    y2,
  } as const;
}
export type MyMoneyPageData = Awaited<ReturnType<typeof myMoneyPageData>>;
