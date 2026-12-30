import { isCentralPurchasing } from "@/lib/purchasing/central";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { coversAllEstablishments } from "@/lib/services/core/scope";
import { listSuppliers } from "@/lib/services/purchasing/purchases-fournisseurs";
import { priceHistory } from "@/lib/services/purchasing/purchases-analyse";
import { organizationPriceRises } from "@/lib/services/purchasing/price-rises";
import { offerComparison } from "@/lib/services/purchasing/supplier-offers-comparaison";
import { offerPriceHistory } from "@/lib/services/purchasing/supplier-offers-prix";
import { fmtThreshold, hasNoRise } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { buttonClass, Card, CardTitle, PageHeader } from "@/components/ui/primitives";
import { PriceCurve } from "@/components/purchases/price-curve";
import { FigureCard } from "@/components/finance/figure";
import { pluriel } from "@/lib/format/pluriel";
import { day } from "./commun";
import { AjoutOffre } from "./ajout-offre";
import { Hausse } from "./hausse";
import { Offres } from "./offres";
import { Releves } from "./releves";

export const metadata: Metadata = { title: "Prix d'un article" };

export default async function ItemPricePage({ params }: { params: Promise<{ itemId: string }> }) {
  const s = await requirePage("purchases.view");
  const { itemId } = await params;
  const central = isCentralPurchasing(s.user);
  const h = await priceHistory(s.ctx, itemId);
  if (!h) notFound();
  const pts = h.points;
  const canManage = hasPermission(s.ctx, "purchases.manage");
  const canDelete = canManage && (await coversAllEstablishments(s.ctx));
  const [rises, cmp, suppliers] = await Promise.all([
    organizationPriceRises(s.ctx, todayParis(), { itemIds: [itemId] }),
    offerComparison(s.ctx, itemId),
    canManage ? listSuppliers(s.ctx) : Promise.resolve([]),
  ]);
  const history = await offerPriceHistory(s.ctx, cmp?.rows.map((r) => r.offer.offer.id) ?? []);
  const threshold = rises.control.riseThresholdPct;
  const rise = rises.byItem.get(itemId) ?? null;
  return (
    <>
      <PageHeader
        eyebrow="Historique des prix"
        title={`${h.item.name} (${h.item.unit})`}
        description="Chaque point est un prix payé : livraison reçue, facture saisie ou facture Pennylane (avoirs exclus)."
        actions={
          <div className="flex items-center gap-3">
            {hasPermission(s.ctx, "stock.view") && (
              <Link href={`/stocks/produits/${itemId}`} className={buttonClass("secondary", "sm")}>
                Fiche produit
              </Link>
            )}
            <Link href="/achats/prix" className="text-sm text-muted hover:text-fg max-sm:hidden">
              ← Tous les articles
            </Link>
          </div>
        }
      />
      <div className="mb-6 grid gap-4 lg:grid-cols-[2fr_1fr]">
        <Card>
          <CardTitle
            hint={`Prix comparés sur ${rises.control.riseWindowDays} jours, seuil ${fmtThreshold(threshold)} %${rises.differents ? " (celui du groupe)" : ""}`}
          >
            Hausse et impact annuel
          </CardTitle>
          {!rise ? (
            <p className="text-sm text-muted">Hausse : Donnée manquante (aucun prix connu).</p>
          ) : (
            <Hausse rise={rise} threshold={threshold} unit={h.item.unit} />
          )}
        </Card>
        {rise && hasNoRise(rise.measure) ? (
          <Card data-no-rise>
            <CardTitle>Impact annuel</CardTitle>
            <p className="text-sm text-muted">Pas de hausse sur la période : aucun surcoût à prévoir.</p>
          </Card>
        ) : (
          rise && <FigureCard figure={rise.impact} />
        )}
      </div>
      {/* Sans aucun achat, « Relevés » le dit déjà en bas de page. */}
      {pts.length > 0 && (
        <Card className="mb-6">
          <CardTitle
            hint={
              pts.length
                ? `${pluriel(pts.length, "achat")} du ${day(pts[0]!.date)} au ${day(pts.at(-1)!.date)}`
                : undefined
            }
          >
            Évolution du prix unitaire HT
          </CardTitle>
          {pts.length < 2 ? (
            <p className="text-sm text-muted">Au moins deux achats sont nécessaires pour tracer une évolution.</p>
          ) : (
            <PriceCurve points={pts} unit={h.item.unit} />
          )}
        </Card>
      )}
      <Card className="mb-6">
        <CardTitle hint={cmp ? `Comparaison ${cmp.base.label} · estimation de gestion` : undefined}>
          Offres fournisseurs
        </CardTitle>
        {!cmp || !cmp.rows.length ? (
          <p className="mb-3 text-sm text-muted">
            Aucune offre enregistrée. Une mercuriale importée crée l&apos;offre du fournisseur ; vous pouvez aussi en
            saisir une.
          </p>
        ) : (
          <Offres cmp={cmp} history={history} unit={h.item.unit} canDelete={canDelete} />
        )}
        {canManage && <AjoutOffre itemId={itemId} unit={h.item.unit} suppliers={suppliers} />}
      </Card>
      {h.beforeUnitChange > 0 && (
        <p className="mb-3 text-sm text-muted" data-old-unit>
          {pluriel(h.beforeUnitChange, "achat")} d&apos;avant le passage de ce produit en « {h.item.unit} » : prix dans
          l&apos;ancienne unité, non comparés.
        </p>
      )}
      <Releves pts={pts} threshold={threshold} central={central} unit={h.beforeUnitChange ? h.item.unit : null} />
    </>
  );
}
