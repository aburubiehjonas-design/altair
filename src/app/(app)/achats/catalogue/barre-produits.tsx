"use client";

import { ArrowLeft, ArrowRight, ChevronDown, Heart, LayoutGrid, List, Search, Store } from "lucide-react";
import { showAllClass } from "@/components/ui/pager";

import { ProductThumb } from "@/components/purchasing/module-header";

import { cn } from "@/components/ui/cn";

import type { ListeProduits } from "./liste-produits";
/** Barre du catalogue : fournisseurs, recherche, favoris, affichage et catégories. */
export function CatalogToolbar({
  liste: { q, setQ, filter, setFilter, favOnly, setFavOnly, onlySup, chips },
  view,
  setView,
  onSuppliers,
}: {
  liste: ListeProduits;
  view: "liste" | "grille";
  setView: (v: "liste" | "grille") => void;
  onSuppliers: () => void;
}) {
  return (
    <div className="sticky [@media(max-height:640px)]:static top-16 z-10 -mx-4 mb-2 space-y-2 bg-canvas/95 px-4 pb-2 pt-1 sm:mb-3 sm:space-y-3 sm:pt-2 backdrop-blur lg:static lg:mx-0 lg:bg-transparent lg:px-0 lg:backdrop-blur-none">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => onSuppliers()}
          aria-haspopup="dialog"
          aria-label={
            onlySup.length ? `Fournisseurs, ${onlySup.length} choisi${onlySup.length > 1 ? "s" : ""}` : "Fournisseurs"
          }
          data-supplier-filter
          className={cn(
            "flex h-12 shrink-0 items-center gap-2 rounded-2xl border px-3 text-body font-semibold shadow-xs touch-manipulation sm:h-14 sm:px-4",
            onlySup.length ? "border-accent bg-accent text-white" : "border-border bg-surface",
          )}
        >
          <Store className="h-5 w-5" aria-hidden />
          <span className="hidden @2xl:inline">Fournisseurs</span>
          {onlySup.length > 0 && (
            <span className="num rounded-full bg-white/90 px-2 text-meta text-accent">{onlySup.length}</span>
          )}
          <ChevronDown className="h-4 w-4" aria-hidden />
        </button>
        <label className="relative block flex-1">
          <Search
            className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted"
            aria-hidden
          />
          <span className="sr-only">Rechercher un produit</span>
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Rechercher parmi vos produits"
            className="h-12 w-full rounded-2xl border border-border bg-surface pl-11 pr-4 text-base sm:h-14 shadow-xs placeholder:text-muted"
          />
        </label>
        <button
          type="button"
          aria-label="Mes favoris"
          aria-pressed={favOnly}
          onClick={() => setFavOnly(!favOnly)}
          className={cn(
            "grid h-12 w-12 shrink-0 place-items-center rounded-2xl border touch-manipulation sm:h-14 sm:w-14",
            favOnly ? "border-accent bg-accent text-white" : "border-border bg-surface",
          )}
        >
          <Heart className={cn("h-5 w-5", favOnly && "fill-current")} aria-hidden />
        </button>
        <div
          className="hidden h-14 shrink-0 items-center gap-1 rounded-2xl bg-surface-2 p-1 sm:flex"
          role="group"
          aria-label="Affichage"
        >
          <button
            type="button"
            aria-label="Affichage en grille"
            aria-pressed={view === "grille"}
            onClick={() => setView("grille")}
            className={cn(
              "grid h-12 w-12 place-items-center rounded-xl touch-manipulation",
              view === "grille" ? "bg-surface shadow-xs" : "text-muted",
            )}
          >
            <LayoutGrid className="h-5 w-5" aria-hidden />
          </button>
          <button
            type="button"
            aria-label="Affichage en liste"
            aria-pressed={view === "liste"}
            onClick={() => setView("liste")}
            className={cn(
              "grid h-12 w-12 place-items-center rounded-xl touch-manipulation",
              view === "liste" ? "bg-surface shadow-xs" : "text-muted",
            )}
          >
            <List className="h-5 w-5" aria-hidden />
          </button>
        </div>
      </div>
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 lg:mx-0 lg:px-0" role="group" aria-label="Filtrer">
        {chips.map((c) => (
          <button
            key={c.key}
            type="button"
            onClick={() => setFilter(c.key)}
            aria-pressed={filter === c.key}
            className={cn(
              "flex h-11 shrink-0 items-center gap-2 rounded-full border pl-1.5 pr-4 text-body font-semibold touch-manipulation sm:h-14 sm:pl-2",
              !c.image && "pl-5",
              filter === c.key ? "border-accent bg-accent text-white" : "border-border bg-surface text-fg",
            )}
          >
            {c.image && <ProductThumb src={c.image} size="sm" />}
            {c.label}
            {c.count != null && (
              <span
                className={cn(
                  "num rounded-full px-2 py-0.5 text-meta",
                  filter === c.key ? "bg-white/90 text-accent" : "bg-surface-2 text-muted",
                )}
              >
                {c.count}
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Pages de 50 produits, ou tout d'un coup. */
export function CatalogPages({ liste: { pages, current, showAll, setShowAll, goPage } }: { liste: ListeProduits }) {
  return (
    <>
      {pages > 1 && showAll && (
        <nav aria-label="Pages" className="flex justify-center py-6" data-catalog-pages>
          <button
            type="button"
            onClick={() => {
              setShowAll(false);
              goPage(1);
            }}
            className={showAllClass + " touch-manipulation"}
            data-show-all="on"
          >
            <List className="h-5 w-5" aria-hidden />
            Par pages
          </button>
        </nav>
      )}
      {pages > 1 && !showAll && (
        <nav aria-label="Pages" className="flex flex-wrap items-center justify-center gap-3 py-6" data-catalog-pages>
          <button
            type="button"
            disabled={current <= 1}
            onClick={() => goPage(current - 1)}
            className="inline-flex h-12 items-center gap-1.5 rounded-2xl border border-border bg-surface px-4 text-body font-semibold shadow-xs touch-manipulation disabled:opacity-40"
          >
            <ArrowLeft className="h-5 w-5" aria-hidden />
            Précédent
          </button>
          <span className="num min-w-20 text-center text-body font-semibold" aria-current="page" data-catalog-page>
            {current} / {pages}
          </span>
          <button
            type="button"
            onClick={() => setShowAll(true)}
            className={showAllClass + " touch-manipulation"}
            data-show-all="off"
          >
            <List className="h-5 w-5" aria-hidden />
            Tout afficher
          </button>
          <button
            type="button"
            disabled={current >= pages}
            onClick={() => goPage(current + 1)}
            className="inline-flex h-12 items-center gap-1.5 rounded-2xl border border-border bg-surface px-4 text-body font-semibold shadow-xs touch-manipulation disabled:opacity-40"
          >
            Suivant
            <ArrowRight className="h-5 w-5" aria-hidden />
          </button>
        </nav>
      )}
    </>
  );
}
