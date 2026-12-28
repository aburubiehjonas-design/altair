import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { Alert, Input, PageHeader, Select } from "@/components/ui/primitives";
import { SubmitOnChange } from "@/components/ui/submit-on-change";
import { HORIZONS } from "./previsions-commun";
import { previsionsPageData } from "./previsions-donnees";
import { ForecastCard } from "./previsions-ventes";
import { ForecastEventsCard } from "./previsions-evenements";
import { BreakEvenCard } from "./previsions-seuil";
import { SimulatorCard } from "./previsions-simulateur";

export const metadata: Metadata = { title: "Prévisions" };

export default async function PrevisionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("finance.view");
  const {
    be,
    blockedBy,
    canEvents,
    effectText,
    estName,
    forecast,
    horizon,
    keep,
    leverError,
    month,
    noBreakEven,
    noForecast,
    noSimulation,
    prof,
    raw,
    scope,
    sim,
    sp,
    start,
  } = await previsionsPageData(s, searchParams);

  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Finance"
        title="Prévisions"
        description="Vos ventes attendues jour par jour, le montant à atteindre pour ne pas perdre d'argent, et un simulateur « et si ». Ce sont des prévisions, jamais un résultat réel ni comptable."
        actions={
          <form
            method="get"
            action="/finance/previsions"
            className="flex flex-wrap items-end gap-2"
            aria-label="Choisir l'établissement et la période de prévision"
          >
            <div>
              <label htmlFor="p-e" className="mb-1 block text-xs text-muted">
                Établissement
              </label>
              <Select id="p-e" name="e" defaultValue={scope.selection} className="h-9 min-w-48 text-meta">
                {scope.establishments.length > 1 && <option value="all">Tous les établissements</option>}
                {scope.establishments.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label htmlFor="p-d" className="mb-1 block text-xs text-muted">
                À partir du
              </label>
              <Input id="p-d" name="d" type="date" defaultValue={start} className="h-9 text-meta" />
            </div>
            <div>
              <label htmlFor="p-h" className="mb-1 block text-xs text-muted">
                Horizon
              </label>
              <Select id="p-h" name="h" defaultValue={String(horizon)} className="h-9 text-meta">
                {HORIZONS.map((h) => (
                  <option key={h} value={h}>
                    {h} jours
                  </option>
                ))}
              </Select>
            </div>
            <input type="hidden" name="m" value={month} />
            <SubmitOnChange />
            <button
              data-soc-fallback
              type="submit"
              className="h-10 rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-3 text-sm"
            >
              Afficher
            </button>
          </form>
        }
      />
      {scope.error && (
        <div className="mb-4">
          <Alert tone="warning" title={scope.error} />
        </div>
      )}

      <ForecastCard forecast={forecast} noForecast={noForecast} blockedBy={blockedBy} />

      <ForecastEventsCard
        canEvents={canEvents}
        effectText={effectText}
        estName={estName}
        forecast={forecast}
        s={s}
        scope={scope}
        start={start}
      />

      <BreakEvenCard be={be} keep={keep} month={month} noBreakEven={noBreakEven} prof={prof} scope={scope} />

      <SimulatorCard
        keep={keep}
        leverError={leverError}
        month={month}
        noSimulation={noSimulation}
        prof={prof}
        raw={raw}
        sim={sim}
        sp={sp}
      />
    </>
  );
}
