import { PhoneFold } from "@/components/ui/phone-fold";
import { MotsDuTableau } from "@/components/help/mots-du-tableau";
import { PhoneTable } from "@/components/ui/phone-table";
import { LienIci } from "@/components/ui/lien-ici";
import { FORECAST_DISCLAIMER } from "@/lib/finance";
import { Alert, Card, CardTitle, tableClass } from "@/components/ui/primitives";
import { FigureCard, FigureInline, StatusBadge } from "@/components/finance/figure";
import { pluriel } from "@/lib/format/pluriel";
import { fmtDay, eur } from "./previsions-commun";
import type { PrevisionsPageData } from "./previsions-donnees";

/** Le chiffre d'affaires prévu, jour par jour. */
export function ForecastCard({
  forecast,
  noForecast,
  blockedBy,
}: {
  blockedBy: PrevisionsPageData["blockedBy"];
  forecast: PrevisionsPageData["forecast"];
  noForecast: PrevisionsPageData["noForecast"];
}) {
  return (
    <Card data-forecast>
      <CardTitle hint="ALTAIR regarde le même jour de semaine l'an dernier, autour de la même date. Il tient compte des couverts déjà réservés, des jours fériés, des vacances scolaires et de vos événements. La fourchette montre l'écart habituel autour de cette moyenne.">
        Chiffre d&apos;affaires prévu, du {fmtDay(forecast.period.from)} au {fmtDay(forecast.period.to)}
      </CardTitle>
      {forecast.leftOutNote && <p className="mb-3 text-sm text-muted">{forecast.leftOutNote}</p>}
      {!noForecast && (
        <div className="mb-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {forecast.total.value === null && forecast.knownTotal !== null ? (
            // Audit 100/100 C-09 : la période n'est pas entièrement prévisible ; on montre ce qui l'est,
            // en le disant, et on nomme les jours sans base, au lieu d'un « Donnée manquante » qui cache 12 jours sur 14.
            <article
              className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs"
              data-forecast-partial
            >
              <h3 className="text-xs font-medium text-muted">CA prévu sur la période (HT)</h3>
              <p className="num mt-2 text-h2 font-bold leading-none tracking-[-0.035em]">
                {pluriel(forecast.knownDays, "jour")} sur {forecast.days.length} : {eur(forecast.knownTotal)}
              </p>
              <p className="mt-2 text-xs text-warning">
                Sans base pour prévoir :{" "}
                {forecast.days
                  .filter((d) => d.revenue.value === null)
                  .map((d) => `${d.weekday} ${fmtDay(d.date)}`)
                  .join(", ")}{" "}
                (historique de l&apos;an dernier insuffisant). Le total de la période reste incomplet.
              </p>
            </article>
          ) : (
            <FigureCard figure={forecast.total} emphasis />
          )}
          <article
            className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs"
            data-forecast-range
          >
            <h3 className="text-xs font-medium text-muted">Fourchette sur la période</h3>
            <p className="num mt-2 text-xl font-bold tracking-[-0.02em]">
              {forecast.totalLow === null ? (
                <span className="text-muted">Donnée manquante</span>
              ) : (
                `${eur(forecast.totalLow)} – ${eur(forecast.totalHigh)}`
              )}
            </p>
            <p className="mt-2 text-xs text-muted">Somme des bornes de chaque jour : hypothèse prudente.</p>
          </article>
          <article className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs">
            <h3 className="text-xs font-medium text-muted">Couverts déjà réservés</h3>
            <p className="num mt-2 text-h2 font-bold leading-none tracking-[-0.035em]" data-forecast-reserved>
              {forecast.reservedCovers.toLocaleString("fr-FR")}
            </p>
            <p className="mt-2 text-xs text-muted">
              Réservations en attente ou confirmées ; annulations et non-venues exclues.
            </p>
          </article>
        </div>
      )}
      {forecast.knownDays === 0 && blockedBy.length > 0 && (
        <div className="mb-3">
          <Alert tone="info" title={`Pas de total : il manque l'année passée de ${blockedBy.join(", ")}.`}>
            Choisissez un autre restaurant en haut de la page pour voir sa prévision.
          </Alert>
        </div>
      )}
      {forecast.knownDays === 0 && !blockedBy.length && (
        <div className="mb-3">
          <Alert tone="info" title="Pas encore d'historique pour prévoir.">
            La prévision s&apos;appuie sur les ventes de l&apos;an dernier. Importez-les dans{" "}
            <LienIci className="text-accent hover:underline" href="/ventes">
              Ventes
            </LienIci>{" "}
            (au moins quelques semaines autour des mêmes dates).
          </Alert>
        </div>
      )}
      {!noForecast && (
        <>
          <ul className="mb-3 divide-y divide-border text-sm sm:hidden" data-forecast-phone>
            {forecast.days.map((d) => (
              <li key={d.date} className="flex items-baseline justify-between gap-3 py-2">
                <span className="min-w-0">
                  <span className="capitalize">{d.weekday}</span> {fmtDay(d.date).slice(0, 5)}
                  {d.labels.length > 0 && <span className="block text-xs text-muted">{d.labels.join(" · ")}</span>}
                </span>
                <span className="shrink-0 text-right font-medium">
                  {d.closed ? <span className="text-muted">Fermé</span> : <FigureInline figure={d.revenue} />}
                </span>
              </li>
            ))}
          </ul>
          <PhoneFold label="Fourchette, réservations et base de chaque jour">
            <div className="overflow-x-auto">
              <PhoneTable roomy className={tableClass}>
                <thead>
                  <tr>
                    <th>Jour</th>
                    <th className="text-right">CA HT prévu</th>
                    <th className="text-right">Sans calendrier</th>
                    <th className="text-right">Fourchette</th>
                    <th className="text-right">Réservé</th>
                    <th>Calendrier</th>
                    <th>Base</th>
                    <th>Statut</th>
                  </tr>
                </thead>
                <tbody>
                  {forecast.days.map((d) => {
                    const sample = d.byEstablishment
                      .filter((x) => !x.closed)
                      .reduce((m, x) => Math.min(m, x.sampleSize), Number.POSITIVE_INFINITY);
                    return (
                      <tr key={d.date} data-forecast-day={d.date}>
                        <td className="whitespace-nowrap">
                          <span className="capitalize">{d.weekday}</span> {fmtDay(d.date)}
                        </td>
                        <td className="whitespace-nowrap text-right">
                          <FigureInline figure={d.revenue} />
                        </td>
                        <td className="num text-right text-muted" data-forecast-base>
                          {d.adjusted ? eur(d.base.value) : "="}
                        </td>
                        <td className="num whitespace-nowrap text-right text-muted">
                          {d.low === null ? "—" : `${eur(d.low)} – ${eur(d.high)}`}
                        </td>
                        <td className="num whitespace-nowrap text-right">
                          {d.reservedCovers ? `${d.reservedCovers} couv.` : "—"}
                        </td>
                        <td
                          className="max-w-64 text-xs"
                          data-forecast-labels
                          title={d.revenue.warnings.slice(0, -1).join(" · ")}
                        >
                          {d.labels.length ? d.labels.join(" · ") : <span className="text-muted">—</span>}
                        </td>
                        <td className="text-xs text-muted">
                          {d.closed
                            ? d.byEstablishment.every((x) => x.closedByHabit)
                              ? "Fermé d'habitude ce jour-là"
                              : "Fermé"
                            : d.revenue.value === null
                              ? "Aucune vente de référence"
                              : `${pluriel(Number.isFinite(sample) ? sample : 0, "jour")} N-1${d.drivenByReservations ? " · suit les réservations" : ""}`}
                        </td>
                        <td>
                          <StatusBadge status={d.revenue.status} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </PhoneTable>
            </div>
          </PhoneFold>
          <MotsDuTableau
            mots={{
              "Sans calendrier":
                "La prévision avant de tenir compte des jours fériés, des vacances et de vos événements. « = » : rien ne change ce jour-là.",
              Fourchette: "Le résultat le plus bas et le plus haut auxquels vous attendre.",
              Réservé: "Les couverts déjà réservés pour ce jour.",
              Base: "Le nombre de jours de l'an dernier qui ont servi au calcul. Plus il y en a, plus la prévision est solide.",
            }}
          />
        </>
      )}
      <p className="mt-2 text-xs text-muted">
        {FORECAST_DISCLAIMER} Les non-venues ne sont pas déduites ; la météo n&apos;est pas encore prise en compte.
        {!noForecast && " Survolez la colonne « Calendrier » pour le détail de la correction."}
      </p>
    </Card>
  );
}
