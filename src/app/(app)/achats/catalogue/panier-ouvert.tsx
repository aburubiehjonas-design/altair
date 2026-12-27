"use client";
/** Le panier ouvert : une carte par fournisseur et le récapitulatif. */

import { ArrowLeft } from "lucide-react";

import { D } from "@/lib/finance";

import { Button } from "@/components/ui/primitives";

import { type CartGroup, type SupplierOpts, extraLabel } from "./commun";
import { CartSupplierCard } from "./panier-fournisseur";
import type { Conseils } from "./panier-groupes";
import { CartSummary } from "./panier-recap";
import type { ComponentProps } from "react";

export function PanierOuvert({
  cartNotices,
  groups,
  optOf,
  moveFaster,
  onClose,
  recap,
  carte,
}: {
  cartNotices: React.ReactNode;
  groups: CartGroup[];
  optOf: (sid: string) => SupplierOpts;
  moveFaster: (m: Conseils["faster"][number]) => void;
  onClose: () => void;
  recap: Omit<ComponentProps<typeof CartSummary>, "groups" | "onClose">;
  carte: Omit<ComponentProps<typeof CartSupplierCard>, "g" | "o" | "moveFaster">;
}) {
  const { faster } = carte;
  return (
    <div className="pb-32 lg:pb-10" role="region" aria-label="Mon panier" data-cart data-back-closes>
      <div className="mb-4 flex items-center gap-2" data-cart-header>
        <button
          type="button"
          onClick={onClose}
          aria-label="Revenir aux produits"
          data-dialog-close
          className="-ml-1 grid h-10 w-10 shrink-0 place-items-center rounded-full hover:bg-surface-2 touch-manipulation"
        >
          <ArrowLeft className="h-6 w-6" />
        </button>
        <h1 className="text-h2 font-bold leading-tight tracking-tight">Mon panier</h1>
      </div>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-6">
        <div className="min-w-0 space-y-4 sm:space-y-5">
          {cartNotices}
          {!groups.length && (
            <p className="rounded-2xl border border-dashed border-border bg-surface py-10 text-center text-sm text-muted">
              Le panier est vide.
            </p>
          )}
          {faster.length > 0 && (
            <div
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-accent/30 bg-accent/5 p-3 text-sm"
              data-cart-urgent
            >
              <span>
                Urgent ? {faster.length} produit{faster.length > 1 ? "s" : ""} peu{faster.length > 1 ? "vent" : "t"}{" "}
                arriver plus vite chez un autre fournisseur (
                {extraLabel(faster.reduce((t, m) => t.plus(m.extraHt), new D(0)))}).
              </span>
              <Button type="button" variant="secondary" onClick={() => faster.forEach(moveFaster)}>
                Tout passer au plus rapide
              </Button>
            </div>
          )}
          {groups.map((g) => (
            <CartSupplierCard key={g.s.id} g={g} o={optOf(g.s.id)} {...carte} moveFaster={moveFaster} />
          ))}
        </div>
        <CartSummary {...recap} groups={groups} onClose={onClose} />
      </div>
    </div>
  );
}
