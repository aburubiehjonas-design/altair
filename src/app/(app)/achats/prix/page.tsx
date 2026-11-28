import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { listTrackedItems } from "@/lib/services/purchases";
import { EXPENSE_CATEGORIES, formatUnitPrice } from "@/lib/finance";
import { ChangeBadge, PRICE_ALERT_PCT, isPriceAlert } from "@/components/purchases/change-badge";
import { Card, CardTitle, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Historique des prix" };
const day = (d: string) => d.split("-").reverse().join("/");
export default async function PricesPage() {
  const s = await requirePage("purchases.view");
  const items = await listTrackedItems(s.ctx);
  const rising = items.filter((i) => isPriceAlert(i.changePct));
  return (
    <>
      <PageHeader eyebrow="ALTAIR Achats" title="Historique des prix"
        description="Prix unitaires HT relevés sur les factures saisies, pour chaque article suivi. La variation compare les deux derniers achats."
        actions={<Link href="/achats" className="text-sm text-muted hover:text-fg">← Achats</Link>} />
      {rising.length > 0 && (
        <Card className="mb-6 border-danger/40">
          <CardTitle hint={`Hausse d'au moins ${PRICE_ALERT_PCT} % au dernier achat`}>{rising.length} article(s) en hausse</CardTitle>
          <ul className="flex flex-wrap gap-2">{rising.map((i) => <li key={i.itemId}><Link href={`/achats/prix/${i.itemId}`} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-1.5 text-sm hover:border-border-strong">{i.name} <ChangeBadge pct={i.changePct} /></Link></li>)}</ul>
        </Card>
      )}
      <Card>
        <CardTitle hint={`${items.length} article(s) suivi(s)`}>Articles</CardTitle>
        {!items.length ? <EmptyState title="Aucun prix relevé">Chaque ligne de facture saisie avec « Suivi prix » coché alimente cet historique.</EmptyState> : (
          <div className="overflow-x-auto">
            <table className={tableClass}>
              <thead><tr><th>Article</th><th>Catégorie</th><th className="text-right">Dernier prix HT</th><th>Fournisseur, date</th><th className="text-right">Précédent</th><th className="text-right">Variation</th><th className="text-right">Achats</th></tr></thead>
              <tbody>
                {items.map((i) => (
                  <tr key={i.itemId}>
                    <td><Link href={`/achats/prix/${i.itemId}`} className="font-medium hover:text-accent">{i.name}</Link></td>
                    <td className="text-xs text-muted">{EXPENSE_CATEGORIES.find((c) => c.code === i.category)?.label}</td>
                    <td className="num text-right whitespace-nowrap">{formatUnitPrice(i.last.price)} / {i.unit}</td>
                    <td className="text-xs">{i.last.supplier}<br /><span className="text-muted">{day(i.last.date)}</span></td>
                    <td className="num text-right text-muted whitespace-nowrap">{i.previous ? formatUnitPrice(i.previous.price) : "—"}</td>
                    <td className="text-right"><ChangeBadge pct={i.changePct} /></td>
                    <td className="num text-right">{i.purchases}</td>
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
