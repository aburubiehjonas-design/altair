import { PHONE_CARDS } from "@/components/ui/phone-cards";
import { isCentralPurchasing } from "@/lib/purchasing/central";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { listTrackedItems } from "@/lib/services/purchasing/purchases";
import { organizationPriceRises } from "@/lib/services/purchasing/price-rises";
import { EXPENSE_CATEGORIES, fmtThreshold, formatUnitPrice } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { ChangeBadge } from "@/components/purchases/change-badge";
import { FigureInline } from "@/components/finance/figure";
import { Card, CardTitle, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Historique des prix" };
const day = (d: string) => d.split("-").reverse().join("/");
export default async function PricesPage() {
  const s = await requirePage("purchases.view");
  const [items, rises] = await Promise.all([listTrackedItems(s.ctx), organizationPriceRises(s.ctx, todayParis())]);
  const { control } = rises;
  const threshold = control.riseThresholdPct;
  const rising = rises.rows.filter((r) => r.alert);
  const hint = `Hausse de plus de ${fmtThreshold(threshold)} % sur ${control.riseWindowDays} jours`;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Achats"
        title="Historique des prix"
        description={
          <>
            Prix unitaires HT relevés sur les factures, réceptions et mercuriales. « Dernier achat » compare les deux
            dernières factures ; « Sur la fenêtre » compare au prix connu il y a {control.riseWindowDays} jours (seuil{" "}
            {fmtThreshold(threshold)} %,{" "}
            <Link href="/achats/reglages" className="underline">
              réglable
            </Link>
            ). L&apos;impact annuel est une estimation de gestion, pas un résultat comptable.
          </>
        }
        actions={
          <div className="flex items-center gap-3">
            <Link
              href="/achats/prix/pennylane"
              className="inline-flex h-10 items-center justify-center rounded-btn border border-border bg-surface px-3 text-meta font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
            >
              Prix depuis Pennylane
            </Link>
            <Link
              href={isCentralPurchasing(s.user) ? "/achats" : "/achats/mercuriales"}
              className="text-sm text-muted hover:text-fg"
            >
              ← {isCentralPurchasing(s.user) ? "Achats" : "Mercuriales"}
            </Link>
          </div>
        }
      />
      {rising.length > 0 && (
        <Card className="mb-6 border-danger/25">
          <CardTitle
            hint={hint}
            action={
              <Link href="/achats/prix/hausses" className="text-sm font-semibold text-accent hover:underline">
                Impact et négociation →
              </Link>
            }
          >
            {pluriel(rising.length, "article")} en hausse
          </CardTitle>
          <ul className="flex flex-wrap gap-2">
            {rising.map((r) => (
              <li key={r.item.id}>
                <Link
                  href={`/achats/prix/${r.item.id}`}
                  className="inline-flex items-center gap-2 rounded-btn border border-border bg-surface px-3 py-1.5 text-sm shadow-xs hover:border-border-strong hover:bg-surface-2"
                >
                  {r.item.name} <ChangeBadge pct={r.measure.pct?.toFixed(1) ?? null} thresholdPct={threshold} />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Card>
        <CardTitle hint={`${pluriel(items.length, "article suivi")}`}>Articles</CardTitle>
        {!items.length ? (
          <EmptyState title="Aucun prix relevé">
            Chaque ligne de facture saisie avec « Suivi prix » coché alimente cet historique.
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className={`${tableClass} ${PHONE_CARDS}`}>
              <thead>
                <tr>
                  <th>Article</th>
                  <th>Catégorie</th>
                  <th className="text-right">Dernier prix HT</th>
                  <th>Fournisseur, date</th>
                  <th className="text-right">Précédent</th>
                  <th className="text-right">Dernier achat</th>
                  <th className="text-right">Sur {control.riseWindowDays} jours</th>
                  <th className="text-right">Impact annuel</th>
                  <th className="text-right">Achats</th>
                </tr>
              </thead>
              <tbody>
                {items.map((i) => {
                  const r = rises.byItem.get(i.itemId);
                  return (
                    <tr key={i.itemId}>
                      <td>
                        <Link
                          href={`/achats/prix/${i.itemId}`}
                          className="line-clamp-2 min-w-32 break-words font-medium hover:text-accent max-md:py-2 max-md:text-base"
                          title={i.name}
                        >
                          {i.name}
                        </Link>
                      </td>
                      <td className="text-xs text-muted" data-label="Catégorie">
                        {EXPENSE_CATEGORIES.find((c) => c.code === i.category)?.label}
                      </td>
                      <td className="num text-right whitespace-nowrap" data-label="Dernier prix HT">
                        {formatUnitPrice(i.last.price)} / {i.unit}
                      </td>
                      <td className="text-xs" data-label="Fournisseur, date">
                        <span className="min-w-0 max-md:text-right">
                          <span className="line-clamp-2 break-words" title={i.last.supplier ?? undefined}>
                            {i.last.supplier}
                          </span>
                          <span className="block text-muted">{day(i.last.date)}</span>
                        </span>
                      </td>
                      <td className="num text-right text-muted whitespace-nowrap" data-label="Précédent">
                        {i.previous ? formatUnitPrice(i.previous.price) : "—"}
                      </td>
                      <td className="text-right" data-label="Dernier achat">
                        <ChangeBadge pct={i.changePct} thresholdPct={threshold} />
                      </td>
                      <td
                        className="text-right"
                        title={r?.measure.method}
                        data-label={`Sur ${control.riseWindowDays} jours`}
                      >
                        {r ? (
                          <ChangeBadge pct={r.measure.pct?.toFixed(1) ?? null} thresholdPct={threshold} />
                        ) : (
                          <span className="text-xs text-muted">Donnée manquante</span>
                        )}
                      </td>
                      <td className="text-right whitespace-nowrap" data-label="Impact annuel">
                        {r ? (
                          <FigureInline figure={r.impact} prefix="+" />
                        ) : (
                          <span className="text-xs text-muted">Donnée manquante</span>
                        )}
                      </td>
                      <td className="num text-right" data-label="Achats">
                        {i.purchases}
                      </td>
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
