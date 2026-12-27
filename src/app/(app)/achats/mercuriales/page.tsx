import { deNom } from "@/lib/format/lieu";
import type { Metadata } from "next";
import { LiveSearchInput } from "@/components/purchasing/live-search";
import Link from "next/link";
import { ProductThumb } from "@/components/purchasing/module-header";
import { ArrowLeft, ArrowRight, Pencil, Search, Upload } from "lucide-react";
import { familyVisual } from "@/lib/purchasing/family-settings";
import { ShowAllLink } from "@/components/ui/pager";
import { cn } from "@/components/ui/cn";
import { requirePage } from "@/lib/auth/session";
import { StatusTabs } from "@/components/purchasing/status-tabs";
import { EmptyState, PageHeader, Select, buttonClass } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { archiveSupplierOffersAction } from "../actions";
import { MercurialeFiltersForm } from "./filters-form";
import { MercurialeExport } from "@/components/purchasing/mercuriale-export";
import { familyOf } from "@/lib/purchasing/mercuriale-export";
import { FillVat } from "./fill-vat";
import { nombre } from "@/lib/format/nombre";
import { ALL_MAX } from "@/lib/purchasing/mercuriale-pages";
import { mercurialesData } from "./mercuriales-donnees";
import { MercurialesTable } from "./mercuriales-tableau";
import { closeNote } from "@/lib/purchasing/product-search";

export const metadata: Metadata = { title: "Mercuriales" };

export default async function MercurialesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("purchases.view");
  const {
    beyond,
    blankOnly,
    bulk,
    bulkFamilies,
    byItem,
    canDelete,
    canDeleteShared,
    canEditCategories,
    canImport,
    canProduct,
    chosen,
    chosenCount,
    current,
    famCount,
    families,
    famille,
    familyIcons,
    familySettings,
    href,
    link,
    logos,
    matching,
    close,
    noVat,
    offers,
    own,
    pageProducts,
    pageRows,
    pages,
    per,
    perRestaurant,
    rows,
    showAll,
    sp,
    suppliers,
    view,
  } = await mercurialesData(s, searchParams);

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
        <label className="relative min-w-[min(15rem,100%)] flex-1">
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
            Mercuriale <strong>{deNom(chosen.name)}</strong> : {chosenCount} ligne{chosenCount > 1 ? "s" : ""}.
          </span>
          <ActionForm
            action={archiveSupplierOffersAction}
            submit="Supprimer toute la mercuriale"
            hidden={{ supplierId: chosen.id }}
            buttonClass="text-sm font-semibold text-danger hover:underline"
            confirm={`Supprimer toute la mercuriale ${deNom(chosen.name)} (${chosenCount} ligne${chosenCount > 1 ? "s" : ""}) ? Les commandes, réceptions et factures passées restent intactes.`}
            className="space-y-0"
          />
        </div>
      )}
      {(families.length > 1 || canEditCategories) && (
        <nav
          aria-label="Catégories de produits"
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
      {close && rows.length > 0 && (
        <p role="status" className="mb-3 text-sm text-warning" data-close-names>
          {closeNote(sp.q ?? "")}
        </p>
      )}
      {!rows.length ? (
        <EmptyState title={offers.length ? "Rien ne correspond" : "Aucune mercuriale pour l'instant"}>
          Déposez le fichier de prix d&apos;un fournisseur (Excel, CSV ou PDF) : ALTAIR reconnaît vos produits et
          compare les prix au kg, au litre ou à l&apos;unité.
        </EmptyState>
      ) : (
        <MercurialesTable
          bulk={bulk}
          bulkFamilies={bulkFamilies}
          canDelete={canDelete}
          canDeleteShared={canDeleteShared}
          canEditCategories={canEditCategories}
          canImport={canImport}
          canProduct={canProduct}
          logos={logos}
          own={own}
          pageProducts={pageProducts}
          pageRows={pageRows}
          per={per}
          perRestaurant={perRestaurant}
          rows={rows}
          view={view}
        />
      )}
      {beyond > 0 && (
        <p className="pt-6 text-center text-sm text-muted" data-mercuriale-beyond>
          Les {nombre(ALL_MAX)} premières lignes sont affichées, il en reste {nombre(beyond)}. Choisissez une catégorie
          ou un fournisseur, revenez aux pages, ou exportez toute la mercuriale.
        </p>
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
