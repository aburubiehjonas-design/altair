"use client";

import { unitCount } from "@/lib/format/quantite";

import { memo } from "react";

import { ChevronRight, Heart, Minus, Plus } from "lucide-react";

import { productIllustration } from "@/lib/purchasing/product-images";
import { formatUnitPrice } from "@/lib/finance";

import { SupplierAvatar } from "@/components/purchasing/supplier-avatar";
import { ProductThumb } from "@/components/purchasing/module-header";

import { cn } from "@/components/ui/cn";

import { amountAt, proposedFor } from "@/lib/purchasing/cart-packs";

import { CartQuantity } from "@/components/purchasing/cart-quantity";

import {
  type CartLine,
  type CatalogItem,
  type RowActions,
  type Supplier,
  packPrice,
  proposedLabel,
  step,
} from "./commun";
/**
 * Une ligne (ou carte) produit de Commander, mémorisée (v0.666) : un « + », un favori ou un changement de fournisseur ne
 * redessine plus que la ligne touchée, au lieu des 50 produits de la page (ou de tous avec « Tout afficher »).
 */
export const ShopRow = memo(function ShopRow({
  it,
  line,
  fav,
  onlySup,
  view,
  canManage,
  sup,
  act,
}: {
  it: CatalogItem;
  line: CartLine | undefined;
  fav: boolean;
  onlySup: string[];
  view: "liste" | "grille";
  canManage: boolean;
  sup: Map<string, Supplier>;
  act: RowActions;
}) {
  const chosen =
    line?.supplierId ??
    (onlySup.length ? it.offers.find((o) => onlySup.includes(o.supplierId))?.supplierId : undefined) ??
    it.cheapest ??
    it.offers[0]!.supplierId;
  const offer = it.offers.find((o) => o.supplierId === chosen)!;
  const cs = sup.get(chosen);
  const supplierLine = (
    <span className="relative flex min-w-0 items-center gap-2 text-meta text-muted">
      {cs && <SupplierAvatar id={cs.id} name={cs.name} logo={cs.logo} size="sm" />}
      <span className="min-w-0 truncate">
        {cs?.name}
        {it.offers.length > 1 ? ` · ${it.offers.length} offres` : ""}
      </span>
      {it.offers.length > 1 && <ChevronRight className="h-4 w-4 shrink-0" aria-hidden />}
      {it.offers.length > 1 && (
        <select
          aria-label={`Fournisseur pour ${it.name}`}
          value={chosen}
          onChange={(e) =>
            act.setLine(
              it.itemId,
              e.target.value,
              line ? amountAt(it, line.supplierId, e.target.value, line.amount) : proposedFor(it, e.target.value),
            )
          }
          className="absolute inset-0 cursor-pointer opacity-0"
        >
          {it.offers.map((o) => (
            <option key={o.supplierId} value={o.supplierId}>
              {sup.get(o.supplierId)?.name} ·{" "}
              {o.normalized
                ? `${formatUnitPrice(o.normalized)} ${it.baseLabel}`
                : `${formatUnitPrice(o.unitPriceHt)} / ${it.unit}`}
              {o.supplierId === it.cheapest ? " · le moins cher" : ""}
            </option>
          ))}
        </select>
      )}
    </span>
  );
  const price = (
    <div className="min-w-0 flex-1 basis-20 @2xl:flex-none @2xl:text-right" data-price>
      {offer.packSize ? (
        // Commandé au colis (bug porteur 14/12 : « 1,56 € / bouteille » pour un pack de 6) : le prix du colis d'abord, l'unité dessous.
        <>
          <p className="num text-xl font-bold leading-tight">
            {packPrice(offer.packSize, offer.unitPriceHt)}
            <span className="text-sm font-normal text-muted">
              {" "}
              / {(offer.packLabel ?? "Colis").toLowerCase()} de {unitCount(offer.packSize, it.unit)}
            </span>
          </p>
          <p className="num text-meta text-muted">
            {formatUnitPrice(offer.normalized ?? offer.unitPriceHt)}{" "}
            {offer.normalized ? it.baseLabel.replace(/^par /, "/ ") : `/ ${it.unit}`}
          </p>
        </>
      ) : (
        <p className="num text-xl font-bold leading-tight">
          {formatUnitPrice(offer.normalized ?? offer.unitPriceHt)}
          <span className="text-sm font-normal text-muted">
            {" "}
            {offer.normalized ? it.baseLabel.replace(/^par /, "/ ") : `/ ${it.unit}`}
          </span>
        </p>
      )}
    </div>
  );
  const control = !canManage ? null : line ? (
    <div className="flex min-w-0 max-w-full items-center gap-1" data-stepper>
      <button
        type="button"
        aria-label={`Un de moins : ${it.name}`}
        onClick={(e) => {
          followFocus(e.currentTarget, "[data-add]");
          act.setLine(it.itemId, line.supplierId, step(line.amount, -1));
        }}
        className="grid h-12 w-12 place-items-center rounded-2xl border border-border bg-surface touch-manipulation"
      >
        <Minus className="h-5 w-5" />
      </button>
      <CartQuantity name={it.name} amount={line.amount} onAmount={(v) => act.setLine(it.itemId, line.supplierId, v)} />
      <button
        type="button"
        aria-label={`Un de plus : ${it.name}`}
        onClick={() => act.setLine(it.itemId, line.supplierId, step(line.amount, 1))}
        className="grid h-12 w-12 place-items-center rounded-2xl bg-accent text-white touch-manipulation"
      >
        <Plus className="h-5 w-5" />
      </button>
    </div>
  ) : (
    <button
      type="button"
      onClick={(e) => {
        followFocus(e.currentTarget, "[data-stepper] button:last-of-type");
        act.add(it, chosen);
      }}
      className="inline-flex h-12 items-center gap-2 rounded-2xl border border-border bg-surface px-5 text-base font-semibold shadow-xs touch-manipulation hover:border-border-strong"
      data-add
    >
      <Plus className="h-5 w-5" aria-hidden />
      <span>
        Ajouter<span className="sr-only"> {it.name}</span>
      </span>
    </button>
  );
  const heart = (
    <button
      type="button"
      aria-label={fav ? `Retirer ${it.name} des favoris` : `Ajouter ${it.name} aux favoris`}
      aria-pressed={fav}
      onClick={() => act.toggleFav(it.itemId)}
      className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-muted touch-manipulation"
    >
      <Heart className={cn("h-6 w-6", fav && "fill-danger text-danger")} aria-hidden />
    </button>
  );
  return view === "grille" ? (
    <li
      key={it.itemId}
      className="flex flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-xs"
      data-catalog-item={it.name}
    >
      <div className="relative aspect-[4/3] bg-surface-2/60">
        <ProductThumb src={it.image} size="lg" fallback={productIllustration(it.name, it.family)} />
        <span className="absolute right-1 top-1 rounded-full bg-surface/80">{heart}</span>
      </div>
      <div className="flex flex-1 flex-col gap-2 p-3">
        <p className="font-bold leading-snug">{it.name}</p>
        {supplierLine}
        {it.suggested && !line && (
          <p className="text-xs text-warning" data-suggested={it.suggestedFrom ?? undefined}>
            {it.suggestedFrom === "habitude" ? "D'habitude" : "Proposé"} : {proposedLabel(it, chosen)}
          </p>
        )}
        <div className="mt-auto space-y-2 pt-1">
          {price}
          <div className="flex justify-end">{control}</div>
        </div>
      </div>
    </li>
  ) : (
    <li
      key={it.itemId}
      className="py-3.5 [contain-intrinsic-height:auto_139px] [content-visibility:auto] sm:py-5 sm:[contain-intrinsic-height:auto_97px] lg:[contain-intrinsic-height:auto_80px]"
      data-catalog-item={it.name}
    >
      <div className="flex gap-3 sm:gap-4">
        {/* Une seule vignette (64 px sur téléphone, 96 px sur tablette) : une seule image chargée par produit. */}
        <ProductThumb src={it.image} size="row" fallback={productIllustration(it.name, it.family)} />
        <div className="min-w-0 flex-1 @2xl:flex @2xl:items-center @2xl:gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-base font-bold leading-snug sm:text-lead">{it.name}</p>
                {it.dishes.length > 0 && (
                  <p className="truncate text-xs text-accent" title={it.dishes.join(", ")}>
                    Sur la carte : {it.dishes.slice(0, 2).join(", ")}
                    {it.dishes.length > 2 ? ` +${it.dishes.length - 2}` : ""}
                  </p>
                )}
              </div>
              <span className="relative z-10 -mb-5 @2xl:hidden">{heart}</span>
            </div>
            {/* Le cœur déborde sur cette ligne : elle s'arrête avant lui, et la fiche perd 20 px de vide. */}
            <div className="mt-1.5 pr-12 @2xl:mt-3 @2xl:pr-0">{supplierLine}</div>
            {it.suggested && !line && (
              <p className="mt-1 text-xs text-warning" data-suggested={it.suggestedFrom ?? undefined}>
                {it.suggestedFrom === "habitude" ? "D'habitude" : "Proposé"} : {proposedLabel(it, chosen)}
              </p>
            )}
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 @2xl:mt-0 @2xl:justify-end">
            {price}
            {control}
            <span className="hidden @2xl:block">{heart}</span>
          </div>
        </div>
      </div>
    </li>
  );
});

/**
 * « Ajouter » laisse sa place aux boutons − / + (et l'inverse à zéro) : le bouton touché disparaît, et le lecteur d'écran ou
 * le clavier repartait du haut de la page (appli Commande, tour 33). Le bouton qui le remplace prend la suite.
 */
function followFocus(from: HTMLElement, next: string) {
  const row = from.closest("[data-catalog-item]");
  setTimeout(() => {
    if (!from.isConnected) row?.querySelector<HTMLElement>(next)?.focus({ preventScroll: true });
  }, 60);
}
