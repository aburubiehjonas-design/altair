import { FigureInline } from "@/components/finance/figure";
import { Card, CardTitle, tableClass } from "@/components/ui/primitives";
import type { Figure } from "@/lib/finance";
import type { reputationComparison, reputationMonthly } from "@/lib/services/marketing/reputation";
import { RatingChart } from "./rating-chart";

const frDay = (iso: string) => iso.split("-").reverse().join("/");

/** Cellule : la Figure, ou « Donnée manquante » avec son motif. */
function Cell({ f, suffix = "", estimate }: { f: Figure; suffix?: string; estimate?: boolean }) {
  if (f.value === null)
    return (
      <span className="text-xs text-muted" data-figure={f.key} title={f.warnings.join(" · ")}>
        Donnée manquante<span className="block text-xs">{f.warnings[0]}</span>
      </span>
    );
  return (
    <>
      {/* « estim. » seulement pour une estimation : une note calculée sur les avis enregistrés n'en est pas une. */}
      <FigureInline figure={f} estimate={estimate ?? ["estimated", "forecast", "provisional"].includes(f.status)} />
      {suffix}
    </>
  );
}

/** Analyse des notes (v0.569 : dans « Avis », à gauche de la répartition) : note moyenne mois par mois sur 12 mois. */
export function MonthlyRatingCard({ monthly }: { monthly: Awaited<ReturnType<typeof reputationMonthly>> }) {
  return (
    <Card className="min-w-0" data-rating-analysis>
      <CardTitle hint="12 derniers mois. Un mois sans avis est marqué « — » (Donnée manquante), jamais 0.">
        Analyse des notes
      </CardTitle>
      {monthly.every((p) => p.figure.value === null) ? (
        <p className="text-sm text-muted">Donnée manquante : aucun avis sur les 12 derniers mois.</p>
      ) : (
        <RatingChart points={monthly} />
      )}
    </Card>
  );
}

/** Comparatif entre établissements (12 derniers mois), affiché seulement avec plusieurs établissements. */
export function ComparisonCard({ cmp }: { cmp: Awaited<ReturnType<typeof reputationComparison>> }) {
  const rows = cmp.total ? [...cmp.rows, cmp.total] : cmp.rows;
  return (
    <Card className="mt-6" data-comparison>
      <CardTitle
        hint={`Du ${frDay(cmp.period.from)} au ${frDay(cmp.period.to)}. Délai : compté depuis l'enregistrement de la réponse dans ALTAIR.`}
      >
        Comparatif entre établissements
      </CardTitle>
      <div className="hidden lg:block">
        <table className={tableClass}>
          <thead>
            <tr>
              <th scope="col">Établissement</th>
              <th scope="col">Note moyenne</th>
              <th scope="col">Avis</th>
              <th scope="col">Taux de réponse</th>
              <th scope="col">Délai moyen de réponse</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={r.establishmentId ?? "total"}
                data-establishment={r.establishmentId ?? "ensemble"}
                className={r.establishmentId ? "" : "font-semibold"}
              >
                <th scope="row" className="text-left font-medium">
                  {r.name}
                </th>
                <td>
                  <Cell f={r.average} suffix=" / 5" />
                </td>
                <td>
                  <Cell f={r.count} estimate={false} />
                </td>
                <td>
                  <Cell f={r.responseRate} />
                </td>
                <td>
                  <Cell f={r.responseDelay} suffix=" j" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="space-y-3 lg:hidden">
        {rows.map((r) => (
          <li
            key={r.establishmentId ?? "total"}
            className="rounded-xl border border-border bg-surface-2/60 p-4"
            data-establishment={r.establishmentId ?? "ensemble"}
          >
            <p className="mb-2 text-sm font-semibold">{r.name}</p>
            <dl className="grid grid-cols-2 gap-2 text-sm">
              <div>
                <dt className="text-xs text-muted">Note moyenne</dt>
                <dd>
                  <Cell f={r.average} suffix=" / 5" />
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Avis</dt>
                <dd>
                  <Cell f={r.count} estimate={false} />
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Taux de réponse</dt>
                <dd>
                  <Cell f={r.responseRate} />
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Délai moyen</dt>
                <dd>
                  <Cell f={r.responseDelay} suffix=" j" />
                </dd>
              </div>
            </dl>
          </li>
        ))}
      </ul>
    </Card>
  );
}
