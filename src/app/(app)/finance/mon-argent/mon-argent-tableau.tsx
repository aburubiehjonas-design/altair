import Link from "next/link";
import { PhoneFold } from "@/components/ui/phone-fold";
import { Alert, Card, Input } from "@/components/ui/primitives";
import { PROFIT_GRANULARITIES } from "@/lib/finance";
import type { MyMoneyPageData } from "./mon-argent-donnees";
import { MoneyPhoneList, MoneyWideTable } from "./mon-argent-detail";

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
  const rows = { avg, cur, data, unit, withLosses };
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
          <MoneyPhoneList {...rows} b={b} />
        </PhoneFold>
      )}
      {b && <MoneyWideTable {...rows} b={b} granularity={granularity} incomplete={incomplete} q={q} />}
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
