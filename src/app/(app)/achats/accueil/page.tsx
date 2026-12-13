import { isCentralPurchasing, isCentralPurchasingPath } from "@/lib/purchasing/central";
import type { Metadata } from "next";
import Link from "next/link";
import { BookOpen, ChefHat, ChevronRight, ClipboardList, FileMinus, FileSpreadsheet, Package, ShieldCheck, ShoppingCart, Store, Trash2, Truck, type LucideIcon } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listOrders, orderCounts } from "@/lib/services/orders";
import { listInventories } from "@/lib/services/stock";
import { receptionsByDate } from "@/lib/services/order-catalog";
import { supplierReferenceCounts } from "@/lib/services/supplier-directory";
import { listSuppliers } from "@/lib/services/purchases";
import { loadScope } from "../../scope-data";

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
  const waiting = rec.days.flatMap((d) => d.orders).filter((o) => o.state !== "recue");
  const late = waiting.filter((o) => o.state === "en_retard").length;
  const drafts = invs.filter((i) => i.inv.status !== "validated");
  const last = recent.find((o) => o.order.status !== "draft") ?? recent[0];
  const refTotal = [...refs.values()].reduce((a, r) => a + r.refs, 0);
  const tiles: { href: string; title: string; value: string; hint: string; icon: LucideIcon; alert?: boolean }[] = [
    { href: "/achats/catalogue", title: "Commander", value: String(counts.draft), hint: counts.draft > 1 ? "brouillons en cours" : "brouillon en cours", icon: ShoppingCart },
    { href: "/achats/receptions", title: "Réceptions", value: String(waiting.length), hint: late ? `à recevoir, dont ${late} en retard` : "à recevoir", icon: Truck, alert: late > 0 },
    ...(canStock ? [
      { href: "/stocks/inventaires", title: "Inventaire", value: String(drafts.length), hint: drafts.length > 1 ? "inventaires en cours" : "inventaire en cours", icon: ClipboardList },
      { href: "/stocks/pertes", title: "Pertes", value: "", hint: "casse, DLC dépassée, repas du personnel", icon: Trash2 },
    ] : []),
 ].filter((t) => central || !isCentralPurchasingPath(t.href));
  const admin: { href: string; title: string; hint: string; icon: LucideIcon }[] = [
    { href: "/achats/commandes", title: "Historique des commandes", hint: `${Object.values(counts).reduce((a, b) => a + b, 0)} commandes`, icon: BookOpen },
    { href: "/achats/controle", title: "Contrôle des commandes", hint: "commande, bon de livraison et facture côte à côte", icon: ShieldCheck },
    { href: "/fournisseurs", title: "Fournisseurs", hint: `${sups.length} fournisseur${sups.length > 1 ? "s" : ""} · planning de livraison`, icon: Store },
    { href: "/achats/mercuriales", title: "Mercuriales", hint: `${refTotal} référence${refTotal > 1 ? "s" : ""} fournisseurs`, icon: FileSpreadsheet },
    { href: "/achats/comparatif", title: "Meilleur prix", hint: "chez qui commander le moins cher", icon: ShoppingCart },
    // Restaurants (v0.235) : leurs demandes d'avoir (manquant, abîmé, erreur de prix) ont leur tuile.
    ...(central ? [] : [{ href: "/achats/avoirs", title: "Demandes d'avoir", hint: "manquant, abîmé, erreur de prix", icon: FileMinus }]),
    { href: "/menus", title: "Fiches techniques", hint: "recettes et coût matière", icon: ChefHat },
    ...(canStock ? [{ href: "/stocks", title: "Produits et stock", hint: "stock, seuils, conditionnements", icon: Package }] : []),
  ].filter((t) => central || !isCentralPurchasingPath(t.href));
  return (
    <div className="space-y-6" data-purchasing-home>
      <header>
        <p className="text-[15px] text-muted">{today()}</p>
        <h1 className="mt-1 text-[40px] font-bold leading-tight tracking-tight">Bonjour.</h1>
      </header>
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
      <section aria-label="Administration" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {admin.map((t) => (
          <Link key={t.href} href={t.href} className="flex items-center gap-3 rounded-xl border border-border bg-surface px-4 py-3 shadow-xs hover:border-border-strong touch-manipulation">
            <t.icon className="h-5 w-5 shrink-0 text-accent" aria-hidden />
            <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">{t.title}</span><span className="block truncate text-xs text-muted">{t.hint}</span></span>
            <ChevronRight className="h-4 w-4 text-muted" aria-hidden />
          </Link>
        ))}
      </section>
    </div>
  );
}
