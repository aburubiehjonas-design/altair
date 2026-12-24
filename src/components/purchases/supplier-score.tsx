import { Badge } from "@/components/ui/primitives";
import { SUPPLIER_CRITERION_LABEL, SUPPLIER_SCORE_WEIGHTS, type SupplierCriterion } from "@/lib/finance/supplier-score";
import type { SupplierRating } from "@/lib/services/purchasing/supplier-rating";

const fr = (v: { toString(): string }) => v.toString().replace(".", ",");
const tone = (s: { gte(n: number): boolean }) => (s.gte(4) ? "success" : s.gte(3) ? "warning" : "danger");
const formula =
  "Note sur 5 = moyenne pondérée des critères mesurables (ponctualité 35, conformité 35, prix 20, litiges 10). Source : commandes, réceptions, factures et demandes d'avoir d'ALTAIR.";

/** Note courte (liste des fournisseurs, comparatifs). « Donnée manquante » si aucun critère n'est mesurable. */
export function SupplierScoreBadge({ rating }: { rating: SupplierRating | undefined }) {
  if (!rating?.score)
    return (
      <span
        data-manque="Aucune commande, réception ni facture sur la période."
        className="text-xs text-muted"
        title="Aucune commande, réception ni facture sur la période"
      >
        Donnée manquante
      </span>
    );
  return (
    <span
      title={`${formula} Période du ${rating.period.from.split("-").reverse().join("/")} au ${rating.period.to.split("-").reverse().join("/")}.${rating.reliability === "low" ? " Indicative : moins de 5 commandes reçues." : ""}`}
      data-supplier-score={rating.score.toString()}
    >
      <Badge tone={tone(rating.score)}>{fr(rating.score)} / 5</Badge>
      {rating.reliability === "low" && <span className="ml-1 text-xs text-muted">indicative</span>}
    </span>
  );
}

/** Détail par critère (fiche fournisseur). */
export function SupplierScoreDetail({ rating }: { rating: SupplierRating | undefined }) {
  if (!rating) return null;
  return (
    <div className="space-y-3 text-sm">
      <p className="flex items-center gap-2">
        <SupplierScoreBadge rating={rating} />
        <span className="text-xs text-muted">sur 6 mois, calculée seule (aucune saisie)</span>
      </p>
      <ul className="space-y-2">
        {(Object.keys(SUPPLIER_SCORE_WEIGHTS) as SupplierCriterion[]).map((k) => {
          const c = rating.criteria[k];
          return (
            <li key={k}>
              <div className="flex items-baseline justify-between gap-2">
                <span>
                  {SUPPLIER_CRITERION_LABEL[k]}{" "}
                  <span className="text-xs text-muted">({SUPPLIER_SCORE_WEIGHTS[k]} %)</span>
                </span>
                <span className="num">
                  {c.rate ? `${fr(c.rate.times(100).toDecimalPlaces(0))} %` : "Donnée manquante"}
                </span>
              </div>
              {c.rate && (
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-3">
                  <div
                    className="h-full rounded-full bg-accent"
                    style={{ width: `${c.rate.times(100).toNumber()}%` }}
                  />
                </div>
              )}
              <p className="mt-0.5 text-xs text-muted">{c.detail}</p>
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-muted">{formula} Estimation de gestion, pas un jugement contractuel.</p>
    </div>
  );
}
