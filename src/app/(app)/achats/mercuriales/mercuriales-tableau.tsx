import { deNom } from "@/lib/format/lieu";
import { LienOuTexte } from "@/components/ui/lien-ou-texte";
import { unitCount } from "@/lib/format/quantite";
import Link from "next/link";
import { ProductThumb } from "@/components/purchasing/module-header";
import { productImage } from "@/lib/purchasing/product-images";
import { formatUnitPrice } from "@/lib/finance";
import { SupplierAvatar } from "@/components/purchasing/supplier-avatar";
import { Badge } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { archiveOfferAction, deleteProductAction, setOfferHiddenAction } from "../actions";
import { OfferHiddenRestaurants } from "@/components/purchasing/offer-hidden-restaurants";
import { OfferCheckCell, OfferCheckHead } from "@/components/purchasing/offer-bulk";
import { PRODUCT_CATEGORIES } from "@/lib/stock/inventory-groups";
import { PRODUCT_VAT_OPTIONS } from "@/lib/purchasing/product-vat";
import { day, PHONE_ROWS, packPrice, vatText, PHONE_TAP, MaybeBulk, RowActions } from "./mercuriales-commun";
import type { MercurialesData } from "./mercuriales-donnees";

/** Produits, ou références avec leurs actions groupées. */
export function MercurialesTable({
  bulk,
  bulkFamilies,
  canDelete,
  canDeleteShared,
  canEditCategories,
  canImport,
  canProduct,
  logos,
  own,
  pageProducts,
  pageRows,
  per,
  perRestaurant,
  rows,
  view,
}: {
  bulk: MercurialesData["bulk"];
  bulkFamilies: MercurialesData["bulkFamilies"];
  canDelete: MercurialesData["canDelete"];
  canDeleteShared: MercurialesData["canDeleteShared"];
  canEditCategories: MercurialesData["canEditCategories"];
  canImport: MercurialesData["canImport"];
  canProduct: MercurialesData["canProduct"];
  logos: MercurialesData["logos"];
  own: MercurialesData["own"];
  pageProducts: MercurialesData["pageProducts"];
  pageRows: MercurialesData["pageRows"];
  per: MercurialesData["per"];
  perRestaurant: MercurialesData["perRestaurant"];
  rows: MercurialesData["rows"];
  view: MercurialesData["view"];
}) {
  return (
    <MaybeBulk
      on={bulk}
      pageIds={pageRows.map((r) => r.offer.id)}
      allIds={rows.map((r) => r.offer.id)}
      families={bulkFamilies}
      categories={PRODUCT_CATEGORIES.map((c) => ({ code: c.code, label: c.label }))}
      canHide={canDelete}
      canRemove={canDeleteShared}
      canClassify={canEditCategories}
      vatOptions={canImport ? PRODUCT_VAT_OPTIONS : []}
    >
      <div className="overflow-x-auto rounded-2xl border border-border bg-surface shadow-xs" data-mercuriale={view}>
        {/* Vue Produits au téléphone : fournisseur et nombre d'offres sous le nom, le prix reste à l'écran (audit Achats
                du 23/12, tour 7 : prix coupé, fournisseur et offres hors de l'écran). */}
        <table className={`w-full text-sm md:min-w-[720px] ${view === "produits" ? "" : PHONE_ROWS}`}>
          <thead>
            <tr className="border-b border-border text-left text-xs text-muted">
              {view === "produits" ? (
                <>
                  <th className="px-4 py-3 font-medium">Produit</th>
                  <th className="px-3 py-3 font-medium">Meilleur prix HT</th>
                  <th className="px-3 py-3 font-medium max-md:hidden">Fournisseur</th>
                  <th className="px-3 py-3 text-right font-medium max-md:hidden">Offres</th>
                </>
              ) : (
                <>
                  <OfferCheckHead />
                  <th className="px-4 py-3 font-medium">Référence fournisseur</th>
                  <th className="px-3 py-3 font-medium max-md:hidden">Prix HT</th>
                  <th className="px-3 py-3 font-medium max-md:hidden">Fournisseur</th>
                  <th className="px-3 py-3 font-medium max-md:hidden">Conditionnement</th>
                  <th className="px-3 py-3 font-medium max-md:hidden">Mise à jour</th>
                  {canDelete && (
                    <th className="px-3 py-3">
                      <span className="sr-only">Masquer ou supprimer</span>
                    </th>
                  )}
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {view === "produits"
              ? pageProducts.map(({ best: r, count, hidden }) => (
                  <tr key={r.offer.itemId} className="border-b border-border last:border-0">
                    <td className="px-4 py-3">
                      <span className="flex items-center gap-3">
                        <ProductThumb
                          src={productImage(r.itemName, r.family, null, own.get(r.offer.itemId))}
                          size="md"
                        />
                        <span className="min-w-0">
                          <LienOuTexte
                            href={canProduct ? `/stocks/produits/${r.offer.itemId}` : null}
                            className={`${PHONE_TAP} font-semibold hover:text-accent`}
                            title={r.itemName}
                            data-product-link
                          >
                            <span className="line-clamp-3 break-words">{r.itemName}</span>
                          </LienOuTexte>
                          {r.family && <p className="text-xs text-muted">{r.family}</p>}
                          {/* Tour 13 (v0.865) : nom de produit sur 3 lignes au plus, fournisseur sur 2 (noms de 80 caractères). */}
                          <p className="line-clamp-2 text-xs text-muted md:hidden" data-mercuriale-phone-supplier>
                            {r.supplierName}
                          </p>
                          {count > 1 && (
                            <Link
                              href={`/achats/mercuriales?vue=references&q=${encodeURIComponent(r.itemName)}`}
                              className="-mb-3 -mt-2 inline-flex min-h-11 items-center text-xs font-medium text-accent md:hidden"
                              data-phone-offers-link
                            >
                              {count} offres{hidden ? ` · ${hidden} masquée${hidden > 1 ? "s" : ""}` : ""}
                            </Link>
                          )}
                        </span>
                      </span>
                    </td>
                    <td className="num px-3 py-3">
                      <span className="font-semibold">
                        {r.normalized ? `${formatUnitPrice(r.normalized)} ${per(r.base.label)}` : "Donnée manquante"}
                      </span>
                      <p className="text-xs text-muted">{packPrice(r.offer, r.base.unit)}</p>
                    </td>
                    <td className="px-3 py-3 max-md:hidden">
                      <span className="flex items-center gap-2">
                        <SupplierAvatar
                          id={r.offer.supplierId}
                          name={r.supplierName}
                          logo={logos.get(r.offer.supplierId) ?? null}
                          size="sm"
                        />
                        {r.supplierName}
                      </span>
                    </td>
                    <td className="num px-3 py-3 text-right max-md:hidden">
                      {count > 1 ? (
                        <Link
                          href={`/achats/mercuriales?vue=references&q=${encodeURIComponent(r.itemName)}`}
                          title="Voir les offres, masquer la plus chère dans Commandes"
                          data-offers-link
                        >
                          <Badge tone="info">
                            {count} offres{hidden ? ` · ${hidden} masquée${hidden > 1 ? "s" : ""}` : ""}
                          </Badge>
                        </Link>
                      ) : (
                        <span className="text-muted">1</span>
                      )}
                    </td>
                  </tr>
                ))
              : pageRows.map((r) => (
                  <tr key={r.offer.id} className="border-b border-border last:border-0">
                    <OfferCheckCell id={r.offer.id} label={r.offer.label ?? r.itemName} />
                    {/* Largeur minimale : au téléphone le nom tombait à 48 px (« Prod / uit »), audit 23/12. Tour 12
                            (v0.859) : au téléphone, prix, fournisseur, conditionnement et date passent sous le nom, les
                            boutons Masquer et Supprimer restent à l'écran (ils sortaient à droite). */}
                    <td className="px-4 py-3 max-md:min-w-0 max-md:flex-1 max-md:pr-14 md:min-w-56">
                      <span className="flex items-center gap-3">
                        <ProductThumb
                          src={productImage(r.itemName, r.family, null, own.get(r.offer.itemId))}
                          size="md"
                        />
                        <span className="min-w-0">
                          <LienOuTexte
                            href={
                              canProduct
                                ? `/stocks/produits/${r.offer.itemId}?offre=${r.offer.id}#offre-${r.offer.id}`
                                : null
                            }
                            className={`${PHONE_TAP} font-medium hover:text-accent`}
                            title={r.offer.label ?? r.itemName}
                            data-offer-link
                          >
                            <span className="line-clamp-3 break-words">{r.offer.label ?? r.itemName}</span>
                          </LienOuTexte>
                          <p className="text-xs text-muted">
                            {[r.offer.supplierRef, r.offer.label ? r.itemName : null].filter(Boolean).join(" · ")}
                          </p>
                          <p className="text-xs text-muted md:hidden" data-mercuriale-phone-offer>
                            <span className="font-semibold text-fg">
                              {r.normalized
                                ? `${formatUnitPrice(r.normalized)} ${per(r.base.label)}`
                                : "Donnée manquante"}
                            </span>
                            {[
                              "",
                              packPrice(r.offer, r.base.unit),
                              r.supplierName,
                              day(r.offer.priceDate),
                              vatText(r.vatRate),
                            ]
                              .filter((x) => x !== null)
                              .join(" · ")}
                          </p>
                          {r.offer.hiddenAt && (
                            <p className="md:hidden">
                              <Badge tone="warning">Masqué dans Commandes</Badge>
                            </p>
                          )}
                        </span>
                      </span>
                    </td>
                    <td className="num px-3 py-3 max-md:hidden">
                      <span className="font-semibold">
                        {r.normalized ? `${formatUnitPrice(r.normalized)} ${per(r.base.label)}` : "Donnée manquante"}
                      </span>
                      <p className="text-xs text-muted">{packPrice(r.offer, r.base.unit)}</p>
                    </td>
                    <td className="px-3 py-3 max-md:hidden">
                      <span className="flex items-center gap-2">
                        <SupplierAvatar
                          id={r.offer.supplierId}
                          name={r.supplierName}
                          logo={logos.get(r.offer.supplierId) ?? null}
                          size="sm"
                        />
                        {r.supplierName}
                      </span>
                    </td>
                    <td className="num px-3 py-3 text-xs max-md:hidden">
                      1 conditionnement = {unitCount(r.offer.contentQuantity, r.offer.contentUnit)}
                      <span className="block text-muted">{vatText(r.vatRate)}</span>
                    </td>
                    <td className="px-3 py-3 text-xs text-muted max-md:hidden">
                      {day(r.offer.priceDate)}
                      {r.offer.hiddenAt && (
                        <p data-offer-hidden>
                          <Badge tone="warning">Masqué dans Commandes</Badge>
                        </p>
                      )}
                    </td>
                    {canDelete && (
                      <td className="px-3 py-3 text-right max-md:basis-full max-md:py-0 max-md:pl-24">
                        <RowActions label={`Masquer ou supprimer ${r.offer.label ?? r.itemName}`}>
                          <div className="flex flex-wrap items-center justify-end gap-x-3 max-md:justify-start">
                            {perRestaurant && r.offer.platformOfferId ? (
                              <OfferHiddenRestaurants
                                offerId={r.offer.platformOfferId}
                                clients={perRestaurant.clients}
                                hidden={perRestaurant.hiddenByOffer.get(r.offer.platformOfferId) ?? []}
                                label={r.offer.label ?? r.itemName}
                              />
                            ) : (
                              <ActionForm
                                action={setOfferHiddenAction}
                                submit={r.offer.hiddenAt ? "Afficher" : "Masquer"}
                                hidden={{ id: r.offer.id, hidden: r.offer.hiddenAt ? "0" : "1" }}
                                buttonClass="text-xs font-medium text-muted hover:text-fg hover:underline"
                                className="space-y-0"
                              />
                            )}
                            {canDeleteShared && (
                              <ActionForm
                                action={archiveOfferAction}
                                submit="Supprimer"
                                hidden={{ id: r.offer.id }}
                                buttonClass="text-xs font-medium text-danger hover:underline"
                                confirm={`Supprimer « ${r.offer.label ?? r.itemName} » de la mercuriale ${deNom(r.supplierName)} ? Il ne sera plus proposé chez ce fournisseur dans Commandes ; les commandes passées restent intactes.`}
                                className="space-y-0"
                              />
                            )}
                            {canDeleteShared && (
                              <ActionForm
                                action={deleteProductAction}
                                submit="Supprimer le produit"
                                hidden={{ itemId: r.offer.itemId }}
                                buttonClass="text-xs font-medium text-danger hover:underline"
                                confirm={`Supprimer le produit « ${r.itemName} » chez tous les fournisseurs ? Il disparaît des mercuriales et de Commandes ; commandes, factures et historique des prix restent intacts, et il se réactive depuis sa fiche produit.`}
                                className="space-y-0"
                              />
                            )}
                          </div>
                        </RowActions>
                      </td>
                    )}
                  </tr>
                ))}
          </tbody>
        </table>
      </div>
    </MaybeBulk>
  );
}
