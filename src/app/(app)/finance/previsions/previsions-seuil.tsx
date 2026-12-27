import { lateSalesNotice } from "@/lib/home/late-sales";
import { Alert, Card, CardTitle, Input } from "@/components/ui/primitives";
import { FigureCard, formatFigure } from "@/components/finance/figure";
import { monthLabel, fmtDay } from "./previsions-commun";
import type { PrevisionsPageData } from "./previsions-donnees";

/** Le montant à atteindre pour ne pas perdre d'argent. */
export function BreakEvenCard({
  be,
  keep,
  month,
  noBreakEven,
  prof,
  scope,
}: {
  be: PrevisionsPageData["be"];
  keep: PrevisionsPageData["keep"];
  month: PrevisionsPageData["month"];
  noBreakEven: PrevisionsPageData["noBreakEven"];
  prof: PrevisionsPageData["prof"];
  scope: PrevisionsPageData["scope"];
}) {
  return (
    <Card className="mt-6 max-sm:[&>header]:flex-col" data-break-even>
      <CardTitle
        hint="Calculé sur le résultat opérationnel estimé du mois choisi (ventes importées, achats, charges saisies et masse salariale estimée)."
        action={
          <form
            method="get"
            action="/finance/previsions"
            className="flex flex-wrap items-end gap-2"
            aria-label="Choisir le mois de référence"
          >
            {Object.entries({ e: keep.e, d: keep.d, h: keep.h }).map(([k, v]) => (
              <input key={k} type="hidden" name={k} value={v} />
            ))}
            <Input
              aria-label="Mois de référence"
              name="m"
              type="month"
              defaultValue={month}
              className="h-9 text-meta"
            />
            <button
              type="submit"
              className="h-10 rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-3 text-sm"
            >
              Changer
            </button>
          </form>
        }
      >
        Seuil de rentabilité — {monthLabel(month)}
        {!prof.inProgress ? "" : prof.period.to.endsWith("-01") ? ", le 1er" : `, du 1er au ${fmtDay(prof.period.to)}`}
      </CardTitle>
      {prof.salesLate.length > 0 && (
        <div className="mb-3" data-late-sales>
          <Alert tone="warning" title="Ventes pas toutes reçues : le seuil est peut-être déjà atteint">
            {lateSalesNotice(
              prof.salesLate,
              new Map(
                scope.establishments.filter((e) => scope.establishmentIds.includes(e.id)).map((e) => [e.id, e.name]),
              ),
            )}{" "}
            Les charges de ces jours comptent déjà. La simulation part des mêmes ventes.
          </Alert>
        </div>
      )}
      {prof.purchasesGap && (
        <div className="mb-3" data-purchases-gap>
          <Alert tone="warning" title="Achats sans doute incomplets : le seuil paraît trop bas">
            Achats de marchandises à {prof.purchasesGap.currentPct.replace(".", ",")} % du CA, contre{" "}
            {prof.purchasesGap.usualPct.replace(".", ",")} % l&apos;an dernier sur la même période. Des factures
            d&apos;achat ne sont sans doute pas encore arrivées.
          </Alert>
        </div>
      )}
      {!noBreakEven && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <FigureCard figure={be.breakEvenRevenue} emphasis />
          <FigureCard figure={be.contributionMarginRate} />
          <FigureCard figure={be.fixedCharges} lowerIsBetter />
          <FigureCard figure={be.safetyMargin} />
        </div>
      )}
      <p className="mt-3 text-sm" data-break-even-date>
        {be.reached === null ? (
          <span className="text-muted">
            {noBreakEven
              ? "Aucune vente ni charge connue sur ce mois : le seuil s'affichera dès leur arrivée."
              : "Point mort : Donnée manquante (CA ou charges insuffisants pour le calculer)."}
          </span>
        ) : be.reached ? (
          <>
            Point mort atteint le <strong>{fmtDay(be.breakEvenDate!)}</strong> (jour {be.breakEvenDay}) au rythme moyen{" "}
            {prof.inProgress ? "des jours écoulés" : "du mois"} : au-delà, chaque euro de marge sur coûts variables
            devient du résultat.
          </>
        ) : (
          <span className={prof.salesLate.length ? "text-muted" : "text-danger"}>
            Seuil non atteint {prof.inProgress ? "à hier" : "sur ce mois"} : le CA HT (
            {formatFigure(prof.result.revenueHt)}) reste sous le seuil.
          </span>
        )}
      </p>
    </Card>
  );
}
