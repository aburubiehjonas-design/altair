"use client";
/** Carte d'un fournisseur dans le panier : franco, heure limite et jour de livraison. */
import { HolidayDelivery } from "../commandes/holiday-delivery";

import Link from "next/link";

import { CalendarDays, ChevronDown, Truck } from "lucide-react";

import { WEEKDAYS, deliveryCalendar, isoWeekdayOf, orderForDeliveryLabel } from "@/lib/purchasing/order-day";
import { minutesBeforeCutoff, cutoffLabel } from "@/lib/purchasing/order-progress";
import { francoLabel } from "@/lib/purchasing/franco";

import { MinimumBar } from "@/components/purchasing/minimum-bar";

import { cn } from "@/components/ui/cn";

import { type CartGroup, type SupplierOpts, dayLabel } from "./commun";

export function FrancoEtHeure({ g, time, canManage }: { g: CartGroup; time: string; canManage: boolean }) {
  const progress = g.fst?.progress ?? null;
  const left = minutesBeforeCutoff(time, g.s.cutoff);
  return (
    <>
      <p className="mt-2 flex flex-wrap items-center gap-x-2 text-meta text-muted">
        <Truck className="h-4 w-4" aria-hidden />
        {g.s.franco ? (
          <>
            {francoLabel(g.s.franco)}
            {g.fst && g.fst.uncounted > 0 && (
              <>
                {" "}
                ({g.fst.uncounted} produit{g.fst.uncounted > 1 ? "s" : ""} sans contenance non compté
                {g.fst.uncounted > 1 ? "s" : ""})
              </>
            )}
          </>
        ) : (
          <>
            Franco non renseigné
            {canManage && (
              <>
                {" "}
                ·{" "}
                <Link href={`/fournisseurs/${g.s.id}`} className="font-medium text-accent hover:underline">
                  le renseigner
                </Link>
              </>
            )}
          </>
        )}
        {g.s.cutoff && (
          <span className={g.s.cutoffPassed ? "text-warning" : ""}>
            · commander avant {g.s.cutoff}
            {left !== null && left > 0 ? ` (${cutoffLabel(left)})` : g.s.cutoffPassed ? " : heure passée" : ""}
          </span>
        )}
      </p>
      {progress && g.s.franco && (
        <MinimumBar progress={progress} min={g.s.franco.min} unit={g.s.franco.unit} className="mt-3" />
      )}
    </>
  );
}

type SetOpt = (sid: string, patch: Partial<SupplierOpts>) => void;

export function JourDeLivraison({
  g,
  o,
  today,
  time,
  setOpt,
}: {
  g: CartGroup;
  o: SupplierOpts;
  today: string;
  time: string;
  setOpt: SetOpt;
}) {
  const rhythm = { deliveryDays: g.s.deliveryDays, cutoff: g.s.cutoff, leadTimeDays: g.s.leadTimeDays };
  const cal = deliveryCalendar(today, time, rhythm);
  const possible = cal.filter((c) => c.ok);
  const dateOk = !!o.date && possible.some((c) => c.date === o.date);
  const pairs = orderForDeliveryLabel(rhythm);
  return (
    <div className="mt-3" data-cart-delivery>
      <button
        type="button"
        onClick={() => setOpt(g.s.id, { pick: !o.pick })}
        aria-expanded={!!o.pick}
        data-cart-date-button
        className={cn(
          "flex h-12 w-full items-center gap-3 rounded-2xl border bg-surface-2/60 px-3 text-left touch-manipulation",
          dateOk ? "border-transparent" : "border-danger/40",
        )}
      >
        <CalendarDays className="h-5 w-5 shrink-0 text-accent" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-sm">
          <span className="text-muted">Livraison </span>
          <b className={dateOk ? "text-fg" : "text-danger"}>{o.date ? dayLabel(o.date) : "à choisir"}</b>
        </span>
        <ChevronDown
          className={cn("h-5 w-5 shrink-0 text-muted transition-transform", o.pick && "rotate-180")}
          aria-hidden
        />
      </button>
      <HolidayDelivery date={o.date} />
      {o.pick && (
        <div className="mt-2 rounded-2xl border border-border bg-surface p-2" data-cart-days>
          {pairs && (
            <p className="px-1 pb-2 text-xs font-medium text-accent" data-cart-rhythm>
              Commande {pairs}
              {g.s.cutoff ? ` · avant ${g.s.cutoff.replace(":00", " h").replace(":", " h ")}` : ""}
            </p>
          )}
          {possible.length ? (
            <div className="grid grid-cols-4 gap-1.5" role="group" aria-label={`Date de livraison ${g.s.name}`}>
              {possible.map((c) => (
                <button
                  key={c.date}
                  type="button"
                  aria-pressed={o.date === c.date}
                  onClick={() => setOpt(g.s.id, { date: c.date, pick: false })}
                  title={`Livraison possible le ${dayLabel(c.date)}`}
                  data-cart-day={c.date}
                  data-ok="1"
                  className={cn(
                    "flex h-12 min-w-0 flex-col items-center justify-center rounded-xl border text-xs leading-tight touch-manipulation",
                    o.date === c.date
                      ? "border-accent bg-accent text-white"
                      : "border-border bg-surface font-semibold text-fg hover:border-accent",
                  )}
                >
                  <span>{WEEKDAYS[isoWeekdayOf(c.date) - 1]!.short}</span>
                  <span className="num text-meta">
                    {Number(c.date.slice(8, 10))}/{c.date.slice(5, 7)}
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <p className="p-2 text-xs text-muted">
              Aucune livraison possible dans les 14 prochains jours d&apos;après les réglages de ce fournisseur.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
