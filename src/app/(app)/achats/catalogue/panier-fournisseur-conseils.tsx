"use client";
/** Carte d'un fournisseur dans le panier : minimum à atteindre, plus rapide ailleurs, produits conseillés. */

import { Sparkles } from "lucide-react";

import { D, Money, formatEUR } from "@/lib/finance";

import { amountAt, proposedFor } from "@/lib/purchasing/cart-packs";

import {
  type CartGroup,
  type CartLine,
  type CatalogItem,
  type RowActions,
  type Supplier,
  dayLabel,
  extraLabel,
  proposedLabel,
} from "./commun";
import type { Conseils } from "./panier-groupes";

/** Produits montrés dans chaque conseil ; les suivants sont annoncés (C12-150). */
const MAX_MINIMUM = 4;
const MAX_RAPIDES = 6;
const MAX_CONSEILLES = 5;

function Reste({ n }: { n: number }) {
  if (n <= 0) return null;
  return (
    <p className="mt-1.5 text-xs text-muted" data-advice-left>
      et {n} {n > 1 ? "autres produits" : "autre produit"}
    </p>
  );
}

export function ConseilMinimum({
  g,
  cart,
  byId,
  sup,
  advice,
  setLine,
}: {
  g: CartGroup;
  cart: CartLine[];
  byId: Map<string, CatalogItem>;
  sup: Map<string, Supplier>;
  advice: Conseils["advice"];
  setLine: RowActions["setLine"];
}) {
  const adv = advice.find((a) => a.supplierId === g.s.id);
  if (!adv || !adv.moves.length) return null;
  return (
    <div className="mt-3 rounded-xl border border-warning/30 bg-warning/8 p-3 text-xs" data-minimum-advice>
      <p className="mb-1.5 font-medium">
        Minimum non atteint : ces produits sont aussi chez un fournisseur déjà au minimum.
      </p>
      <ul className="space-y-1">
        {adv.moves.slice(0, MAX_MINIMUM).map((m) => (
          <li key={m.itemId} className="flex items-center justify-between gap-2">
            <span>
              {m.name} → {sup.get(m.to)?.name} (
              {m.extraHt.gt(0)
                ? `+${formatEUR(Money.of(m.extraHt))}`
                : m.extraHt.lt(0)
                  ? `−${formatEUR(Money.of(m.extraHt.abs()))}`
                  : "même prix"}
              )
            </span>
            <button
              type="button"
              className="min-h-11 shrink-0 px-2 font-semibold text-accent touch-manipulation"
              onClick={() => {
                const l = cart.find((x) => x.itemId === m.itemId);
                const it = byId.get(m.itemId);
                if (l && it) setLine(m.itemId, m.to, amountAt(it, l.supplierId, m.to, l.amount));
              }}
            >
              Déplacer
            </button>
          </li>
        ))}
      </ul>
      <Reste n={adv.moves.length - MAX_MINIMUM} />
    </div>
  );
}

export function ConseilPlusRapide({
  g,
  sup,
  faster,
  moveFaster,
}: {
  g: CartGroup;
  sup: Map<string, Supplier>;
  faster: Conseils["faster"];
  moveFaster: (m: Conseils["faster"][number]) => void;
}) {
  const moves = faster.filter((m) => m.from === g.s.id);
  if (!moves.length) return null;
  return (
    <div className="mt-3 rounded-xl border border-accent/30 bg-accent/5 p-3 text-xs" data-faster-advice>
      <p className="mb-1.5 font-medium">
        {g.fst && !g.fst.ok
          ? "Franco non atteint : ces produits peuvent arriver plus vite ailleurs."
          : "Plus rapide ailleurs, si c'est urgent :"}
      </p>
      <ul className="space-y-1">
        {moves.slice(0, MAX_RAPIDES).map((m) => (
          <li key={m.itemId} className="flex items-center justify-between gap-2" data-faster-move>
            <span>
              {m.name} chez {sup.get(m.to)?.name} : livré {dayLabel(m.delivery)} ({extraLabel(m.extraHt)})
            </span>
            <button
              type="button"
              className="min-h-11 shrink-0 px-2 font-semibold text-accent touch-manipulation"
              onClick={() => moveFaster(m)}
            >
              Passer chez {sup.get(m.to)?.name}
            </button>
          </li>
        ))}
      </ul>
      <Reste n={moves.length - MAX_RAPIDES} />
    </div>
  );
}

export function ProduitsConseilles({
  g,
  items,
  cart,
  setLine,
}: {
  g: CartGroup;
  items: CatalogItem[];
  cart: CartLine[];
  setLine: RowActions["setLine"];
}) {
  const missing = items.filter(
    (it) =>
      it.suggested &&
      (it.cheapest ?? it.offers[0]?.supplierId) === g.s.id &&
      !g.lines.some((x) => x.it.itemId === it.itemId && new D(x.line.amount).gte(proposedFor(it, g.s.id))) &&
      !cart.some((l) => l.itemId === it.itemId && l.supplierId !== g.s.id),
  );
  if (!missing.length) return null;
  return (
    <div className="mt-3 rounded-2xl bg-success/8 p-3 text-meta sm:p-4" data-cart-recommendation>
      <p className="flex items-center gap-2 font-semibold">
        <Sparkles className="h-4 w-4 text-success" aria-hidden />
        Recommandation
      </p>
      <ul className="mt-2 space-y-1.5">
        {missing.slice(0, MAX_CONSEILLES).map((it) => (
          <li key={it.itemId} className="flex items-center justify-between gap-2">
            <span>
              {it.name} : {proposedLabel(it, g.s.id)}
            </span>
            <button
              type="button"
              className="min-h-11 shrink-0 px-2 font-semibold text-accent touch-manipulation"
              onClick={() => setLine(it.itemId, g.s.id, proposedFor(it, g.s.id))}
            >
              Ajouter<span className="sr-only"> {it.name}</span>
            </button>
          </li>
        ))}
      </ul>
      <Reste n={missing.length - MAX_CONSEILLES} />
    </div>
  );
}
