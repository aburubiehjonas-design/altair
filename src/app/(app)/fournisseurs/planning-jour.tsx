"use client";
/** Planning fournisseurs : une case de jour, cochée = livraison. */
import { Check, Truck } from "lucide-react";
import { WEEKDAYS } from "@/lib/purchasing/order-day";
import { cn } from "@/components/ui/cn";
import type { Ligne } from "./planning-etat";

export function CaseJour({ l, d, i, todayW }: { l: Ligne; d: (typeof WEEKDAYS)[number]; i: number; todayW: number }) {
  const { all, days, canEdit, pending, toggle, supplierName, orders, error } = l;
  const on = all || days.includes(d.n);
  const last = on && days.length === 1;
  return (
    <td
      className={cn(
        "px-1 py-2 text-center align-middle",
        on ? "bg-success/5" : "bg-surface-2/60",
        d.n === todayW && "bg-accent-soft/40",
      )}
    >
      {canEdit ? (
        <label
          className={cn(
            "inline-flex flex-col",
            last ? "cursor-not-allowed" : "cursor-pointer",
            "items-center gap-0.5 touch-manipulation",
          )}
          title={
            last
              ? "Dernier jour de livraison : cochez-en un autre avant de le décocher"
              : on
                ? `Livré le ${d.label} : toucher pour décocher`
                : `Pas de livraison le ${d.label} : toucher pour cocher`
          }
        >
          <input
            type="checkbox"
            className="peer sr-only"
            checked={on}
            disabled={pending || last}
            onChange={(e) => toggle(d.n, e.target.checked)}
            aria-label={`${supplierName} livre le ${d.label}`}
            data-planning-day={d.n}
          />
          <span
            className={cn(
              "flex h-8 w-8 items-center justify-center rounded-lg border-2 transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-accent",
              on
                ? "border-success bg-success text-white"
                : "border-border-strong bg-surface text-transparent hover:border-success/60",
            )}
          >
            <Check className="h-4 w-4" strokeWidth={3} aria-hidden />
          </span>
          <span
            className={cn("text-xs font-semibold uppercase tracking-wide text-accent", !orders.has(d.n) && "invisible")}
            title="Jour de commande pour la livraison suivante"
          >
            Cde
          </span>
        </label>
      ) : (
        <span className="inline-flex flex-col items-center gap-0.5">
          {on ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-success/30 bg-success/10 px-2 py-0.5 text-xs font-semibold text-success">
              <Truck className="h-3 w-3" aria-hidden />
              LIV
            </span>
          ) : null}
          <span
            className={cn("text-xs font-semibold uppercase tracking-wide text-accent", !orders.has(d.n) && "invisible")}
          >
            Cde
          </span>
        </span>
      )}
      {error && i === 0 && (
        <span className="block text-xs font-semibold text-danger" title={error}>
          Non enregistré
        </span>
      )}
    </td>
  );
}
