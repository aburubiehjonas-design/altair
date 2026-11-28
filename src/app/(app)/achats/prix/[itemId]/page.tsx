import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { priceHistory } from "@/lib/services/purchases";
import { D, formatUnitPrice } from "@/lib/finance";
import { Card, CardTitle, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { ChangeBadge } from "@/components/purchases/change-badge";

export const metadata: Metadata = { title: "Prix d'un article" };
const day = (d: string) => d.split("-").reverse().join("/");

/** Courbe SVG simple (positions calculées en décimal puis arrondies au pixel pour le dessin). */
function Sparkline({ points }: { points: { unitPriceHt: string }[] }) {
  if (points.length < 2) return null;
  const vals = points.map((p) => new D(p.unitPriceHt));
  const min = D.min(...vals), max = D.max(...vals);
  const span = max.minus(min).isZero() ? new D(1) : max.minus(min);
  const W = 600, H = 120, P = 8;
  const xy = vals.map((v, i) => [P + Math.round((i * (W - 2 * P)) / (vals.length - 1)), H - P - v.minus(min).div(span).times(H - 2 * P).round().toNumber()] as const);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-32 w-full" role="img" aria-label={`Évolution du prix : de ${formatUnitPrice(vals[0]!)} à ${formatUnitPrice(vals.at(-1)!)}`}>
      <polyline fill="none" stroke="var(--accent)" strokeWidth="2" points={xy.map(([x, y]) => `${x},${y}`).join(" ")} />
      {xy.map(([x, y], i) => <circle key={i} cx={x} cy={y} r="3" fill="var(--accent)" />)}
    </svg>
  );
}

export default async function ItemPricePage({ params }: { params: Promise<{ itemId: string }> }) {
  const s = await requirePage("purchases.view");
  const { itemId } = await params;
  const h = await priceHistory(s.ctx, itemId);
  if (!h) notFound();
  const pts = h.points;
  return (
    <>
      <PageHeader eyebrow="Historique des prix" title={`${h.item.name} (${h.item.unit})`} description="Chaque point est une ligne de facture d'achat non annulée (avoirs exclus)."
        actions={<Link href="/achats/prix" className="text-sm text-muted hover:text-fg">← Tous les articles</Link>} />
      <Card className="mb-6">
        <CardTitle hint={pts.length ? `${pts.length} achat(s) du ${day(pts[0]!.date)} au ${day(pts.at(-1)!.date)}` : undefined}>Évolution du prix unitaire HT</CardTitle>
        {pts.length < 2 ? <p className="text-sm text-muted">Au moins deux achats sont nécessaires pour tracer une évolution.</p> : <Sparkline points={pts} />}
      </Card>
      <Card>
        <CardTitle>Relevés</CardTitle>
        {!pts.length ? <EmptyState title="Aucun achat de cet article" /> : (
          <div className="overflow-x-auto">
            <table className={tableClass}>
              <thead><tr><th>Date</th><th>Fournisseur</th><th>Pièce</th><th className="text-right">Prix unitaire HT</th><th className="text-right">Variation</th></tr></thead>
              <tbody>
                {[...pts].reverse().map((p, i) => (
                  <tr key={`${p.invoiceId}-${i}`}>
                    <td className="num">{day(p.date)}</td>
                    <td>{p.supplier}<p className="text-xs text-muted">{p.establishment}</p></td>
                    <td><Link href={`/achats/factures/${p.invoiceId}`} className="hover:text-accent">n° {p.invoiceNumber}</Link></td>
                    <td className="num text-right">{formatUnitPrice(p.unitPriceHt)}</td>
                    <td className="text-right"><ChangeBadge pct={p.changePct} /></td>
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
