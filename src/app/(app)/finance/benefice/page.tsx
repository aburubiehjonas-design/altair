import { FirstFigures } from "@/components/finance/first-figures";
import Link from "next/link";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { Money, PROFIT_COMPARE_MODES, PROFIT_GRANULARITIES, formatEUR } from "@/lib/finance";
import { Alert, Card, CardTitle, Input, Label, PageHeader } from "@/components/ui/primitives";
import { ScopeFilter } from "@/components/shell/period-filter";
import { LateSalesAlert, LateStartsAlert } from "@/components/finance/late-sales";
import { UninvoicedAlert } from "@/components/finance/uninvoiced-alert";
import { Ensuite } from "@/components/ui/ensuite";
import { profitPageData } from "./benefice-donnees";
import { ProfitTableCard } from "./benefice-tableau";
import { ProfitDishesCard, ProfitContextCard } from "./benefice-plats";
import { ProfitTaxCard } from "./benefice-impot";
import { ProfitCards } from "./benefice-cartes";
import { ProfitHoursCard } from "./benefice-heures";
import { ProfitSources } from "./benefice-sources";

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
              <ProfitCards line={t.line} {...{ incomplete, n1, n1Label, n2, n2Label }} />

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
                  <ProfitHoursCard hourly={data.hourly} day={data.rows[0]!} incomplete={incomplete} />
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

                <ProfitSources scope={scope} warnings={t.line.profitBeforeTax.warnings} />
              </Ensuite>
            </>
          )}
        </>
      )}
    </>
  );
}
