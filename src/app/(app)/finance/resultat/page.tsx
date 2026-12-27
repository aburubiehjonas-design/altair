import { PurchasesGapAlert } from "@/components/finance/purchases-gap-alert";
import { FirstFigures } from "@/components/finance/first-figures";
import { LateSalesAlert } from "@/components/finance/late-sales";
import { UninvoicedAlert } from "@/components/finance/uninvoiced-alert";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { EXPENSE_CATEGORIES, costOnSide } from "@/lib/finance";
import { Alert, PageHeader } from "@/components/ui/primitives";
import { FigureCard } from "@/components/finance/figure";
import { ScopeFilter } from "@/components/shell/period-filter";
import { resultData } from "./resultat-donnees";
import { CogsMethodSection, CategoriesCard, DoubleCountCard } from "./resultat-couts";
import { PayrollSection, PayrollOverlapCard } from "./resultat-personnel";
import { SalesSection } from "./resultat-ventes";

export const metadata: Metadata = { title: "Résultat opérationnel estimé" };

export default async function ResultPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("finance.view");
  const {
    arrivals,
    canDecide,
    canPayrollSettings,
    canStock,
    canTeam,
    central,
    cogsRows,
    empName,
    empty,
    estName,
    expenseLabel,
    flagged,
    methodTone,
    otherRows,
    payrollInjected,
    pctOf,
    purchasesGap,
    r,
    sales,
    scope,
    split,
    volumeNotice,
  } = await resultData(s, searchParams);

  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Finance"
        title="Résultat opérationnel estimé"
        description="Ce que le restaurant gagne sur la période : les ventes hors taxes, moins le coût des produits et les charges, comptées au jour près. Avec deux inventaires validés, le coût des produits tient compte du stock. C'est une estimation : le résultat comptable vient de Pennylane."
        actions={
          <ScopeFilter
            closedDays
            action="/finance/resultat"
            establishments={scope.establishments}
            selected={scope.selection}
            from={scope.period.from}
            to={scope.period.to}
          />
        }
      />
      {scope.error && (
        <div className="mb-4">
          <Alert tone="warning" title={scope.error} />
        </div>
      )}
      <LateSalesAlert
        {...arrivals}
        fromBooks={r.revenueFromBooks === "all"}
        names={
          new Map(scope.establishments.filter((e) => scope.establishmentIds.includes(e.id)).map((e) => [e.id, e.name]))
        }
      />
      <UninvoicedAlert warnings={r.operatingResult.warnings} />
      <PurchasesGapAlert gap={purchasesGap} />
      {volumeNotice && (
        <div className="mb-4" data-sales-volume>
          <Alert tone="info" title="Indicateurs de ventes détaillés non affichés">
            {volumeNotice}
          </Alert>
        </div>
      )}
      {empty ? (
        <FirstFigures />
      ) : (
        <>
          <div className="grid items-start grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-3">
            <h2 className="sr-only">Chiffres clés</h2>

            <FigureCard compact figure={r.revenueHt} />
            <FigureCard compact figure={r.chargesHt} />
            <FigureCard compact figure={r.operatingResult} emphasis />
          </div>
          <div className="mt-4 grid items-start grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-3">
            <FigureCard compact figure={r.costOfGoods} />
            <FigureCard compact figure={r.grossMargin} />
            <FigureCard compact figure={r.grossMarginRate} />
          </div>

          <CogsMethodSection canStock={canStock} estName={estName} methodTone={methodTone} r={r} scope={scope} />

          <PayrollSection
            canPayrollSettings={canPayrollSettings}
            empName={empName}
            estName={estName}
            payrollInjected={payrollInjected}
            r={r}
            scope={scope}
          />

          {r.payrollOverlaps.length > 0 && (
            <PayrollOverlapCard
              canDecide={canDecide}
              estName={estName}
              expenseLabel={expenseLabel}
              r={r}
              scope={scope}
            />
          )}

          {r.missingCategories.length > 0 && (
            <div className="mt-4">
              <Alert tone="warning" title="Résultat incomplet">
                Aucune charge saisie pour :{" "}
                {r.missingCategories.map((c) => EXPENSE_CATEGORIES.find((x) => x.code === c)?.label).join(", ")}.
                {r.operatingResult.value === null ? "" : " Le résultat affiché est donc surestimé."}
              </Alert>
            </div>
          )}
          <CategoriesCard
            cogsRows={cogsRows}
            otherRows={otherRows}
            payrollInjected={payrollInjected}
            pctOf={pctOf}
            r={r}
          />

          {flagged.length > 0 && (
            <DoubleCountCard
              canDecide={canDecide}
              central={central}
              estName={estName}
              expenseLabel={expenseLabel}
              flagged={flagged}
              scope={scope}
            />
          )}

          <div className="mt-6 grid items-start grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <FigureCard compact figure={costOnSide(r, split, "food")} />
            <FigureCard compact figure={costOnSide(r, split, "beverage")} />
            <FigureCard compact figure={r.laborCostRatio} />
            <FigureCard compact figure={r.primeCostRatio} />
          </div>

          {sales && <SalesSection canTeam={canTeam} sales={sales} scope={scope} />}
        </>
      )}
    </>
  );
}
