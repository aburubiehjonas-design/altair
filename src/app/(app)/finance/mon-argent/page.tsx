import Link from "next/link";
import { Suspense } from "react";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { EstablishmentComparison } from "./comparison";
import { Alert, Card, CardTitle, PageHeader } from "@/components/ui/primitives";
import { ScopeFilter } from "@/components/shell/period-filter";
import { myMoneyPageData } from "./mon-argent-donnees";
import { MoneyYears } from "./mon-argent-annees";
import { MoneyTableCard } from "./mon-argent-tableau";
import { MoneyLinksSection } from "./mon-argent-liens";

export const metadata: Metadata = { title: "Mon argent" };

export default async function MyMoneyPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("finance.view");
  const {
    afterTax,
    arrivals,
    avg,
    b,
    brief,
    canAccounting,
    cur,
    data,
    empty,
    error,
    gap,
    granularity,
    hourDate,
    idle,
    incomplete,
    links,
    pennylaneOn,
    q,
    scope,
    unit,
    withLosses,
    y1,
    y2,
  } = await myMoneyPageData(s, searchParams);

  return (
    <>
      <PageHeader
        eyebrow="Finance"
        title="Mon argent"
        description={
          pennylaneOn && canAccounting
            ? "Estimation de gestion, au jour le jour. Les chiffres officiels de votre comptable sont dans « Chiffres du comptable » : l'écart se réduit quand le mois est clôturé."
            : "Estimation de gestion. Pennylane reste la comptabilité officielle."
        }
        actions={
          <ScopeFilter
            closedDays
            action="/finance/mon-argent"
            establishments={scope.establishments}
            selected={scope.selection}
            from={scope.period.from}
            to={scope.period.to}
            hidden={{ maille: granularity, ...(hourDate ? { jour: hourDate } : {}) }}
          />
        }
      />
      {scope.error && (
        <div className="mb-4">
          <Alert tone="warning" title={scope.error} />
        </div>
      )}
      {error && <Alert tone="warning" title={error} />}
      {/* FIN-02 : sans fichier de caisse, le CA saisi par le comptable dans Pennylane reste visible (balance 706/707). */}
      {cur && !cur.cards.find((c) => c.key === "revenue")?.amount.value && pennylaneOn && (
        <div className="mb-4" data-section="revenue-from-accounting">
          <Alert tone="info" title="Aucune vente de caisse sur la période">
            Importez votre fichier de caisse pour le détail par jour et par heure.
            {canAccounting && (
              <>
                {" "}
                En attendant, le chiffre d&apos;affaires saisi par votre comptable dans Pennylane est dans{" "}
                <Link
                  href={`/finance/comptable?${new URLSearchParams({ e: scope.selection, from: scope.period.from, to: scope.period.to })}`}
                  className="font-semibold text-accent hover:underline"
                >
                  Chiffres du comptable
                </Link>
                .
              </>
            )}
          </Alert>
        </div>
      )}

      {cur && (
        <MoneyYears
          afterTax={afterTax}
          arrivals={arrivals}
          b={b}
          brief={brief}
          cur={cur}
          empty={empty}
          gap={gap}
          incomplete={incomplete}
          scope={scope}
          y1={y1}
          y2={y2}
        />
      )}

      {data && !empty && scope.establishmentIds.length > 1 && (
        <Suspense
          fallback={
            <Card className="mt-6">
              <CardTitle>Par restaurant</CardTitle>
              <p className="text-sm text-muted">Calcul en cours…</p>
            </Card>
          }
        >
          <EstablishmentComparison
            ctx={s.ctx}
            establishments={scope.establishments.filter((e) => scope.establishmentIds.includes(e.id))}
            period={scope.period}
            previousLabel={y1?.label ?? "un an avant"}
          />
        </Suspense>
      )}

      {data && !empty && (
        <MoneyTableCard
          avg={avg}
          b={b}
          cur={cur}
          data={data}
          granularity={granularity}
          idle={idle}
          incomplete={incomplete}
          q={q}
          scope={scope}
          unit={unit}
          withLosses={withLosses}
        />
      )}

      {links && (!empty || !!links.losses?.length || !!links.dishes?.length) && (
        <MoneyLinksSection cur={cur} links={links} y1={y1} />
      )}
    </>
  );
}
