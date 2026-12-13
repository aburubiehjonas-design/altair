import { isCentralPurchasing, isCentralPurchasingPath } from "@/lib/purchasing/central";
import type { Metadata } from "next";
import Link from "next/link";
import { BookOpen, Check, ChefHat, Gauge, ChevronRight, ClipboardList, FileMinus, FileSpreadsheet, LayoutDashboard, Package, ShieldCheck, ShoppingCart, Store, Trash2, Truck, type LucideIcon } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listOrders, orderCounts } from "@/lib/services/orders";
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
const short = (d: Date) => d.toLocaleDateString("fr-FR", { day: "numeric", month: "long", timeZone: "Europe/Paris" });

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
  const [counts, recent, rec, invs, refs, sups] = await Promise.all([
    orderCounts(s.ctx, scope.establishmentIds), listOrders(s.ctx, scope.establishmentIds, { byDate: true }),
    receptionsByDate(s.ctx, scope.establishmentIds), canStock ? listInventories(s.ctx, scope.establishmentIds) : Promise.resolve([]),
    supplierReferenceCounts(s.ctx), listSuppliers(s.ctx),
  ]);
  // Budgets par poste et commandes à valider (v0.401).
  const canApprove = hasPermission(s.ctx, "purchases.approve");
  const [toApprove, boards] = await Promise.all([pendingApprovals(s.ctx, scope.establishmentIds), Promise.all(scope.establishmentIds.slice(0, 6).map((e) => budgetBoard(s.ctx, e)))]);
  const estName = new Map(scope.establishments.map((e) => [e.id, e.name]));
  const withBudget = boards.filter((b) => b.anyBudget);
  const waiting = rec.days.flatMap((d) => d.orders).filter((o) => o.state !== "recue");
  const late = waiting.filter((o) => o.state === "en_retard").length;
  const drafts = invs.filter((i) => i.inv.status !== "validated");
  const last = recent.find((o) => o.order.status !== "draft") ?? recent[0];
  const refTotal = [...refs.values()].reduce((a, r) => a + r.refs, 0);
  // Premier démarrage (audit ACHATS-001) : un compte neuf n'a ni fournisseur ni prix. Trois étapes, cochées toutes seules,
  // jusqu'à la première commande envoyée ; la carte disparaît ensuite.
  const canSetUp = hasPermission(s.ctx, "purchases.manage") && hasPermission(s.ctx, "stock.manage");
  const firstSent = recent.some((o) => o.order.status !== "draft");
  const noPrices = sups.find((x) => !refs.get(x.id)?.refs);
  const start = canSetUp && !firstSent ? [
    { done: sups.length > 0, title: "Mes fournisseurs", links: [{ href: "/fournisseurs/importer", label: "Importer" }, { href: "/fournisseurs?nouveau=1#nouveau", label: "Ajouter" }] },
    { done: refTotal > 0, title: "Leurs prix", links: sups.length ? [{ href: `/fournisseurs/${(noPrices ?? sups[0]!).id}/tarifs`, label: "Photo ou fichier" }] : [] },
    { done: false, title: "1re commande", links: refTotal > 0 ? [{ href: "/achats/catalogue", label: "Commander" }] : [] },
  ] : null;
  const tiles: { href: string; title: string; value: string; hint: string; icon: LucideIcon; alert?: boolean }[] = [
    { href: "/achats/catalogue", title: "Commander", value: String(counts.draft), hint: counts.draft > 1 ? "brouillons en cours" : "brouillon en cours", icon: ShoppingCart },
    { href: "/achats/receptions", title: "Réceptions", value: String(waiting.length), hint: late ? `à recevoir, dont ${late} en retard` : "à recevoir", icon: Truck, alert: late > 0 },
    ...(canStock ? [
      { href: "/stocks/inventaires", title: "Inventaire", value: String(drafts.length), hint: drafts.length > 1 ? "inventaires en cours" : "inventaire en cours", icon: ClipboardList },
      { href: "/stocks/pertes", title: "Pertes", value: "", hint: "casse, DLC dépassée, repas du personnel", icon: Trash2 },
    ] : []),
 ].filter((t) => central || !isCentralPurchasingPath(t.href));
  const admin: { href: string; title: string; hint: string; icon: LucideIcon }[] = [
    { href: "/achats/tableau-de-bord", title: "Tableau de bord", hint: "dépenses de la semaine et du mois, N-1", icon: LayoutDashboard },
    { href: "/achats/commandes", title: "Historique des commandes", hint: `${Object.values(counts).reduce((a, b) => a + b, 0)} commandes`, icon: BookOpen },
    { href: "/achats/controle", title: "Contrôle des commandes", hint: "commande, bon de livraison et facture côte à côte", icon: ShieldCheck },
    { href: "/fournisseurs", title: "Fournisseurs", hint: `${sups.length} fournisseur${sups.length > 1 ? "s" : ""} · planning de livraison`, icon: Store },
    { href: "/achats/mercuriales", title: "Mercuriales", hint: `${refTotal} référence${refTotal > 1 ? "s" : ""} fournisseurs`, icon: FileSpreadsheet },
    { href: "/achats/comparatif", title: "Meilleur prix", hint: "chez qui commander le moins cher", icon: ShoppingCart },
    // Restaurants (v0.235) : leurs demandes d'avoir (manquant, abîmé, erreur de prix) ont leur tuile.
    ...(central ? [] : [{ href: "/achats/avoirs", title: "Demandes d'avoir", hint: "manquant, abîmé, erreur de prix", icon: FileMinus }]),
    ...(canApprove || hasPermission(s.ctx, "budget.manage") ? [{ href: "/achats/budgets", title: "Budgets", hint: "cuisine, bar, salle, entretien", icon: Gauge }] : []),
    { href: "/menus", title: "Fiches techniques", hint: "recettes et coût matière", icon: ChefHat },
    ...(canStock ? [{ href: "/stocks", title: "Produits et stock", hint: "stock, seuils, conditionnements", icon: Package }] : []),
  ].filter((t) => central || !isCentralPurchasingPath(t.href));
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
      {last && (
        <Link href={`/achats/commandes/${last.order.id}`} className="flex items-center gap-4 rounded-2xl bg-fg p-5 text-bg shadow-float touch-manipulation" data-last-activity>
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-bg/10"><Truck className="h-6 w-6" aria-hidden /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-xs font-semibold uppercase tracking-wider opacity-70">Dernière activité</span>
            <span className="block truncate text-base font-semibold">{last.order.status === "received" ? "Réception" : last.order.status === "draft" ? "Brouillon" : "Commande"} · {last.supplierName}</span>
            <span className="block text-sm opacity-80">{last.lineCount} ligne{last.lineCount > 1 ? "s" : ""} · {short(last.order.orderedAt ?? last.order.createdAt)}</span>
          </span>
          <ChevronRight className="h-5 w-5 opacity-70" aria-hidden />
        </Link>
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
      <section aria-label="Administration" className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {admin.map((t) => (
          <Link key={t.href} href={t.href} className="flex min-w-0 items-center gap-3 rounded-xl border border-border bg-surface px-4 py-3 shadow-xs hover:border-border-strong touch-manipulation">
            <t.icon className="h-5 w-5 shrink-0 text-accent" aria-hidden />
            <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">{t.title}</span><span className="block truncate text-xs text-muted">{t.hint}</span></span>
            <ChevronRight className="h-4 w-4 text-muted" aria-hidden />
          </Link>
        ))}
      </section>
    </div>
  );
}
