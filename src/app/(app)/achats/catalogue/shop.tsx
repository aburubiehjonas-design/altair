"use client";
import Link from "next/link";
import { useActionState, useEffect, useMemo, useState } from "react";
import { CheckCircle2, Minus, Plus, Search, ShoppingBasket, Truck, X } from "lucide-react";
import { D, Money, formatEUR, formatQuantity, formatUnitPrice } from "@/lib/finance";
import { minimumProgress, minutesBeforeCutoff, cutoffLabel } from "@/lib/purchasing/order-progress";
import { minimumAdvice } from "@/lib/purchasing/best-supplier";
import type { CatalogItem, CatalogSupplier } from "@/lib/services/order-catalog";
import { MinimumBar } from "@/components/purchasing/minimum-bar";
import { SupplierAvatar } from "@/components/purchasing/supplier-avatar";
import { Alert, Badge, Button } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { submitCartAction, type CartState } from "./actions";

type Supplier = CatalogSupplier & { logo: number | null };
type CartLine = { itemId: string; supplierId: string; amount: string };

const dayLabel = (iso: string | null) => (iso ? new Date(`${iso}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "short", day: "2-digit", month: "2-digit", timeZone: "UTC" }) : "date inconnue");
const step = (v: string, by: number) => { const n = new D(v || "0").plus(by); return n.lte(0) ? "0" : n.toString(); };
const qtyOf = (it: CatalogItem, amount: string) => new D(amount).times(it.packSize ?? "1");
const lineHt = (it: CatalogItem, supplierId: string, amount: string) => {
  const o = it.offers.find((x) => x.supplierId === supplierId);
  return o ? Money.of(qtyOf(it, amount).times(o.unitPriceHt)).round() : null;
};
const packPrice = (it: CatalogItem, unitPrice: string) => (it.packSize ? formatEUR(Money.of(new D(unitPrice).times(it.packSize)).round()) : `${formatUnitPrice(unitPrice)} / ${it.unit}`);

export function CatalogShop({ establishmentId, canManage, today, time, families, items, suppliers }: {
  establishmentId: string; canManage: boolean; today: string; time: string; families: string[]; items: CatalogItem[]; suppliers: Supplier[];
}) {
  const storeKey = `altair.panier.${establishmentId}`;
  const sup = useMemo(() => new Map(suppliers.map((s) => [s.id, s])), [suppliers]);
  const byId = useMemo(() => new Map(items.map((i) => [i.itemId, i])), [items]);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<string>("tout");
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState(true);
  const [s, action, pending] = useActionState<CartState, FormData>(submitCartAction, { status: "idle", message: null, results: [] });

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storeKey) ?? "[]") as CartLine[];
      setCart(saved.filter((l) => byId.get(l.itemId)?.offers.some((o) => o.supplierId === l.supplierId)));
    } catch { /* panier illisible : vide */ }
    setLoaded(true);
  }, [storeKey, byId]);
  useEffect(() => { if (loaded) localStorage.setItem(storeKey, JSON.stringify(cart)); }, [cart, loaded, storeKey]);
  useEffect(() => { if (s.status === "success") { setCart([]); localStorage.removeItem(storeKey); } }, [s, storeKey]);

  const inCart = (itemId: string) => cart.find((l) => l.itemId === itemId);
  const setLine = (itemId: string, supplierId: string, amount: string) => setCart((c) => {
    const rest = c.filter((l) => l.itemId !== itemId);
    return new D(amount || "0").gt(0) ? [...rest, { itemId, supplierId, amount }] : rest;
  });
  const add = (it: CatalogItem) => setLine(it.itemId, it.cheapest ?? it.offers[0]!.supplierId, it.suggested ? new D(it.suggested).toString() : "1");

  const shown = items.filter((it) => {
    if (q.trim() && !`${it.name} ${it.family ?? ""}`.toLowerCase().includes(q.trim().toLowerCase())) return false;
    if (filter === "proposes") return !!it.suggested;
    if (filter === "carte") return it.dishes.length > 0;
    if (filter !== "tout") return it.family === filter;
    return true;
  });

  const groups = useMemo(() => {
    const m = new Map<string, { line: CartLine; it: CatalogItem; ht: Money }[]>();
    for (const l of cart) {
      const it = byId.get(l.itemId);
      const ht = it ? lineHt(it, l.supplierId, l.amount) : null;
      if (!it || !ht) continue;
      m.set(l.supplierId, [...(m.get(l.supplierId) ?? []), { line: l, it, ht }]);
    }
    return [...m].map(([sid, lines]) => ({ s: sup.get(sid)!, lines, ht: Money.sum(lines.map((x) => x.ht)) })).filter((g) => g.s)
      .sort((a, b) => (a.s.delivery ?? "9").localeCompare(b.s.delivery ?? "9") || a.s.name.localeCompare(b.s.name, "fr"));
  }, [cart, byId, sup]);
  const total = Money.sum(groups.map((g) => g.ht));
  const advice = useMemo(() => minimumAdvice(groups.flatMap((g) => g.lines.map((x) => ({
    itemId: x.it.itemId, name: x.it.name, supplierId: g.s.id, amountHt: new D(x.ht.toFixed()),
    alternatives: x.it.offers.filter((o) => o.supplierId !== g.s.id).map((o) => ({ supplierId: o.supplierId, amountHt: new D(lineHt(x.it, o.supplierId, x.line.amount)!.toFixed()) })),
  }))), new Map(suppliers.map((x) => [x.id, x.minOrderHt ? new D(x.minOrderHt) : null]))), [groups, suppliers]);

  const submit = (send: boolean) => {
    const fd = new FormData();
    fd.set("payload", JSON.stringify({ establishmentId, lines: cart, send, email }));
    action(fd);
  };

  if (s.status === "success" && s.results.length) return <CartDone s={s} />;

  return (
    <div className="pb-28" data-catalog>
      <div className="sticky top-16 lg:top-[72px] z-10 -mx-4 mb-4 space-y-2 bg-canvas/95 px-4 pb-3 pt-1 backdrop-blur lg:-mx-10 lg:px-10">
        <label className="relative block">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
          <span className="sr-only">Rechercher un produit</span>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Rechercher un produit" className="h-11 w-full rounded-full border border-border bg-surface pl-9 pr-4 text-sm shadow-xs placeholder:text-muted" />
        </label>
        <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Filtrer">
          {[["tout", "Tout"], ["proposes", "Proposés"], ["carte", "Sur la carte"], ...families.map((f) => [f, f])].map(([k, label]) => (
            <button key={k} type="button" onClick={() => setFilter(k!)} aria-pressed={filter === k}
              className={cn("h-9 shrink-0 rounded-full border px-3.5 text-[13px] font-medium touch-manipulation", filter === k ? "border-accent bg-accent text-white" : "border-border bg-surface text-fg hover:border-border-strong")}>{label}</button>
          ))}
        </div>
      </div>

      {!shown.length && <p className="py-10 text-center text-sm text-muted">Aucun produit ne correspond.</p>}
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {shown.map((it) => {
          const line = inCart(it.itemId);
          const chosen = line?.supplierId ?? it.cheapest ?? it.offers[0]!.supplierId;
          const offer = it.offers.find((o) => o.supplierId === chosen)!;
          const cs = sup.get(chosen);
          return (
            <li key={it.itemId} className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-3.5 shadow-xs" data-catalog-item={it.name}>
              <div className="flex items-start gap-3">
                <span aria-hidden className="grid h-14 w-14 shrink-0 place-items-center rounded-xl bg-surface-2 text-lg font-semibold text-muted">{it.name.slice(0, 1).toUpperCase()}</span>
                <div className="min-w-0 flex-1">
                  <p className="font-semibold leading-snug">{it.name}</p>
                  <p className="text-xs text-muted">{[it.family, it.packSize ? `${it.packLabel ?? "colis"} de ${formatQuantity(it.packSize)} ${it.unit}` : `à l'unité (${it.unit})`].filter(Boolean).join(" · ")}</p>
                  {it.dishes.length > 0 && <p className="mt-0.5 truncate text-[11px] text-accent" title={it.dishes.join(", ")}>Sur la carte : {it.dishes.slice(0, 2).join(", ")}{it.dishes.length > 2 ? ` +${it.dishes.length - 2}` : ""}</p>}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {cs && <SupplierAvatar id={cs.id} name={cs.name} logo={cs.logo} size="sm" />}
                <div className="min-w-0 flex-1 text-xs">
                  {it.offers.length > 1 ? (
                    <select aria-label={`Fournisseur pour ${it.name}`} value={chosen} onChange={(e) => (line ? setLine(it.itemId, e.target.value, line.amount) : setLine(it.itemId, e.target.value, it.suggested ? new D(it.suggested).toString() : "1"))}
                      className="h-8 w-full truncate rounded-lg border border-border bg-field px-2 text-xs">
                      {it.offers.map((o) => <option key={o.supplierId} value={o.supplierId}>{sup.get(o.supplierId)?.name} · {o.normalized ? `${formatUnitPrice(o.normalized)} ${it.baseLabel}` : `${formatUnitPrice(o.unitPriceHt)} / ${it.unit}`}{o.supplierId === it.cheapest ? " · le moins cher" : ""}</option>)}
                    </select>
                  ) : <p className="truncate font-medium">{cs?.name}</p>}
                  <p className="mt-0.5 text-muted">Livraison {dayLabel(cs?.delivery ?? null)}{it.offers.length > 1 && chosen === it.cheapest ? " · le moins cher" : ""}</p>
                </div>
              </div>
              <div className="mt-auto flex items-end justify-between gap-2">
                <div>
                  <p className="num text-lg font-semibold">{packPrice(it, offer.unitPriceHt)} <span className="text-xs font-normal text-muted">HT</span></p>
                  {offer.normalized && <p className="num text-[11px] text-muted">{formatUnitPrice(offer.normalized)} € {it.baseLabel}</p>}
                  {it.suggested && !line && <p className="text-[11px] text-warning">Proposé : {formatQuantity(it.suggested)} {it.packSize ? it.packLabel ?? "colis" : it.unit}</p>}
                </div>
                {!canManage ? null : line ? (
                  <div className="flex items-center gap-1" data-stepper>
                    <button type="button" aria-label="Retirer un" onClick={() => setLine(it.itemId, line.supplierId, step(line.amount, -1))} className="grid h-11 w-11 place-items-center rounded-full border border-border bg-surface touch-manipulation"><Minus className="h-4 w-4" /></button>
                    <input aria-label={`Quantité de ${it.name}`} value={line.amount.replace(".", ",")} inputMode="decimal" onChange={(e) => { const v = e.target.value.replace(",", "."); if (/^\d{0,7}(\.\d{0,4})?$/.test(v)) setLine(it.itemId, line.supplierId, v || "0"); }}
                      className="num h-11 w-14 rounded-xl border border-border bg-field text-center text-base font-semibold" />
                    <button type="button" aria-label="Ajouter un" onClick={() => setLine(it.itemId, line.supplierId, step(line.amount, 1))} className="grid h-11 w-11 place-items-center rounded-full bg-accent text-white touch-manipulation"><Plus className="h-4 w-4" /></button>
                  </div>
                ) : (
                  <button type="button" onClick={() => add(it)} className="inline-flex h-11 items-center gap-1.5 rounded-full bg-accent px-4 text-sm font-semibold text-white shadow-xs touch-manipulation" data-add>
                    <Plus className="h-4 w-4" aria-hidden />Ajouter
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {cart.length > 0 && !open && (
        <button type="button" onClick={() => setOpen(true)} data-cart-banner
          className="fixed inset-x-3 bottom-[calc(var(--tabbar-h)+0.75rem)] z-30 mx-auto flex max-w-3xl items-center gap-3 rounded-2xl bg-fg px-4 py-3 text-left text-bg shadow-float touch-manipulation lg:bottom-6">
          <ShoppingBasket className="h-6 w-6 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">Voir mon panier</span>
            <span className="block text-xs opacity-80">{cart.length} référence{cart.length > 1 ? "s" : ""} · {groups.length} fournisseur{groups.length > 1 ? "s" : ""}</span></span>
          <span className="num text-base font-semibold">{formatEUR(total)} HT</span>
        </button>
      )}

      {open && (
        <div className="fixed inset-0 z-50 flex flex-col bg-bg" role="dialog" aria-modal="true" aria-label="Mon panier" data-cart>
          <header className="flex h-14 items-center gap-3 border-b border-border px-4">
            <ShoppingBasket className="h-5 w-5 text-accent" aria-hidden />
            <h2 className="flex-1 text-base font-semibold">Mon panier</h2>
            <button type="button" onClick={() => setOpen(false)} aria-label="Fermer le panier" className="grid h-10 w-10 place-items-center rounded-full hover:bg-surface-2"><X className="h-5 w-5" /></button>
          </header>
          <div className="flex-1 overflow-y-auto px-4 py-4">
            <div className="mx-auto max-w-3xl space-y-4">
              {!groups.length && <p className="py-10 text-center text-sm text-muted">Le panier est vide.</p>}
              {groups.map((g) => {
                const progress = minimumProgress(g.ht.toFixed(), g.s.minOrderHt);
                const left = minutesBeforeCutoff(time, g.s.cutoff);
                const adv = advice.find((a) => a.supplierId === g.s.id);
                return (
                  <section key={g.s.id} className="rounded-2xl border border-border bg-surface p-4 shadow-xs" data-cart-supplier={g.s.name}>
                    <div className="mb-3 flex items-start gap-3">
                      <SupplierAvatar id={g.s.id} name={g.s.name} logo={g.s.logo} />
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold">{g.s.name}</p>
                        <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted"><Truck className="h-3.5 w-3.5" aria-hidden />Livraison {dayLabel(g.s.delivery)}
                          {g.s.cutoff && <span className={g.s.cutoffPassed ? "text-warning" : ""}>· commander avant {g.s.cutoff}{left !== null && left > 0 ? ` (${cutoffLabel(left)})` : g.s.cutoffPassed ? " : passée, livraison suivante" : ""}</span>}</p>
                        <p className="text-[11px] text-muted">{g.s.email ? `Bon envoyé à ${g.s.email}` : "Pas d'adresse e-mail sur la fiche : bon à transmettre vous-même"}</p>
                      </div>
                      <p className="num text-right font-semibold">{formatEUR(g.ht)}</p>
                    </div>
                    {progress && g.s.minOrderHt && <MinimumBar progress={progress} min={g.s.minOrderHt} className="mb-3" />}
                    {adv && adv.moves.length > 0 && (
                      <div className="mb-3 rounded-xl border border-warning/30 bg-warning/8 p-3 text-xs" data-minimum-advice>
                        <p className="mb-1.5 font-medium">Minimum non atteint : ces produits sont aussi chez un fournisseur déjà au minimum.</p>
                        <ul className="space-y-1">{adv.moves.slice(0, 4).map((m) => (
                          <li key={m.itemId} className="flex items-center justify-between gap-2">
                            <span>{m.name} → {sup.get(m.to)?.name} ({m.extraHt.gt(0) ? `+${formatEUR(Money.of(m.extraHt))}` : m.extraHt.lt(0) ? `−${formatEUR(Money.of(m.extraHt.abs()))}` : "même prix"})</span>
                            <button type="button" className="shrink-0 font-semibold text-accent" onClick={() => { const l = cart.find((x) => x.itemId === m.itemId)!; setLine(m.itemId, m.to, l.amount); }}>Déplacer</button>
                          </li>
                        ))}</ul>
                      </div>
                    )}
                    <ul className="divide-y divide-border">
                      {g.lines.map(({ line, it, ht }) => (
                        <li key={it.itemId} className="flex items-center gap-3 py-2">
                          <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{it.name}</p>
                            <p className="text-[11px] text-muted">{it.packSize ? `${it.packLabel ?? "colis"} de ${formatQuantity(it.packSize)} ${it.unit}` : it.unit} · {packPrice(it, it.offers.find((o) => o.supplierId === g.s.id)!.unitPriceHt)}</p></div>
                          <div className="flex items-center gap-1">
                            <button type="button" aria-label={`Retirer un ${it.name}`} onClick={() => setLine(it.itemId, g.s.id, step(line.amount, -1))} className="grid h-10 w-10 place-items-center rounded-full border border-border touch-manipulation"><Minus className="h-4 w-4" /></button>
                            <span className="num w-10 text-center font-semibold">{formatQuantity(line.amount)}</span>
                            <button type="button" aria-label={`Ajouter un ${it.name}`} onClick={() => setLine(it.itemId, g.s.id, step(line.amount, 1))} className="grid h-10 w-10 place-items-center rounded-full border border-border touch-manipulation"><Plus className="h-4 w-4" /></button>
                          </div>
                          <span className="num w-20 text-right text-sm">{formatEUR(ht)}</span>
                        </li>
                      ))}
                    </ul>
                  </section>
                );
              })}
            </div>
          </div>
          {groups.length > 0 && canManage && (
            <footer className="border-t border-border bg-surface px-4 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] pt-3">
              <div className="mx-auto max-w-3xl space-y-2">
                {s.status === "error" && s.message && <Alert tone="danger" title={s.message} />}
                <div className="flex items-center justify-between text-sm"><span className="text-muted">{groups.length} bon{groups.length > 1 ? "s" : ""} de commande · produits HT</span><span className="num text-lg font-semibold">{formatEUR(total)}</span></div>
                <label className="flex items-center gap-2 text-xs text-muted"><input type="checkbox" checked={email} onChange={(e) => setEmail(e.target.checked)} data-cart-email /> Envoyer chaque bon par e-mail au fournisseur à la validation</label>
                <div className="grid grid-cols-[auto_1fr] gap-2">
                  <Button type="button" variant="secondary" disabled={pending} onClick={() => submit(false)}>Brouillon</Button>
                  <Button type="button" disabled={pending} onClick={() => submit(true)} data-cart-send>{pending ? "Envoi…" : email ? "Valider et envoyer" : "Valider les commandes"}</Button>
                </div>
              </div>
            </footer>
          )}
        </div>
      )}
    </div>
  );
}

function CartDone({ s }: { s: CartState }) {
  return (
    <div className="mx-auto max-w-2xl space-y-4" data-cart-done>
      <div className="flex items-center gap-3"><CheckCircle2 className="h-8 w-8 text-success" aria-hidden /><h2 className="text-xl font-semibold">{s.message}</h2></div>
      <ul className="space-y-2">
        {s.results.map((r) => (
          <li key={r.orderId}><Link href={`/achats/commandes/${r.orderId}`} className="flex items-center gap-3 rounded-2xl border border-border bg-surface p-4 shadow-xs hover:border-border-strong">
            <div className="min-w-0 flex-1"><p className="font-semibold">{r.supplierName}{r.number ? ` · ${r.number}` : " · brouillon"}</p>
              <p className="text-xs text-muted">Livraison {dayLabel(r.expectedDate)} · {formatEUR(Money.of(r.totalHt))} HT</p></div>
            {r.mail ? (r.mail.emailed ? <Badge tone="success">E-mail envoyé</Badge> : <Badge tone="warning">{r.mail.reason === "sans_boite" ? "Boîte d'envoi non reliée" : "Pas d'adresse e-mail"}</Badge>) : r.number ? <Badge tone="neutral">À transmettre</Badge> : <Badge tone="neutral">Brouillon</Badge>}
          </Link></li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2"><Link href="/achats/receptions" className="inline-flex h-10 items-center rounded-[10px] bg-accent px-4 text-sm font-semibold text-white">Voir les réceptions</Link>
        <a href="/achats/catalogue" className="inline-flex h-10 items-center rounded-[10px] border border-border bg-surface px-4 text-sm font-semibold">Nouvelle commande</a></div>
    </div>
  );
}
