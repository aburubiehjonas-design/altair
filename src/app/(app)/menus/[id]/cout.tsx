/** Fiche technique : coût de revient, marge et prix conseillé. */
import { DEFAULT_TARGET_MARGIN_PCT, FOOD_COST_ALERT_PCT } from "@/lib/services/purchasing/recipes-lecture";
import { D, Money, formatEUR, formatVatRate, suggestedPrice } from "@/lib/finance";
import { Alert, Badge, Card, CardTitle } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import { pct, type Cout, type Recette } from "./commun";

/** Coût, marge et alertes (prix manquants, marge sous l'objectif). */
export function CoutDeRevient({ r, cost }: { r: Recette; cost: Cout }) {
  const margin = r.targetMarginPct ?? DEFAULT_TARGET_MARGIN_PCT;
  const suggestion = cost.costPerPortion ? suggestedPrice(cost.costPerPortion, margin, r.vatRate) : null;
  const grossMargin = cost.foodCostPct ? new D(100).minus(cost.foodCostPct) : null;
  return (
    <Card>
      <CardTitle hint="Au dernier prix d'achat connu">Coût de revient</CardTitle>
      <Chiffres r={r} cost={cost} margin={margin} suggestion={suggestion} grossMargin={grossMargin} />
      {cost.missingPrices > 0 && (
        <div className="mt-4">
          <Alert
            tone="warning"
            title={`${cost.missingPrices} ingrédient${cost.missingPrices > 1 ? "s" : ""} sans prix d'achat`}
          >
            Saisissez une facture ou un prix catalogue sur la fiche produit (ou complétez la préparation) pour obtenir
            le coût complet.
          </Alert>
        </div>
      )}
      {cost.unconvertible > 0 && (
        <div className="mt-4">
          <Alert tone="warning" title={`${pluriel(cost.unconvertible, "ingrédient")} à redoser`}>
            Le coût ne se calcule plus : la quantité ne se convertit pas dans l&apos;unité d&apos;achat. La liste des
            ingrédients dit lequel et quoi corriger.
          </Alert>
        </div>
      )}
      {grossMargin && grossMargin.lt(margin) && (
        <div className="mt-4">
          <Alert tone="warning" title="Marge sous l'objectif">
            Marge brute {pct(grossMargin)} pour un objectif de {pct(new D(margin))}
            {suggestion ? ` : prix conseillé ${formatEUR(suggestion.ttcRounded)} TTC` : ""}.
          </Alert>
        </div>
      )}
      <p className="mt-3 text-xs text-muted">Estimation de gestion, non validée par la comptabilité.</p>
    </Card>
  );
}

/** Les quatre chiffres utiles, puis le détail replié. */
function Chiffres({
  r,
  cost,
  margin,
  suggestion,
  grossMargin,
}: {
  r: Recette;
  cost: Cout;
  margin: string;
  suggestion: ReturnType<typeof suggestedPrice> | null;
  grossMargin: InstanceType<typeof D> | null;
}) {
  return (
    <>
      <dl className="grid grid-cols-[1fr_auto] gap-y-2 text-sm" data-recipe-cost-main>
        <dt className="font-medium">Coût par portion</dt>
        <dd className="num text-right font-medium">
          {cost.costPerPortion ? formatEUR(cost.costPerPortion) : "Donnée manquante"}
        </dd>
        <dt className="text-muted">Prix de vente TTC</dt>
        <dd className="num text-right">
          {r.sellingPriceTtc ? formatEUR(Money.of(r.sellingPriceTtc)) : "Non renseigné"}
        </dd>
        <dt className="font-medium">Coût nourriture</dt>
        <dd className="num text-right">
          {cost.foodCostPct ? (
            <Badge tone={cost.foodCostPct.gte(FOOD_COST_ALERT_PCT) ? "warning" : "success"}>
              {pct(cost.foodCostPct)}
            </Badge>
          ) : (
            "—"
          )}
        </dd>
        <dt className="font-medium">Prix minimum conseillé TTC</dt>
        <dd
          className="num text-right font-medium"
          title={
            suggestion ? `${formatEUR(suggestion.ht.round())} HT, pour ${pct(new D(margin))} de marge brute` : undefined
          }
        >
          {suggestion ? formatEUR(suggestion.ttcRounded) : "—"}
        </dd>
      </dl>
      <details className="mt-3 text-sm" data-recipe-cost-more>
        <summary className="cursor-pointer text-meta font-medium text-muted">Plus de détails</summary>
        <dl className="mt-2 grid grid-cols-[1fr_auto] gap-y-2">
          <dt className="text-muted">Coût matière total</dt>
          <dd className="num text-right">{cost.totalCost ? formatEUR(cost.totalCost) : "Donnée manquante"}</dd>
          {r.yieldQuantity && cost.totalCost && (
            <>
              <dt className="text-muted">Coût par {r.yieldUnit}</dt>
              <dd className="num text-right">{formatEUR(cost.totalCost.div(r.yieldQuantity))}</dd>
            </>
          )}
          <dt className="text-muted">Prix de vente HT (TVA {formatVatRate(r.vatRate)})</dt>
          <dd className="num text-right">{cost.sellingPriceHt ? formatEUR(cost.sellingPriceHt) : "—"}</dd>
          <dt className="text-muted">Marge brute</dt>
          <dd className="num text-right">{grossMargin ? pct(grossMargin) : "—"}</dd>
          <dt className="text-muted">Coefficient multiplicateur</dt>
          <dd className="num text-right">{cost.coefficient ? cost.coefficient.toString().replace(".", ",") : "—"}</dd>
          <dt className="text-muted">Marge HT par portion</dt>
          <dd className="num text-right">{cost.marginPerPortionHt ? formatEUR(cost.marginPerPortionHt) : "—"}</dd>
        </dl>
        <p className="mt-2 text-xs text-muted">
          Prix minimum conseillé : pour {pct(new D(margin))} de marge brute
          {r.targetMarginPct ? "" : " (valeur par défaut)"}, arrondi aux 10 centimes supérieurs.
        </p>
      </details>
    </>
  );
}
