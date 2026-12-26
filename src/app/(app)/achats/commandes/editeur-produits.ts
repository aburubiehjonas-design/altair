export type CatalogRow = {
  itemId: string;
  name: string;
  unit: string;
  netQuantity?: string | null;
  netUnit?: string | null;
  family: string | null;
  supplierRef: string | null;
  packLabel: string | null;
  packSize: string | null;
  stock: string | null;
  incoming: string;
  status: string;
  price: string | null;
  priceSource: string | null;
  /** Explication de la source du prix prérempli (offre, dernier prix, catalogue), K-122. */
  priceHint: string | null;
  suggested: string | null;
};

/**
 * Produit hors catalogue du fournisseur, en ligne courte (audit Achats 21/12, 4 tours) : [id, nom, unité, contenance,
 * unité de contenance, libellé du colis, taille du colis, prix, source du prix, date de l'offre (JJ/MM/AAAA, "" sans date)].
 */
export type OtherItem = [
  itemId: string,
  name: string,
  unit: string,
  netQuantity: string | null,
  netUnit: string | null,
  packLabel: string | null,
  packSize: string | null,
  price: string | null,
  priceSource: string | null,
  offerDate: string | null,
];

/** Ligne complète d'un produit hors catalogue (même texte d'aide qu'avant, K-122). */
export function otherRow(o: OtherItem, supplierName: string): CatalogRow {
  const [itemId, name, unit, netQuantity, netUnit, packLabel, packSize, price, priceSource, offerDate] = o;
  return {
    itemId,
    name,
    unit,
    netQuantity,
    netUnit,
    family: null,
    supplierRef: null,
    packLabel,
    packSize,
    stock: null,
    incoming: "0",
    status: "inconnu",
    price,
    priceSource,
    priceHint:
      priceSource === "offre"
        ? `Prix de l'offre ${supplierName}${offerDate ? ` du ${offerDate}` : ""}, par ${unit}`
        : priceSource
          ? "Prix catalogue de la fiche produit"
          : null,
    suggested: null,
  };
}
