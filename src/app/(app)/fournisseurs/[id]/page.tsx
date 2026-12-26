import { deNom } from "@/lib/format/lieu";
import { unitCount } from "@/lib/format/quantite";
import { FormPending } from "@/components/ui/form-pending";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FileSpreadsheet, Plus } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { coversAllEstablishments } from "@/lib/services/core/scope";
import { getSupplier, listSupplierFamilies } from "@/lib/services/purchasing/purchases-fournisseurs";
import { listInvoices } from "@/lib/services/purchasing/purchases";
import { listEstablishments } from "@/lib/services/account/structure";
import { listOffers } from "@/lib/services/purchasing/supplier-offers";
import { Money, comparisonBase, formatEUR, formatUnitPrice, normalizedOfferPrice } from "@/lib/finance";
import {
  Alert,
  Button,
  Card,
  CardTitle,
  EmptyState,
  Input,
  Label,
  PageHeader,
  buttonClass,
} from "@/components/ui/primitives";
import { supplierCustomerRefs } from "@/lib/services/purchasing/supplier-customer-refs";
import { saveCustomerRefsAction } from "../actions";
import { SupplierForm } from "../supplier-form";
import { supplierRatings } from "@/lib/services/purchasing/supplier-rating";
import { SupplierScoreDetail } from "@/components/purchases/supplier-score";
import { todayParis } from "@/lib/web/scope";
import { archiveSupplierAction, archiveSupplierOffersAction } from "../../achats/actions";
import { ActionForm } from "@/components/ui/action-form";
import { suppliersWithLogo } from "@/lib/services/purchasing/supplier-directory";
import { SupplierAvatar } from "@/components/purchasing/supplier-avatar";
import { SupplierLogoForm } from "./logo-form";
import { InvoiceTable, type InvoiceRow } from "./invoice-table";
import { OfferTable, type OfferRow } from "./offer-table";
import { PriceImportLater } from "./price-import-later";
import { priceListThreshold } from "@/lib/services/purchasing/price-import";
import { BASE_ACHATS_ACTIVE, isCentralPurchasing } from "@/lib/purchasing/central";
import { supplierAccounts } from "@/lib/services/platform/platform-catalog";
import { formatPhone } from "@/lib/contact";
import { RowHistory } from "@/components/ui/row-history";
import { pluriel } from "@/lib/format/pluriel";
import { PhoneFold } from "@/components/ui/phone-fold";
import { AskForm } from "@/components/ui/ask-form";
import { supplierUsage } from "@/lib/services/purchasing/supplier-usage";
import { supplierArchiveWarning } from "@/lib/purchasing/supplier-archive-warning";

export const metadata: Metadata = { title: "Fournisseur" };
const day = (d: string) => d.split("-").reverse().join("/");

const OFFERS_SHOWN = 20;
const INVOICES_SHOWN = 20;

const EXPORTS = { xlsx: "Excel", csv: "CSV", pdf: "PDF" };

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
  const invoiceRows: InvoiceRow[] = invoices.map(({ inv, establishmentName }) => {
    const credit = inv.kind === "credit_note";
    const amount = (v: string) => formatEUR(credit ? Money.of(v).negate() : Money.of(v));
    return {
      id: inv.id,
      number: inv.invoiceNumber,
      credit,
      place: establishmentName,
      date: day(inv.invoiceDate),
      ht: amount(inv.totalHt),
      ttc: amount(inv.totalTtc),
    };
  });
  const offerRows: OfferRow[] = offers.map(({ offer, itemName, itemUnit }) => {
    const base = comparisonBase(itemUnit);
    const n = normalizedOfferPrice(offer, base);
    return {
      id: offer.id,
      itemId: offer.itemId,
      name: itemName,
      ref: offer.supplierRef ?? "—",
      price: formatUnitPrice(offer.priceHt),
      content: unitCount(offer.contentQuantity, offer.contentUnit),
      normalized: n.value ? `${formatUnitPrice(n.value)} ${base.label}` : null,
      missing: n.value ? null : n.reason,
      date: offer.priceDate ? day(offer.priceDate) : "—",
      normalizedSame: !!n.value && formatUnitPrice(n.value) === formatUnitPrice(offer.priceHt),
    };
  });
  return (
    <>
      <PageHeader
        eyebrow="Fournisseur"
        title={sup.name}
        description={
          [sup.contactName, formatPhone(sup.phone), sup.email].filter(Boolean).join(" · ") ||
          "Coordonnées non renseignées"
        }
        actions={
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <Link href="/fournisseurs" className="text-sm text-muted hover:text-fg max-sm:hidden">
              ← Fournisseurs
            </Link>
            {canPrices && !sup.archivedAt && (
              <Link href={`/fournisseurs/${sup.id}/tarifs`} className={buttonClass("secondary", "sm")}>
                <FileSpreadsheet className="h-4 w-4" /> Importer une mercuriale
              </Link>
            )}
            {canManage && central && !sup.archivedAt && (
              <Link href={`/achats/factures/nouvelle?fournisseur=${sup.id}`} className={buttonClass("primary", "sm")}>
                <Plus className="h-4 w-4" /> Saisir une facture
              </Link>
            )}
          </div>
        }
      />
      <RowHistory ctx={s.ctx} entityType="supplier" entityId={id} className="-mt-3 mb-4" />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <SupplierAvatar id={sup.id} name={sup.name} logo={logo} size="lg" />
        <p className="text-xs text-muted">
          {[
            sup.siret ? `SIRET ${sup.siret}` : null,
            [sup.addressLine, sup.postalCode, sup.city].filter(Boolean).join(" "),
          ]
            .filter(Boolean)
            .join(" · ") ||
            (canManage && !sup.archivedAt ? (
              <Link
                href={`/fournisseurs/${sup.id}?modifier=1#modifier`}
                className="font-medium text-accent hover:underline"
              >
                Compléter la fiche
              </Link>
            ) : (
              "SIRET et adresse non renseignés"
            ))}
        </p>
        {canManage && !sup.archivedAt && (
          <div className="ml-auto">
            <SupplierLogoForm id={sup.id} hasLogo={!!logo} />
          </div>
        )}
      </div>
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
            Ses prix, son planning, ses numéros client et son logo ont été effacés. Seul son nom reste, pour ses
            commandes, réceptions et factures passées.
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
            <InvoiceTable rows={invoiceRows} first={INVOICES_SHOWN} linked={central} />
          )}
        </Card>
        <Card data-supplier-rating>
          <CardTitle hint="Commandes, réceptions, factures et avoirs des 6 derniers mois">
            Note du fournisseur
          </CardTitle>
          <SupplierScoreDetail rating={rating} />
        </Card>
        <Card className="xl:col-span-2" data-supplier-offers>
          <CardTitle
            hint="Prix normalisé au kg, au litre ou à l'unité de stock"
            action={
              canChangeShared && offers.length > 0 ? (
                <div data-supplier-mercuriale-delete>
                  <ActionForm
                    action={archiveSupplierOffersAction}
                    submit="Supprimer toute la mercuriale"
                    hidden={{ supplierId: sup.id }}
                    buttonClass="text-sm font-semibold text-danger hover:underline"
                    confirm={`Supprimer toute la mercuriale ${deNom(sup.name)} (${offers.length} ligne${offers.length > 1 ? "s" : ""}) ? Les commandes, réceptions et factures passées restent intactes.`}
                    className="space-y-0"
                  />
                </div>
              ) : undefined
            }
          >{`Mercuriale (${offers.length})`}</CardTitle>
          {!offers.length ? (
            <EmptyState title="Aucune offre active">
              L&apos;import d&apos;une mercuriale crée les offres de ce fournisseur ; une offre peut aussi être saisie
              sur la fiche prix d&apos;un produit.
            </EmptyState>
          ) : (
            <>
              {/* Demande de Jonas du 26/12/2026 : la mercuriale s'exporte aussi depuis la fiche, sans passer par Mercuriales. */}
              <p className="mb-3 flex flex-wrap items-center gap-2 text-meta text-muted" data-supplier-export>
                Exporter
                {(["xlsx", "csv", "pdf"] as const).map((f) => (
                  <a
                    key={f}
                    href={`/achats/mercuriales/export?quoi=fournisseur&fournisseur=${sup.id}&format=${f}`}
                    download
                    aria-label={`Exporter la mercuriale ${deNom(sup.name)} en ${EXPORTS[f]}`}
                    className={buttonClass("secondary", "sm")}
                  >
                    {EXPORTS[f]}
                  </a>
                ))}
              </p>
              <OfferTable rows={offerRows} first={OFFERS_SHOWN} canDelete={canChangeShared} />
              {offers.length > OFFERS_SHOWN && (
                <Link
                  href={`/achats/mercuriales?fournisseur=${sup.id}`}
                  className="mt-2 inline-block text-sm font-medium text-accent hover:underline"
                >
                  Chercher dans la mercuriale {deNom(sup.name)} →
                </Link>
              )}
            </>
          )}
        </Card>
        <Card className="xl:col-span-2" data-supplier-customer-refs>
          <CardTitle hint="Imprimé sur le bon de commande de l'établissement qui commande, jamais celui d'un autre">
            Numéros client
          </CardTitle>
          {!customerRefs.length ? (
            <EmptyState title="Aucun établissement" />
          ) : canManage && !sup.archivedAt ? (
            <ActionForm
              action={saveCustomerRefsAction}
              submit="Enregistrer les numéros"
              hidden={{ supplierId: sup.id }}
              lus={Object.fromEntries(customerRefs.map((e) => [`ref-${e.establishmentId}`, e.customerRef ?? ""]))}
            >
              <div className="grid gap-3 sm:grid-cols-2">
                {customerRefs.map((e) => (
                  <div key={e.establishmentId}>
                    <input type="hidden" name="establishmentId" value={e.establishmentId} />
                    <Label htmlFor={`ref-${e.establishmentId}`}>{e.name}</Label>
                    <Input
                      id={`ref-${e.establishmentId}`}
                      name={`ref-${e.establishmentId}`}
                      maxLength={60}
                      defaultValue={e.customerRef ?? ""}
                      placeholder="Numéro client chez ce fournisseur"
                    />
                  </div>
                ))}
              </div>
            </ActionForm>
          ) : (
            <dl className="grid grid-cols-[1fr_1fr] gap-y-2 text-sm">
              {customerRefs.map((e) => (
                <div key={e.establishmentId} className="contents">
                  <dt className="text-muted">{e.name}</dt>
                  <dd>{e.customerRef ?? "À communiquer"}</dd>
                </div>
              ))}
            </dl>
          )}
        </Card>
        <Card id="modifier" className="scroll-mt-20 xl:col-span-2">
          <CardTitle>Fiche</CardTitle>
          {canManage ? (
            <PhoneFold label="Modifier la fiche" open={!!modifier}>
              <SupplierForm supplier={sup} families={families} />
            </PhoneFold>
          ) : (
            <dl className="grid grid-cols-[140px_1fr] gap-y-2 text-sm">
              <dt className="text-muted">SIRET</dt>
              <dd>{sup.siret ?? "—"}</dd>
              <dt className="text-muted">Adresse</dt>
              <dd>{[sup.addressLine, sup.postalCode, sup.city].filter(Boolean).join(" ") || "—"}</dd>
              <dt className="text-muted">Délai</dt>
              <dd>{sup.paymentTermsDays != null ? pluriel(sup.paymentTermsDays, "jour") : "—"}</dd>
              <dt className="text-muted">Notes</dt>
              <dd className="whitespace-pre-line">{sup.notes ?? "—"}</dd>
            </dl>
          )}
          {canChangeShared &&
            !sup.deletedAt &&
            (archiveQuestion ? (
              <AskForm
                action={archiveSupplierAction}
                message={archiveQuestion}
                confirmLabel="Oui, archiver"
                className="mt-6 border-t border-border pt-4"
                data-supplier-archive
              >
                <input type="hidden" name="id" value={sup.id} />
                <input type="hidden" name="archived" value="1" />
                <Button type="submit" variant="ghost" size="sm">
                  Archiver ce fournisseur
                </Button>
              </AskForm>
            ) : (
              <form action={archiveSupplierAction} className="mt-6 border-t border-border pt-4">
                <FormPending />
                <input type="hidden" name="id" value={sup.id} />
                <input type="hidden" name="archived" value={sup.archivedAt ? "0" : "1"} />
                <Button type="submit" variant="ghost" size="sm">
                  {sup.archivedAt ? "Réactiver ce fournisseur" : "Archiver ce fournisseur"}
                </Button>
              </form>
            ))}
        </Card>
      </div>
    </>
  );
}
