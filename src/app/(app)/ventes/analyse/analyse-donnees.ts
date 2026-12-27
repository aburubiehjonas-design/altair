import { comparisonPeriod } from "@/lib/finance";
import type { requirePage } from "@/lib/auth/session";
import { connu } from "@/lib/format/dictionnaire";
import { comparedUntil, previousPeriod } from "@/lib/reports/period";
import { lateSalesSeen, salesStarts } from "@/lib/services/finance/forecast";
import { SalesVolumeError } from "@/lib/services/finance/sales";
import { getSalesDetail } from "@/lib/services/finance/sales-detail";
import { yearCompareMode } from "@/lib/services/team/my-money";
import { todayParis } from "@/lib/web/scope";
import { loadScope } from "../../scope-data";
import { detailQuery, parseDetailFilters } from "../detail-filters";
import { SORTS, type SortKey } from "./tri-produits";

export const addDaysIso = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

type Session = Awaited<ReturnType<typeof requirePage>>;

/** Tout ce que l'écran affiche : période, comparaison, filtres, tri et détail des ventes (ou « trop volumineux »). */
export async function lireAnalyse(s: Session, sp: Record<string, string | string[] | undefined>) {
  const scope = await loadScope(s.ctx, sp, { salesDays: true });
  const filters = parseDetailFilters(sp);
  const cmp = sp.cmp === "n1" ? "n1" : sp.cmp === "aucune" ? "aucune" : "prec";
  // C19-086 : même règle que Mon argent et Budget (mois entiers : mêmes dates ; sinon mêmes jours de la semaine).
  const whole =
    cmp === "n1"
      ? comparisonPeriod(scope.period, yearCompareMode(scope.period))
      : cmp === "prec"
        ? previousPeriod(scope.period)
        : null;
  // Dernières ventes pas encore reçues (C19-181) : la période de comparaison perd les mêmes jours, sinon fausse baisse.
  const late = whole ? await lateSalesSeen(s.ctx, scope.establishmentIds, scope.period, todayParis()) : [];
  const until = late
    .map((l) => l.until)
    .sort()
    .at(-1);
  const short = !!until && until >= scope.period.from && late.length === scope.establishmentIds.length;
  const compare = whole && short ? comparedUntil(whole, scope.period, until) : whole;
  // C19-296 : ventes connues en cours de route seulement sur la période comparée, l'évolution ne mesure que l'ouverture.
  const starts = await salesStarts(s.ctx, scope.establishmentIds, compare);
  const sort: SortKey = typeof sp.tri === "string" && connu(SORTS, sp.tri) ? sp.tri : "ca";
  const d = await getSalesDetail(s.ctx, scope.establishmentIds, scope.period, { compare, filters }).catch(
    (e: unknown) => {
      if (e instanceof SalesVolumeError) return e;
      throw e;
    },
  );
  return { d, scope, cmp, compare, until, short, late, starts, sort } as const;
}
type Lecture = Awaited<ReturnType<typeof lireAnalyse>>;
export type DetailVentes = Exclude<Lecture["d"], SalesVolumeError>;
export type Vue = Omit<Lecture, "d">;

/** L'établissement et la période, repris par chaque lien de l'écran. */
export const baseDe = (scope: Vue["scope"]) => ({
  e: scope.selection,
  from: scope.period.from,
  to: scope.period.to,
});

/** Paramètres d'un lien qui garde filtres, comparaison et tri. */
export const lienDe = (d: DetailVentes, { scope, cmp, sort }: Vue, extra: Record<string, string | null> = {}) =>
  detailQuery(baseDe(scope), d.filters, { cmp, tri: sort, ...extra });
