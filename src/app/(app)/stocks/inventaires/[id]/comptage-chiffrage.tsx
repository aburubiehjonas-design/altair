"use client";
/** Comptage d'inventaire : la valeur estimée. */
import { D, Money, formatEUR } from "@/lib/finance";
import { INVENTORY_GROUPS } from "@/lib/stock/inventory-groups";
import type { Calculs } from "./comptage-calculs";

const eur = (d: D) => formatEUR(Money.of(d.toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2)));

/** Au dernier prix connu ; la valeur définitive est calculée à la validation. */
export function Chiffrage({ k }: { k: Calculs }) {
  const { estimate, clearUnpriced } = k;
  return (
    <>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4" data-count-estimate aria-label="Chiffrage estimé">
        <div className="rounded-xl border border-accent/30 bg-accent-soft px-3 py-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-accent">Total de l&apos;inventaire</p>
          <p className="num text-sm font-bold">{eur(estimate.total)} HT</p>
        </div>
        {INVENTORY_GROUPS.map((g) => (
          <div key={g.code} className="rounded-xl border border-border bg-surface px-3 py-2" data-estimate={g.code}>
            <p className="text-xs font-semibold uppercase tracking-wider text-muted">{g.label}</p>
            <p className="num text-sm font-bold">{eur(estimate.by.get(g.code) ?? new D(0))} HT</p>
          </div>
        ))}
      </div>
      <p className="text-xs text-muted">
        Estimation au dernier prix{estimate.noPrice ? ` · ${estimate.noPrice} sans prix` : ""}. Vide = non compté, 0 =
        absent.
        {/* Tour 14 (v0.867) : la validation refuse les produits comptés sans prix d'achat et demande de vider leur quantité ;
            avec 25 produits concernés, il fallait les vider un par un. Ce bouton le fait en un geste (ils seront comptés au
            prochain inventaire). */}
        {estimate.noPrice > 0 && (
          <>
            {" "}
            <button
              type="button"
              onClick={clearUnpriced}
              className="font-semibold text-accent underline underline-offset-2 touch-manipulation"
              data-clear-unpriced
            >
              Vider {estimate.noPrice > 1 ? `ces ${estimate.noPrice} produits` : "ce produit"}
            </button>
          </>
        )}
      </p>
    </>
  );
}
