import { Img } from "@/components/ui/img";
import { notFound } from "next/navigation";
import { Search } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { BASE_ACHATS_ACTIVE } from "@/lib/purchasing/central";
import Link from "next/link";
import {
  listCatalog,
  listCatalogManagers,
  listCatalogSuppliers,
  platformPurchasingRole,
} from "@/lib/services/platform/platform-catalog";
import { PURCHASE_UNITS } from "@/lib/services/purchasing/purchases";
import { D } from "@/lib/finance";
import { ActionForm } from "@/components/ui/action-form";
import { PRODUCT_VAT_OPTIONS, vatLabel, vatOptionValue } from "@/lib/purchasing/product-vat";
import { Badge, Card, CardTitle, EmptyState, Input, Label, PageHeader, Select } from "@/components/ui/primitives";
import { PlatformTabs } from "../tabs";
import { SuppliersView } from "./suppliers-view";
import { OfferEditor } from "./offer-editor";
import { FamilySelect } from "@/components/ui/family-select";
import { listFamilyIcons } from "@/lib/services/platform/platform-family-icons";
import { familyIcon, familyIconName, familyKey } from "@/lib/purchasing/product-images";
import { FAMILY_ICON_CHOICES } from "@/lib/purchasing/family-icons";
import { FamilyIcons } from "./family-icons";
import { BULK_FORM, BulkFamily } from "./bulk-family";
import { ShowAllLink } from "@/components/ui/pager";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { cutoutStats } from "@/lib/services/purchasing/product-photo-store";
import { cutoutAvailable } from "@/lib/images/cutout";
import {
  createCatalogItemAction,
  cutoutPhotosAction,
  fillCatalogVatAction,
  deleteCatalogItemAction,
  importCatalogAction,
  setCatalogItemHiddenAction,
  setCatalogManagerAction,
  updateCatalogItemAction,
} from "./actions";
import { platformMetadata } from "@/app/(app)/plateforme/metadata";

export const generateMetadata = platformMetadata("Administration ALTAIR · Base Achats");
export const dynamic = "force-dynamic";

const CATEGORY_LABEL = {
  food: "Alimentaire",
  beverage: "Boissons",
  cleaning_maintenance: "Entretien",
  other: "Autre",
} as const;
const NO_FAMILY = "Sans famille";
const PAGE_SIZE = 20;
const qty = (v: string) => new D(v).toDecimalPlaces(3).toString().replace(".", ",");

type Item = {
  id?: string;
  name?: string;
  unit?: string;
  category?: string;
  family?: string | null;
  packLabel?: string | null;
  packSize?: string | null;
  vatRate?: string | null;
};
function ItemFields({ item, prefix, families }: { item?: Item; prefix: string; families: string[] }) {
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <div className="sm:col-span-2">
        <Label htmlFor={`${prefix}-name`} required>
          Produit
        </Label>
        <Input
          id={`${prefix}-name`}
          name="name"
          required
          maxLength={120}
          defaultValue={item?.name ?? ""}
          placeholder="Ex. Tomate grappe"
        />
      </div>
      <div>
        <Label htmlFor={`${prefix}-unit`} required>
          Unité
        </Label>
        <Select id={`${prefix}-unit`} name="unit" defaultValue={item?.unit ?? "kg"}>
          {PURCHASE_UNITS.map((u) => (
            <option key={u} value={u}>
              {u}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <Label htmlFor={`${prefix}-family`}>Famille</Label>
        <FamilySelect id={`${prefix}-family`} families={families} defaultValue={item?.family ?? ""} />
      </div>
      <div>
        <Label htmlFor={`${prefix}-cat`}>Catégorie</Label>
        <Select id={`${prefix}-cat`} name="category" defaultValue={item?.category ?? "food"}>
          {Object.entries(CATEGORY_LABEL).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </Select>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <Label htmlFor={`${prefix}-pl`}>Colis</Label>
          <Input
            id={`${prefix}-pl`}
            name="packLabel"
            maxLength={40}
            defaultValue={item?.packLabel ?? ""}
            placeholder="Colis"
          />
        </div>
        <div>
          <Label htmlFor={`${prefix}-ps`}>Contenu</Label>
          <Input
            id={`${prefix}-ps`}
            name="packSize"
            inputMode="decimal"
            defaultValue={item?.packSize ? qty(item.packSize) : ""}
            placeholder="Ex. 5"
          />
        </div>
      </div>
      <div>
        <Label htmlFor={`${prefix}-vat`}>TVA</Label>
        <Select id={`${prefix}-vat`} name="vatRate" defaultValue={vatOptionValue(item?.vatRate)} data-vat-select>
          <option value="">À choisir</option>
          {PRODUCT_VAT_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
      </div>
    </div>
  );
}

/**
 * Base Achats commune (v0.226) : produits de départ de chaque nouvel abonné Achats, rangés par famille. Super-administrateur
 * ou responsable des achats de la plateforme (relu en base) ; « introuvable » pour tout autre compte.
 */
export default async function PlatformPurchasingPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string;
    famille?: string;
    masques?: string;
    vue?: string;
    page?: string;
    modifier?: string;
    ouvrir?: string;
    compte?: string;
    icones?: string;
  }>;
}) {
  const s = await requirePage();
  const role = await platformPurchasingRole(s.user.id);
  if (!role || !BASE_ACHATS_ACTIVE) notFound();
  const sp = await searchParams;
  const [{ items, subscribers, restaurantsPerItem }, managers, base, chosenIcons] = await Promise.all([
    listCatalog(s.user.id),
    role === "admin" ? listCatalogManagers(s.user.id) : Promise.resolve([]),
    listCatalogSuppliers(s.user.id, undefined, sp.compte ?? null),
    listFamilyIcons(),
  ]);
  const vue = sp.vue === "fournisseurs" ? "fournisseurs" : "produits";
  const familyNames = [...new Set(items.map((i) => i.family).filter((f): f is string => !!f))];
  const q = (sp.q ?? "").trim().toLowerCase();
  const families = [...new Set(items.map((i) => i.family ?? NO_FAMILY))].sort((a, b) =>
    a === NO_FAMILY ? 1 : b === NO_FAMILY ? -1 : a.localeCompare(b, "fr"),
  );
  const matching = items.filter(
    (i) => (!q || `${i.name} ${i.family ?? ""}`.toLowerCase().includes(q)) && (sp.masques === "1" || !i.hiddenAt),
  );
  const shown = matching.filter((i) => !sp.famille || (i.family ?? NO_FAMILY) === sp.famille);
  // Catégories (familles) avec leur nombre de produits, pour naviguer d'un clic (demande du porteur, 06/12/2026).
  const perFamily = new Map<string, number>();
  for (const i of matching) perFamily.set(i.family ?? NO_FAMILY, (perFamily.get(i.family ?? NO_FAMILY) ?? 0) + 1);
  // v0.242 : 20 produits par page (demande du porteur) et un seul formulaire de modification ouvert (900 produits donnaient 12 Mo de page : le clic semblait ne rien faire).
  const pages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Number.parseInt(sp.page ?? "1", 10) || 1));
  // « Tout afficher » (v0.315, demande du porteur du 10/12/2026) : tous les produits de la recherche ou de la famille.
  const showAll = sp.page === "tout";
  const pageRows = showAll ? shown : shown.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const groups = families
    .map((f) => ({ family: f, rows: pageRows.filter((i) => (i.family ?? NO_FAMILY) === f) }))
    .filter((g) => g.rows.length);
  const editing = sp.modifier ? (items.find((i) => i.id === sp.modifier) ?? null) : null;
  const link = (extra: Record<string, string | undefined>) => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries({
      q: sp.q,
      famille: sp.famille,
      masques: sp.masques,
      icones: sp.icones,
      page: showAll ? "tout" : page > 1 ? String(page) : undefined,
      ...extra,
    }))
      if (v) u.set(k, v);
    const qs = u.toString();
    return `/plateforme/achats${qs ? `?${qs}` : ""}`;
  };
  const pager = (where: "haut" | "bas") =>
    pages <= 1 ? null : (
      <nav
        aria-label={`Pages de la base (${where})`}
        className="flex flex-wrap items-center gap-1 pt-2"
        data-catalog-pages={where}
      >
        <span className="mr-2 text-sm text-muted">{shown.length} produits</span>
        {!showAll && (
          <>
            {page > 1 ? (
              <Link
                href={link({ page: page > 2 ? String(page - 1) : undefined, modifier: undefined })}
                aria-label="Page précédente"
                rel="prev"
                className="grid h-9 w-9 place-items-center rounded-lg border border-border bg-surface hover:border-accent"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden />
              </Link>
            ) : (
              <span
                aria-disabled="true"
                className="grid h-9 w-9 place-items-center rounded-lg border border-border/60 text-muted/60"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden />
              </span>
            )}
            {Array.from({ length: pages }, (_, k) => k + 1)
              .filter((n) => n === 1 || n === pages || Math.abs(n - page) <= 2)
              .map((n, k, arr) => [
                k > 0 && n - arr[k - 1]! > 1 ? (
                  <span key={`gap-${n}`} className="px-1 text-sm text-muted">
                    …
                  </span>
                ) : null,
                <Link
                  key={n}
                  href={link({ page: n > 1 ? String(n) : undefined, modifier: undefined })}
                  aria-current={n === page ? "page" : undefined}
                  className={
                    n === page
                      ? "grid h-9 min-w-9 place-items-center rounded-lg bg-accent px-2 text-sm font-semibold text-white"
                      : "grid h-9 min-w-9 place-items-center rounded-lg border border-border bg-surface px-2 text-sm hover:border-accent"
                  }
                >
                  {n}
                </Link>,
              ])}
            {page < pages ? (
              <Link
                href={link({ page: String(page + 1), modifier: undefined })}
                aria-label="Page suivante"
                rel="next"
                className="grid h-9 w-9 place-items-center rounded-lg border border-border bg-surface hover:border-accent"
              >
                <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
            ) : (
              <span
                aria-disabled="true"
                className="grid h-9 w-9 place-items-center rounded-lg border border-border/60 text-muted/60"
              >
                <ArrowRight className="h-4 w-4" aria-hidden />
              </span>
            )}
          </>
        )}
        <ShowAllLink
          className="ml-2 h-9 rounded-lg px-3 text-sm"
          all={{
            href: link({ page: "tout", modifier: undefined }),
            active: showAll,
            pagedHref: link({ page: undefined, modifier: undefined }),
          }}
        />
      </nav>
    );
  const hidden = items.filter((i) => i.hiddenAt).length;
  const noVat = items.filter((i) => i.vatRate === null).length;
  const stats = [
    { label: "Produits", value: items.length },
    { label: "Fournisseurs", value: base.suppliers.length },
    { label: "Prix", value: base.offers.length },
    { label: "Masqués", value: hidden + base.suppliers.filter((x) => x.hiddenAt).length },
    { label: "Abonnés Achats", value: subscribers },
  ];
  const view = (key: "produits" | "fournisseurs", label: string) => (
    <Link
      href={key === "produits" ? "/plateforme/achats" : "/plateforme/achats?vue=fournisseurs"}
      aria-current={vue === key ? "page" : undefined}
      className={
        vue === key
          ? "rounded-lg bg-surface px-3 py-1.5 text-sm font-semibold shadow-xs"
          : "rounded-lg px-3 py-1.5 text-sm font-medium text-muted hover:text-fg"
      }
    >
      {label}
    </Link>
  );
  return (
    <>
      <PageHeader title="Administration ALTAIR" />
      <PlatformTabs active="achats" />
      <p className="mb-5 max-w-3xl text-sm text-muted">
        La base de départ de chaque nouvel abonné Achats : produits, fournisseurs et prix. Un ajout arrive chez tous les
        abonnés ; une modification aussi, tant que le restaurant n&apos;a pas changé ce champ ou ce prix ; une
        suppression retire chez ceux qui ne l&apos;ont jamais utilisé. Masquer : n&apos;est plus proposé aux nouveaux.
      </p>
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-5" data-catalog-stats>
        {stats.map((x) => (
          <div
            key={x.label}
            className="rounded-[var(--radius-card)] border border-border bg-surface px-4 py-3 shadow-xs"
          >
            <p className="text-xs text-muted">{x.label}</p>
            <p className="num text-2xl font-semibold">{x.value}</p>
          </div>
        ))}
      </div>
      <div className="mb-6 grid gap-6 lg:grid-cols-2">
        <Card data-catalog-import>
          <CardTitle hint="Exports fournisseurs, planning, produits, références ou articles d'un logiciel d'achats (Excel ou CSV, 5 fichiers au plus)">
            Mettre à jour depuis un fichier
          </CardTitle>
          <ActionForm action={importCatalogAction} submit="Importer dans la base" pending="Import…" reset>
            <input
              type="file"
              name="files"
              multiple
              accept=".xlsx,.csv,.txt"
              aria-label="Fichiers à importer"
              className="block w-full text-sm file:mr-3 file:rounded-lg file:border file:border-border file:bg-surface file:px-3 file:py-2 file:text-sm"
            />
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="replace" value="1" className="mt-0.5 h-4 w-4 accent-[var(--accent)]" />{" "}
              <span>
                Remplacer l&apos;ancienne base : les produits absents de ces fichiers, et les prix absents des
                fournisseurs présents, sont supprimés
              </span>
            </label>
          </ActionForm>
        </Card>
        {vue === "produits" && (
          <Card data-catalog-new>
            <CardTitle>Ajouter un produit</CardTitle>
            <ActionForm action={createCatalogItemAction} submit="Ajouter à la base" reset>
              <ItemFields prefix="new" families={familyNames} />
            </ActionForm>
          </Card>
        )}
      </div>
      {vue === "produits" && noVat > 0 && (
        <Card className="mb-6" data-catalog-vat>
          <CardTitle hint="Alimentaire 5,5 %, boisson alcoolisée 20 %, autre boisson 5,5 %, entretien et autres 20 %. Chaque taux reste modifiable sur le produit.">
            TVA des produits
          </CardTitle>
          <p className="mb-3 text-sm">
            <span className="font-semibold text-warning">
              {noVat} produit{noVat > 1 ? "s" : ""} sans taux de TVA.
            </span>{" "}
            ALTAIR peut proposer un taux d&apos;après la catégorie et le nom ; vérifiez-le sur la facture du
            fournisseur.
          </p>
          <ActionForm action={fillCatalogVatAction} submit="Proposer la TVA des produits sans taux" pending="Calcul…" />
        </Card>
      )}
      {vue === "produits" && <PhotosCard />}
      <nav aria-label="Vue de la base" className="mb-4 inline-flex gap-1 rounded-xl bg-surface-2 p-1">
        {view("produits", "Produits")}
        {view("fournisseurs", "Fournisseurs et prix")}
      </nav>
      <form
        method="get"
        className="mb-4 flex flex-wrap items-center gap-3"
        role="search"
        aria-label="Rechercher dans la base"
      >
        {vue === "fournisseurs" && <input type="hidden" name="vue" value="fournisseurs" />}
        {vue === "fournisseurs" && sp.compte && <input type="hidden" name="compte" value={sp.compte} />}
        <label className="relative min-w-60 flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
            aria-hidden
          />
          <span className="sr-only">Rechercher un produit</span>
          <input
            name="q"
            defaultValue={sp.q ?? ""}
            placeholder={
              vue === "fournisseurs"
                ? "Rechercher un fournisseur ou une famille"
                : "Rechercher un produit ou une famille"
            }
            className="h-11 w-full rounded-full border border-border bg-surface pl-9 pr-4 text-sm shadow-xs placeholder:text-muted"
          />
        </label>
        {vue === "produits" && sp.famille && <input type="hidden" name="famille" value={sp.famille} />}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="masques" value="1" defaultChecked={sp.masques === "1"} className="h-4 w-4" />{" "}
          Afficher les masqués
        </label>
        <button
          type="submit"
          className="h-10 rounded-btn border border-border bg-surface px-4 text-sm font-medium hover:border-border-strong"
        >
          Filtrer
        </button>
      </form>
      {vue === "produits" && families.length > 1 && (
        <nav
          aria-label="Catégories de produits"
          className="mb-5 flex flex-wrap items-center gap-1.5"
          data-catalog-families
        >
          {[
            { key: "", label: "Toutes", n: matching.length },
            ...families.filter((f) => perFamily.has(f)).map((f) => ({ key: f, label: f, n: perFamily.get(f) ?? 0 })),
          ].map((c) => (
            <Link
              key={c.key || "_all"}
              href={link({ famille: c.key || undefined, page: undefined, modifier: undefined })}
              aria-current={(sp.famille ?? "") === c.key ? "page" : undefined}
              className={`inline-flex items-center gap-1.5 rounded-full py-1.5 pr-3 text-xs ${c.key ? "pl-1.5" : "pl-3"} ${(sp.famille ?? "") === c.key ? "bg-accent font-semibold text-white" : "border border-border bg-surface font-medium text-fg hover:border-accent hover:text-accent"}`}
            >
              {c.key && (
                <Img
                  src={familyIcon(c.key, chosenIcons)}
                  alt=""
                  className="h-5 w-5"
                  data-family-chip-icon={familyIconName(c.key, chosenIcons)}
                />
              )}
              {c.label} <span className={(sp.famille ?? "") === c.key ? "text-white/80" : "text-muted"}>{c.n}</span>
            </Link>
          ))}
          <Link
            href={link({ icones: sp.icones === "1" ? undefined : "1" })}
            aria-expanded={sp.icones === "1"}
            className="ml-1 rounded-full px-3 py-1.5 text-xs font-medium text-accent hover:underline"
            data-family-icons-toggle
          >
            {sp.icones === "1" ? "Fermer les icônes" : "Changer les icônes"}
          </Link>
        </nav>
      )}
      {vue === "produits" && sp.icones === "1" && (
        <Card className="mb-6" data-family-icons-card>
          <CardTitle hint="Touchez une icône pour la changer : elle s'affiche aussitôt chez tous les restaurants (Commander, mercuriales).">
            Icônes des familles
          </CardTitle>
          <FamilyIcons
            icons={FAMILY_ICON_CHOICES}
            families={families.map((f) => ({
              family: f,
              count: items.filter((i) => (i.family ?? NO_FAMILY) === f).length,
              icon: familyIconName(f, chosenIcons),
              chosen: !!chosenIcons[familyKey(f)],
            }))}
          />
        </Card>
      )}
      {vue === "fournisseurs" ? (
        <SuppliersView
          supplierFamilies={[...new Set(base.suppliers.map((x) => x.family).filter((f): f is string => !!f))]}
          clients={base.clients}
          suppliers={base.suppliers}
          offers={base.offers}
          restaurantsPerSupplier={base.restaurantsPerSupplier}
          items={items.map((i) => ({ name: i.name, unit: i.unit }))}
          q={q}
          showHidden={sp.masques === "1"}
          open={sp.ouvrir ?? null}
          usedBy={base.usedBy}
          account={base.clients.find((c) => c.id === sp.compte) ?? null}
        />
      ) : !groups.length ? (
        <EmptyState title={items.length ? "Aucun produit ne correspond" : "Base vide"}>
          {items.length
            ? "Changez la recherche ou la famille."
            : "Importez vos exports de produits ou ajoutez un premier produit."}
        </EmptyState>
      ) : (
        <div className="space-y-5" data-catalog-list>
          {pager("haut")}
          <BulkFamily families={familyNames} />
          {groups.map((g) => (
            <section key={g.family} data-catalog-family={g.family}>
              <h2 className="mb-2 flex items-baseline justify-between text-sm font-semibold uppercase tracking-wider text-fg/80">
                <span>{g.family}</span>
                <span className="text-xs text-muted">{g.rows.length}</span>
              </h2>
              <ul className="divide-y divide-border rounded-2xl border border-border bg-surface shadow-xs">
                {g.rows.map((i) => (
                  <li key={i.id} id={`p-${i.id}`} className="scroll-mt-24 px-4 py-3" data-catalog-item={i.name}>
                    <div className="flex flex-wrap items-center gap-3">
                      <input
                        type="checkbox"
                        name="ids"
                        value={i.id}
                        form={BULK_FORM}
                        aria-label={`Cocher ${i.name}`}
                        className="h-5 w-5 shrink-0 accent-[var(--accent)]"
                        data-bulk-item
                      />
                      <div className="min-w-0 flex-1">
                        <p className="font-medium">
                          {i.name}
                          {i.hiddenAt && (
                            <Badge tone="warning" className="ml-2">
                              Masqué
                            </Badge>
                          )}
                        </p>
                        <p className="text-xs text-muted">
                          Par {i.unit}
                          {i.packSize ? ` · ${i.packLabel ?? "Colis"} de ${qty(i.packSize)} ${i.unit}` : ""} ·{" "}
                          {CATEGORY_LABEL[i.category as keyof typeof CATEGORY_LABEL] ?? i.category} ·{" "}
                          <span className={i.vatRate === null ? "text-warning" : undefined} data-item-vat>
                            {i.vatRate === null ? "TVA à choisir" : `TVA ${vatLabel(i.vatRate)}`}
                          </span>{" "}
                          · chez {restaurantsPerItem.get(i.id) ?? 0} restaurant
                          {(restaurantsPerItem.get(i.id) ?? 0) > 1 ? "s" : ""}
                        </p>
                      </div>
                      <ActionForm
                        action={setCatalogItemHiddenAction}
                        submit={i.hiddenAt ? "Afficher" : "Masquer"}
                        hidden={{ id: i.id, hidden: i.hiddenAt ? "0" : "1" }}
                        buttonClass="text-xs font-medium text-muted hover:text-fg hover:underline"
                        className="space-y-0"
                      />
                      <ActionForm
                        action={deleteCatalogItemAction}
                        submit="Supprimer"
                        hidden={{ id: i.id }}
                        confirm={`Supprimer « ${i.name} » de la base ? Il est aussi retiré chez les restaurants qui ne l'ont jamais utilisé.`}
                        buttonClass="text-xs font-medium text-danger hover:underline"
                        className="space-y-0"
                      />
                    </div>
                    {editing?.id === i.id ? (
                      <div className="mt-3" data-catalog-edit>
                        <ActionForm action={updateCatalogItemAction} submit="Enregistrer" hidden={{ id: i.id }}>
                          <ItemFields item={i} prefix={`e-${i.id}`} families={familyNames} />
                        </ActionForm>
                        {(() => {
                          // Prix de ce produit chez chaque fournisseur, modifiables comme dans « Fournisseurs et prix » (v0.259).
                          const list = base.offers.filter((o) => o.itemId === i.id);
                          const names = new Map(base.suppliers.map((x) => [x.id, x.name]));
                          return (
                            <div className="mt-4" data-catalog-item-offers>
                              <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">
                                Prix chez les fournisseurs
                              </p>
                              {list.length ? (
                                <ul className="divide-y divide-border rounded-xl border border-border">
                                  {list.map((o) => (
                                    <OfferEditor
                                      key={o.id}
                                      o={o}
                                      title={names.get(o.supplierId) ?? "Fournisseur"}
                                      clients={base.clients}
                                    />
                                  ))}
                                </ul>
                              ) : (
                                <p className="text-xs text-muted">
                                  Aucun prix : ajoutez-le depuis « Fournisseurs et prix ».
                                </p>
                              )}
                            </div>
                          );
                        })()}
                        <Link
                          href={link({ modifier: undefined })}
                          scroll={false}
                          className="mt-2 inline-block text-xs font-medium text-muted hover:text-fg"
                        >
                          Fermer
                        </Link>
                      </div>
                    ) : (
                      <Link
                        href={`${link({ modifier: i.id })}#p-${i.id}`}
                        className="mt-1 inline-block text-xs font-medium text-accent"
                      >
                        Modifier
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {pager("bas")}
        </div>
      )}
      {role === "admin" && (
        <Card className="mt-8" data-catalog-managers>
          <CardTitle hint="Ils gèrent cette base et rien d'autre de l'administration ALTAIR">
            Responsables des achats
          </CardTitle>
          {managers.length ? (
            <ul className="mb-4 divide-y divide-border">
              {managers.map((m) => (
                <li key={m.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span>
                    <span className="font-medium">{m.name}</span> <span className="text-muted">{m.email}</span>
                  </span>
                  <ActionForm
                    action={setCatalogManagerAction}
                    submit="Retirer"
                    hidden={{ email: m.email, on: "0" }}
                    buttonClass="text-xs font-medium text-danger hover:underline"
                    className="space-y-0"
                  />
                </li>
              ))}
            </ul>
          ) : (
            <p className="mb-4 text-sm text-muted">Aucun pour l&apos;instant.</p>
          )}
          <ActionForm
            action={setCatalogManagerAction}
            submit="Donner l'accès"
            hidden={{ on: "1" }}
            reset
            className="max-w-md"
          >
            <div>
              <Label htmlFor="cm-email" required>
                E-mail de son compte ALTAIR
              </Label>
              <Input id="cm-email" name="email" type="email" required placeholder="achats@exemple.fr" />
            </div>
          </ActionForm>
        </Card>
      )}
    </>
  );
}

/** Photos des produits sans fond (v0.239) : détourage sur le serveur, lancé ici par lots. */
async function PhotosCard() {
  const st = await cutoutStats();
  const ready = cutoutAvailable();
  return (
    <Card className="mb-6" data-catalog-cutout>
      <CardTitle hint="Calcul sur le serveur ALTAIR ; la photo originale est gardée">
        Photos des produits sans fond
      </CardTitle>
      <p className="mb-3 text-sm text-muted">
        {st.total
          ? `${st.done} détourée${st.done > 1 ? "s" : ""} sur ${st.total}${st.kept ? `, ${st.kept} gardée${st.kept > 1 ? "s" : ""} telle${st.kept > 1 ? "s" : ""} quelle${st.kept > 1 ? "s" : ""}` : ""}${st.left ? `, ${st.left} à faire` : ""}.`
          : "Aucune photo encore trouvée : le bouton les cherche d'abord."}
      </p>
      {ready ? (
        <ActionForm
          action={cutoutPhotosAction}
          submit={st.left || !st.total ? "Détourer les photos" : "Chercher et détourer les nouvelles photos"}
          pending="Détourage en cours… (jusqu'à une minute)"
        />
      ) : (
        <p className="text-sm text-muted">Le détourage n&apos;est pas installé sur ce serveur.</p>
      )}
    </Card>
  );
}
