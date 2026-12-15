import { isCentralPurchasing } from "@/lib/purchasing/central";
import type { Metadata } from "next";
import Link from "next/link";
import { Check, ChefHat, ChevronRight, ClipboardList, Clock, LayoutDashboard, Repeat, ShoppingCart, Store, Truck, type LucideIcon } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { orderCounts } from "@/lib/services/orders";
import { orderPlan } from "@/lib/services/order-planning";
import { establishmentOrderHabits } from "@/lib/services/order-habits";
import type { Habit } from "@/lib/purchasing/order-habits";
import { listInventories } from "@/lib/services/stock";
import { receptionsByDate } from "@/lib/services/order-catalog";
import { supplierReferenceCounts } from "@/lib/services/supplier-directory";
import { listSuppliers } from "@/lib/services/purchases";
import { loadScope } from "../../scope-data";
import { budgetBoard, pendingApprovals } from "@/lib/services/purchase-budgets";
import { budgetViews } from "@/components/purchasing/budget-views";
import { BudgetBar } from "@/components/purchasing/budget-bar";
import { ApprovalActions } from "@/components/purchasing/approval-actions";
import { COST_CENTER_LABELS } from "@/lib/purchasing/cost-centers";
import { formatEUR, Money } from "@/lib/finance";

export const metadata: Metadata = { title: "Achats et stocks" };
const today = () => new Date().toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Paris" }).replace(/^./, (c) => c.toUpperCase());

/**
 * Accueil du module Achats (v0.196), pensé pour la tablette et le téléphone : la dernière activité, puis une grande tuile par
 * geste du quotidien (commander, réceptionner, compter, déclarer une perte) avec son compteur, puis l'administration.
 */
export default async function PurchasingHome({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("purchases.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const canStock = hasPermission(s.ctx, "stock.view");
  const central = isCentralPurchasing(s.user);
  const [counts, rec, invs, refs, sups] = await Promise.all([
    orderCounts(s.ctx, scope.establishmentIds),
    receptionsByDate(s.ctx, scope.establishmentIds), canStock ? listInventories(s.ctx, scope.establishmentIds) : Promise.resolve([]),
    supplierReferenceCounts(s.ctx), listSuppliers(s.ctx),
  ]);
  // Budgets par poste et commandes à valider (v0.401).
  const canApprove = hasPermission(s.ctx, "purchases.approve");
  const [toApprove, boards] = await Promise.all([pendingApprovals(s.ctx, scope.establishmentIds), Promise.all(scope.establishmentIds.slice(0, 6).map((e) => budgetBoard(s.ctx, e)))]);
  const estName = new Map(scope.establishments.map((e) => [e.id, e.name]));
  // « À faire maintenant » (audit Achats A-02) : fournisseurs à commander aujourd'hui avant leur heure limite, livraisons du jour.
  const canOrder = hasPermission(s.ctx, "purchases.manage");
  const plans = canOrder ? await Promise.all(scope.establishmentIds.slice(0, 4).map((e) => Promise.all([orderPlan(s.ctx, e), establishmentOrderHabits(s.ctx, e).catch(() => [])])
    .then(([p, h]) => ({ e, p, h })).catch(() => null))) : [];
  const multi = scope.establishmentIds.length > 1;
  // « Comme d'habitude » (lot 2, A-15) : la commande habituelle du fournisseur du jour, prête à relire dans le panier.
  const habitLink = (e: string, sid: string, h: readonly Habit[]) => {
    const n = h.filter((x) => x.supplierId === sid).length;
    return n ? { href: `/achats/catalogue?habitude=${sid}${multi ? `&e=${e}` : ""}`, label: `Comme d'habitude · ${n} produit${n > 1 ? "s" : ""}` } : undefined;
  };
  const now: { key: string; href: string; title: string; hint: string; icon: LucideIcon; tone?: "danger"; habit?: { href: string; label: string } }[] = [
    ...plans.flatMap((x) => x ? x.p.suppliers.filter((sp) => sp.plan.status === "a_commander").map((sp) => ({
      key: `c-${x.e}-${sp.supplier.id}`, href: `/achats/catalogue${multi ? `?e=${x.e}` : ""}`, icon: ShoppingCart,
      title: `Commander ${sp.supplier.name}`, habit: habitLink(x.e, sp.supplier.id, x.h),
      hint: [sp.plan.cutoff ? `avant ${sp.plan.cutoff.slice(0, 5)}` : "aujourd'hui", sp.draftId ? "brouillon prêt" : null, multi ? estName.get(x.e) : null].filter(Boolean).join(" · "),
    })) : []),
    ...rec.days.flatMap((d) => d.orders).filter((o) => o.state === "aujourdhui" || o.state === "en_retard").map((o) => ({
      key: `r-${o.id}`, href: `/achats/commandes/${o.id}#reception`, icon: Truck, title: `Recevoir ${o.supplierName}`,
      hint: [o.state === "en_retard" ? "en retard" : "attendue aujourd'hui", multi ? o.establishmentName : null].filter(Boolean).join(" · "),
      ...(o.state === "en_retard" ? { tone: "danger" as const } : {}),
    })),
  ].slice(0, 8);
  const withBudget = boards.filter((b) => b.anyBudget);
  const waiting = rec.days.flatMap((d) => d.orders).filter((o) => o.state !== "recue");
  const late = waiting.filter((o) => o.state === "en_retard").length;
  const drafts = invs.filter((i) => i.inv.status !== "validated");
  const refTotal = [...refs.values()].reduce((a, r) => a + r.refs, 0);
  // Premier démarrage (audit ACHATS-001) : un compte neuf n'a ni fournisseur ni prix. Trois étapes, cochées toutes seules,
  // jusqu'à la première commande envoyée ; la carte disparaît ensuite.
  const canSetUp = hasPermission(s.ctx, "purchases.manage") && hasPermission(s.ctx, "stock.manage");
  // Lu dans les compteurs par statut : plus besoin de charger tout l'historique des commandes.
  const firstSent = counts.sent + counts.confirmed + counts.received + counts.cancelled > 0;
  const noPrices = sups.find((x) => !refs.get(x.id)?.refs);
  const start = canSetUp && !firstSent ? [
    { done: sups.length > 0, title: "Mes fournisseurs", links: [{ href: "/fournisseurs/importer", label: "Importer" }, { href: "/fournisseurs?nouveau=1#nouveau", label: "Ajouter" }] },
    { done: refTotal > 0, title: "Leurs prix", links: sups.length ? [{ href: `/fournisseurs/${(noPrices ?? sups[0]!).id}/tarifs`, label: "Photo ou fichier" }] : [] },
    { done: false, title: "1re commande", links: refTotal > 0 ? [{ href: "/achats/catalogue", label: "Commander" }] : [] },
  ] : null;
  const tiles: { href: string; title: string; value: string; hint: string; icon: LucideIcon; alert?: boolean }[] = [
    ...(canOrder ? [{ href: "/achats/catalogue", title: "Commander", value: counts.draft ? String(counts.draft) : "", hint: counts.draft ? (counts.draft > 1 ? "brouillons" : "brouillon") : "", icon: ShoppingCart }] : []),
    { href: "/achats/receptions", title: "Réceptions", value: waiting.length ? String(waiting.length) : "", hint: waiting.length ? (late ? `dont ${late} en retard` : "à recevoir") : "", icon: Truck, alert: late > 0 },
    ...(canStock ? [{ href: "/stocks/inventaires", title: "Inventaire", value: drafts.length ? String(drafts.length) : "", hint: drafts.length ? "en cours" : "", icon: ClipboardList }] : []),
    ...(hasPermission(s.ctx, "recipes.view") ? [{ href: "/menus", title: "Recettes", value: "", hint: "", icon: ChefHat }] : []),
  ];
  // Le reste du module, en deux entrées (audit Achats A-02) : chaque page y retrouve ses onglets.
  const more: { href: string; title: string; icon: LucideIcon }[] = central ? [] : [
    { href: "/fournisseurs", title: "Fournisseurs et prix", icon: Store },
    { href: "/achats/tableau-de-bord", title: "Suivi", icon: LayoutDashboard },
  ];
  return (
    <div className="space-y-6" data-purchasing-home>
      <header>
        <p className="text-[15px] text-muted">{today()}</p>
        <h1 className="mt-1 text-[40px] font-bold leading-tight tracking-tight">Bonjour.</h1>
      </header>
      {start && (
        <section aria-label="Démarrer" className="rounded-2xl border border-accent/40 bg-accent-soft p-4" data-purchasing-start>
          <h2 className="text-lg font-bold">Démarrer</h2>
          <ol className="mt-3 space-y-2">
            {start.map((st, i) => (
              <li key={st.title} className="flex flex-wrap items-center gap-3 rounded-xl bg-surface px-3 py-2.5" data-start-step={i + 1} data-done={st.done || undefined}>
                <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-sm font-bold ${st.done ? "bg-success text-bg" : "bg-surface-2 text-muted"}`}>{st.done ? <Check className="h-4 w-4" aria-label="Fait" /> : i + 1}</span>
                <span className={`min-w-0 flex-1 font-semibold ${st.done ? "text-muted line-through" : ""}`}>{st.title}</span>
                {!st.done && st.links.map((l) => <Link key={l.href} href={l.href} className="rounded-full bg-fg px-3 py-1.5 text-sm font-semibold text-bg touch-manipulation">{l.label}</Link>)}
              </li>
            ))}
          </ol>
        </section>
      )}
      {now.length > 0 && (
        <section aria-label="À faire maintenant" className="space-y-2" data-home-now>
          <h2 className="text-lg font-bold">À faire maintenant</h2>
          {now.map((t) => (
            <div key={t.key} className={`rounded-2xl border bg-surface shadow-xs ${t.tone ? "border-danger/40" : "border-border"}`}>
              <Link href={t.href} className="flex min-h-16 items-center gap-3 px-4 py-3 touch-manipulation" data-now-item>
                <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${t.tone ? "bg-danger/10 text-danger" : "bg-accent-soft text-accent"}`}><t.icon className="h-5 w-5" aria-hidden /></span>
                <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{t.title}</span><span className={`flex items-center gap-1 text-sm ${t.tone ? "font-semibold text-danger" : "text-muted"}`}><Clock className="h-3.5 w-3.5" aria-hidden />{t.hint}</span></span>
                <ChevronRight className="h-5 w-5 text-muted" aria-hidden />
              </Link>
              {t.habit && (
                <Link href={t.habit.href} className="mx-4 mb-3 flex min-h-11 items-center justify-center gap-2 rounded-xl bg-accent px-4 text-[15px] font-semibold text-white touch-manipulation" data-habit-link>
                  <Repeat className="h-4 w-4" aria-hidden />{t.habit.label}
                </Link>
              )}
            </div>
          ))}
        </section>
      )}
      {toApprove.length > 0 && (
        <section aria-label="À valider" className="space-y-2" data-home-approvals>
          <h2 className="text-lg font-bold">À valider <span className="num text-muted">{toApprove.length}</span></h2>
          {toApprove.map((a) => (
            <div key={a.id} className="flex flex-col gap-3 rounded-2xl border border-warning/40 bg-warning/5 p-4 sm:flex-row sm:items-center" data-approval={a.id}>
              <Link href={`/achats/commandes/${a.id}`} className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{a.supplierName} · <span className="num">{formatEUR(Money.of(a.totalHt))}</span></span>
                <span className="block truncate text-xs text-muted">{[a.costCenter ? COST_CENTER_LABELS[a.costCenter] : null, a.requestedBy, scope.establishments.length > 1 ? a.establishmentName : null].filter(Boolean).join(" · ")}</span>
              </Link>
              {canApprove && <div className="sm:w-64"><ApprovalActions orderId={a.id} compact /></div>}
            </div>
          ))}
        </section>
      )}
      {withBudget.length > 0 && (
        <section aria-label="Budgets de la semaine" className="rounded-2xl border border-border bg-surface p-4 shadow-xs" data-home-budgets>
          {withBudget.map((b) => (
            <div key={b.establishmentId} className="space-y-3 [&+&]:mt-4">
              {withBudget.length > 1 && <p className="text-xs font-semibold uppercase tracking-wider text-muted">{estName.get(b.establishmentId)}</p>}
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{budgetViews(b).filter((v) => v.budget).map((v) => <BudgetBar key={v.costCenter} b={v} />)}</div>
            </div>
          ))}
        </section>
      )}
      <section aria-label="Gestes du quotidien" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map((t) => (
          <Link key={t.href} href={t.href} className="lift flex min-h-40 flex-col justify-between rounded-2xl border border-border bg-surface p-4 shadow-xs touch-manipulation" data-home-tile={t.title}>
            <span className="flex items-start justify-between"><t.icon className="h-6 w-6 text-accent" aria-hidden /><ChevronRight className="h-4 w-4 text-muted" aria-hidden /></span>
            <span>
              <span className="block text-lg font-semibold">{t.title}</span>
              {t.value && <span className="num block text-4xl font-semibold leading-tight">{t.value}</span>}
              <span className={`block text-xs ${t.alert ? "font-semibold text-danger" : "text-muted"}`}>{t.hint}</span>
            </span>
          </Link>
        ))}
      </section>
      {more.length > 0 && (
        <nav aria-label="Plus" className="grid grid-cols-2 gap-2">
          {more.map((t) => (
            <Link key={t.href} href={t.href} className="flex min-h-14 min-w-0 items-center gap-3 rounded-xl border border-border bg-surface px-4 py-3 shadow-xs hover:border-border-strong touch-manipulation">
              <t.icon className="h-5 w-5 shrink-0 text-accent" aria-hidden />
              <span className="min-w-0 flex-1 truncate text-sm font-semibold">{t.title}</span>
              <ChevronRight className="h-4 w-4 text-muted" aria-hidden />
            </Link>
          ))}
        </nav>
      )}
    </div>
  );
}
