/** Page Avis : chiffres clés, notes par mois et répartition. */
import { reputationMonthly } from "@/lib/services/marketing/reputation-comparaison";
import { Card, CardTitle } from "@/components/ui/primitives";
import { MonthlyRatingCard } from "./analysis-cards";
import { FigureCard } from "@/components/finance/figure";
import { reviewFigures, trend90 } from "@/lib/reputation/figures";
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
  const trend = trend90(stats);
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
            trend && (
              <span
                className={
                  trend.tone === "hausse" ? "text-success" : trend.tone === "baisse" ? "text-danger" : "text-muted"
                }
              >
                {trend.text}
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
