import { PhoneTable } from "@/components/ui/phone-table";
import Link from "next/link";
import { Money, PROFIT_GRANULARITIES, formatEUR } from "@/lib/finance";
import { totalLine } from "@/lib/services/finance/money-export";
import { Alert, Card, Input, tableClass } from "@/components/ui/primitives";
import { PhoneFold } from "@/components/ui/phone-fold";
import { frDate, Amount, Delta, moneyCells, lossesBetween } from "./mon-argent-commun";
import type { MyMoneyPageData } from "./mon-argent-donnees";

/** Le détail jour par jour, au téléphone et sur grand écran. */
export function MoneyTableCard({
  avg,
  b,
  cur,
  data,
  granularity,
  idle,
  incomplete,
  q,
  scope,
  unit,
  withLosses,
}: {
  avg: MyMoneyPageData["avg"];
  b: MyMoneyPageData["b"];
  cur: MyMoneyPageData["cur"];
  data: NonNullable<MyMoneyPageData["data"]>;
  granularity: MyMoneyPageData["granularity"];
  idle: MyMoneyPageData["idle"];
  incomplete: MyMoneyPageData["incomplete"];
  q: MyMoneyPageData["q"];
  scope: MyMoneyPageData["scope"];
  unit: MyMoneyPageData["unit"];
  withLosses: MyMoneyPageData["withLosses"];
}) {
  return (
    <Card className="mt-6" data-section="money-table">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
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
          <form method="get" action="/finance/mon-argent" className="flex items-end gap-2" aria-label="Choisir le jour">
            {Object.entries({
              e: scope.selection,
              from: scope.period.from,
              to: scope.period.to,
              maille: "hour",
            }).map(([k, v]) => (
              <input key={k} type="hidden" name={k} value={v} />
            ))}
            <div>
              <label htmlFor="m-jour" className="sr-only">
                Jour
              </label>
              <Input
                id="m-jour"
                type="date"
                name="jour"
                min={scope.period.from}
                max={scope.period.to}
                defaultValue={b?.hourly?.date ?? scope.period.to}
                className="h-9 text-meta"
              />
            </div>
            <button
              type="submit"
              className="h-10 rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2"
            >
              Voir
            </button>
          </form>
        )}
      </div>
      {b && (
        <p className="mb-3 flex flex-wrap gap-2" data-section="money-export">
          {(
            [
              ["xlsx", "Excel"],
              ["pdf", "PDF"],
            ] as const
          ).map(([format, label]) => (
            <a
              key={format}
              href={q({ format }).replace("/finance/mon-argent?", "/finance/mon-argent/export?")}
              className="inline-flex h-11 items-center rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 lg:h-9"
            >
              Télécharger en {label}
            </a>
          ))}
        </p>
      )}
      {data.breakdownError && <Alert tone="warning" title={data.breakdownError} />}
      {b && (
        // Téléphone (audit Finance F-20) : une ligne par jour, CA et bénéfice ; le détail en touchant.
        <PhoneFold label="Voir le détail ligne par ligne">
          <div className="sm:hidden">
            <p className="flex justify-between gap-3 border-b border-border pb-1.5 text-xs font-medium text-muted">
              <span>{unit}</span>
              <span className="ml-auto">CA HT</span>
              <span className="w-30 text-right">Bénéfice avant impôt</span>
            </p>
            <ul className="divide-y divide-border sm:hidden" data-section="money-list">
              {(b.hourly
                ? [
                    ...b.hourly.current.rows.map((r) => ({
                      key: `h${r.hour}`,
                      label: r.label as React.ReactNode,
                      line: r.line,
                      prev: b.hourly!.previous?.rows.find((x) => x.hour === r.hour)?.line,
                      losses: undefined as string | null | undefined,
                    })),
                    // Comme sur grand écran : sans elle, la somme des heures ne fait pas la journée (C19-293).
                    ...(b.hourly.current.untimedRow
                      ? [
                          {
                            key: "sans-heure",
                            label: "Sans heure" as React.ReactNode,
                            line: b.hourly.current.untimedRow,
                            prev: b.hourly.previous?.untimedRow ?? undefined,
                            losses: undefined,
                          },
                        ]
                      : []),
                    {
                      key: "jour",
                      label: "Journée" as React.ReactNode,
                      line: b.rows[0]!.line,
                      prev: b.rows[0]!.compare?.line,
                      losses: undefined,
                    },
                  ]
                : [
                    ...b.rows.map((r) => ({
                      key: r.key,
                      label: r.label as React.ReactNode,
                      line: r.line,
                      prev: r.compare?.line,
                      losses: withLosses ? lossesBetween(data!, r.period.from, r.period.to) : undefined,
                    })),
                    {
                      key: "total",
                      label: "Total" as React.ReactNode,
                      line: totalLine(b.total.line, cur),
                      prev: b.total.compare?.line,
                      losses: withLosses ? lossesBetween(data, b.period.from, b.period.to) : undefined,
                    },
                  ]
              ).map((r) => (
                <li key={r.key} data-bucket-phone={r.key}>
                  <details className="group py-2.5">
                    <summary
                      className={`flex cursor-pointer list-none flex-wrap items-start justify-between gap-2 text-sm ${r.key === "total" || r.key === "jour" ? "font-semibold" : ""}`}
                    >
                      <span className="min-w-16 flex-1">{r.label}</span>
                      <span className="num shrink-0 text-right">
                        <Amount f={r.line.revenueHt} />
                        <Delta cur={r.line.revenueHt} prev={r.prev?.revenueHt} />
                      </span>
                      <span className="num ml-auto w-30 shrink-0 text-right">
                        <Amount f={r.line.profitBeforeTax} revenue={r.line.revenueHt} strong />
                      </span>
                    </summary>
                    <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 rounded-lg bg-surface-2 p-2.5 text-xs">
                      <dt className="text-muted">Masse salariale</dt>
                      <dd className="num text-right">
                        <Amount f={r.line.payroll} average={!!avg?.payroll && r.line.payroll.value === avg.payroll} />
                      </dd>
                      <dt className="text-muted">Coût d&apos;achat</dt>
                      <dd className="num text-right">
                        <Amount f={r.line.costOfGoods} average={!!avg?.cogs && r.line.costOfGoods.value === avg.cogs} />
                      </dd>
                      {r.losses !== undefined && (
                        <>
                          <dt className="text-muted">Pertes</dt>
                          <dd className="num text-right">{r.losses === null ? "—" : formatEUR(Money.of(r.losses))}</dd>
                        </>
                      )}
                    </dl>
                  </details>
                </li>
              ))}
            </ul>
          </div>
        </PhoneFold>
      )}
      {b && (
        <div className="hidden overflow-x-auto sm:block">
          <PhoneTable compact className={tableClass}>
            <thead>
              <tr>
                <th>{unit}</th>
                <th className="text-right">CA HT</th>
                <th className="text-right">Masse salariale</th>
                <th className="text-right">Coût d&apos;achat</th>
                {withLosses && <th className="text-right">Pertes</th>}
                <th className="text-right">Bénéfice avant impôt</th>
              </tr>
            </thead>
            <tbody>
              {b.hourly ? (
                <>
                  {b.hourly.current.rows.map((r) => (
                    <tr key={r.hour} data-hour={r.hour}>
                      {moneyCells({
                        incomplete,
                        label: r.label,
                        line: r.line,
                        prev: b.hourly!.previous?.rows.find((x) => x.hour === r.hour)?.line,
                        losses: undefined,
                      })}
                    </tr>
                  ))}
                  {b.hourly.current.untimedRow && (
                    <tr>
                      {moneyCells({
                        incomplete,
                        label: "Sans heure",
                        line: b.hourly.current.untimedRow,
                        prev: b.hourly.previous?.untimedRow ?? undefined,
                        losses: undefined,
                      })}
                    </tr>
                  )}
                  <tr className="font-semibold">
                    {moneyCells({
                      incomplete,
                      label: "Journée",
                      line: b.rows[0]!.line,
                      prev: b.rows[0]!.compare?.line,
                      losses: undefined,
                    })}
                  </tr>
                </>
              ) : (
                <>
                  {b.rows.map((r) => (
                    <tr key={r.key} data-bucket={r.key}>
                      {moneyCells({
                        incomplete,
                        label:
                          granularity === "day" ? (
                            <Link
                              className="hover:text-accent hover:underline"
                              href={q({ maille: "hour", jour: r.key })}
                            >
                              {r.label}
                            </Link>
                          ) : (
                            r.label
                          ),
                        line: r.line,
                        prev: r.compare?.line,
                        losses: withLosses ? lossesBetween(data!, r.period.from, r.period.to) : undefined,
                        sub: r.compare
                          ? `vs ${frDate(r.compare.period.from)}/${r.compare.period.from.slice(2, 4)}`
                          : undefined,
                        avg,
                      })}
                    </tr>
                  ))}
                  <tr className="font-semibold" data-bucket="total">
                    {moneyCells({
                      incomplete,
                      label: "Total",
                      line: totalLine(b.total.line, cur),
                      prev: b.total.compare?.line,
                      losses: withLosses ? lossesBetween(data, b.period.from, b.period.to) : undefined,
                    })}
                  </tr>
                </>
              )}
            </tbody>
          </PhoneTable>
        </div>
      )}
      {idle && (
        <p className="mt-3 text-xs text-muted" data-idle-charges>
          {idle}
        </p>
      )}
      <p className="mt-3 text-xs">
        <Link
          className="font-medium text-accent hover:underline"
          href={`/finance/benefice?${new URLSearchParams({ e: scope.selection, from: scope.period.from, to: scope.period.to, maille: granularity })}`}
        >
          Impôt, plats et détail des charges dans Bénéfice
        </Link>
      </p>
    </Card>
  );
}
