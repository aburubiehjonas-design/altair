/** Prix d'un article : relevés, du plus récent au plus ancien. */
import { PHONE_CARDS_TROIS } from "@/components/ui/phone-cards";
import Link from "next/link";
import { priceHistory } from "@/lib/services/purchasing/purchases-analyse";
import { formatUnitPrice } from "@/lib/finance";
import { Card, CardTitle, EmptyState, tableClass } from "@/components/ui/primitives";
import { ChangeBadge } from "@/components/purchases/change-badge";
import { day } from "./commun";

/** Livraisons reçues, factures saisies et factures Pennylane. */
export function Releves({
  pts,
  threshold,
  central,
  unit = null,
}: {
  pts: NonNullable<Awaited<ReturnType<typeof priceHistory>>>["points"];
  threshold: string;
  central: boolean;
  /** Unité du produit quand elle vient de changer : les achats d'avant existent, mais pas encore dans celle-ci. */
  unit?: string | null;
}) {
  return (
    <Card>
      <CardTitle>Relevés</CardTitle>
      {!pts.length ? (
        <EmptyState title={unit ? `Aucun achat en « ${unit} » pour le moment` : "Aucun achat de cet article"}>
          Son prix apparaîtra ici dès la première facture ou réception qui le contient.
        </EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className={`${tableClass} ${PHONE_CARDS_TROIS}`}>
            <thead>
              <tr>
                <th>Date</th>
                <th>Fournisseur</th>
                <th>Pièce</th>
                <th className="text-right">Prix unitaire HT</th>
                <th className="text-right">Variation</th>
              </tr>
            </thead>
            <tbody>
              {[...pts].reverse().map((p, i) => (
                <tr key={`${p.invoiceId}-${i}`}>
                  <td className="num case-large -order-2">{day(p.date)}</td>
                  <td data-label="Fournisseur" className="case-large">
                    <div>
                      {p.supplier}
                      <p className="text-xs text-muted">{p.establishment}</p>
                    </div>
                  </td>
                  <td data-label="Pièce" className="case-large">
                    {p.source === "reception" ? (
                      <Link href={`/achats/commandes/${p.invoiceId}`} className="hover:text-accent">
                        {p.invoiceNumber} <span className="text-xs text-muted">(réception)</span>
                      </Link>
                    ) : p.source === "pennylane" ? (
                      <span>
                        n° {p.invoiceNumber} <span className="text-xs text-muted">(Pennylane)</span>
                      </span>
                    ) : central ? (
                      <Link href={`/achats/factures/${p.invoiceId}`} className="hover:text-accent">
                        n° {p.invoiceNumber}
                      </Link>
                    ) : (
                      <span>n° {p.invoiceNumber}</span>
                    )}
                  </td>
                  <td className="num text-right whitespace-nowrap" data-label="Prix HT">
                    {formatUnitPrice(p.unitPriceHt)}
                  </td>
                  <td className="-order-1 text-right" data-label="Variation">
                    <ChangeBadge pct={p.changePct} thresholdPct={threshold} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
