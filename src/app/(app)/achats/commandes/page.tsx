import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { ORDER_STATUS_LABELS, listOrders, type OrderStatus } from "@/lib/services/orders";
import { listSuppliers } from "@/lib/services/purchases";
import { Money, formatEUR } from "@/lib/finance";
import { Badge, Card, EmptyState, PageHeader, Select, buttonClass, tableClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";

export const metadata: Metadata = { title: "Commandes" };
const day = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");
const tone: Record<OrderStatus, "neutral" | "warning" | "info" | "success" | "danger"> = { draft: "neutral", sent: "warning", confirmed: "info", received: "success", cancelled: "danger" };

export default async function OrdersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("purchases.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const status = typeof sp.statut === "string" ? sp.statut : "";
  const supplierId = typeof sp.fournisseur === "string" ? sp.fournisseur : "";
  const [orders, suppliers] = await Promise.all([listOrders(s.ctx, scope.establishmentIds, { status: status || undefined, supplierId: supplierId || undefined }), listSuppliers(s.ctx, { includeArchived: true })]);
  const canManage = hasPermission(s.ctx, "purchases.manage");
  const late = orders.filter((o) => o.late).length;
  return (
    <>
      <PageHeader eyebrow="ALTAIR Achats" title="Commandes fournisseurs"
        description="Préparez vos bons de commande à partir du stock et des seuils, transmettez-les au fournisseur, puis réceptionnez la livraison : le stock se met à jour et la facture se saisit en un clic."
        actions={<div className="flex flex-wrap gap-2">
          {scope.establishments.length > 1 && <Link href="/achats/commandes-groupees" className={buttonClass("secondary", "sm") + " h-9"}>Commandes groupées</Link>}
          {canManage && <Link href="/achats/commandes/nouvelle" className={buttonClass("primary", "sm") + " h-9"}><Plus className="h-4 w-4" /> Nouveau bon de commande</Link>}
        </div>} />
      <Card>
        <form method="get" className="mb-4 flex flex-wrap items-end gap-2" aria-label="Filtrer les commandes">
          {scope.establishments.length > 1 && <div><label htmlFor="c-e" className="mb-1.5 block text-[13px] font-medium text-fg/90">Établissement</label><Select id="c-e" name="e" defaultValue={scope.selection} className="h-9 text-[13px]"><option value="all">Tous</option>{scope.establishments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select></div>}
          <div><label htmlFor="c-s" className="mb-1.5 block text-[13px] font-medium text-fg/90">Statut</label><Select id="c-s" name="statut" defaultValue={status} className="h-9 text-[13px]"><option value="">Tous les statuts</option><option value="ouvertes">En cours (non reçues)</option>{Object.entries(ORDER_STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></div>
          <div><label htmlFor="c-f" className="mb-1.5 block text-[13px] font-medium text-fg/90">Fournisseur</label><Select id="c-f" name="fournisseur" defaultValue={supplierId} className="h-9 text-[13px]"><option value="">Tous les fournisseurs</option>{suppliers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></div>
          <button className={buttonClass("secondary", "sm") + " h-9"}>Filtrer</button>
        </form>
        {late > 0 && <p className="mb-3 rounded-xl border border-danger/25 bg-danger/8 px-3 py-2 text-xs font-medium text-danger">{late} commande{late > 1 ? "s" : ""} en retard de réception.</p>}
        {!orders.length ? <EmptyState title="Aucune commande" action={canManage ? <Link href="/achats/commandes/nouvelle" className={buttonClass("secondary", "sm")}>Créer un bon de commande</Link> : undefined} /> : (
          <div className="overflow-x-auto">
            <table className={tableClass}>
              <thead><tr><th>N°</th><th>Fournisseur</th><th>N° de BL</th><th>Commandée le</th><th className="text-right">Commandé HT</th><th>Livraison</th><th className="text-right">Livré HT</th><th>Statut</th></tr></thead>
              <tbody>
                {orders.map(({ order: o, supplierName, establishmentName, late: isLate, daysLate, invoiceId }) => (
                  <tr key={o.id}>
                    <td><Link href={`/achats/commandes/${o.id}`} className="font-medium text-accent hover:underline">{o.number ?? "Non attribué"}</Link>{scope.establishments.length > 1 && <p className="text-[11px] text-muted">{establishmentName}</p>}</td>
                    <td>{supplierName}</td>
                    <td className="text-muted">{o.deliveryNoteNumber ?? ""}</td>
                    <td className="num">{o.orderedAt ? day(o.orderedAt.toISOString().slice(0, 10)) : ""}</td>
                    <td className="num text-right">{formatEUR(Money.of(o.totalHt))}</td>
                    <td className="num">{o.status === "received" ? day(o.receivedDate) : <span className={isLate ? "rounded-full bg-danger px-2 py-0.5 text-white" : ""} title={isLate ? `${daysLate} jour(s) de retard` : undefined}>{day(o.expectedDate)}</span>}</td>
                    <td className="num text-right">{o.receivedHt ? formatEUR(Money.of(o.receivedHt)) : ""}</td>
                    <td><Badge tone={tone[o.status as OrderStatus]}>{ORDER_STATUS_LABELS[o.status as OrderStatus]}</Badge>{o.status === "received" && !invoiceId && <p className="mt-0.5 text-[11px] text-warning">facture à saisir</p>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
