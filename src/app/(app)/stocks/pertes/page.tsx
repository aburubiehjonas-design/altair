import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { LOSS_REASONS, listLosses } from "@/lib/services/products";
import { listItems } from "@/lib/services/stock";
import { Money, formatEUR, formatQuantity } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { Alert, Badge, Card, CardTitle, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { ScopeFilter } from "@/components/shell/period-filter";
import { loadScope } from "../../scope-data";
import { CancelLossForm, LossForm } from "../product-forms";

export const metadata: Metadata = { title: "Pertes" };
const day = (d: string) => d.split("-").reverse().join("/");
const reasonLabel = (c: string) => LOSS_REASONS.find((r) => r.code === c)?.label ?? c;

export default async function LossesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("stock.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const preItem = typeof sp.produit === "string" ? sp.produit : undefined;
  const canManage = hasPermission(s.ctx, "stock.manage");
  const [losses, items] = await Promise.all([listLosses(s.ctx, scope.establishmentIds, scope.period), canManage ? listItems(s.ctx) : []]);
  return (
    <>
      <PageHeader eyebrow="ALTAIR Stocks" title="Pertes"
        description="Casse, péremption, erreurs, repas du personnel : chaque perte sort du stock et est valorisée au dernier prix connu. Elle ne s'ajoute pas aux charges, les achats étant déjà comptés."
        actions={<ScopeFilter action="/stocks/pertes" establishments={scope.establishments} selected={scope.selection} from={scope.period.from} to={scope.period.to} />} />
      {scope.error && <div className="mb-4"><Alert tone="warning" title={scope.error} /></div>}
      <div className="grid gap-6 xl:grid-cols-[1.6fr_1fr]">
        <div className="space-y-6">
          <Card>
            <CardTitle hint="Pertes non annulées de la période">Synthèse</CardTitle>
            <div className="flex flex-wrap items-baseline gap-6">
              <div><p className="text-xs text-muted">Valeur HT</p><p className="num text-[26px] font-bold leading-none tracking-[-0.035em]">{losses.rows.length ? formatEUR(losses.total) : "Donnée manquante"}</p></div>
              {losses.byReason.map((r) => <div key={r.reason}><p className="text-xs text-muted">{reasonLabel(r.reason)} ({r.count})</p><p className="num text-sm font-medium">{formatEUR(r.value)}</p></div>)}
            </div>
            {losses.unvalued > 0 && <p className="mt-3 text-xs text-warning">{losses.unvalued} perte(s) sans prix connu, non valorisée(s).</p>}
          </Card>
          <Card>
            <CardTitle>Détail</CardTitle>
            {!losses.rows.length ? <EmptyState title="Aucune perte sur la période" /> : (
              <div className="overflow-x-auto">
                <table className={`${tableClass} [&_th.text-right]:text-right`}>
                  <thead><tr><th>Date</th><th>Produit</th><th>Motif</th><th className="text-right">Quantité</th><th className="text-right">Valeur HT</th><th></th></tr></thead>
                  <tbody>
                    {losses.rows.map(({ loss, name, unit, establishmentName }) => (
                      <tr key={loss.id} className={loss.cancelledAt ? "opacity-50" : undefined}>
                        <td className="num">{day(loss.lossDate)}<p className="text-xs text-muted">{establishmentName}</p></td>
                        <td><Link href={`/stocks/produits/${loss.itemId}?e=${loss.establishmentId}`} className="hover:text-accent">{name}</Link>{loss.comment && <p className="text-xs text-muted">{loss.comment}</p>}</td>
                        <td>{reasonLabel(loss.reason)}{loss.cancelledAt && <p className="text-[11px]"><Badge>annulée</Badge> {loss.cancelReason}</p>}</td>
                        <td className="num text-right">{formatQuantity(loss.quantity)} {unit}</td>
                        <td className="num text-right">{loss.value ? formatEUR(Money.of(loss.value)) : <span className="text-xs text-muted">Donnée manquante</span>}</td>
                        <td className="text-right">{canManage && !loss.cancelledAt && <CancelLossForm id={loss.id} />}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
        {canManage && (
          <Card className="order-first xl:order-none xl:self-start">
            <CardTitle>Déclarer une perte</CardTitle>
            {!items.length ? <EmptyState title="Aucun produit">Créez d&apos;abord vos produits dans l&apos;onglet Stock.</EmptyState> : !scope.establishments.length ? <EmptyState title="Aucun établissement accessible" /> : (
              <LossForm establishments={scope.establishments} items={items.map((i) => ({ id: i.id, name: i.name, unit: i.unit }))} reasons={LOSS_REASONS}
                defaults={{ establishmentId: scope.selection === "all" ? scope.establishments[0]!.id : scope.selection, lossDate: todayParis(), itemId: preItem && items.some((i) => i.id === preItem) ? preItem : undefined }} />
            )}
          </Card>
        )}
      </div>
    </>
  );
}
