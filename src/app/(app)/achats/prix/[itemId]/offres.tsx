/** Prix d'un article : offres des fournisseurs, comparées à la même unité. */
import { unitCount } from "@/lib/format/quantite";
import { PHONE_CARDS_TROIS, vide } from "@/components/ui/phone-cards";
import { offerPriceHistory } from "@/lib/services/purchasing/supplier-offers-prix";
import { PRICE_KIND_LABELS, type PriceKind } from "@/lib/services/purchasing/supplier-offers-commun";
import { D, formatUnitPrice } from "@/lib/finance";
import { Badge, tableClass } from "@/components/ui/primitives";
import { FigureCard } from "@/components/finance/figure";
import { ActionForm } from "@/components/ui/action-form";
import { archiveOfferAction } from "../../actions";
import { day, type Comparaison } from "./commun";

const SOURCE: Record<string, string> = { manual: "saisie", import: "mercuriale", migration: "reprise" };

/** Une ligne par offre, puis le dernier prix payé et l'économie possible. */
export function Offres({
  cmp,
  history,
  unit,
  canDelete,
}: {
  cmp: Comparaison;
  history: Awaited<ReturnType<typeof offerPriceHistory>>;
  unit: string;
  canDelete: boolean;
}) {
  return (
    <div className="mb-4 overflow-x-auto">
      <table className={`${tableClass} ${PHONE_CARDS_TROIS}`} data-offers>
        <thead>
          <tr>
            <th>Fournisseur</th>
            <th>Référence</th>
            <th className="text-right">Prix HT</th>
            <th className="text-right">Contenu</th>
            <th className="text-right">Prix {cmp.base.label}</th>
            <th className="text-right">Écart</th>
            <th>Date</th>
            {canDelete && (
              <th>
                <span className="sr-only">Actions</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {cmp.rows.map((r) => (
            <tr key={r.offer.offer.id}>
              <td className="case-large -order-2 max-md:font-medium">
                {r.offer.supplierName} {r.best && <Badge tone="success">meilleure offre</Badge>}
                {r.offer.excluded && (
                  <Badge tone="neutral" className="ml-1" title="Non commandable : ne compte pas comme meilleure offre">
                    {r.offer.excluded}
                  </Badge>
                )}
                {r.offer.offer.label && <p className="text-xs text-muted">{r.offer.offer.label}</p>}
              </td>
              <td className={`text-xs ${vide(!r.offer.offer.supplierRef)}`} data-label="Référence">
                {r.offer.offer.supplierRef ?? "—"}
              </td>
              <td className="num text-right whitespace-nowrap" data-label="Prix HT">
                {formatUnitPrice(r.offer.offer.priceHt)}
              </td>
              <td className="num text-right whitespace-nowrap" data-label="Contenu">
                {unitCount(r.offer.offer.contentQuantity, r.offer.offer.contentUnit)}
              </td>
              <td
                className={`num text-right ${vide(!!r.normalized?.eq(r.offer.offer.priceHt))}`}
                data-label={`Prix ${cmp.base.label}`}
              >
                {r.normalized ? (
                  formatUnitPrice(r.normalized)
                ) : (
                  <span className="text-xs text-warning" title={r.reason ?? undefined}>
                    Donnée manquante ({r.reason})
                  </span>
                )}
              </td>
              <td className="num text-right whitespace-nowrap" data-label="Écart">
                {r.gapPct === null
                  ? "—"
                  : r.gapPct.isZero()
                    ? "0 %"
                    : `${r.gapPct.gt(0) ? "+" : ""}${r.gapPct.toString().replace(".", ",").replace(/^-/, "−")} %`}
              </td>
              <td className="case-large num text-xs" data-label="Date">
                {r.offer.offer.priceDate ? day(r.offer.offer.priceDate) : "—"}
                {(history.get(r.offer.offer.id)?.length ?? 0) > 1 && (
                  <HistoriqueOffre points={history.get(r.offer.offer.id)!} />
                )}
              </td>
              {canDelete && (
                <td className="-order-1 text-right">
                  <ActionForm
                    action={archiveOfferAction}
                    submit="Archiver"
                    hidden={{ id: r.offer.offer.id }}
                    buttonClass="text-xs text-muted underline hover:text-fg"
                    confirm="Archiver cette offre ? Le produit ne sera plus proposé chez ce fournisseur dans Commandes ; les commandes passées restent intactes."
                    className="space-y-0"
                  />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-muted">
        Dernier prix payé :{" "}
        {cmp.lastPaid ? (
          <>
            {formatUnitPrice(cmp.lastPaid.price)} / {unit} ({cmp.lastPaid.supplier}, {day(cmp.lastPaid.date)}) ={" "}
            {cmp.lastPaid.normalized
              ? `${formatUnitPrice(cmp.lastPaid.normalized)} ${cmp.base.label}`
              : "Donnée manquante (unité incompatible)"}
          </>
        ) : (
          "Donnée manquante"
        )}
      </p>
      <div className="mt-3 max-w-sm">
        <FigureCard figure={cmp.saving} />
      </div>
    </div>
  );
}

/** Douze derniers prix de l'offre, avec leur variation. */
function HistoriqueOffre({
  points,
}: {
  points: NonNullable<ReturnType<Awaited<ReturnType<typeof offerPriceHistory>>["get"]>>;
}) {
  return (
    <details className="mt-1" data-offer-history>
      <summary className="cursor-pointer text-muted">Historique ({points.length})</summary>
      <ul className="mt-1 space-y-0.5">
        {points.slice(0, 12).map((p, i, all) => {
          const prev = all[i + 1];
          const same =
            prev &&
            prev.contentUnit === p.contentUnit &&
            new D(prev.contentQuantity).eq(p.contentQuantity) &&
            !new D(prev.priceHt).isZero();
          const pct = same
            ? new D(p.priceHt).minus(prev.priceHt).div(prev.priceHt).times(100).toDecimalPlaces(1, D.ROUND_HALF_UP)
            : null;
          return (
            <li key={p.id}>
              {day(p.effectiveDate)} : {formatUnitPrice(p.priceHt)} / {unitCount(p.contentQuantity, p.contentUnit)}{" "}
              <span className="text-muted">
                ({SOURCE[p.source] ?? p.source}
                {p.priceKind ? ` · ${PRICE_KIND_LABELS[p.priceKind as PriceKind] ?? p.priceKind}` : ""}
                {p.reason ? ` · ${p.reason}` : ""})
              </span>
              {pct && !pct.isZero() && (
                <span className={pct.gt(0) ? "ml-1 text-danger" : "ml-1 text-success"}>
                  {pct.gt(0) ? "+" : "−"}
                  {pct.abs().toString().replace(".", ",")} %
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </details>
  );
}
