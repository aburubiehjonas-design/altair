import { Card, CardTitle } from "@/components/ui/primitives";
import { formatFigure } from "@/components/finance/figure";
import { Money, formatEURRond } from "@/lib/finance";
import { pluriel } from "@/lib/format/pluriel";
import type { DetailVentes } from "./analyse-donnees";
import { Coverage, V } from "./analyse-tableaux";

/** Carte jours × heures : plus la case est foncée, plus le créneau rapporte. */
export function Affluence({ d }: { d: DetailVentes }) {
  const max = d.heatmap.max ? Money.of(d.heatmap.max) : null;
  const heat = (v: string | null) =>
    v && max && !max.isZero()
      ? Math.max(0, Math.min(1, Number(Money.of(v).div(max.amount).mul(100).round().toFixed()) / 100))
      : 0;
  return (
    <Card className="mt-6" data-section="heatmap">
      <CardTitle hint="CA HT moyen par jour de vente, par jour de la semaine et par heure de vente. Plus la case est foncée, plus le créneau rapporte.">
        Affluence : jours × heures
      </CardTitle>
      {d.heatmap.cells.length === 0 ? (
        <p className="text-sm text-muted">Donnée manquante : {d.heatmap.coverage.warnings[0]}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-separate border-spacing-1 text-xs">
            <thead>
              <tr>
                <th className="px-1 pb-1.5 text-left font-semibold text-muted">Jour</th>
                {d.heatmap.hours.map((h) => (
                  <th key={h} className="px-1 pb-1.5 text-center font-medium text-muted">
                    {h} h
                  </th>
                ))}
                <th className="px-1 pb-1.5 text-right font-semibold text-muted">Moyenne / jour</th>
              </tr>
            </thead>
            <tbody>
              {d.heatmap.byWeekday.map((w) => (
                <tr key={w.weekday}>
                  <td className="whitespace-nowrap pr-3 font-medium text-fg">{w.label}</td>
                  {d.heatmap.hours.map((h) => {
                    const c = d.heatmap.cells.find((x) => x.weekday === w.weekday && x.hour === h)!;
                    const a = heat(c.averageHt.value);
                    return (
                      <td
                        key={h}
                        className="num h-9 min-w-14 rounded-lg bg-surface-2/60 px-1 text-center font-medium"
                        style={{
                          background: a
                            ? `color-mix(in oklab, var(--accent) ${Math.round(a * 47) + 8}%, transparent)`
                            : undefined,
                        }}
                        title={`${c.averageHt.label} : ${c.averageHt.value === null ? "Donnée manquante" : formatFigure(c.averageHt)} · total ${c.ht.value === null ? "—" : formatFigure(c.ht)} · ${pluriel(c.tickets.value ?? 0, "ticket")} · ${c.averageHt.formula}`}
                        data-cell={`${w.weekday}-${h}`}
                      >
                        {c.averageHt.value === null ? "" : formatEURRond(Money.of(c.averageHt.value))}
                      </td>
                    );
                  })}
                  <td className="whitespace-nowrap pl-3 text-right text-xs">
                    <V f={w.averageHt} /> <span className="text-muted">({w.days.value} j)</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Coverage f={d.heatmap.coverage} />
        </div>
      )}
    </Card>
  );
}
