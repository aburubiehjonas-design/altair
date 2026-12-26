import { PhoneFold } from "@/components/ui/phone-fold";
import { pourquoiManque } from "@/lib/help/manques";
import { deMois } from "@/lib/home/dates";
import { PhoneTable } from "@/components/ui/phone-table";
import Link from "next/link";
import { Alert, buttonClass, Card, CardTitle, Input, Label, tableClass } from "@/components/ui/primitives";
import { FigureInline, formatFigure } from "@/components/finance/figure";
import { monthLabel, str, LEVERS, deltaText } from "./previsions-commun";
import type { PrevisionsPageData } from "./previsions-donnees";

/** Le simulateur « et si ». */
export function SimulatorCard({
  keep,
  leverError,
  month,
  noSimulation,
  prof,
  raw,
  sim,
  sp,
}: {
  keep: PrevisionsPageData["keep"];
  leverError: PrevisionsPageData["leverError"];
  month: PrevisionsPageData["month"];
  noSimulation: PrevisionsPageData["noSimulation"];
  prof: PrevisionsPageData["prof"];
  raw: PrevisionsPageData["raw"];
  sim: PrevisionsPageData["sim"];
  sp: PrevisionsPageData["sp"];
}) {
  return (
    <Card className="mt-6" data-simulator>
      <CardTitle
        hint={`Part du mois ${deMois(monthLabel(month))}${prof.inProgress ? " à ce jour" : ""} et applique vos hypothèses. Rien n'est enregistré.`}
      >
        Simulateur « et si »
      </CardTitle>
      {leverError && (
        <div className="mb-3">
          <Alert tone="warning" title={leverError}>
            Simulation affichée sans levier.
          </Alert>
        </div>
      )}
      {noSimulation ? (
        <p className="text-sm text-muted" data-no-simulation>
          Le simulateur part des ventes et des charges d&apos;un mois terminé. Il s&apos;ouvrira dès que ce mois en aura
          : choisissez un autre mois au-dessus ou importez vos ventes.
        </p>
      ) : (
        <>
          <form
            method="get"
            action="/finance/previsions"
            className="mb-4 grid grid-cols-2 gap-x-3 sm:grid-cols-3 lg:grid-cols-6"
            aria-label="Hypothèses de simulation"
          >
            {Object.entries(keep).map(([k, v]) => (
              <input key={k} type="hidden" name={k} value={v} />
            ))}
            {LEVERS.map((l) => (
              <div key={l.key} className="row-span-3 mb-3 grid grid-rows-subgrid gap-0 [&>label]:self-end">
                <Label htmlFor={`sim-${l.param}`}>{l.label}</Label>
                <Input
                  id={`sim-${l.param}`}
                  name={l.param}
                  inputMode="decimal"
                  defaultValue={str(sp[l.param])}
                  placeholder={l.placeholder}
                />
                <p className="mt-1 text-xs text-muted">{l.hint}</p>
              </div>
            ))}
            <div className="row-span-2 flex flex-wrap items-end gap-2">
              <button type="submit" className={buttonClass()}>
                Simuler
              </button>
              <Link
                href={`/finance/previsions?${new URLSearchParams(keep).toString()}`}
                className="inline-flex h-10 items-center text-sm text-accent hover:underline"
              >
                Effacer
              </Link>
            </div>
          </form>
          {/* Sans hypothèse, « simulé » répète l'estimé : replié au téléphone jusqu'à la première saisie. */}
          <PhoneFold label="Voir les chiffres de la simulation" open={Object.values(raw).some(Boolean)}>
            <div className="overflow-x-auto">
              <PhoneTable className={tableClass}>
                <thead>
                  <tr>
                    <th>Indicateur</th>
                    <th className="text-right">{monthLabel(month)} (estimé)</th>
                    <th className="text-right">Simulé</th>
                    <th className="text-right">Écart</th>
                  </tr>
                </thead>
                <tbody>
                  {sim.lines.map((l) => {
                    const d = deltaText(l);
                    return (
                      <tr key={l.key} data-sim-line={l.key}>
                        <td>{l.label}</td>
                        <td className="text-right">
                          <FigureInline figure={l.base} />
                        </td>
                        <td className="text-right font-medium">
                          {l.simulated.value === null ? (
                            <span data-manque={pourquoiManque(l.simulated)} className="text-xs text-muted">
                              Donnée manquante
                            </span>
                          ) : (
                            <span
                              className="num"
                              title={[l.simulated.formula, ...l.simulated.warnings].join(" · ")}
                              data-figure={l.simulated.key}
                            >
                              {formatFigure(l.simulated)}
                            </span>
                          )}
                        </td>
                        <td className={`num text-right font-medium ${d.tone}`}>{d.text}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </PhoneTable>
            </div>
          </PhoneFold>
          <p className="mt-2 text-xs text-muted">
            Hypothèses : une hausse de prix ne change pas le coût matière ; une hausse de couverts l&apos;augmente en
            proportion ; un coût nourriture visé remplace ce calcul. Simulation de gestion, pas un résultat comptable.
          </p>
        </>
      )}
    </Card>
  );
}
