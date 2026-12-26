import { unitCount } from "@/lib/format/quantite";
import type { ComponentProps, ReactNode } from "react";
import { MoreHorizontal } from "lucide-react";
import { D, formatEUR, Money } from "@/lib/finance";
import { OfferBulkSelection } from "@/components/purchasing/offer-bulk";
import { vatLabel } from "@/lib/purchasing/product-vat";

/** Lignes par page (v0.257, demande du porteur) : 50, avec Précédent · n / N · Suivant. */
export const PAGE = 50;
export const day = (d: string | null) => (d ? d.split("-").reverse().join("/") : "date inconnue");

/**
 * Mercuriales (v0.196) : les prix de chaque fournisseur. Onglet Produits = le meilleur prix de chaque produit ramené au kg, au litre
 * ou à l'unité ; onglet Références = chaque ligne de mercuriale (référence, conditionnement, prix). Dépôt d'un fichier par fournisseur.
 * v0.357 : un clic sur un produit ou une référence ouvre la fiche produit complète (/stocks/produits/[id]), où tout se modifie.
 */
// Tour 12 (v0.859) : au téléphone, une ligne de la vue Références devient un bloc : case, nom (avec prix, fournisseur et
// date dessous), puis les boutons Masquer et Supprimer sur leur propre ligne.
export const PHONE_ROWS =
  "max-md:block max-md:[&_thead]:block max-md:[&_tbody]:block max-md:[&_tr]:flex max-md:[&_tr]:flex-wrap max-md:[&_tr]:items-start max-md:[&_tbody_tr]:relative";
/** Prix du conditionnement ; rien si c'est « 1 kg » d'un prix au kilo : le même prix s'affichait deux fois. */
export const packPrice = (o: { priceHt: string; contentQuantity: string; contentUnit: string }, base: string) =>
  o.contentUnit === base && new D(o.contentQuantity).eq(1)
    ? null
    : `${formatEUR(Money.of(o.priceHt))} / ${unitCount(o.contentQuantity, o.contentUnit)}`;

export const vatText = (rate: string | null) => (rate === null ? vatLabel(null) : `TVA ${vatLabel(rate)}`);
/** Nom touchable au téléphone : 44 px de haut au moins, pris sur les marges de la ligne, sans allonger la liste. */
export const PHONE_TAP = "block max-md:relative max-md:-my-3 max-md:py-3";

/** Le mode « Sélectionner » n'enveloppe la table que dans l'onglet Références. */
export function MaybeBulk({
  on,
  children,
  ...p
}: { on: boolean; children: ReactNode } & Omit<ComponentProps<typeof OfferBulkSelection>, "children">) {
  return on ? <OfferBulkSelection {...p}>{children}</OfferBulkSelection> : <>{children}</>;
}

/**
 * Au téléphone, « Masquer », « Supprimer » et « Supprimer le produit » prenaient la moitié de chaque ligne (tour 36) : un
 * bouton « … » à droite du nom les ouvre dessous. À partir de 768 px ils restent visibles dans leur colonne.
 */
export function RowActions({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="row-actions" data-row-actions>
      <summary
        aria-label={label}
        className="grid h-11 w-11 cursor-pointer list-none place-items-center rounded-full text-muted touch-manipulation max-md:absolute max-md:right-1 max-md:top-2 md:ml-auto"
      >
        <MoreHorizontal className="h-5 w-5" aria-hidden />
      </summary>
      {children}
    </details>
  );
}
