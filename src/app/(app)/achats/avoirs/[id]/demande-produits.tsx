/** Demande d'avoir : produits réclamés et montants. */
import { LienIci } from "@/components/ui/lien-ici";
import { MotsDuTableau } from "@/components/help/mots-du-tableau";
import { PHONE_ROWS } from "@/components/ui/phone-cards";
import { unitCount } from "@/lib/format/quantite";
import { creditReasonLabel, type CreditStatus } from "@/lib/services/finance/credit-requests";
import { Money, formatEUR, formatUnitPrice } from "@/lib/finance";
import { Card, CardTitle, tableClass } from "@/components/ui/primitives";
import { type Demande } from "./demande-commun";

export function ProduitsReclames({
  data,
  status,
  open,
  central,
}: {
  data: Demande;
  status: CreditStatus;
  open: boolean;
  central: boolean;
}) {
  const { req: r, lines, order, invoice } = data;
  const priceGaps = lines.some(({ line: l }) => l.expectedUnitPriceHt && l.deliveredUnitPriceHt);
  return (
    <Card>
      <CardTitle
        hint={
          [
            order?.number ? `Commande ${order.number}` : null,
            order?.deliveryNoteNumber ? `BL ${order.deliveryNoteNumber}` : null,
            invoice ? `Facture ${invoice.number}` : null,
          ]
            .filter(Boolean)
            .join(" · ") || undefined
        }
      >
        Produits réclamés
      </CardTitle>
      <div className="overflow-x-auto">
        <TableauProduits lines={lines} priceGaps={priceGaps} />
      </div>
      {priceGaps && (
        <MotsDuTableau
          mots={{
            "Prix mercuriale": "Le prix prévu par la liste de prix du fournisseur.",
            "Prix du BL": "Le prix écrit sur le bon de livraison.",
            "Différence HT": "Ce que le fournisseur vous a compté en trop par unité.",
          }}
        />
      )}
      <Totaux data={data} open={open} />
      {r.comment && <p className="mt-3 text-sm text-muted">Commentaire : {r.comment}</p>}
      {r.closeReason && (
        <p className={`mt-3 text-sm ${status === "refused" ? "text-danger" : "text-muted"}`}>
          {status === "refused" ? "Réponse du fournisseur" : status === "accepted" ? "Soldée sans le reste" : "Annulée"}{" "}
          : {r.closeReason}
        </p>
      )}
      <RetireDuStock removed={data.removed} central={central} />
      <p className="mt-4 text-xs text-muted">
        Une demande d&apos;avoir est une réclamation préparée par ALTAIR, pas un avoir : seul l&apos;avoir émis par le
        fournisseur compte comme argent récupéré. Pennylane reste la comptabilité officielle.
      </p>
    </Card>
  );
}

function TableauProduits({ lines, priceGaps }: { lines: Demande["lines"]; priceGaps: boolean }) {
  // Téléphone : une fiche par produit, chaque valeur avec son intitulé (le prix et le montant sortaient de
  // l'écran, audit Achats du 23/12, tour 7).
  return (
    <table className={`${tableClass} ${PHONE_ROWS}`}>
      <thead>
        <tr>
          <th>Produit</th>
          <th>Motif</th>
          <th className="text-right">Quantité</th>
          {priceGaps && (
            <>
              <th className="text-right">Prix mercuriale</th>
              <th className="text-right">Prix du BL</th>
            </>
          )}
          <th className="text-right">{priceGaps ? "Différence HT" : "Prix HT"}</th>
          <th className="text-right">Montant HT</th>
        </tr>
      </thead>
      <tbody>
        {lines.map(({ line: l }) => (
          <tr key={l.id} data-credit-line={l.label}>
            <td className="max-md:block max-md:font-medium">
              {l.label}
              {l.note && <p className="text-xs font-normal text-muted">{l.note}</p>}
            </td>
            <td data-label="Motif">{creditReasonLabel(l.reason)}</td>
            <td className="num text-right" data-label="Quantité">
              {unitCount(l.quantity, l.unit)}
            </td>
            {priceGaps && (
              <>
                <td className="num text-right" data-credit-expected data-label="Prix mercuriale">
                  {l.expectedUnitPriceHt ? formatUnitPrice(l.expectedUnitPriceHt) : "—"}
                </td>
                <td className="num text-right" data-credit-delivered data-label="Prix du BL">
                  {l.deliveredUnitPriceHt ? formatUnitPrice(l.deliveredUnitPriceHt) : "—"}
                </td>
              </>
            )}
            <td className="num text-right" data-label={priceGaps ? "Différence HT" : "Prix HT"}>
              {formatUnitPrice(l.unitPriceHt)}
            </td>
            <td className="num text-right" data-label="Montant HT">
              {formatEUR(Money.of(l.amountHt))}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Totaux({ data, open }: { data: Demande; open: boolean }) {
  const { req: r, remainingHt, gap } = data;
  return (
    <dl className="mt-4 grid grid-cols-[1fr_auto] gap-y-1 text-sm">
      <dt className="font-semibold">Total demandé HT</dt>
      <dd className="num text-right font-semibold">{formatEUR(Money.of(r.totalHt))}</dd>
      {r.creditedHt && (
        <>
          <dt className="font-semibold">Avoirs reçus HT</dt>
          <dd className="num text-right font-semibold">{formatEUR(Money.of(r.creditedHt))}</dd>
        </>
      )}
      {open && r.creditedHt && !remainingHt.isZero() && (
        <>
          <dt className="font-semibold text-warning">Reste à récupérer HT</dt>
          <dd className="num text-right font-semibold text-warning" data-credit-remaining>
            {formatEUR(remainingHt)}
          </dd>
        </>
      )}
      {gap && !gap.isNegative() && (
        <>
          <dt className="text-muted">Reçu au-delà de la demande</dt>
          <dd className="num text-right text-warning">{formatEUR(gap)}</dd>
        </>
      )}
      {gap && gap.isNegative() && !open && (
        <>
          <dt className="text-muted">Non récupéré</dt>
          <dd className="num text-right text-warning">{formatEUR(gap.negate())}</dd>
        </>
      )}
    </dl>
  );
}

function RetireDuStock({ removed, central }: { removed: Demande["removed"]; central: boolean }) {
  if (removed.length === 0) return null;
  return (
    <p className="mt-3 text-sm">
      {removed.every((x) => x.cancelledAt) ? (
        "La marchandise retirée du stock y est revenue (demande annulée)."
      ) : (
        <>
          Marchandise retirée du stock à la création ({removed.length} produit
          {removed.length > 1 ? "s" : ""}), visible dans les{" "}
          {central ? (
            <LienIci href="/stocks/pertes" className="text-accent hover:underline">
              pertes
            </LienIci>
          ) : (
            "pertes"
          )}{" "}
          au motif « retour fournisseur ».
        </>
      )}
    </p>
  );
}
