import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { PRICE_REQUEST_STATUS, listPriceRequests, type PriceRequestStatus } from "@/lib/services/price-requests";
import { Badge, Card, EmptyState, PageHeader, Select, buttonClass, tableClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";

export const metadata: Metadata = { title: "Demandes de prix" };
const day = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");
const tone: Record<PriceRequestStatus, "neutral" | "warning" | "success" | "danger"> = { brouillon: "neutral", envoyee: "warning", attribuee: "success", annulee: "danger" };

export default async function PriceRequestsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("purchases.view");
  const scope = await loadScope(s.ctx, await searchParams);
  const rows = await listPriceRequests(s.ctx, scope.establishmentIds);
  const canManage = hasPermission(s.ctx, "purchases.manage");
  const add = canManage && <Link href={`/achats/demandes-de-prix/nouvelle${scope.selection !== "all" ? `?e=${scope.selection}` : ""}`} className={buttonClass("primary", "sm") + " h-9"}><Plus className="h-4 w-4" /> Nouvelle demande de prix</Link>;
  return (
    <>
      <PageHeader eyebrow="ALTAIR Achats" title="Demandes de prix"
        description="Consultez plusieurs fournisseurs à la fois : ALTAIR propose les produits à commander et les fournisseurs qui les vendent, chacun répond en ligne avec son lien personnel, le comparatif (frais de livraison compris) désigne le moins cher et les bons de commande se créent en un clic."
        actions={add} />
      <Card>
        {scope.establishments.length > 1 && (
          <form method="get" className="mb-4 flex flex-wrap items-end gap-2" aria-label="Filtrer les demandes">
            <div><label htmlFor="dp-e" className="mb-1.5 block text-[13px] font-medium text-fg/90">Établissement</label><Select id="dp-e" name="e" defaultValue={scope.selection} className="h-9 text-[13px]"><option value="all">Tous</option>{scope.establishments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select></div>
            <button className={buttonClass("secondary", "sm") + " h-9"}>Filtrer</button>
          </form>
        )}
        {!rows.length ? <EmptyState title="Aucune demande de prix">{canManage ? "Créez-en une : ALTAIR coche pour vous les produits sous le stock cible et leurs fournisseurs." : null}</EmptyState> : (
          <div className="overflow-x-auto">
            <table className={tableClass}>
              <thead><tr><th>Demande</th><th>Établissement</th><th>Réponse avant le</th><th className="text-right">Produits</th><th className="text-right">Réponses</th><th>Statut</th></tr></thead>
              <tbody>{rows.map(({ r, establishmentName, suppliers, answered, lines }) => (
                <tr key={r.id} data-price-request={r.number}>
                  <td><Link href={`/achats/demandes-de-prix/${r.id}`} className="font-medium hover:text-accent">{r.number}</Link><p className="text-xs text-muted">{r.title}</p></td>
                  <td className="text-xs">{establishmentName}</td>
                  <td className="text-xs">{day(r.replyBy)}</td>
                  <td className="num text-right">{lines}</td>
                  <td className="num text-right">{answered} / {suppliers}</td>
                  <td><Badge tone={tone[r.status as PriceRequestStatus]}>{PRICE_REQUEST_STATUS[r.status as PriceRequestStatus]}</Badge></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
