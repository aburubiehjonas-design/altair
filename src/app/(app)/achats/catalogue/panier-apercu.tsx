"use client";

import { ArrowRight, ShoppingCart, TriangleAlert } from "lucide-react";

import { Money, formatEUR } from "@/lib/finance";

import { francoAmount, francoLabel } from "@/lib/purchasing/franco";

import { Button } from "@/components/ui/primitives";

import { BudgetBar, type PosteBudgetView } from "@/components/purchasing/budget-bar";
import { COST_CENTER_LABELS, budgetGauge, type CostCenter } from "@/lib/purchasing/cost-centers";

import { type CartGroup, type CartLine } from "./commun";
import { CartFees } from "./panier-recap";
/** Le panier à droite de la liste, sur un écran large. */
export function CartAside({
  cart,
  groups,
  fees,
  total,
  posteBudget,
  offline,
  onOpen,
}: {
  cart: CartLine[];
  groups: CartGroup[];
  fees: Money;
  total: Money;
  posteBudget: PosteBudgetView | undefined;
  offline: boolean;
  onOpen: () => void;
}) {
  return (
    <aside className="hidden lg:block" aria-label="Votre panier">
      <div className="sticky top-[96px] rounded-3xl border border-border bg-surface p-5 shadow-xs" data-cart-aside>
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-bold">Votre panier</h2>
          <span className="num grid h-7 min-w-7 place-items-center rounded-lg bg-accent/10 px-1.5 text-meta font-bold text-accent">
            {cart.length}
          </span>
        </div>
        {!groups.length ? (
          <p className="mt-4 text-meta text-muted">Ajoutez des produits : ils se rangent ici par fournisseur.</p>
        ) : (
          <ul className="mt-4 space-y-3 border-b border-border pb-4">
            {groups.map((g) => (
              <li key={g.s.id}>
                <div className="flex items-baseline justify-between gap-3">
                  <span className="truncate text-meta font-bold uppercase">{g.s.name}</span>
                  <span className="num text-meta font-semibold">{formatEUR(g.ht)}</span>
                </div>
                <p className="text-xs text-muted">
                  {g.fst
                    ? !g.fst.ok
                      ? `${francoLabel(g.fst.franco)} : encore ${francoAmount(g.fst.franco.unit, g.fst.missing).replace(/ HT$/, "")}`
                      : "Franco atteint"
                    : "Franco non renseigné"}
                </p>
              </li>
            ))}
            <CartFees fees={fees} />
          </ul>
        )}
        <div className="mt-4 flex items-baseline justify-between">
          <span className="text-sm font-semibold">Total HT</span>
          <span className="num text-3xl font-bold tracking-tight">{formatEUR(total)}</span>
        </div>
        {posteBudget && <BudgetBar b={posteBudget} adding={total.toFixed()} className="mt-4" />}
        {offline && (
          <p className="mt-3 rounded-lg bg-warning/10 px-3 py-2 text-meta font-medium text-warning" data-cart-offline>
            Sans réseau : le panier est gardé sur cet appareil. Validez-le dès que le réseau revient.
          </p>
        )}
        <Button type="button" className="mt-4 w-full" disabled={!cart.length} onClick={() => onOpen()} data-cart-open>
          Vérifier mon panier <ArrowRight className="h-4 w-4" aria-hidden />
        </Button>
      </div>
    </aside>
  );
}

/** Le panier en bas de l'écran, sur téléphone et tablette. */
export function CartBanner({
  cart,
  groups,
  total,
  offline,
  posteGauge,
  poste,
  sharedBy,
  onOpen,
}: {
  cart: CartLine[];
  groups: CartGroup[];
  total: Money;
  offline: boolean;
  posteGauge: ReturnType<typeof budgetGauge> | null;
  poste: CostCenter;
  sharedBy: string | null;
  onOpen: () => void;
}) {
  if (!cart.length) return null;
  return (
    <button
      type="button"
      onClick={() => onOpen()}
      data-cart-banner
      className="fixed inset-x-3 bottom-[calc(var(--tabbar-h)+0.5rem)] z-30 mx-auto flex max-w-3xl flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl bg-accent px-4 py-4 couche:py-1.5 text-left sm:px-5 text-white shadow-float touch-manipulation lg:hidden"
    >
      <span className="relative shrink-0">
        <ShoppingCart className="h-7 w-7" aria-hidden />
        <span className="num absolute -right-2 -top-2 grid h-5 min-w-5 place-items-center rounded-md bg-white px-1 text-xs font-bold text-accent">
          {cart.length}
        </span>
      </span>
      {/* Grands textes : le total passe dessous au lieu d'écraser le libellé lettre par lettre. */}
      <span className="min-w-0 flex-1 basis-20">
        <span className="block text-lead font-bold">Voir mon panier</span>
        {/* Une seule ligne : sur un petit téléphone, la barre en prenait sept. Très grands textes : ligne masquée. */}
        <span className={`block text-meta opacity-80 ${offline ? "" : "truncate [[data-grand-texte]_&]:hidden"}`}>
          {offline ? (
            <span data-cart-offline>Sans réseau · gardé sur l&apos;appareil, à valider au retour</span>
          ) : posteGauge?.pct != null ? (
            <span data-cart-banner-budget>
              {COST_CENTER_LABELS[poste]} {posteGauge.pct} %
              {posteGauge.state === "depasse" && (
                <TriangleAlert aria-label="budget dépassé" className="ml-1 inline h-3.5 w-3.5 -mt-0.5" />
              )}
            </span>
          ) : (
            <>
              {cart.length} référence{cart.length > 1 ? "s" : ""} · {groups.length} fournisseur
              {groups.length > 1 ? "s" : ""}
              {sharedBy ? ` · partagé` : ""}
            </>
          )}
        </span>
      </span>
      <span className="num ml-auto text-lead font-bold">{formatEUR(total)}</span>
      <ArrowRight className="hidden h-6 w-6 shrink-0 sm:block" aria-hidden />
    </button>
  );
}
