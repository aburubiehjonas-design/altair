"use client";
/** Au téléphone et sur tablette : Commander, Panier, Réception. */

import { LienIci } from "@/components/ui/lien-ici";

export function OngletsCommande({ nombre, onPanier }: { nombre: number; onPanier: () => void }) {
  return (
    <nav
      aria-label="Commande"
      className="-mx-1 mb-3 flex gap-1 overflow-x-auto border-b border-border lg:hidden"
      data-order-tabs
    >
      <span
        aria-current="page"
        className="-mb-px flex h-11 shrink-0 items-center border-b-2 border-accent px-3 text-base font-semibold sm:h-12 sm:text-lead"
      >
        Commander
      </span>
      <button
        type="button"
        onClick={onPanier}
        className="-mb-px flex h-11 shrink-0 items-center gap-2 border-b-2 border-transparent px-3 text-base font-medium sm:h-12 sm:text-lead text-muted hover:text-fg touch-manipulation"
      >
        Panier{nombre > 0 && <span className="num text-sm">{nombre}</span>}
      </button>
      <LienIci
        href="/achats/receptions"
        className="-mb-px flex h-11 shrink-0 items-center border-b-2 border-transparent px-3 text-base font-medium sm:h-12 sm:text-lead text-muted hover:text-fg touch-manipulation"
      >
        Réception
      </LienIci>
    </nav>
  );
}
