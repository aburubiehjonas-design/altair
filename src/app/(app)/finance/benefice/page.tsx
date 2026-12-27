import { FirstFigures } from "@/components/finance/first-figures";
import { PhoneTable } from "@/components/ui/phone-table";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { Money, PROFIT_COMPARE_MODES, PROFIT_DISCLAIMER, PROFIT_GRANULARITIES, formatEUR } from "@/lib/finance";
import { Alert, Card, CardTitle, Input, Label, PageHeader, tableClass } from "@/components/ui/primitives";
import { FigureCard } from "@/components/finance/figure";
import { ScopeFilter } from "@/components/shell/period-filter";
import { LateSalesAlert, LateStartsAlert } from "@/components/finance/late-sales";
import { findUninvoicedWarning } from "@/lib/services/purchasing/uninvoiced-deliveries";
import { UninvoicedAlert } from "@/components/finance/uninvoiced-alert";
import { Ensuite } from "@/components/ui/ensuite";
import { frDate, TABLET_TIGHT, HEAD, lineCells } from "./benefice-commun";
import { profitPageData } from "./benefice-donnees";
import { ProfitTableCard } from "./benefice-tableau";
import { ProfitDishesCard, ProfitContextCard } from "./benefice-plats";
import { ProfitTaxCard } from "./benefice-impot";

export const metadata: Metadata = { title: "Bénéfice avant et après impôt" };

export default async function ProfitPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("finance.view");
  const {
    arrivals,
    starts,
    beforeStarts,
    cmpLabel,
    compare,
    context,
    data,
    dishes,
    empty,
    error,
    explained,
    gap,
    granularity,
    hourDate,
    idle,
    incomplete,
    n1,
    n1Label,
    n2,
    n2Label,
    q,
    scope,
    t,
  } = await profitPageData(s, searchParams);

  return (
    <>
      <PageHeader
        eyebrow="Finance"
        title="Bénéfice avant et après impôt"
        description="Estimation de gestion. La comptabilité officielle reste Pennylane."
        actions={
          <ScopeFilter
            closedDays
            action="/finance/benefice"
            establishments={scope.establishments}
            selected={scope.selection}
            from={scope.period.from}
            to={scope.period.to}
            hidden={{ maille: granularity, ...(hourDate ? { jour: hourDate } : {}) }}
            compare={{ name: "cmp", value: compare, options: PROFIT_COMPARE_MODES }}
          />
        }
      />
      {scope.error && (
        <div className="mb-4">
          <Alert tone="warning" title={scope.error} />
        </div>
      )}

      <nav className="mb-4 flex flex-wrap items-center gap-4" aria-label="Maille">
        <div className="flex flex-wrap gap-1" role="tablist" aria-label="Maille">
          {PROFIT_GRANULARITIES.map((g) => (
            <Link
              key={g.code}
              href={q({ maille: g.code })}
              role="tab"
              aria-selected={g.code === granularity}
              className={`inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm touch-manipulation lg:h-8 ${g.code === granularity ? "border-accent/40 bg-accent-soft font-semibold text-accent" : "border-border bg-surface font-medium text-muted hover:bg-surface-2 hover:text-fg"}`}
            >
              {g.label}
            </Link>
          ))}
        </div>
        {granularity === "hour" && (
          <form method="get" action="/finance/benefice" className="flex items-end gap-2" aria-label="Choisir le jour">
            {Object.entries({
              e: scope.selection,
              from: scope.period.from,
              to: scope.period.to,
              maille: "hour",
              cmp: compare,
            }).map(([k, v]) => (
              <input key={k} type="hidden" name={k} value={v} />
            ))}
            <div>
              <Label htmlFor="b-jour">Jour détaillé</Label>
              <Input
                id="b-jour"
                type="date"
                name="jour"
                min={scope.period.from}
                max={scope.period.to}
                defaultValue={data?.hourly?.date ?? scope.period.to}
                className="h-9 text-meta"
              />
            </div>
            <button
              type="submit"
              className="h-10 rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-3 text-sm"
            >
              Voir
            </button>
          </form>
        )}
      </nav>

      {error && <Alert tone="warning" title={error} />}

      {data && t && (
        <>
          <LateSalesAlert
            {...arrivals}
            fromBooks={data.revenueFromBooks}
            names={
              new Map(
                scope.establishments.filter((e) => scope.establishmentIds.includes(e.id)).map((e) => [e.id, e.name]),
              )
            }
          />
          <LateStartsAlert
            starts={starts}
            label={n1Label}
            names={
              new Map(
                scope.establishments.filter((e) => scope.establishmentIds.includes(e.id)).map((e) => [e.id, e.name]),
              )
            }
          />
          <LateStartsAlert
            starts={beforeStarts}
            label="la période précédente"
            names={
              new Map(
                scope.establishments.filter((e) => scope.establishmentIds.includes(e.id)).map((e) => [e.id, e.name]),
              )
            }
          />
          <UninvoicedAlert warnings={t.line.profitBeforeTax.warnings} />
          {empty ? (
            <FirstFigures />
          ) : (
            <>
              <div
                className="grid items-start grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-2 lg:grid-cols-4"
                data-section="profit-cards"
              >
                <h2 className="sr-only">Chiffres clés</h2>

                <FigureCard
                  compact
                  figure={t.line.revenueHt}
                  previous={n1?.revenueHt}
                  previousLabel={n1Label}
                  previous2={n2?.revenueHt}
                  previous2Label={n2Label}
                />
                <FigureCard
                  compact
                  figure={t.line.profitBeforeTax}
                  incomplete={incomplete}
                  previous={n1?.profitBeforeTax}
                  previousLabel={n1Label}
                  previous2={n2?.profitBeforeTax}
                  previous2Label={n2Label}
                />
                <FigureCard
                  compact
                  figure={t.line.tax}
                  incomplete={incomplete}
                  previous={n1?.tax}
                  previousLabel={n1Label}
                  previous2={n2?.tax}
                  previous2Label={n2Label}
                  lowerIsBetter
                />
                <FigureCard
                  compact
                  figure={t.line.profitAfterTax}
                  incomplete={incomplete}
                  previous={n1?.profitAfterTax}
                  previousLabel={n1Label}
                  previous2={n2?.profitAfterTax}
                  previous2Label={n2Label}
                  emphasis
                />
              </div>

              {gap && (
                <div className="mt-6" data-purchases-gap>
                  <Alert tone="warning" title="Achats sans doute incomplets : le bénéfice est trop beau">
                    Marchandises à {gap.currentPct.replace(".", ",")} % du CA, contre {gap.usualPct.replace(".", ",")} %
                    sur la période comparée. Des factures d&apos;achat ne sont pas encore arrivées. Avec la part
                    habituelle, il manquerait environ {formatEUR(Money.of(gap.missingHt))} HT (estimation).
                  </Alert>
                </div>
              )}
              {explained.length > 0 && (
                <Card className="mt-6" data-section="profit-explained">
                  <CardTitle>En bref</CardTitle>
                  <ul className="space-y-1.5 text-sm">
                    {explained.slice(0, 4).map((x) => (
                      <li key={x.text} data-tone={x.tone} className="flex gap-2">
                        <span
                          aria-hidden
                          className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${x.tone === "good" ? "bg-success" : x.tone === "bad" ? "bg-danger" : x.tone === "warning" ? "bg-warning" : "bg-muted"}`}
                        />
                        <span>{x.text}</span>
                      </li>
                    ))}
                  </ul>
                </Card>
              )}

              <Ensuite>
                {data.hourly ? (
                  <Card className="mt-6" data-section="profit-hourly">
                    <CardTitle hint="Les ventes suivent l'heure des tickets et les salaires suivent la présence de l'équipe. Le coût des produits suit les ventes de l'heure. Les autres charges sont réparties sur les heures ouvertes.">
                      Heure par heure, {frDate(data.hourly.date)}
                      {data.hourly.compareDate && (
                        <span className="font-normal text-muted"> · comparé au {frDate(data.hourly.compareDate)}</span>
                      )}
                    </CardTitle>
                    {[...new Set(data.hourly.current.warnings)].map((w) => (
                      <p key={w} className="mb-1 text-xs text-warning">
                        {w}
                      </p>
                    ))}
                    {data.hourly.current.available && (
                      <div className="overflow-x-auto">
                        <PhoneTable className={`${tableClass} ${TABLET_TIGHT}`}>
                          {HEAD("Heure", !!data.hourly.previous)}
                          <tbody>
                            {data.hourly.current.rows.map((r) => {
                              const prev = data!.hourly!.previous?.rows.find((x) => x.hour === r.hour)?.line;
                              return (
                                <tr key={r.hour} data-hour={r.hour}>
                                  <td className="whitespace-nowrap">{r.label}</td>
                                  {lineCells({ incomplete, line: r.line, prev: prev })}
                                </tr>
                              );
                            })}
                            {data.hourly.current.untimedRow && (
                              <tr data-hour="untimed">
                                <td className="whitespace-nowrap">Ventes sans heure</td>
                                {lineCells({
                                  line: data.hourly.current.untimedRow,
                                  prev: data.hourly.previous?.untimedRow ?? undefined,
                                })}
                              </tr>
                            )}
                            <tr className="font-semibold">
                              <td>Journée complète</td>
                              {lineCells({
                                incomplete,
                                line: data.rows[0]!.line,
                                prev: data.rows[0]!.compare?.line,
                              })}
                            </tr>
                          </tbody>
                        </PhoneTable>
                      </div>
                    )}
                  </Card>
                ) : (
                  <ProfitTableCard
                    cmpLabel={cmpLabel}
                    context={context}
                    data={data}
                    granularity={granularity}
                    idle={idle}
                    incomplete={incomplete}
                    q={q}
                    t={t}
                  />
                )}

                {dishes && <ProfitDishesCard data={data} dishes={dishes} />}

                {context && <ProfitContextCard context={context} data={data} />}

                <ProfitTaxCard data={data} />

                <section className="mt-6" aria-label="D'où viennent les chiffres">
                  <Alert tone="info" title="D'où viennent les chiffres">
                    <ul className="list-disc space-y-1 pl-4 text-xs">
                      <li>
                        Chiffre d&apos;affaires : ventes de la caisse importées (
                        <LienIci className="text-accent hover:underline" href="/ventes">
                          Ventes
                        </LienIci>
                        ). La caisse Cashpad n&apos;a pas d&apos;accès automatique vérifié pour l&apos;instant : dès
                        qu&apos;elle sera reliée, les ventes et leur heure arriveront seules, sans rien changer ici.
                      </li>
                      <li>
                        Coût des marchandises : entre deux inventaires validés, consommation réelle ; les autres jours,
                        factures d&apos;achat (reprises de Pennylane une fois relié,{" "}
                        <LienIci className="text-accent hover:underline" href="/administration/connexions">
                          Connexions
                        </LienIci>
                        ).
                      </li>
                      <li>
                        Masse salariale : planning publié, pointages et contrats de l&apos;équipe × coefficient de
                        charges patronales (
                        <LienIci className="text-accent hover:underline" href="/finance/masse-salariale">
                          Masse salariale
                        </LienIci>
                        ).
                      </li>
                      <li>
                        Autres charges : loyer, énergie, assurances… proratisées au jour (
                        <Link
                          className="text-accent hover:underline"
                          href={`/finance/resultat?${new URLSearchParams({ e: scope.selection, from: scope.period.from, to: scope.period.to })}`}
                        >
                          détail dans Résultat estimé
                        </Link>
                        ).
                      </li>
                      <li>{PROFIT_DISCLAIMER}</li>
                    </ul>
                    {[...new Set(t.line.profitBeforeTax.warnings)]
                      .filter((w) => w !== PROFIT_DISCLAIMER && w !== findUninvoicedWarning([w]))
                      .slice(0, 6)
                      .map((w) => (
                        <p key={w} className="mt-1 text-xs text-warning">
                          {w}
                        </p>
                      ))}
                  </Alert>
                </section>
              </Ensuite>
            </>
          )}
        </>
      )}
    </>
  );
}
