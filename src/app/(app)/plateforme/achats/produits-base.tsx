/** Administration ALTAIR › Base Achats : les morceaux de la vue « Produits » et la barre de recherche. */
import { packName } from "@/lib/purchasing/count-units";
import { Img } from "@/components/ui/img";
import { Search } from "lucide-react";
import Link from "next/link";
import { listCatalog, listCatalogSuppliers } from "@/lib/services/platform/platform-catalog";
import { PURCHASE_UNITS } from "@/lib/services/purchasing/purchases-commun";
import { D } from "@/lib/finance";
import { ActionForm } from "@/components/ui/action-form";
import { PRODUCT_VAT_OPTIONS, vatLabel, vatOptionValue } from "@/lib/purchasing/product-vat";
import { Badge, Card, CardTitle, Input, Label, Select } from "@/components/ui/primitives";
import { OfferEditor } from "./offer-editor";
import { FamilySelect } from "@/components/ui/family-select";
import { listFamilyIcons } from "@/lib/services/platform/platform-family-icons";
import { familyIcon, familyIconName } from "@/lib/purchasing/product-images";
import { BULK_FORM } from "./bulk-family";
import { ShowAllLink } from "@/components/ui/pager";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { cutoutStats } from "@/lib/services/purchasing/product-photo-store";
import { cutoutAvailable } from "@/lib/images/cutout";
import {
  cutoutPhotosAction,
  fillCatalogVatAction,
  deleteCatalogItemAction,
  importCatalogAction,
  setCatalogItemHiddenAction,
  updateCatalogItemAction,
} from "./actions";

const CATEGORY_LABEL = {
  food: "Alimentaire",
  beverage: "Boissons",
  cleaning_maintenance: "Entretien",
  other: "Autre",
} as const;
const qty = (v: string) => new D(v).toDecimalPlaces(3).toString().replace(".", ",");

/** Ce que porte l'adresse de la page. */
export type Parametres = {
  q?: string;
  famille?: string;
  masques?: string;
  vue?: string;
  page?: string;
  modifier?: string;
  ouvrir?: string;
  compte?: string;
  icones?: string;
};
export type Lien = (extra: Record<string, string | undefined>) => string;
type Base = Awaited<ReturnType<typeof listCatalogSuppliers>>;
type Produit = Awaited<ReturnType<typeof listCatalog>>["items"][number];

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
export function ItemFields({ item, prefix, families }: { item?: Item; prefix: string; families: string[] }) {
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

/** Pages de la liste, avec « Tout afficher ». */
export function Pages({
  where,
  n: total,
  page,
  pages,
  showAll,
  link,
}: {
  where: "haut" | "bas";
  n: number;
  page: number;
  pages: number;
  showAll: boolean;
  link: Lien;
}) {
  return (
    <nav
      aria-label={`Pages de la base (${where})`}
      className="flex flex-wrap items-center gap-1 pt-2"
      data-catalog-pages={where}
    >
      <span className="mr-2 text-sm text-muted">{total} produits</span>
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
}

export function CarteImport() {
  return (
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
            Remplacer l&apos;ancienne base : les produits absents de ces fichiers, et les prix absents des fournisseurs
            présents, sont supprimés
          </span>
        </label>
      </ActionForm>
    </Card>
  );
}

export function CarteTva({ noVat }: { noVat: number }) {
  return (
    <Card className="mb-6" data-catalog-vat>
      <CardTitle hint="Alimentaire 5,5 %, boisson alcoolisée 20 %, autre boisson 5,5 %, entretien et autres 20 %. Chaque taux reste modifiable sur le produit.">
        TVA des produits
      </CardTitle>
      <p className="mb-3 text-sm">
        <span className="font-semibold text-warning">
          {noVat} produit{noVat > 1 ? "s" : ""} sans taux de TVA.
        </span>{" "}
        ALTAIR peut proposer un taux d&apos;après la catégorie et le nom ; vérifiez-le sur la facture du fournisseur.
      </p>
      <ActionForm action={fillCatalogVatAction} submit="Proposer la TVA des produits sans taux" pending="Calcul…" />
    </Card>
  );
}

export function Recherche({ vue, sp }: { vue: "produits" | "fournisseurs"; sp: Parametres }) {
  return (
    <form
      method="get"
      className="mb-4 flex flex-wrap items-center gap-3"
      role="search"
      aria-label="Rechercher dans la base"
    >
      {vue === "fournisseurs" && <input type="hidden" name="vue" value="fournisseurs" />}
      {vue === "fournisseurs" && sp.compte && <input type="hidden" name="compte" value={sp.compte} />}
      <label className="relative min-w-[min(15rem,100%)] flex-1">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
          aria-hidden
        />
        <span className="sr-only">Rechercher un produit</span>
        <input
          name="q"
          defaultValue={sp.q ?? ""}
          placeholder={
            vue === "fournisseurs" ? "Rechercher un fournisseur ou une famille" : "Rechercher un produit ou une famille"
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
  );
}

/** Les familles avec leur nombre de produits, et le réglage de leurs icônes. */
export function Familles({
  sp,
  families,
  perFamily,
  total,
  icons,
  link,
}: {
  sp: Parametres;
  families: string[];
  perFamily: Map<string, number>;
  total: number;
  icons: Awaited<ReturnType<typeof listFamilyIcons>>;
  link: Lien;
}) {
  return (
    <nav aria-label="Catégories de produits" className="mb-5 flex flex-wrap items-center gap-1.5" data-catalog-families>
      {[
        { key: "", label: "Toutes", n: total },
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
              src={familyIcon(c.key, icons)}
              alt=""
              className="h-5 w-5"
              data-family-chip-icon={familyIconName(c.key, icons)}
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
  );
}

function PrixDuProduit({ i, base }: { i: Produit; base: Base }) {
  // Prix de ce produit chez chaque fournisseur, modifiables comme dans « Fournisseurs et prix » (v0.259).
  const list = base.offers.filter((o) => o.itemId === i.id);
  const names = new Map(base.suppliers.map((x) => [x.id, x.name]));
  return (
    <div className="mt-4" data-catalog-item-offers>
      <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">Prix chez les fournisseurs</p>
      {list.length ? (
        <ul className="divide-y divide-border rounded-xl border border-border">
          {list.map((o) => (
            <OfferEditor key={o.id} o={o} title={names.get(o.supplierId) ?? "Fournisseur"} clients={base.clients} />
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted">Aucun prix : ajoutez-le depuis « Fournisseurs et prix ».</p>
      )}
    </div>
  );
}

export function LigneProduit({
  i,
  base,
  restaurants,
  editing,
  families,
  link,
}: {
  i: Produit;
  base: Base;
  restaurants: number;
  editing: boolean;
  families: string[];
  link: Lien;
}) {
  return (
    <li id={`p-${i.id}`} className="scroll-mt-24 px-4 py-3" data-catalog-item={i.name}>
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
            {i.packSize ? ` · ${packName(i.packLabel) ?? "Colis"} de ${qty(i.packSize)} ${i.unit}` : ""} ·{" "}
            {CATEGORY_LABEL[i.category as keyof typeof CATEGORY_LABEL] ?? i.category} ·{" "}
            <span className={i.vatRate === null ? "text-warning" : undefined} data-item-vat>
              {i.vatRate === null ? "TVA à choisir" : `TVA ${vatLabel(i.vatRate)}`}
            </span>{" "}
            · chez {restaurants} restaurant
            {restaurants > 1 ? "s" : ""}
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
      {editing ? (
        <div className="mt-3" data-catalog-edit>
          <ActionForm action={updateCatalogItemAction} submit="Enregistrer" hidden={{ id: i.id }}>
            <ItemFields item={i} prefix={`e-${i.id}`} families={families} />
          </ActionForm>
          <PrixDuProduit i={i} base={base} />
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
  );
}

/** Photos des produits sans fond (v0.239) : détourage sur le serveur, lancé ici par lots. */
export async function PhotosCard() {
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
