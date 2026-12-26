/** Prix d'un article : hausse et prix clés. */
import { unitCount } from "@/lib/format/quantite";
import { organizationPriceRises } from "@/lib/services/purchasing/price-rises";
import { formatUnitPrice, type RisePoint } from "@/lib/finance";
import { Badge } from "@/components/ui/primitives";
import { ChangeBadge } from "@/components/purchases/change-badge";
import { day } from "./commun";

const src = (x: string) =>
  x === "catalogue"
    ? "mercuriale ou prix catalogue"
    : x === "reception"
      ? "réception"
      : x === "pennylane"
        ? "facture Pennylane"
        : x;

/** Un prix clé : montant, puis sa date et sa source ; inconnu : « Donnée manquante ». */
function PriceFact({
  label,
  point,
  unit,
  big,
}: {
  label: string;
  point: RisePoint | null;
  unit: string;
  big?: boolean;
}) {
  return (
    <div>
      <dt className="text-meta text-muted">{label}</dt>
      {point ? (
        <dd className="mt-0.5">
          <span className={big ? "num text-h2 font-bold leading-tight" : "num font-semibold"}>
            {formatUnitPrice(point.price)}
          </span>{" "}
          <span className="text-xs text-muted">/ {unit}</span>
          <span className="block text-xs text-muted">
            {day(point.date || "")} · {src(point.source)}
          </span>
        </dd>
      ) : (
        <dd className="mt-0.5 text-sm">Donnée manquante</dd>
      )}
    </div>
  );
}

/** Dernier prix, hausse sur la période et quantité achetée. */
export function Hausse({
  rise,
  threshold,
  unit,
}: {
  rise: NonNullable<ReturnType<Awaited<ReturnType<typeof organizationPriceRises>>["byItem"]["get"]>>;
  threshold: Awaited<ReturnType<typeof organizationPriceRises>>["control"]["riseThresholdPct"];
  unit: string;
}) {
  return (
    <div data-rise>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-5">
        <PriceFact label="Dernier prix" point={rise.measure.current} unit={unit} big />
        <div>
          <dt className="text-meta text-muted">Hausse</dt>
          <dd className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {rise.measure.pct ? (
              <ChangeBadge pct={rise.measure.pct.toFixed(1)} thresholdPct={threshold} />
            ) : (
              <span className="text-sm text-muted" title={rise.measure.method}>
                Donnée manquante
              </span>
            )}
            {rise.alert && <Badge tone="danger">alerte</Badge>}
          </dd>
        </div>
        <PriceFact
          label={rise.measure.referenceInsideWindow ? "Premier prix de la période" : "Prix de référence"}
          point={rise.measure.reference}
          unit={unit}
        />
        <div>
          <dt className="text-meta text-muted">Acheté sur 12 mois</dt>
          <dd className="num mt-0.5 font-semibold">{unitCount(rise.quantity12m, unit)}</dd>
        </div>
      </dl>
      <details className="mt-4 border-t border-border pt-3 text-xs text-muted">
        <summary className="cursor-pointer font-medium text-accent">Comment c&apos;est calculé</summary>
        <p className="mt-2">{rise.measure.method}</p>
        <p className="mt-1">
          Acheté sur 12 mois : factures hors commande et réceptions, avoirs déduits, sans les transferts.
        </p>
      </details>
    </div>
  );
}
