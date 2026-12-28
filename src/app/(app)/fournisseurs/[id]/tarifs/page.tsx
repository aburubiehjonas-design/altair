import { PHONE_CARDS_TROIS } from "@/components/ui/phone-cards";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { getSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { priceListThreshold, recentPriceChanges } from "@/lib/services/purchasing/price-import";
import { fmtThreshold, formatUnitPrice, isPriceRise } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { Badge, Card, CardTitle, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { PriceImportForm } from "./price-import-form";
import { supplierAccounts } from "@/lib/services/platform/platform-catalog";
import { BASE_ACHATS_ACTIVE, isCentralPurchasing } from "@/lib/purchasing/central";

export const metadata: Metadata = { title: "Tarifs fournisseur" };
const day = (d: string) => d.split("-").reverse().join("/");
const minusDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

/** Changements de prix affichés, du plus récent au plus ancien. */
const HISTORY_LINES = 100;

export default async function SupplierPricesPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("stock.manage");
  const { id } = await params;
  const sup = await getSupplier(s.ctx, id);
  if (!sup) notFound();
  const today = todayParis();
  // Un de plus que la liste : la page dit quand elle s'arrête avant la fin (C03-326).
  const recent = await recentPriceChanges(s.ctx, {
    since: minusDays(today, 365),
    supplierId: id,
    limit: HISTORY_LINES + 1,
  });
  const history = recent.slice(0, HISTORY_LINES);
  // Seuil de hausse de l'organisation (FIN-PURCH-004), réglable dans Achats › Réglages.
  const threshold = await priceListThreshold(s.ctx);
  // Fournisseur relié à la Base Achats (v0.238) : la mercuriale met à jour la base et tous les restaurants, sans doublon.
  const base =
    BASE_ACHATS_ACTIVE && isCentralPurchasing(s.user) && sup.platformSupplierId ? sup.platformSupplierId : null;
  const acc = base ? await supplierAccounts(s.user.id, base) : { accounts: [], usedBy: [] };
  return (
    <>
      <PageHeader
        eyebrow="Fournisseur"
        title={`Tarifs ${sup.name}`}
        description={`Photo, PDF ou Excel du fournisseur : ALTAIR reconnaît vos produits et signale toute hausse de plus de ${fmtThreshold(threshold)} % avant d'appliquer les prix.`}
        actions={
          <Link href={`/fournisseurs/${id}`} className="text-sm text-muted hover:text-fg max-sm:hidden">
            ← {sup.name}
          </Link>
        }
      />
      <div className="space-y-6">
        <Card>
          <CardTitle hint="Photo nette, PDF, ou tableau avec Désignation et Prix HT">Importer une mercuriale</CardTitle>
          {/* Base Achats masquée depuis la v0.336 : la phrase « pas dans la Base Achats » n'apprenait plus rien au restaurant. */}
          {base && (
            <p className="mb-3 text-sm text-muted" data-price-target="base">
              Met à jour la Base Achats ALTAIR : pour les établissements cochés seulement, ou pour tous si aucun
              n&apos;est coché. Même référence ou même désignation : le prix est mis à jour, jamais dupliqué.
            </p>
          )}
          <PriceImportForm
            supplierId={id}
            today={today}
            thresholdPct={threshold}
            baseSupplierId={base}
            accounts={acc.accounts}
            usedBy={acc.usedBy}
          />
        </Card>
        <Card>
          <CardTitle
            hint={
              recent.length > HISTORY_LINES ? `Les ${HISTORY_LINES} changements les plus récents` : "12 derniers mois"
            }
          >
            Historique des prix
          </CardTitle>
          {!history.length ? (
            <EmptyState title="Aucun changement de prix enregistré pour ce fournisseur">
              Importez son tarif ci-dessus : les prix suivants seront comparés à celui-là.
            </EmptyState>
          ) : (
            <div className="overflow-x-auto">
              <table className={`${tableClass} ${PHONE_CARDS_TROIS}`}>
                <thead>
                  <tr>
                    <th>Produit</th>
                    <th className="text-right">Ancien</th>
                    <th className="text-right">Nouveau</th>
                    <th className="text-right">Variation</th>
                    <th>Date</th>
                    <th>Origine</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map(({ c, item, variation }) => (
                    <tr key={c.id}>
                      <td className="case-titre">
                        <Link href={`/stocks/produits/${item.id}`} className="hover:text-accent">
                          {item.name}
                        </Link>
                      </td>
                      <td data-label="Ancien" className="num text-right text-muted">
                        {c.oldPriceHt ? formatUnitPrice(c.oldPriceHt) : "—"}
                      </td>
                      <td data-label="Nouveau" className="num text-right">
                        {formatUnitPrice(c.newPriceHt)} / {item.unit}
                      </td>
                      <td data-label="Variation" className="num text-right">
                        <div className="min-w-0 max-md:text-right">
                          {variation ? (
                            <Badge
                              tone={
                                isPriceRise(variation, threshold)
                                  ? "danger"
                                  : variation.gt(0)
                                    ? "warning"
                                    : variation.lt(0)
                                      ? "success"
                                      : "neutral"
                              }
                            >
                              {variation.gt(0) ? "+" : variation.lt(0) ? "−" : ""}
                              {variation.abs().toString().replace(".", ",")} %
                            </Badge>
                          ) : (
                            "—"
                          )}
                        </div>
                      </td>
                      <td data-label="Date" className="num">
                        {day(c.effectiveDate)}
                      </td>
                      <td data-label="Origine" className="case-large text-xs text-muted">
                        {c.source === "import" ? `Import${c.fileName ? ` · ${c.fileName}` : ""}` : "Saisie manuelle"}
                      </td>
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
