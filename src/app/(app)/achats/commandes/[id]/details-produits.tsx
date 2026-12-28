/** Détail d'une commande : produits commandés et reçus, totaux et TVA. */
import { packName } from "@/lib/purchasing/count-units";
import { PHONE_CARDS_TROIS } from "@/components/ui/phone-cards";
import { unitCount } from "@/lib/format/quantite";
import { Money, formatEUR, formatUnitPrice } from "@/lib/finance";
import {
  PRICE_TO_CONFIRM,
  isUnpriced,
  noPriceKnown,
  unpricedInTotal,
  unpricedLines,
  unpricedShort,
} from "@/lib/purchasing/unpriced-note";
import { tableClass } from "@/components/ui/primitives";
import type { OrderView } from "./view-data";

export function ProduitsCommandes({ v }: { v: OrderView }) {
  const { status, receivedRows } = v;
  return (
    <div className="overflow-x-auto">
      <table className={`${tableClass} ${PHONE_CARDS_TROIS}`}>
        <thead>
          <tr>
            <th>Produit</th>
            <th className="text-right">Commandé</th>
            <th className="text-right">Prix HT</th>
            <th className="text-right whitespace-nowrap">Montant HT</th>
            {status === "received" && (
              <>
                <th className="text-right">Reçu</th>
                <th className="text-right">Livré HT</th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {receivedRows.map((l) => (
            <tr key={l.line.id}>
              <td className="min-w-40 break-words">
                {l.name}
                {l.line.receptionNote && <p className="text-xs text-warning">{l.line.receptionNote}</p>}
              </td>
              <td data-label="Commandé" className="num text-right">
                <div className="min-w-0">
                  {unitCount(l.line.quantity, l.unit)}
                  {l.line.packs && (
                    <p className="text-xs text-muted">{unitCount(l.line.packs, packName(l.line.packLabel))}</p>
                  )}
                </div>
              </td>
              {/* Tour 18 (v0.887) : « 4,20 € / kg » sur une ligne (coupé en 3 sur iPad à côté d'un nom long). */}
              <td data-label="Prix HT" className="num text-right whitespace-nowrap">
                <div className="min-w-0">
                  {isUnpriced(l.line.unitPriceHt) ? PRICE_TO_CONFIRM : formatUnitPrice(l.line.unitPriceHt)}
                  {/* Audit Achats 21/12 (4 tours) : unité du prix, sinon « 4,14 € » se lit comme le prix du colis commandé. */}
                  {l.unit && !isUnpriced(l.line.unitPriceHt) && <span className="text-xs text-muted"> / {l.unit}</span>}
                </div>
              </td>
              <td data-label="Montant HT" className="num text-right whitespace-nowrap">
                {isUnpriced(l.line.unitPriceHt) ? "—" : formatEUR(Money.of(l.line.lineHt))}
              </td>
              {status === "received" && (
                <>
                  <td data-label="Reçu" className={`num text-right whitespace-nowrap ${l.gap ? "text-warning" : ""}`}>
                    {unitCount(l.line.receivedQuantity ?? "0", l.unit)}
                  </td>
                  <td data-label="Livré HT" className="num text-right">
                    {isUnpriced(l.line.unitPriceHt) &&
                    isUnpriced(l.line.receivedUnitPriceHt ?? "0") &&
                    !isUnpriced(l.line.receivedQuantity ?? "0")
                      ? PRICE_TO_CONFIRM
                      : formatEUR(Money.of(l.line.receivedLineHt ?? "0"))}
                  </td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function TotauxCommande({ v }: { v: OrderView }) {
  const { vat, manager, o, lines } = v;
  const stillUnknown = unpricedLines(
    lines.map((l) => l.line),
    true,
  );
  const prices = lines.map((l) => l.line.unitPriceHt);
  const unknown = noPriceKnown(prices);
  const without = unknown ? "" : unpricedInTotal(prices);
  return (
    <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
      <dt className="text-muted">Produits</dt>
      <dd className="num text-right">{unknown ? PRICE_TO_CONFIRM : formatEUR(Money.of(o.linesHt))}</dd>
      <dt className="text-muted">Frais de livraison</dt>
      <dd className="num text-right">{formatEUR(Money.of(o.deliveryFeeHt))}</dd>
      <dt className="font-semibold">Total commandé HT</dt>
      <dd className="num text-right font-semibold">{unknown ? PRICE_TO_CONFIRM : formatEUR(Money.of(o.totalHt))}</dd>
      {without && (
        <dd className="col-span-2 text-right text-warning" data-order-unpriced>
          {without}
        </dd>
      )}
      {(unknown ? [] : vat.rates).map((r) => (
        <div key={r.rate} className="contents" data-order-vat={r.label}>
          <dt className="text-muted">
            TVA {r.label} sur {formatEUR(r.ht)}
          </dt>
          <dd className="num text-right">{formatEUR(r.vat)}</dd>
        </div>
      ))}
      {vat.missing > 0
        ? manager && (
            <>
              <dt className="text-warning" data-order-vat-missing>
                TVA et total TTC
              </dt>
              <dd className="text-right text-warning">
                Donnée manquante : {vat.missing} produit{vat.missing > 1 ? "s" : ""} sans taux de TVA
              </dd>
            </>
          )
        : lines.length > 0 &&
          !unknown && (
            <>
              <dt className="font-semibold">Total commandé TTC</dt>
              <dd className="num text-right font-semibold" data-order-ttc>
                {formatEUR(Money.of(o.totalHt).add(vat.vat))}
              </dd>
            </>
          )}
      {o.receivedHt && (
        <>
          <dt className="font-semibold">Livré HT (hors frais)</dt>
          <dd className="num text-right font-semibold">
            {formatEUR(Money.of(o.receivedHt))}
            {stillUnknown > 0 && (
              <span className="block text-xs font-normal text-warning">{unpricedShort(stillUnknown)}</span>
            )}
          </dd>
        </>
      )}
    </dl>
  );
}
