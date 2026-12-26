"use client";
import { HolidayDelivery } from "../commandes/holiday-delivery";

import { unitCount } from "@/lib/format/quantite";

import Link from "next/link";

import { AlertCircle, CalendarDays, ChevronDown, Minus, Plus, Sparkles, Truck } from "lucide-react";

import { WEEKDAYS, deliveryCalendar, isoWeekdayOf, orderForDeliveryLabel } from "@/lib/purchasing/order-day";
import { productIllustration } from "@/lib/purchasing/product-images";
import { D, Money, formatEUR, formatUnitPrice } from "@/lib/finance";
import { minutesBeforeCutoff, cutoffLabel } from "@/lib/purchasing/order-progress";
import { francoLabel } from "@/lib/purchasing/franco";

import { MinimumBar } from "@/components/purchasing/minimum-bar";
import { SupplierAvatar } from "@/components/purchasing/supplier-avatar";
import { ProductThumb } from "@/components/purchasing/module-header";

import { cn } from "@/components/ui/cn";

import { amountAt, packOf, proposedFor, qtyOf } from "@/lib/purchasing/cart-packs";

import {
  type CartGroup,
  type CartLine,
  type CatalogItem,
  type RowActions,
  type Supplier,
  type SupplierOpts,
  dayLabel,
  extraLabel,
  proposedLabel,
  step,
} from "./commun";
import type { Conseils } from "./panier-groupes";
/** La commande d'un fournisseur dans le panier : franco, date de livraison, conseils, lignes et commentaire. */
export function CartSupplierCard({
  g,
  o,
  items,
  cart,
  byId,
  sup,
  advice,
  faster,
  today,
  time,
  canManage,
  setLine,
  setOpt,
  moveFaster,
}: {
  g: CartGroup;
  /** Date et commentaire choisis pour ce fournisseur. */
  o: SupplierOpts;
  items: CatalogItem[];
  cart: CartLine[];
  byId: Map<string, CatalogItem>;
  sup: Map<string, Supplier>;
  today: string;
  time: string;
  canManage: boolean;
  setLine: RowActions["setLine"];
  setOpt: (sid: string, patch: Partial<SupplierOpts>) => void;
  moveFaster: (m: Conseils["faster"][number]) => void;
} & Conseils) {
  const progress = g.fst?.progress ?? null;
  const left = minutesBeforeCutoff(time, g.s.cutoff);
  const adv = advice.find((a) => a.supplierId === g.s.id);
  const rhythm = { deliveryDays: g.s.deliveryDays, cutoff: g.s.cutoff, leadTimeDays: g.s.leadTimeDays };
  const cal = deliveryCalendar(today, time, rhythm);
  const possible = cal.filter((c) => c.ok);
  const dateOk = !!o.date && possible.some((c) => c.date === o.date);
  const pairs = orderForDeliveryLabel(rhythm);
  const missing = items.filter(
    (it) =>
      it.suggested &&
      (it.cheapest ?? it.offers[0]?.supplierId) === g.s.id &&
      !g.lines.some((x) => x.it.itemId === it.itemId && new D(x.line.amount).gte(proposedFor(it, g.s.id))) &&
      !cart.some((l) => l.itemId === it.itemId && l.supplierId !== g.s.id),
  );
  return (
    <section
      className="min-w-0 rounded-3xl border border-border bg-surface p-4 shadow-xs sm:p-5"
      data-cart-supplier={g.s.name}
    >
      <div className="flex items-center gap-3">
        <SupplierAvatar id={g.s.id} name={g.s.name} logo={g.s.logo} />
        <Link
          href={`/fournisseurs/${g.s.id}`}
          className="min-w-0 flex-1 truncate text-lg font-bold text-accent underline-offset-4 hover:underline"
        >
          {g.s.name}
        </Link>
        <p className="num text-lg font-bold">{formatEUR(g.ht)}</p>
      </div>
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
      {/* Date de livraison (v0.301, demande du porteur) : un seul bouton ; il ouvre les jours où ce fournisseur peut livrer. */}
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
      {adv && adv.moves.length > 0 && (
        <div className="mt-3 rounded-xl border border-warning/30 bg-warning/8 p-3 text-xs" data-minimum-advice>
          <p className="mb-1.5 font-medium">
            Minimum non atteint : ces produits sont aussi chez un fournisseur déjà au minimum.
          </p>
          <ul className="space-y-1">
            {adv.moves.slice(0, 4).map((m) => (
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
        </div>
      )}
      {faster.some((m) => m.from === g.s.id) && (
        <div className="mt-3 rounded-xl border border-accent/30 bg-accent/5 p-3 text-xs" data-faster-advice>
          <p className="mb-1.5 font-medium">
            {g.fst && !g.fst.ok
              ? "Franco non atteint : ces produits peuvent arriver plus vite ailleurs."
              : "Plus rapide ailleurs, si c'est urgent :"}
          </p>
          <ul className="space-y-1">
            {faster
              .filter((m) => m.from === g.s.id)
              .slice(0, 6)
              .map((m) => (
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
        </div>
      )}
      <ul className="mt-3 divide-y divide-border">
        {g.lines.map(({ line, it, ht }) => {
          const off = it.offers.find((x) => x.supplierId === g.s.id)!;
          const pk = packOf(it, g.s.id);
          return (
            <li key={it.itemId} className="flex items-start gap-3 py-3" data-cart-line>
              <ProductThumb src={it.image} fallback={productIllustration(it.name, it.family)} />
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2">
                  <p className="line-clamp-2 min-w-0 font-semibold leading-snug text-accent">{it.name}</p>
                  <span className="num shrink-0 font-semibold">{formatEUR(ht)}</span>
                </div>
                <p className="truncate text-xs text-muted">
                  {pk.size ? `${pk.label ?? "Colis"} de ${unitCount(pk.size, it.unit)}` : it.unit} ·{" "}
                  <span className="num">
                    {formatUnitPrice(off.unitPriceHt)} / {it.unit}
                  </span>
                </p>
                <div
                  className="mt-2 inline-flex items-center gap-1 rounded-2xl border border-border bg-surface p-1"
                  data-stepper
                >
                  <button
                    type="button"
                    aria-label={`Retirer un ${it.name}`}
                    onClick={() => setLine(it.itemId, g.s.id, step(line.amount, -1))}
                    className="grid h-10 w-10 place-items-center rounded-full bg-surface-2 touch-manipulation"
                  >
                    <Minus className="h-4 w-4" />
                  </button>
                  <span className="w-24 text-center leading-tight">
                    <span className="num block truncate text-body font-bold">
                      {unitCount(line.amount, pk.size ? (pk.label ?? "colis") : it.unit)}
                    </span>
                    {pk.size && (
                      <span className="num block truncate text-xs text-muted">
                        {unitCount(qtyOf(it, g.s.id, line.amount).toString(), it.unit)}
                      </span>
                    )}
                  </span>
                  <button
                    type="button"
                    aria-label={`Ajouter un ${it.name}`}
                    onClick={() => setLine(it.itemId, g.s.id, step(line.amount, 1))}
                    className="grid h-10 w-10 place-items-center rounded-full bg-surface-2 touch-manipulation"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      {missing.length > 0 && (
        <div className="mt-3 rounded-2xl bg-success/8 p-3 text-meta sm:p-4" data-cart-recommendation>
          <p className="flex items-center gap-2 font-semibold">
            <Sparkles className="h-4 w-4 text-success" aria-hidden />
            Recommandation
          </p>
          <ul className="mt-2 space-y-1.5">
            {missing.slice(0, 5).map((it) => (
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
        </div>
      )}
      {o.showComment || o.comment ? (
        <label className="mt-3 block text-meta font-medium">
          Commentaire pour {g.s.name}
          <textarea
            value={o.comment}
            maxLength={500}
            rows={2}
            onChange={(e) => setOpt(g.s.id, { comment: e.target.value })}
            className="mt-1 block w-full rounded-xl border border-border bg-field p-3 text-sm"
            placeholder="Ex. livrer par l'entrée de service"
            data-cart-comment
          />
        </label>
      ) : (
        <button
          type="button"
          onClick={() => setOpt(g.s.id, { showComment: true })}
          className="mt-3 inline-flex min-h-10 items-center gap-2 text-left text-meta font-semibold"
        >
          <Plus className="h-4 w-4 shrink-0" aria-hidden />
          Ajouter un commentaire
        </button>
      )}
      {g.s.noCustomerRef && (
        <p
          className="mt-3 flex items-start gap-2 rounded-xl border border-danger/25 bg-danger/5 p-3 text-meta text-danger"
          data-cart-no-customer-ref
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span className="min-w-0">
            <b>Numéro client manquant.</b> Le bon indiquera « Code client : À communiquer ».{" "}
            <Link href={`/fournisseurs/${g.s.id}`} className="underline">
              À saisir sur la fiche du fournisseur.
            </Link>
          </span>
        </p>
      )}
      {!g.s.email && (
        <p
          className="mt-3 flex items-start gap-2 rounded-xl border border-danger/25 bg-danger/5 p-3 text-meta text-danger"
          data-cart-no-email
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span className="min-w-0">
            <b>Pas d&apos;e-mail de commande.</b> Le bon ne partira pas tout seul :{" "}
            <Link href={`/fournisseurs/${g.s.id}`} className="underline">
              ajoutez l&apos;e-mail sur sa fiche
            </Link>
            {g.s.phone ? `, ou appelez le ${g.s.phone} après l'envoi` : ", ou transmettez le bon vous-même"}.
          </span>
        </p>
      )}
    </section>
  );
}
