import { FirstFigures } from "@/components/finance/first-figures";
import { LateSalesAlert } from "@/components/finance/late-sales";
import { UninvoicedAlert } from "@/components/finance/uninvoiced-alert";
import { Fragment } from "react";
import { Money, formatEUR } from "@/lib/finance";
import { Alert } from "@/components/ui/primitives";
import { FigureCard } from "@/components/finance/figure";
import type { MyMoneyPageData } from "./mon-argent-donnees";

/** Les chiffres de la période, comparés aux années d'avant. */
export function MoneyYears({
  afterTax,
  arrivals,
  b,
  brief,
  cur,
  empty,
  gap,
  incomplete,
  scope,
  y1,
  y2,
}: {
  afterTax: MyMoneyPageData["afterTax"];
  arrivals: MyMoneyPageData["arrivals"];
  b: MyMoneyPageData["b"];
  brief: MyMoneyPageData["brief"];
  cur: NonNullable<MyMoneyPageData["cur"]>;
  empty: MyMoneyPageData["empty"];
  gap: MyMoneyPageData["gap"];
  incomplete: MyMoneyPageData["incomplete"];
  scope: MyMoneyPageData["scope"];
  y1: MyMoneyPageData["y1"];
  y2: MyMoneyPageData["y2"];
}) {
  return (
    <>
      <LateSalesAlert
        {...arrivals}
        fromBooks={cur.revenueFromBooks}
        names={
          new Map(scope.establishments.filter((e) => scope.establishmentIds.includes(e.id)).map((e) => [e.id, e.name]))
        }
      />
      <UninvoicedAlert warnings={b?.total.line.profitBeforeTax.warnings ?? []} />
      {gap && y1 && (
        <div className="mb-4" data-purchases-gap>
          <Alert tone="warning" title="Achats sans doute incomplets : le bénéfice est trop beau">
            Achats à {gap.currentPct.replace(".", ",")} % du CA, contre {gap.usualPct.replace(".", ",")} % en {y1.label}{" "}
            sur la même période. Des factures d&apos;achat ne sont pas encore arrivées. Avec la part habituelle, il
            manquerait environ {formatEUR(Money.of(gap.missingHt))} HT d&apos;achats (estimation).
          </Alert>
        </div>
      )}
      {!empty && brief.length > 0 && (
        <div
          className="mb-4 rounded-[var(--radius-card)] border border-border bg-surface p-4 text-sm leading-relaxed"
          data-section="money-brief"
        >
          <p className="mb-1 text-meta font-semibold text-muted">En bref</p>
          {brief.map((t) => (
            <p key={t}>{t}</p>
          ))}
        </div>
      )}
      {/* UX-30 (lot 4) : bénéfice et chiffre d'affaires en grand, les autres chiffres en cartes compactes dessous. Calculs inchangés. */}
      {empty && <FirstFigures />}
      {!empty && (
        <div data-section="money-cards">
          {(
            [
              ["main", cur.cards.filter((c) => c.key === "profit" || c.key === "revenue")],
              ["rest", cur.cards.filter((c) => c.key !== "profit" && c.key !== "revenue")],
            ] as const
          ).map(([part, cards]) => (
            <div
              key={part}
              className={
                part === "main"
                  ? `mb-3 grid items-start gap-3 sm:mb-4 sm:gap-4 ${afterTax ? "sm:grid-cols-3" : "sm:grid-cols-2"}`
                  : "grid grid-cols-2 items-start gap-3 sm:gap-4 lg:grid-cols-4"
              }
              data-money-part={part}
            >
              {part === "main" && <h2 className="sr-only">Chiffres clés</h2>}

              {cards.map((c) => {
                const p1 = y1?.cards.find((x) => x.key === c.key),
                  p2 = y2?.cards.find((x) => x.key === c.key);
                return (
                  <Fragment key={c.key}>
                    <FigureCard
                      figure={c.amount}
                      share={c.share}
                      shareBase={c.shareBase}
                      emphasis={part === "main"}
                      lowerIsBetter={c.lowerIsBetter}
                      compact={part !== "main"}
                      incomplete={incomplete && c.key !== "revenue" && c.key !== "payroll"}
                      previous={p1?.amount}
                      previousLabel={y1?.label}
                      previous2={p2?.amount}
                      previous2Label={y2?.label}
                    />
                    {c.key === "profit" && afterTax && (
                      <FigureCard
                        figure={afterTax.cur}
                        share={afterTax.share}
                        emphasis
                        compact
                        incomplete={incomplete}
                        previous={afterTax.prev ?? undefined}
                        previousLabel={y1?.label}
                      />
                    )}
                  </Fragment>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
