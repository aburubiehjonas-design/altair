import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { getSupplier } from "@/lib/services/purchases";
import { recentPriceChanges } from "@/lib/services/price-import";
import { PRICE_ALERT_PCT } from "@/lib/imports/price-list";
import { formatUnitPrice } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { Badge, Card, CardTitle, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { PriceImportForm } from "./price-import-form";

export const metadata: Metadata = { title: "Tarifs fournisseur" };
const day = (d: string) => d.split("-").reverse().join("/");
const minusDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

export default async function SupplierPricesPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("stock.manage");
  const { id } = await params;
  const sup = await getSupplier(s.ctx, id);
  if (!sup) notFound();
  const today = todayParis();
  const history = await recentPriceChanges(s.ctx, { since: minusDays(today, 365), supplierId: id, limit: 100 });
  return (
    <>
      <PageHeader eyebrow="Fournisseur" title={`Tarifs ${sup.name}`}
        description="Importez la mercuriale envoyée par le fournisseur (Excel ou CSV) : ALTAIR reconnaît vos produits, montre les variations et signale toute hausse de plus de 20 % avant d'appliquer les prix."
        actions={<Link href={`/fournisseurs/${id}`} className="text-sm text-muted hover:text-fg">← {sup.name}</Link>} />
      <div className="space-y-6">
        <Card>
          <CardTitle hint="Colonnes attendues : Référence et/ou Désignation, Prix HT">Importer une mercuriale</CardTitle>
          <PriceImportForm supplierId={id} today={today} />
        </Card>
        <Card>
          <CardTitle hint="12 derniers mois">Historique des prix</CardTitle>
          {!history.length ? <EmptyState title="Aucun changement de prix enregistré pour ce fournisseur" /> : (
            <div className="overflow-x-auto">
              <table className={tableClass}>
                <thead><tr><th>Date</th><th>Produit</th><th className="text-right">Ancien</th><th className="text-right">Nouveau</th><th className="text-right">Variation</th><th>Origine</th></tr></thead>
                <tbody>
                  {history.map(({ c, item, variation }) => (
                    <tr key={c.id}>
                      <td className="num">{day(c.effectiveDate)}</td>
                      <td><Link href={`/stocks/produits/${item.id}`} className="hover:text-accent">{item.name}</Link></td>
                      <td className="num text-right text-muted">{c.oldPriceHt ? formatUnitPrice(c.oldPriceHt) : "—"}</td>
                      <td className="num text-right">{formatUnitPrice(c.newPriceHt)} / {item.unit}</td>
                      <td className="num text-right">{variation ? <Badge tone={variation.gt(PRICE_ALERT_PCT) ? "danger" : variation.gt(0) ? "warning" : variation.lt(0) ? "success" : "neutral"}>{variation.gt(0) ? "+" : variation.lt(0) ? "−" : ""}{variation.abs().toString().replace(".", ",")} %</Badge> : "—"}</td>
                      <td className="text-xs text-muted">{c.source === "import" ? `Import${c.fileName ? ` · ${c.fileName}` : ""}` : "Saisie manuelle"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
