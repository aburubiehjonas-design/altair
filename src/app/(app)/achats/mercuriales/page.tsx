import type { Metadata } from "next";
import { LiveSearchInput } from "@/components/purchasing/live-search";
import { LienIci } from "@/components/ui/lien-ici";
import { Search } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { StatusTabs } from "@/components/purchasing/status-tabs";
import { EmptyState, PageHeader, Select } from "@/components/ui/primitives";
import { MercurialeFiltersForm } from "./filters-form";
import { FillVat } from "./fill-vat";
import { nombre } from "@/lib/format/nombre";
import { ALL_MAX } from "@/lib/purchasing/mercuriale-pages";
import { ActionsMercuriales } from "./mercuriales-actions";
import { mercurialesData } from "./mercuriales-donnees";
import { FamillesMercuriales } from "./mercuriales-familles";
import { PagesMercuriales } from "./mercuriales-pages";
import { SuppressionMercuriale } from "./mercuriales-suppression";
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
    partial,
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
            <ActionsMercuriales {...{ canImport, chosen, famille, offers, sp, suppliers, view }} />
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
      <SuppressionMercuriale {...{ canDelete, canDeleteShared, chosen, chosenCount, offers }} />
      {(families.length > 1 || canEditCategories) && (
        <FamillesMercuriales
          {...{ canEditCategories, famCount, families, famille, familyIcons, familySettings, link, matching, view }}
        />
      )}
      {close && rows.length > 0 && (
        <p role="status" className="mb-3 text-sm text-warning" data-close-names>
          {closeNote(sp.q ?? "")}
        </p>
      )}
      {!rows.length ? (
        <EmptyState title={offers.length ? "Rien ne correspond" : "Aucune mercuriale pour l'instant"}>
          {offers.length ? (
            <LienIci href="/achats/mercuriales" className="underline">
              Voir toute la mercuriale
            </LienIci>
          ) : (
            "Déposez le fichier de prix d'un fournisseur (Excel, CSV ou PDF) : ALTAIR reconnaît vos produits et compare les prix au kg, au litre ou à l'unité."
          )}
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
          partial={partial}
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
      <PagesMercuriales {...{ current, link, pages, showAll }} />
    </>
  );
}
