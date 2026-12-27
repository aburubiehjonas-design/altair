"use client";

import { useMemo } from "react";

import { D, Money } from "@/lib/finance";

import { francoStatus } from "@/lib/purchasing/franco";
import { fasterAdvice, minimumAdvice, type SpeedSupplier } from "@/lib/purchasing/best-supplier";

import { amountAt, qtyOf } from "@/lib/purchasing/cart-packs";

import {
  type CartGroup,
  type CartLine,
  type CatalogItem,
  type Supplier,
  type SupplierOpts,
  feeOf,
  lineHt,
} from "./commun";
/** Le panier rangé par fournisseur, le premier livré en tête. */
export function useGroupes(cart: CartLine[], byId: Map<string, CatalogItem>, sup: Map<string, Supplier>): CartGroup[] {
  return useMemo(() => {
    const m = new Map<string, { line: CartLine; it: CatalogItem; ht: Money }[]>();
    for (const l of cart) {
      const it = byId.get(l.itemId);
      const ht = it ? lineHt(it, l.supplierId, l.amount) : null;
      if (!it || !ht) continue;
      m.set(l.supplierId, [...(m.get(l.supplierId) ?? []), { line: l, it, ht }]);
    }
    // Franco en euros, bouteilles ou litres (v0.429) : compté dans l'unité du fournisseur sur les produits de son panier.
    return [...m]
      .map(([sid, lines]) => {
        const s = sup.get(sid)!;
        const fst = s?.franco
          ? francoStatus(
              s.franco,
              lines.map((x) => ({ item: x.it, stockQty: qtyOf(x.it, sid, x.line.amount), ht: x.ht.toFixed() })),
            )
          : null;
        const ht = Money.sum(lines.map((x) => x.ht));
        return { s, lines, ht, fee: s ? feeOf(s, ht) : Money.zero(), fst };
      })
      .filter((g) => g.s)
      .sort(
        (a, b) => (a.s.delivery ?? "9").localeCompare(b.s.delivery ?? "9") || a.s.name.localeCompare(b.s.name, "fr"),
      );
  }, [cart, byId, sup]);
}

/** Conseils du panier : atteindre un minimum en déplaçant un produit, ou être livré plus tôt ailleurs. */
export function useConseils(groups: CartGroup[], suppliers: Supplier[], opts: Record<string, SupplierOpts>) {
  const advice = useMemo(() => {
    // Minimum en bouteilles ou en litres pas atteint : y déplacer un produit bloquerait aussi cette commande (C03-361).
    const short = new Set(groups.flatMap((g) => (g.fst && !g.fst.ok ? [g.s.id] : [])));
    return minimumAdvice(
      groups.flatMap((g) =>
        g.lines.map((x) => ({
          itemId: x.it.itemId,
          name: x.it.name,
          supplierId: g.s.id,
          amountHt: new D(x.ht.toFixed()),
          alternatives: x.it.offers
            .filter((o) => o.supplierId !== g.s.id && !short.has(o.supplierId))
            .map((o) => ({
              supplierId: o.supplierId,
              // En colis de l'autre fournisseur (même quantité réelle), comme « Déplacer » la mettra au panier.
              amountHt: new D(
                lineHt(x.it, o.supplierId, amountAt(x.it, g.s.id, o.supplierId, x.line.amount))!.toFixed(),
              ),
            })),
        })),
      ),
      new Map(suppliers.map((x) => [x.id, x.franco?.unit === "eur" ? new D(x.franco.min) : null])),
    );
  }, [groups, suppliers]);

  // Plus rapide ailleurs (v0.695, Jonas 20/12) : même produit chez un fournisseur qui livre plus tôt, ou qui part
  // tout de suite quand la commande actuelle attend son franco. Rien ne bouge sans clic ; le surcoût est affiché.
  const faster = useMemo(() => {
    const inCart = new Map(groups.map((g) => [g.s.id, g]));
    const speed = new Map<string, SpeedSupplier>(
      suppliers.map((x) => {
        const g = inCart.get(x.id);
        return [
          x.id,
          {
            delivery: x.delivery,
            chosen: g ? (opts[x.id]?.date ?? x.delivery) || null : null,
            francoReached: g ? (g.fst?.ok ?? true) : !x.franco,
            francoEur: x.franco?.unit === "eur" ? new D(x.franco.min) : null,
            francoOther: !!x.franco && x.franco.unit !== "eur",
          },
        ];
      }),
    );
    return fasterAdvice(
      groups.flatMap((g) =>
        g.lines.map((x) => ({
          itemId: x.it.itemId,
          name: x.it.name,
          supplierId: g.s.id,
          amountHt: new D(x.ht.toFixed()),
          alternatives: x.it.offers
            .filter((o) => o.supplierId !== g.s.id)
            .flatMap((o) => {
              const ht = lineHt(x.it, o.supplierId, amountAt(x.it, g.s.id, o.supplierId, x.line.amount));
              return ht ? [{ supplierId: o.supplierId, amountHt: new D(ht.toFixed()) }] : [];
            }),
        })),
      ),
      speed,
    );
  }, [groups, suppliers, opts]);
  return { advice, faster };
}
export type Conseils = ReturnType<typeof useConseils>;
