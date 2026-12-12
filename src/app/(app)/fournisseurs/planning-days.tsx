"use client";
/**
 * Planning fournisseurs à cocher (v0.352, Jonas 12/12/2026) : les 7 cases d'un fournisseur, cochées = jour de livraison.
 * Chaque clic est enregistré tout de suite (une seule écriture à la fois par fournisseur) ; en cas de refus, la case revient
 * à l'état enregistré et la raison s'affiche. « Cde » marque le jour où il faut commander (délai du fournisseur).
 */
import { useState, useTransition } from "react";
import { Check, Truck } from "lucide-react";
import { WEEKDAYS, normalizeDays, orderWeekdays } from "@/lib/purchasing/order-day";
import { cn } from "@/components/ui/cn";
import { toggleDeliveryDayAction } from "./actions";

export function PlanningDayCells({ supplierId, supplierName, initialDays, leadTimeDays, cutoff, todayW, canEdit }: {
  supplierId: string; supplierName: string; initialDays: number[]; leadTimeDays: number | null; cutoff: string | null; todayW: number; canEdit: boolean;
}) {
  const [days, setDays] = useState<number[]>(normalizeDays(initialDays));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const all = !days.length;
  const orders = new Set(orderWeekdays({ deliveryDays: days, cutoff, leadTimeDays }));

  const toggle = (day: number, on: boolean) => {
    const saved = days;
    setError(null);
    setDays(on ? normalizeDays([...(all ? [1, 2, 3, 4, 5, 6, 7] : days), day]) : (all ? [1, 2, 3, 4, 5, 6, 7] : days).filter((d) => d !== day));
    start(async () => {
      const r = await toggleDeliveryDayAction(supplierId, day, on);
      if (r.ok) setDays(r.days);
      else { setDays(saved); setError(r.error); }
    });
  };

  return (
    <>
      {WEEKDAYS.map((d, i) => {
        const on = all || days.includes(d.n);
        const last = on && days.length === 1;
        return (
          <td key={d.n} className={cn("px-1 py-2 text-center align-middle", on ? "bg-success/5" : "bg-surface-2/60", d.n === todayW && "bg-accent-soft/40")}>
            {canEdit ? (
              <label className={cn("inline-flex flex-col", last ? "cursor-not-allowed" : "cursor-pointer", "items-center gap-0.5 touch-manipulation")} title={last ? "Dernier jour de livraison : cochez-en un autre avant de le décocher" : on ? `Livré le ${d.label} : toucher pour décocher` : `Pas de livraison le ${d.label} : toucher pour cocher`}>
                <input type="checkbox" className="peer sr-only" checked={on} disabled={pending || last} onChange={(e) => toggle(d.n, e.target.checked)}
                  aria-label={`${supplierName} livre le ${d.label}`} data-planning-day={d.n} />
                <span className={cn("flex h-8 w-8 items-center justify-center rounded-lg border-2 transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-accent",
                  on ? "border-success bg-success text-white" : "border-border-strong bg-surface text-transparent hover:border-success/60")}>
                  <Check className="h-4 w-4" strokeWidth={3} aria-hidden />
                </span>
                <span className={cn("text-[9px] font-semibold uppercase tracking-wide text-accent", !orders.has(d.n) && "invisible")} title="Jour de commande pour la livraison suivante">Cde</span>
              </label>
            ) : (
              <span className="inline-flex flex-col items-center gap-0.5">
                {on ? <span className="inline-flex items-center gap-1 rounded-full border border-success/30 bg-success/10 px-2 py-0.5 text-[10px] font-semibold text-success"><Truck className="h-3 w-3" aria-hidden />LIV</span> : null}
                <span className={cn("text-[9px] font-semibold uppercase tracking-wide text-accent", !orders.has(d.n) && "invisible")}>Cde</span>
              </span>
            )}
            {error && i === 0 && <span role="alert" className="block text-[9px] font-semibold text-danger" title={error}>Non enregistré</span>}
          </td>
        );
      })}
    </>
  );
}
