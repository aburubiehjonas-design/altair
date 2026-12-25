import { LienOuTexte } from "@/components/ui/lien-ou-texte";
import { unitCount } from "@/lib/format/quantite";
import type { Metadata } from "next";
import type { ComponentProps, ReactNode } from "react";
import { searchRank } from "@/lib/purchasing/product-search";
import { LiveSearchInput } from "@/components/purchasing/live-search";
import Link from "next/link";
import { ProductThumb } from "@/components/purchasing/module-header";
import { familyKey, productImage } from "@/lib/purchasing/product-images";
import { ArrowLeft, ArrowRight, MoreHorizontal, Pencil, Search, Upload } from "lucide-react";
import { listFamilyIcons } from "@/lib/services/platform/platform-family-icons";
import { listFamilySettings } from "@/lib/services/purchasing/purchase-families";
import { familyVisual, orderFamilies } from "@/lib/purchasing/family-settings";
import { ShowAllLink } from "@/components/ui/pager";
import { cn } from "@/components/ui/cn";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { coversAllEstablishments } from "@/lib/services/core/scope";
import { listAllOffers } from "@/lib/services/purchasing/supplier-offers";
import { listSuppliers } from "@/lib/services/purchasing/purchases-fournisseurs";
import { suppliersWithLogo } from "@/lib/services/purchasing/supplier-directory";
import { itemDisplayPhotos } from "@/lib/services/purchasing/product-photo-library";
import { D, formatEUR, formatUnitPrice, Money } from "@/lib/finance";
import { SupplierAvatar } from "@/components/purchasing/supplier-avatar";
import { StatusTabs } from "@/components/purchasing/status-tabs";
import { Badge, EmptyState, PageHeader, Select, buttonClass } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { archiveOfferAction, archiveSupplierOffersAction, deleteProductAction, setOfferHiddenAction } from "../actions";
import { MercurialeFiltersForm } from "./filters-form";
import { offerHiddenRestaurants, platformPurchasingRole } from "@/lib/services/platform/platform-catalog";
import { OfferHiddenRestaurants } from "@/components/purchasing/offer-hidden-restaurants";
import { MercurialeExport } from "@/components/purchasing/mercuriale-export";
import { familyOf } from "@/lib/purchasing/mercuriale-export";
import { OfferBulkSelection, OfferCheckCell, OfferCheckHead } from "@/components/purchasing/offer-bulk";
import { PRODUCT_CATEGORIES } from "@/lib/stock/inventory-groups";
import { productsWithoutVat } from "@/lib/services/purchasing/product-vat-fill";
import { FillVat } from "./fill-vat";
import { PRODUCT_VAT_OPTIONS, vatLabel } from "@/lib/purchasing/product-vat";
import { param } from "@/lib/web/params";

export const metadata: Metadata = { title: "Mercuriales" };
/** Lignes par page (v0.257, demande du porteur) : 50, avec Précédent · n / N · Suivant. */
const PAGE = 50;
const day = (d: string | null) => (d ? d.split("-").reverse().join("/") : "date inconnue");

/**
 * Mercuriales (v0.196) : les prix de chaque fournisseur. Onglet Produits = le meilleur prix de chaque produit ramené au kg, au litre
 * ou à l'unité ; onglet Références = chaque ligne de mercuriale (référence, conditionnement, prix). Dépôt d'un fichier par fournisseur.
 * v0.357 : un clic sur un produit ou une référence ouvre la fiche produit complète (/stocks/produits/[id]), où tout se modifie.
 */
// Tour 12 (v0.859) : au téléphone, une ligne de la vue Références devient un bloc : case, nom (avec prix, fournisseur et
// date dessous), puis les boutons Masquer et Supprimer sur leur propre ligne.
const PHONE_ROWS =
  "max-md:block max-md:[&_thead]:block max-md:[&_tbody]:block max-md:[&_tr]:flex max-md:[&_tr]:flex-wrap max-md:[&_tr]:items-start max-md:[&_tbody_tr]:relative";
/** Prix du conditionnement ; rien si c'est « 1 kg » d'un prix au kilo : le même prix s'affichait deux fois. */
const packPrice = (o: { priceHt: string; contentQuantity: string; contentUnit: string }, base: string) =>
  o.contentUnit === base && new D(o.contentQuantity).eq(1)
    ? null
    : `${formatEUR(Money.of(o.priceHt))} / ${unitCount(o.contentQuantity, o.contentUnit)}`;

const vatText = (rate: string | null) => (rate === null ? vatLabel(null) : `TVA ${vatLabel(rate)}`);
/** Nom touchable au téléphone : 44 px de haut au moins, pris sur les marges de la ligne, sans allonger la liste. */
const PHONE_TAP = "block max-md:relative max-md:-my-3 max-md:py-3";

export default async function MercurialesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("purchases.view");
  // Tour 15 (v0.872) : « ?q=a&q=b » donnait un tableau et « .trim() » plantait ; un seul texte par paramètre.
  const sp = Object.fromEntries(Object.entries(await searchParams).map(([k, v]) => [k, param(v) || undefined])) as {
    vue?: string;
    q?: string;
    fournisseur?: string;
    famille?: string;
    page?: string;
    tva?: string;
  };
  const view = sp.vue === "references" ? "references" : "produits";
  const q = (sp.q ?? "").trim();
  const canImport = hasPermission(s.ctx, "stock.manage");
  const [offers, suppliers, logos, own, familyIcons, familySettings, noVat] = await Promise.all([
    listAllOffers(s.ctx),
    listSuppliers(s.ctx),
    suppliersWithLogo(s.ctx),
    itemDisplayPhotos(s.ctx),
    listFamilyIcons(),
    listFamilySettings(s.ctx),
    canImport ? productsWithoutVat(s.ctx) : null,
  ]);
  const per = (label: string) => label.replace(/^par /, "/ ");
  const canProduct = hasPermission(s.ctx, "stock.view");
  const canDelete = hasPermission(s.ctx, "purchases.manage");
  // Toute la mercuriale, ou un produit chez tous ses fournisseurs : ce que tous les établissements utilisent (C13-015).
  const canDeleteShared = canDelete && (await coversAllEstablishments(s.ctx));
  // Même droit que l'écran Catégories (stock.manage ou purchases.manage) : le crayon n'était montré qu'avec stock.manage.
  const canEditCategories = canImport || canDelete;
  const chosen = sp.fournisseur ? suppliers.find((x) => x.id === sp.fournisseur) : undefined;
  const chosenCount = chosen ? offers.filter((o) => o.offer.supplierId === chosen.id).length : 0;
  const blankOnly = sp.tva === "aucune";
  const matching = offers
    .filter(
      (o) =>
        (!blankOnly || o.vatRate === null) &&
        (!sp.fournisseur || o.offer.supplierId === sp.fournisseur) &&
        (!q ||
          searchRank(
            o.itemName,
            `${o.supplierName} ${o.offer.supplierRef ?? ""} ${o.offer.label ?? ""} ${o.family ?? ""}`,
            q,
          ) !== null),
    )
    // Recherche par début de mot, comme Commander ; les produits dont le nom commence par la saisie d'abord.
    .sort(
      (a, b) =>
        (q ? (searchRank(a.itemName, null, q) === 0 ? 0 : 1) : 0) -
        (q ? (searchRank(b.itemName, null, q) === 0 ? 0 : 1) : 0),
    );
  // Catégories (v0.257) : les familles des produits, comme dans Commander ; « Autres » pour ceux qui n'en ont pas.
  const famOf = (f: string | null) => f ?? "Autres";
  const famCount = new Map<string, Set<string>>();
  for (const r of matching) {
    const k = famOf(r.family);
    const set = famCount.get(k) ?? new Set<string>();
    set.add(view === "produits" ? r.offer.itemId : r.offer.id);
    famCount.set(k, set);
  }
  // Ordre choisi par le restaurant (v0.356), puis alphabétique ; « Autres » toujours à la fin.
  const families = orderFamilies([...famCount.keys()], familySettings);
  const famille = sp.famille && famCount.has(sp.famille) ? sp.famille : null;
  const rows = famille ? matching.filter((r) => famOf(r.family) === famille) : matching;
  const byItem = new Map<string, typeof rows>();
  for (const r of rows) {
    const l = byItem.get(r.offer.itemId);
    if (l) l.push(r);
    else byItem.set(r.offer.itemId, [r]);
  }
  const products = [...byItem.values()].map((list) => {
    const sorted = [...list].sort(
      (a, b) =>
        Number(!!a.offer.hiddenAt) - Number(!!b.offer.hiddenAt) ||
        (a.normalized && b.normalized ? a.normalized.comparedTo(b.normalized) : a.normalized ? -1 : 1),
    );
    return { best: sorted[0]!, count: list.length, hidden: list.filter((x) => x.offer.hiddenAt).length };
  });
  const total = view === "produits" ? products.length : rows.length;
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const current = Math.min(Math.max(1, Number.parseInt(sp.page ?? "1", 10) || 1), pages);
  // « Tout afficher » (v0.315, demande du porteur) : toutes les lignes sur une seule page.
  const showAll = sp.page === "tout";
  const pageProducts = showAll ? products : products.slice((current - 1) * PAGE, current * PAGE);
  const pageRows = showAll ? rows : rows.slice((current - 1) * PAGE, current * PAGE);
  // Masquer par restaurant (v0.262) : pour un prix venu de la Base Achats, l'administration choisit les restaurants concernés.
  const baseIds =
    view === "references" && canDelete
      ? pageRows.map((r) => r.offer.platformOfferId).filter((x): x is string => !!x)
      : [];
  const perRestaurant =
    baseIds.length && (await platformPurchasingRole(s.user.id))
      ? await offerHiddenRestaurants(s.user.id, baseIds)
      : null;
  const link = (o: { vue?: string; famille?: string | null; page?: number | "tout" }) => {
    const u = new URLSearchParams();
    const v = o.vue ?? view;
    if (v === "references") u.set("vue", "references");
    if (sp.fournisseur) u.set("fournisseur", sp.fournisseur);
    if (sp.q) u.set("q", sp.q);
    if (blankOnly) u.set("tva", "aucune");
    const f = o.famille === undefined ? famille : o.famille;
    if (f) u.set("famille", f);
    if (o.page === "tout" || (o.page && o.page > 1)) u.set("page", String(o.page));
    const qs = u.toString();
    return `/achats/mercuriales${qs ? `?${qs}` : ""}`;
  };
  const href = (v: string) => link({ vue: v, famille: null });
  // Actions en lot (v0.425) : onglet Références, pour qui peut masquer/supprimer ou ranger les produits.
  const bulk = view === "references" && (canDelete || canEditCategories);
  const famByKey = new Map<string, string>();
  for (const f of [...Object.values(familySettings).map((x) => x.family), ...offers.map((o) => o.family)])
    if (f && !famByKey.has(familyKey(f))) famByKey.set(familyKey(f), f);
  const bulkFamilies = orderFamilies([...famByKey.values()], familySettings).filter((f) => f !== "Autres");
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Achats"
        title="Mercuriales"
        actions={
          canImport || offers.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              {/* v0.351 : un seul bouton « Exporter » (fournisseur, catégorie ou tout ; Excel, CSV ou PDF). */}
              {offers.length > 0 && (
                <MercurialeExport
                  key={`${chosen?.id}|${famille}|${view}`}
                  view={view}
                  q={sp.q?.trim() || null}
                  supplierId={chosen?.id ?? null}
                  family={famille}
                  suppliers={suppliers
                    .filter((x) => offers.some((o) => o.offer.supplierId === x.id))
                    .map((x) => ({ id: x.id, name: x.name }))}
                  families={[...new Set(offers.map((o) => familyOf(o.family)))].sort(
                    (a, b) => (a === "Autres" ? 1 : 0) - (b === "Autres" ? 1 : 0) || a.localeCompare(b, "fr"),
                  )}
                />
              )}
              {canImport && (
                <>
                  {/* v0.336 : chaque restaurant crée lui-même ses produits et ses fournisseurs. */}
                  <Link
                    href="/stocks/produits/nouveau"
                    className={buttonClass("secondary", "sm") + " h-10"}
                    data-new-product
                  >
                    Nouveau produit
                  </Link>
                  {/* v0.694 : mercuriales envoyées par les fournisseurs à l'adresse ALTAIR du restaurant ou du groupe. */}
                  <Link
                    href="/achats/mercuriales/recues"
                    className={buttonClass("secondary", "sm") + " h-10"}
                    data-mercuriales-recues-link
                  >
                    Reçues par e-mail
                  </Link>
                  {/* v0.353 : un ZIP d'images, chacune posée sur le produit qui porte son nom. */}
                  <Link
                    href="/achats/mercuriales/photos"
                    className={buttonClass("secondary", "sm") + " h-10"}
                    data-photo-lot-link
                  >
                    Photos en lot
                  </Link>
                  {/* Importer (Jonas, 13/12/2026) : Excel, photo ou PDF, fournisseur choisi ou reconnu tout seul. */}
                  {suppliers.length ? (
                    <Link
                      href={`/achats/mercuriales/importer${chosen ? `?fournisseur=${chosen.id}` : ""}`}
                      className={buttonClass("primary", "sm") + " h-10"}
                      data-mercuriale-import
                    >
                      <Upload className="h-4 w-4" /> Importer
                    </Link>
                  ) : (
                    <Link href="/fournisseurs?nouveau=1#nouveau" className={buttonClass("primary", "sm") + " h-10"}>
                      Créer un fournisseur
                    </Link>
                  )}
                </>
              )}
            </div>
          ) : undefined
        }
      />
      <StatusTabs
        label="Vue"
        active={view}
        items={[
          { key: "produits", label: "Produits", count: byItem.size, href: href("produits") },
          { key: "references", label: "Références fournisseurs", count: rows.length, href: href("references") },
        ]}
      />
      {noVat && (
        <FillVat
          {...noVat}
          toChoose={offers.filter((o) => o.vatRate === null).length}
          listed={blankOnly && view === "references"}
        />
      )}
      <MercurialeFiltersForm>
        {view === "references" && <input type="hidden" name="vue" value="references" />}
        {blankOnly && <input type="hidden" name="tva" value="aucune" />}
        {famille && <input type="hidden" name="famille" value={famille} />}
        <Select
          name="fournisseur"
          defaultValue={sp.fournisseur ?? ""}
          className="h-11 text-meta"
          aria-label="Fournisseur"
        >
          <option value="">Tous les fournisseurs</option>
          {suppliers.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </Select>
        <label className="relative min-w-60 flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
            aria-hidden
          />
          <span className="sr-only">Produit, référence, fournisseur</span>
          <LiveSearchInput
            label="Produit, référence, fournisseur"
            placeholder="Produit, référence, fournisseur…"
            className="h-11 w-full rounded-full border border-border bg-surface pl-9 pr-4 text-sm shadow-xs placeholder:text-muted"
          />
        </label>
      </MercurialeFiltersForm>
      {!chosen && canDelete && offers.length > 0 && (
        <p className="mb-4 text-xs text-muted" data-mercuriale-delete-hint>
          Pour supprimer toute la mercuriale d&apos;un fournisseur, choisissez-le dans la liste ci-dessus (ou ouvrez sa
          fiche).
        </p>
      )}
      {chosen && canDeleteShared && chosenCount > 0 && (
        <div
          className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-surface px-4 py-3 text-sm"
          data-mercuriale-delete
        >
          <span>
            Mercuriale de <strong>{chosen.name}</strong> : {chosenCount} ligne{chosenCount > 1 ? "s" : ""}.
          </span>
          <ActionForm
            action={archiveSupplierOffersAction}
            submit="Supprimer toute la mercuriale"
            hidden={{ supplierId: chosen.id }}
            buttonClass="text-sm font-semibold text-danger hover:underline"
            confirm={`Supprimer toute la mercuriale de ${chosen.name} (${chosenCount} ligne${chosenCount > 1 ? "s" : ""}) ? Les commandes, réceptions et factures passées restent intactes.`}
            className="space-y-0"
          />
        </div>
      )}
      {(families.length > 1 || canEditCategories) && (
        <nav
          aria-label="Catégories"
          className="-mx-1 mb-4 flex gap-2 overflow-x-auto px-1 pb-1"
          data-mercuriale-families
        >
          {/* v0.356 : en tête de la rangée, toujours visible même avec beaucoup de catégories. */}
          {/* v0.419 : bouton nommé « Catégories », visible même avec une seule catégorie (ou aucune) et pour qui gère les achats. */}
          {canEditCategories && (
            <Link
              href="/achats/mercuriales/categories"
              title="Ajouter, déplacer, renommer, supprimer les catégories, changer leur icône ou image"
              data-edit-categories
              className="flex h-11 shrink-0 items-center gap-2 rounded-full border border-border bg-surface px-4 text-sm font-semibold text-fg hover:border-accent"
            >
              <Pencil className="h-4 w-4 text-muted" aria-hidden />
              Catégories
            </Link>
          )}
          {[
            {
              key: null as string | null,
              label: "Toutes",
              count: view === "produits" ? new Set(matching.map((r) => r.offer.itemId)).size : matching.length,
            },
            ...families.map((f) => ({ key: f as string | null, label: f, count: famCount.get(f)!.size })),
          ].map((c) => (
            <Link
              key={c.label}
              href={link({ famille: c.key })}
              aria-current={famille === c.key ? "page" : undefined}
              className={cn(
                "flex h-11 shrink-0 items-center gap-2 rounded-full border pr-3.5 text-sm font-semibold",
                c.key && c.key !== "Autres" ? "pl-1.5" : "pl-4",
                famille === c.key ? "border-accent bg-accent text-white" : "border-border bg-surface",
              )}
            >
              {c.key && c.key !== "Autres" && (
                <ProductThumb src={familyVisual(c.key, familySettings, familyIcons)} size="sm" />
              )}
              {c.label}
              <span
                className={cn(
                  "num rounded-full px-2 py-0.5 text-xs",
                  famille === c.key ? "bg-white/90 text-accent" : "bg-surface-2 text-muted",
                )}
              >
                {c.count}
              </span>
            </Link>
          ))}
        </nav>
      )}
      {!rows.length ? (
        <EmptyState title={offers.length ? "Rien ne correspond" : "Aucune mercuriale pour l'instant"}>
          Déposez le fichier de prix d&apos;un fournisseur (Excel, CSV ou PDF) : ALTAIR reconnaît vos produits et
          compare les prix au kg, au litre ou à l&apos;unité.
        </EmptyState>
      ) : (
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
                            {r.normalized
                              ? `${formatUnitPrice(r.normalized)} ${per(r.base.label)}`
                              : "Donnée manquante"}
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
                            {r.normalized
                              ? `${formatUnitPrice(r.normalized)} ${per(r.base.label)}`
                              : "Donnée manquante"}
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
                                    confirm={`Supprimer « ${r.offer.label ?? r.itemName} » de la mercuriale de ${r.supplierName} ? Il ne sera plus proposé chez ce fournisseur dans Commandes ; les commandes passées restent intactes.`}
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
      )}
      {pages > 1 && showAll && (
        <nav aria-label="Pages" className="flex justify-center py-6" data-mercuriale-pages>
          <ShowAllLink all={{ href: link({ page: "tout" }), active: true, pagedHref: link({}) }} />
        </nav>
      )}
      {pages > 1 && !showAll && (
        <nav aria-label="Pages" className="flex flex-wrap items-center justify-center gap-3 py-6" data-mercuriale-pages>
          {current > 1 ? (
            <Link href={link({ page: current - 1 })} className={buttonClass("secondary", "md") + " h-12 gap-1.5"}>
              <ArrowLeft className="h-5 w-5" aria-hidden />
              Précédent
            </Link>
          ) : (
            <span
              className={buttonClass("secondary", "md") + " pointer-events-none h-12 gap-1.5 opacity-40"}
              aria-disabled
            >
              <ArrowLeft className="h-5 w-5" aria-hidden />
              Précédent
            </span>
          )}
          <span className="num min-w-20 text-center text-body font-semibold" aria-current="page">
            {current} / {pages}
          </span>
          <ShowAllLink all={{ href: link({ page: "tout" }), active: false, pagedHref: link({}) }} />
          {current < pages ? (
            <Link href={link({ page: current + 1 })} className={buttonClass("secondary", "md") + " h-12 gap-1.5"}>
              Suivant
              <ArrowRight className="h-5 w-5" aria-hidden />
            </Link>
          ) : (
            <span
              className={buttonClass("secondary", "md") + " pointer-events-none h-12 gap-1.5 opacity-40"}
              aria-disabled
            >
              Suivant
              <ArrowRight className="h-5 w-5" aria-hidden />
            </span>
          )}
        </nav>
      )}
    </>
  );
}

/** Le mode « Sélectionner » n'enveloppe la table que dans l'onglet Références. */
function MaybeBulk({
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
function RowActions({ label, children }: { label: string; children: ReactNode }) {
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
