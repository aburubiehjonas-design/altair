/** Page Avis : chiffres clés, notes par mois et répartition. */
import { reputationMonthly } from "@/lib/services/marketing/reputation";
import { Card, CardTitle } from "@/components/ui/primitives";
import { MonthlyRatingCard } from "./analysis-cards";
import { FigureCard } from "@/components/finance/figure";
import { reviewFigures } from "@/lib/reputation/figures";
import { nombre } from "@/lib/format/nombre";
import { type Lecture } from "./avis-commun";

export function ChiffresAvis({
  stats,
  figs,
  monthly,
}: {
  stats: Lecture["stats"];
  figs: ReturnType<typeof reviewFigures>;
  monthly: Awaited<ReturnType<typeof reputationMonthly>>;
}) {
  const trend =
    stats.average90 && stats.averagePrevious90
      ? Number(stats.average90.replace(".", "")) - Number(stats.averagePrevious90.replace(".", ""))
      : null;
  const max = Math.max(1, ...stats.distribution.map((d) => d.count));
  return (
    <>
      <h2 className="sr-only">Chiffres clés</h2>
      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4" data-review-figures>
        <FigureCard figure={figs.average} compact />
        <FigureCard
          figure={figs.average90}
          compact
          note={
            trend !== null && (
              <span className={trend >= 0 ? "text-success" : "text-danger"}>
                {`${trend >= 0 ? "+" : "−"}${(Math.abs(trend) / 10).toFixed(1).replace(".", ",")} par rapport aux 90 jours d'avant`}
              </span>
            )
          }
        />
        <FigureCard figure={figs.responseRate} compact />
        <FigureCard figure={figs.lateNegative} compact />
      </div>

      <div className="mb-6 grid items-start gap-6 xl:grid-cols-[1fr_380px]">
        <MonthlyRatingCard monthly={monthly} />
        <Card data-distribution>
          <CardTitle>Répartition</CardTitle>
          <ul className="space-y-1.5">
            {[...stats.distribution].reverse().map((d) => (
              <li key={d.stars} className="flex items-center gap-2 text-xs">
                <span className="w-8">{d.stars} ★</span>
                <span className="h-2 flex-1 overflow-hidden rounded-full bg-surface-3">
                  <span
                    className="block h-full rounded-full bg-warning"
                    style={{ width: `${(d.count / max) * 100}%` }}
                  />
                </span>
                <span className="num min-w-8 text-right">{nombre(d.count)}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}
