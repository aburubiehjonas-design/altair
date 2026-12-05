import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight, ClipboardList } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { consumptionBetween, listInventories, StockError } from "@/lib/services/stock";
import { EXPENSE_CATEGORIES, Money, formatEUR, valuationLabel } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { Alert, Badge, Card, CardTitle, EmptyState, PageHeader, Select, buttonClass, tableClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { NewInventoryForm, ValuationForm } from "../forms";
import { getValuationMethod } from "@/lib/services/valuation";

export const metadata: Metadata = { title: "Inventaires" };
const day = (d: string) => d.split("-").reverse().join("/");
const catLabel = (c: string) => EXPENSE_CATEGORIES.find((x) => x.code === c)?.label ?? c;

export default async function StocksPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("stock.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const inventories = await listInventories(s.ctx, scope.establishmentIds);
  const validated = inventories.filter((i) => i.inv.status === "validated");
  const canManage = hasPermission(s.ctx, "stock.manage");
  const canSetMethod = hasPermission(s.ctx, "structure.manage");
  const method = await getValuationMethod(s.ctx);
  const a = typeof sp.debut === "string" ? sp.debut : validated[1]?.inv.id;
  const b = typeof sp.fin === "string" ? sp.fin : validated[0]?.inv.id;
  let calc: Awaited<ReturnType<typeof consumptionBetween>> | null = null;
  let calcError: string | null = null;
  if (a && b && a !== b) {
    try { calc = await consumptionBetween(s.ctx, a, b); } catch (e) { calcError = e instanceof StockError ? e.message : "Calcul impossible."; }
  }
  return (
    <>
      <PageHeader eyebrow="ALTAIR Stocks" title="Inventaires et consommation"
        description={`Inventaires physiques valorisés selon la méthode choisie (${valuationLabel(method).toLowerCase()}), et consommation réelle entre deux inventaires : stock initial + achats − stock final.`}
        actions={canManage ? <Link href="/stocks/inventaires/importer" className={buttonClass("secondary", "sm")}>Importer un inventaire (Excel, CSV, PDF)</Link> : undefined} />
      <div className="grid gap-6 xl:grid-cols-[1.5fr_1fr]">
        <Card>
          <CardTitle hint="Entre deux inventaires validés du même établissement">Consommation réelle</CardTitle>
          {validated.length < 2 ? (
            <EmptyState title="Deux inventaires validés sont nécessaires">Comptez votre stock aujourd&apos;hui, puis à nouveau en fin de période : ALTAIR calcule ce que vous avez réellement consommé.</EmptyState>
          ) : (
            <>
              <form method="get" className="mb-4 flex flex-wrap items-end gap-2">
                {scope.selection !== "all" && <input type="hidden" name="e" value={scope.selection} />}
                <div><label htmlFor="c-a" className="mb-1.5 block text-[13px] font-medium text-fg/90">Inventaire initial</label><Select id="c-a" name="debut" defaultValue={a} className="h-9 text-[13px]">{validated.map((i) => <option key={i.inv.id} value={i.inv.id}>{day(i.inv.countDate)} · {i.establishmentName}</option>)}</Select></div>
                <div><label htmlFor="c-b" className="mb-1.5 block text-[13px] font-medium text-fg/90">Inventaire final</label><Select id="c-b" name="fin" defaultValue={b} className="h-9 text-[13px]">{validated.map((i) => <option key={i.inv.id} value={i.inv.id}>{day(i.inv.countDate)} · {i.establishmentName}</option>)}</Select></div>
                <button className={buttonClass("secondary", "sm") + " h-9"}>Calculer</button>
              </form>
              {calcError && <Alert tone="warning" title={calcError} />}
              {calc && (
                <div className="overflow-x-auto">
                  <table className={tableClass}>
                    <thead><tr><th>Catégorie</th><th className="text-right">Stock initial</th><th className="text-right">+ Achats</th><th className="text-right">− Stock final</th><th className="text-right">= Consommation</th></tr></thead>
                    <tbody>
                      {calc.byCategory.map((c) => <tr key={c.category}><td>{catLabel(c.category)}</td><td className="num text-right">{formatEUR(c.opening)}</td><td className="num text-right">{formatEUR(c.purchases)}</td><td className="num text-right">{formatEUR(c.closing)}</td><td className="num text-right font-medium">{formatEUR(c.consumption)}</td></tr>)}
                      <tr className="font-semibold"><td>Total</td><td className="num text-right">{formatEUR(calc.total.opening)}</td><td className="num text-right">{formatEUR(calc.total.purchases)}</td><td className="num text-right">{formatEUR(calc.total.closing)}</td><td className="num text-right">{formatEUR(calc.total.consumption)}</td></tr>
                    </tbody>
                  </table>
                  <p className="mt-3 text-xs text-muted">Du {day(calc.opening.inv.countDate)} au {day(calc.closing.inv.countDate)} · achats datés après l&apos;inventaire initial et jusqu&apos;au final inclus · statut : estimation de gestion (non validée par la comptabilité).</p>
                  {calc.total.consumption.isNegative() && <div className="mt-3"><Alert tone="warning" title="Consommation négative">Le stock final dépasse le stock initial plus les achats : une facture manque probablement, ou un comptage est erroné.</Alert></div>}
                </div>
              )}
            </>
          )}
        </Card>
        {canManage && (
          <Card>
            <CardTitle>Nouvel inventaire</CardTitle>
            {!scope.establishments.length ? <EmptyState title="Aucun établissement accessible" /> : (
              <NewInventoryForm establishments={scope.establishments} defaults={{ establishmentId: scope.selection === "all" ? scope.establishments[0]!.id : scope.selection, countDate: todayParis() }} />
            )}
          </Card>
        )}
      </div>
      <section className="mt-6" aria-label="Inventaires" data-inventory-cards>
        <h2 className="mb-3 text-base font-semibold">Inventaires <span className="text-sm font-normal text-muted">{inventories.length} · {inventories.filter((i) => i.inv.status !== "validated").length} en cours</span></h2>
        {!inventories.length ? <EmptyState title="Aucun inventaire">Les articles proposés au comptage sont ceux suivis dans vos factures d&apos;achat.</EmptyState> : (
          <ul className="grid gap-3 lg:grid-cols-2">
            {inventories.map(({ inv, establishmentName, lines }) => {
              const done = inv.status === "validated";
              return (
                <li key={inv.id}>
                  <Link href={`/stocks/inventaires/${inv.id}`} className="flex items-center gap-4 rounded-2xl border border-border bg-surface p-4 shadow-xs hover:border-border-strong touch-manipulation" data-inventory-card={done ? "validated" : "draft"}>
                    <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-surface-2 text-accent"><ClipboardList className="h-6 w-6" aria-hidden /></span>
                    <span className="min-w-0 flex-1">
                      <span className="mb-0.5 block">{done ? <Badge tone="success">Validé</Badge> : <Badge tone="warning">Brouillon</Badge>}</span>
                      <span className="block truncate font-semibold">{inv.label ?? `Inventaire du ${day(inv.countDate)}`}</span>
                      <span className="block truncate text-xs text-muted">{day(inv.countDate)} · {establishmentName} · {lines} produit{lines > 1 ? "s" : ""} compté{lines > 1 ? "s" : ""}</span>
                    </span>
                    <span className="text-right">
                      <span className="num block font-semibold">{inv.totalValue ? formatEUR(Money.of(inv.totalValue)) : "—"}</span>
                      <span className="block text-[11px] text-muted">{done ? "HT" : "Consulter le brouillon"}</span>
                    </span>
                    <ChevronRight className="h-4 w-4 text-muted" aria-hidden />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <Card className="mt-6">
        <CardTitle hint="Estimation de gestion, pas une écriture comptable">Méthode de valorisation du stock</CardTitle>
        {canSetMethod ? <ValuationForm current={method} /> : <p className="text-sm">Méthode actuelle : <strong>{valuationLabel(method)}</strong>. Seul le dirigeant peut la changer.</p>}
        <p className="mt-3 text-xs text-muted">S&apos;applique à la valeur du stock en continu et aux prochains inventaires validés. Les fiches techniques restent calculées au dernier prix d&apos;achat, pour suivre les prix du jour.</p>
      </Card>
    </>
  );
}
