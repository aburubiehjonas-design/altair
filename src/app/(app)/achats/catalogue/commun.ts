import { unitCount } from "@/lib/format/quantite";

import { D, Money, deliveryFee, formatEUR } from "@/lib/finance";

import { francoStatus } from "@/lib/purchasing/franco";

import type { CatalogItem as FullItem, CatalogOffer, CatalogSupplier } from "@/lib/services/purchasing/order-catalog";

import type { SharedCartLine } from "@/lib/services/purchasing/purchase-cart";

import { packOf, proposedFor, qtyOf } from "@/lib/purchasing/cart-packs";

/** Ce que la page envoie au téléphone (v0.257) : seulement les champs affichés, pour alléger la page de ~900 produits. */
export type ShopOffer = Pick<CatalogOffer, "supplierId" | "unitPriceHt" | "normalized" | "packSize" | "packLabel">;
export type ShopItem = Pick<
  FullItem,
  | "itemId"
  | "name"
  | "family"
  | "unit"
  | "netQuantity"
  | "netUnit"
  | "image"
  | "packLabel"
  | "packSize"
  | "suggested"
  | "suggestedFrom"
  | "usual"
  | "dishes"
  | "baseLabel"
  | "cheapest"
> & { offers: ShopOffer[] };
export type CatalogItem = ShopItem;
export type Supplier = CatalogSupplier & { logo: number | null; noCustomerRef?: boolean; refRequired?: boolean };
export type CartLine = SharedCartLine;

/** Frais de livraison du bon, comme le serveur les ajoutera ; règle illisible : rien n'est annoncé, le serveur tranche. */
export const feeOf = (s: Supplier, ht: Money) => {
  try {
    return deliveryFee(s.fee, ht);
  } catch {
    return Money.zero();
  }
};

export const dayLabel = (iso: string | null) =>
  iso
    ? new Date(`${iso}T12:00:00Z`).toLocaleDateString("fr-FR", {
        weekday: "short",
        day: "2-digit",
        month: "2-digit",
        timeZone: "UTC",
      })
    : "date inconnue";
export const step = (v: string, by: number) => {
  const n = new D(v || "0").plus(by);
  return n.lte(0) ? "0" : n.toString();
};
export const lineHt = (it: CatalogItem, supplierId: string, amount: string) => {
  const o = it.offers.find((x) => x.supplierId === supplierId);
  return o ? Money.of(qtyOf(it, supplierId, amount).times(o.unitPriceHt)).round() : null;
};
/** « Proposé : 2 colis de 12 » : la quantité et le colis que le bouton + ajoutera vraiment. */
export const proposedLabel = (it: CatalogItem, supplierId: string) => {
  const { size, label } = packOf(it, supplierId);
  return size
    ? `${unitCount(proposedFor(it, supplierId), label ?? "Colis")} de ${unitCount(size, it.unit)}`
    : unitCount(proposedFor(it, supplierId), it.unit);
};
/** Produits par page (v0.257, demande du porteur) : 906 lignes d'un bloc rendaient le téléphone lent à chaque ajout. */
export const PAGE = 50;
/** Produits du tout premier dessin de la page (v0.677). */
export const FIRST = 12;
export const packPrice = (size: string, unitPrice: string) => formatEUR(Money.of(new D(unitPrice).times(size)).round());

export type SupplierOpts = { date: string; comment: string; showComment: boolean; pick?: boolean };

/** Gestes de la liste, stables d'un rendu à l'autre (la ligne mémorisée ne se redessine pas pour rien). */
export type RowActions = {
  setLine: (itemId: string, supplierId: string, amount: string) => void;
  add: (it: CatalogItem, supplierId?: string) => void;
  toggleFav: (id: string) => void;
};

/** Le panier d'un fournisseur : ses lignes, son total hors frais, ses frais de livraison et son franco. */
export type CartGroup = {
  s: Supplier;
  lines: { line: CartLine; it: CatalogItem; ht: Money }[];
  ht: Money;
  fee: Money;
  fst: ReturnType<typeof francoStatus> | null;
};
export const extraLabel = (d: D) =>
  d.gt(0) ? `+${formatEUR(Money.of(d))}` : d.lt(0) ? `−${formatEUR(Money.of(d.abs()))}` : "même prix";
