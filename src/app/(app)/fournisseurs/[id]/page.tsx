import { deNom } from "@/lib/format/lieu";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { coversAllEstablishments } from "@/lib/services/core/scope";
import { getSupplier, listSupplierFamilies } from "@/lib/services/purchasing/purchases-fournisseurs";
import { listInvoices } from "@/lib/services/purchasing/purchases";
import { listEstablishments } from "@/lib/services/account/structure";
import { listOffers } from "@/lib/services/purchasing/supplier-offers-lecture";
import { Money, formatEUR } from "@/lib/finance";
import { Alert, Card, CardTitle, EmptyState } from "@/components/ui/primitives";
import { supplierCustomerRefs } from "@/lib/services/purchasing/supplier-customer-refs";
import { supplierRatings } from "@/lib/services/purchasing/supplier-rating";
import { SupplierScoreDetail } from "@/components/purchases/supplier-score";
import { todayParis } from "@/lib/web/scope";
import { suppliersWithLogo } from "@/lib/services/purchasing/supplier-directory";
import { InvoiceTable } from "./invoice-table";
import { PriceImportLater } from "./price-import-later";
import { priceListThreshold } from "@/lib/services/purchasing/price-import";
import { BASE_ACHATS_ACTIVE, isCentralPurchasing } from "@/lib/purchasing/central";
import { supplierAccounts } from "@/lib/services/platform/platform-catalog";
import { RowHistory } from "@/components/ui/row-history";
import { pluriel } from "@/lib/format/pluriel";
import { supplierUsage } from "@/lib/services/purchasing/supplier-usage";
import { supplierArchiveWarning } from "@/lib/purchasing/supplier-archive-warning";
import { EnteteFournisseur } from "./entete";
import { lignesFactures, lignesOffres } from "./lignes";
import { MercurialeFournisseur } from "./mercuriale";
import { NumerosClient } from "./numeros-client";
import { ModifierFournisseur } from "./modifier";

export const metadata: Metadata = { title: "Fournisseur" };

const INVOICES_SHOWN = 20;

export default async function SupplierPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ cree?: string; modifier?: string }>;
}) {
  const s = await requirePage("purchases.view");
  const { id } = await params;
  const { cree, modifier } = await searchParams;
  const sup = await getSupplier(s.ctx, id);
  if (!sup) notFound();
  // Mercuriale d'un fournisseur de la Base Achats (v0.302) : établissements à cocher.
  const baseId = BASE_ACHATS_ACTIVE && isCentralPurchasing(s.user) ? (sup.platformSupplierId ?? null) : null;
  const canManage = hasPermission(s.ctx, "purchases.manage");
  const central = isCentralPurchasing(s.user);
  const canPrices = hasPermission(s.ctx, "stock.manage");
  const ests = (await listEstablishments(s.ctx)).map((r) => r.e.id);
  // Lectures indépendantes : toutes en même temps (chantier 10, tour 14).
  const [acc, invoices, coversAll, families, customerRefs, offers, ratings, logos] = await Promise.all([
    baseId ? supplierAccounts(s.user.id, baseId) : { accounts: [], usedBy: [] },
    listInvoices(s.ctx, ests, { from: "2000-01-01", to: "2999-12-31" }, { supplierId: id }),
    canManage && coversAllEstablishments(s.ctx),
    canManage ? listSupplierFamilies(s.ctx) : [],
    supplierCustomerRefs(s.ctx, id),
    listOffers(s.ctx, { supplierId: id }),
    supplierRatings(s.ctx, ests, todayParis(), { supplierIds: [id] }),
    suppliersWithLogo(s.ctx),
  ]);
  const canChangeShared = canManage && coversAll;
  const archiveQuestion =
    canChangeShared && !sup.archivedAt && !sup.deletedAt
      ? supplierArchiveWarning(sup.name, await supplierUsage(s.ctx, id))
      : null;
  const rating = ratings.get(id);
  const logo = logos.get(id) ?? null;
  const total = Money.sum(
    invoices.map((i) => (i.inv.kind === "credit_note" ? Money.of(i.inv.totalHt).negate() : Money.of(i.inv.totalHt))),
  );
  return (
    <>
      <EnteteFournisseur
        {...{ sup, logo, canManage, canPrices, central }}
        historique={<RowHistory ctx={s.ctx} entityType="supplier" entityId={id} className="-mt-3 mb-4" />}
      />
      {cree && (
        <div className="mb-4">
          <Alert
            tone="success"
            title="Fournisseur créé. Déposez sa mercuriale ci-dessous : ses produits et ses prix se rangent tout seuls."
          />
        </div>
      )}
      {canPrices && !sup.archivedAt && (cree || !offers.length) && (
        <Card className="mb-6" data-supplier-mercuriale>
          <CardTitle hint="Excel ou CSV : désignation, référence, prix HT, unité">
            Mercuriale {deNom(sup.name)}
          </CardTitle>
          <PriceImportLater
            supplierId={sup.id}
            today={todayParis()}
            thresholdPct={await priceListThreshold(s.ctx)}
            baseSupplierId={baseId}
            accounts={acc.accounts}
            usedBy={acc.usedBy}
          />
        </Card>
      )}
      {sup.deletedAt ? (
        <div className="mb-4">
          <Alert tone="info" title="Fournisseur supprimé">
            Ses prix, son planning, ses contacts, ses numéros client et son logo ont été effacés. Seuls son nom, son
            SIRET et son adresse restent, pour ses commandes, réceptions et factures passées.
          </Alert>
        </div>
      ) : (
        sup.archivedAt && (
          <div className="mb-4">
            <Alert tone="info" title="Fournisseur archivé">
              Il n&apos;est plus proposé à la saisie ; son historique reste consultable.
            </Alert>
          </div>
        )
      )}
      <div className="grid gap-6 xl:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardTitle
            hint={
              invoices.length ? `${pluriel(invoices.length, "pièce")} · ${formatEUR(total)} HT au total` : undefined
            }
          >
            Factures et avoirs
          </CardTitle>
          {!invoices.length ? (
            <EmptyState title="Aucune facture saisie pour ce fournisseur">
              Sa première facture s&apos;affichera ici, avec ses avoirs.
            </EmptyState>
          ) : (
            <InvoiceTable rows={lignesFactures(invoices)} first={INVOICES_SHOWN} linked={central} />
          )}
        </Card>
        <Card data-supplier-rating>
          <CardTitle hint="Commandes, réceptions, factures et avoirs des 6 derniers mois">
            Note du fournisseur
          </CardTitle>
          <SupplierScoreDetail rating={rating} />
        </Card>
        <MercurialeFournisseur sup={sup} offerRows={lignesOffres(offers)} canChangeShared={canChangeShared} />
        <NumerosClient {...{ sup, customerRefs, canManage }} />
        <ModifierFournisseur {...{ sup, families, canManage, canChangeShared, archiveQuestion }} ouvert={!!modifier} />
      </div>
    </>
  );
}
