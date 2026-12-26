"use client";
import Link from "next/link";
import { ActionForm } from "@/components/ui/action-form";
import { LazyDetails } from "@/components/ui/lazy-details";
import { PHONE_CARDS_TROIS, vide } from "@/components/ui/phone-cards";
import { tableClass } from "@/components/ui/primitives";
import { deleteProductAction } from "../../achats/actions";

/** Ligne de mercuriale déjà mise en forme par le serveur : la page n'envoie que ces textes. */
export interface OfferRow {
  id: string;
  itemId: string;
  name: string;
  ref: string;
  price: string;
  content: string;
  /** Prix normalisé, ou null s'il manque une donnée (`missing` dit laquelle). */
  normalized: string | null;
  missing: string | null;
  date: string;
  /** Offre déjà au kilo, au litre ou à la pièce : son prix normalisé répète son prix. */
  normalizedSame: boolean;
}

function Table({ rows, canDelete }: { rows: readonly OfferRow[]; canDelete: boolean }) {
  return (
    <div className="overflow-x-auto">
      <table className={`${tableClass} ${PHONE_CARDS_TROIS}`}>
        <thead>
          <tr>
            <th>Produit</th>
            <th>Référence</th>
            <th className="text-right">Prix HT</th>
            <th className="text-right">Contenu</th>
            <th className="text-right">Prix normalisé</th>
            <th>Date</th>
            {canDelete && (
              <th>
                <span className="sr-only">Actions</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td className="case-large -order-2">
                <Link
                  prefetch={false}
                  href={`/achats/prix/${r.itemId}`}
                  className="max-md:font-medium hover:text-accent"
                >
                  {r.name}
                </Link>
              </td>
              <td className={`text-xs ${vide(r.ref === "—")}`} data-label="Référence">
                {r.ref}
              </td>
              <td className="num text-right whitespace-nowrap" data-label="Prix HT">
                {r.price}
              </td>
              <td className="num text-right whitespace-nowrap" data-label="Contenu">
                {r.content}
              </td>
              <td className={`num text-right ${vide(r.normalizedSame)}`} data-label="Prix normalisé">
                {r.normalized ?? <span className="text-xs text-warning">Donnée manquante ({r.missing})</span>}
              </td>
              <td className="num text-xs" data-label="Date">
                {r.date}
              </td>
              {canDelete && (
                <td className="-order-1 text-right" data-supplier-product-delete>
                  <ActionForm
                    action={deleteProductAction}
                    submit="Supprimer"
                    hidden={{ itemId: r.itemId }}
                    buttonClass="text-xs font-medium text-danger hover:underline"
                    confirm={`Supprimer le produit « ${r.name} » chez tous les fournisseurs ? Il disparaît des mercuriales et de Commandes ; commandes, factures et historique des prix restent intacts, et il se réactive depuis sa fiche produit.`}
                    className="space-y-0"
                  />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Mercuriale d'un fournisseur. Audit Achats 23/12 : 125 produits = 14 000 px au téléphone. Les `first` premiers restent
 * visibles, la suite se déplie ici (rien n'est retiré) ou s'ouvre dans Mercuriales, filtrée sur ce fournisseur.
 */
export function OfferTable({
  rows,
  first,
  canDelete,
}: {
  rows: readonly OfferRow[];
  first: number;
  canDelete: boolean;
}) {
  return (
    <>
      <Table rows={rows.slice(0, first)} canDelete={canDelete} />
      {rows.length > first && (
        <LazyDetails
          className="mt-3"
          data-supplier-offers-more
          summaryClassName="cursor-pointer py-2 text-sm font-semibold text-accent"
          summary={`Afficher les ${rows.length - first} autres produits`}
        >
          {() => <Table rows={rows.slice(first)} canDelete={canDelete} />}
        </LazyDetails>
      )}
    </>
  );
}
