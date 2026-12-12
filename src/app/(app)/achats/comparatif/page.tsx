import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { offersOverview } from "@/lib/services/supplier-offers";
import { formatUnitPrice } from "@/lib/finance";
import { FigureInline } from "@/components/finance/figure";
import { hasPermission } from "@/lib/auth/permissions";
import { Badge, Card, CardTitle, EmptyState, PageHeader, buttonClass, tableClass } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Comparatif fournisseurs" };

export default async function OffersComparisonPage() {
  const s = await requirePage("purchases.view");
  const rows = await offersOverview(s.ctx);
  return (
    <>
      <PageHeader eyebrow="ALTAIR Achats" title="Comparatif fournisseurs"
        description="Produits proposés par au moins deux offres actives, comparées au kg, au litre ou à l'unité de stock. L'économie potentielle est une estimation de gestion à volume constant (12 derniers mois), pas un résultat comptable."
        actions={hasPermission(s.ctx, "stock.manage") || hasPermission(s.ctx, "purchases.manage")
          ? <Link href="/achats/mercuriales/photos" className={buttonClass("secondary", "sm") + " h-10"} data-photo-lot-link>Photos en lot</Link> : undefined} />
      <Card>
        <CardTitle hint={`${rows.length} produit(s)`}>Meilleure offre par produit</CardTitle>
        {!rows.length ? <EmptyState title="Aucun produit avec plusieurs offres">Ajoutez des offres sur la fiche prix d&apos;un produit ou importez la mercuriale de chaque fournisseur.</EmptyState> : (
          <div className="overflow-x-auto">
            <table className={tableClass}>
              <thead><tr><th>Produit</th><th>Meilleure offre</th><th className="text-right">Prix normalisé</th><th className="text-right">Dernier prix payé</th><th className="text-right">Offres</th><th className="text-right">Économie potentielle</th></tr></thead>
              <tbody>
                {rows.map((r) => {
                  const best = r.rows.find((x) => x.best);
                  const incomparable = r.rows.filter((x) => x.normalized === null).length;
                  return (
                    <tr key={r.item.id}>
                      <td><Link href={`/achats/prix/${r.item.id}`} className="font-medium hover:text-accent">{r.item.name}</Link></td>
                      <td>{best ? best.offer.supplierName : <span className="text-xs text-muted">Donnée manquante</span>}</td>
                      <td className="num text-right">{r.best ? `${formatUnitPrice(r.best)} ${r.base.label}` : <span className="text-xs text-muted">Donnée manquante</span>}</td>
                      <td className="num text-right">{r.lastPaid?.normalized ? `${formatUnitPrice(r.lastPaid.normalized)} ${r.base.label}` : <span className="text-xs text-muted">Donnée manquante</span>}</td>
                      <td className="num text-right">{r.offerCount}{incomparable > 0 && <Badge tone="warning" className="ml-1" title="Unité incompatible avec la base de comparaison">{incomparable} non comparable(s)</Badge>}</td>
                      <td className="text-right"><FigureInline figure={r.saving} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
