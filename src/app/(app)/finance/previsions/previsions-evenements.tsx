import type { requirePage } from "@/lib/auth/session";
import { SCHOOL_CALENDAR_CHECKED_ON, SCHOOL_CALENDAR_SOURCE } from "@/lib/forecast/calendar";
import { ActionForm } from "@/components/ui/action-form";
import { addForecastEventAction, deleteForecastEventAction } from "./actions";
import { Card, CardTitle, Input, Label, Select } from "@/components/ui/primitives";
import { fmtDay } from "./previsions-commun";
import type { PrevisionsPageData } from "./previsions-donnees";

/** Le calendrier et les événements de la période. */
export function ForecastEventsCard({
  canEvents,
  effectText,
  estName,
  forecast,
  s,
  scope,
  start,
}: {
  canEvents: PrevisionsPageData["canEvents"];
  effectText: PrevisionsPageData["effectText"];
  estName: PrevisionsPageData["estName"];
  forecast: PrevisionsPageData["forecast"];
  s: Awaited<ReturnType<typeof requirePage>>;
  scope: PrevisionsPageData["scope"];
  start: PrevisionsPageData["start"];
}) {
  return (
    <Card className="mt-6" data-forecast-calendar>
      <CardTitle
        hint={`Jours fériés calculés ; vacances scolaires : ${SCHOOL_CALENDAR_SOURCE} (vérifié le ${fmtDay(SCHOOL_CALENDAR_CHECKED_ON)}). L'effet de chaque type de jour est mesuré sur vos ventes de l'année écoulée.`}
      >
        Calendrier et événements
      </CardTitle>
      <ul className="mb-4 space-y-1 text-sm" data-forecast-effects>
        {forecast.effects.map((e) => (
          <li key={e.establishmentId}>
            <strong>{estName(e.establishmentId)}</strong> · zone scolaire{" "}
            {e.zone ?? (
              <span className="text-warning">inconnue (code postal à renseigner dans Réglages › Mes restaurants)</span>
            )}
            {" · "}jours fériés : {effectText(e.ferie.factor, e.ferie.samples, "2")}
            {" · "}vacances : {effectText(e.vacances.factor, e.vacances.samples, "5")}
          </li>
        ))}
      </ul>
      <h3 className="mb-2 text-sm font-medium">Événements de la période</h3>
      {!forecast.events.length ? (
        <p className="mb-3 text-sm text-muted">
          Aucun événement saisi sur ces dates (salon, concert, match, travaux, fermeture de rue…).
        </p>
      ) : (
        <ul className="mb-3 divide-y divide-border" data-forecast-events>
          {forecast.events.map((ev) => (
            <li key={ev.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span>
                <strong>{ev.label}</strong> · {fmtDay(ev.fromDay)}
                {ev.toDay !== ev.fromDay ? ` → ${fmtDay(ev.toDay)}` : ""} · {estName(ev.establishmentId)} ·{" "}
                {ev.impactPct === null ? (
                  <span className="text-muted">effet non chiffré</span>
                ) : (
                  `${ev.impactPct.startsWith("-") ? "" : "+"}${Number(ev.impactPct).toLocaleString("fr-FR").replace(/^-/, "−")} %`
                )}
                {ev.note ? <span className="text-muted"> · {ev.note}</span> : null}
              </span>
              {canEvents && (
                <ActionForm
                  action={deleteForecastEventAction}
                  hidden={{ id: ev.id }}
                  submit="Retirer"
                  pending="…"
                  className="space-y-0"
                  buttonClass="h-8 rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-danger hover:bg-surface-2 px-2.5 text-xs"
                  confirm="Retirer cet événement ? Les prévisions sont recalculées sans lui. Pour le remettre, il faudra le saisir à nouveau."
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {canEvents && (
        <details className="rounded-xl border border-border bg-surface-2/60 px-4 py-3">
          <summary className="cursor-pointer text-sm font-medium">Ajouter un événement</summary>
          <ActionForm
            action={addForecastEventAction}
            submit="Ajouter aux prévisions"
            reset
            className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
          >
            <div>
              <Label htmlFor="ev-label">Événement</Label>
              <Input id="ev-label" name="label" required placeholder="ex. Salon de l'agriculture" />
            </div>
            <div>
              <Label htmlFor="ev-est">Établissement</Label>
              <Select
                id="ev-est"
                name="establishmentId"
                defaultValue={scope.establishmentIds.length === 1 ? scope.establishmentIds[0] : ""}
              >
                {s.ctx.establishmentIds === null && <option value="">Tous les établissements</option>}
                {scope.establishments.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="ev-impact">Effet attendu sur le CA (%)</Label>
              <Input
                id="ev-impact"
                name="impactPct"
                inputMode="decimal"
                placeholder="ex. 30 ou -50 ; vide = non chiffré"
              />
            </div>
            <div>
              <Label htmlFor="ev-from">Du</Label>
              <Input id="ev-from" name="fromDay" type="date" required defaultValue={start} />
            </div>
            <div>
              <Label htmlFor="ev-to">Au (inclus)</Label>
              <Input id="ev-to" name="toDay" type="date" />
            </div>
            <div>
              <Label htmlFor="ev-note">Note</Label>
              <Input id="ev-note" name="note" placeholder="facultatif" />
            </div>
          </ActionForm>
        </details>
      )}
    </Card>
  );
}
