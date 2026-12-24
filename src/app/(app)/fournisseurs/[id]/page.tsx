import { unitCount } from "@/lib/format/quantite";
import { PHONE_CARDS, PHONE_CARDS_TROIS } from "@/components/ui/phone-cards";
import { FormPending } from "@/components/ui/form-pending";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FileSpreadsheet, Plus } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { coversAllEstablishments } from "@/lib/services/core/scope";
import { getSupplier, listInvoices, listSupplierFamilies } from "@/lib/services/purchasing/purchases";
import { listEstablishments } from "@/lib/services/account/structure";
import { listOffers } from "@/lib/services/purchasing/supplier-offers";
import { Money, comparisonBase, formatEUR, formatUnitPrice, normalizedOfferPrice } from "@/lib/finance";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardTitle,
  EmptyState,
  Input,
  Label,
  PageHeader,
  buttonClass,
  tableClass,
} from "@/components/ui/primitives";
import { supplierCustomerRefs } from "@/lib/services/purchasing/supplier-customer-refs";
import { saveCustomerRefsAction } from "../actions";
import { SupplierForm } from "../supplier-form";
import { supplierRatings } from "@/lib/services/purchasing/supplier-rating";
import { SupplierScoreDetail } from "@/components/purchases/supplier-score";
import { todayParis } from "@/lib/web/scope";
import { archiveSupplierAction, archiveSupplierOffersAction, deleteProductAction } from "../../achats/actions";
import { ActionForm } from "@/components/ui/action-form";
import { suppliersWithLogo } from "@/lib/services/purchasing/supplier-directory";
import { SupplierAvatar } from "@/components/purchasing/supplier-avatar";
import { SupplierLogoForm } from "./logo-form";
import { PriceImportForm } from "./tarifs/price-import-form";
import { priceListThreshold } from "@/lib/services/purchasing/price-import";
import { BASE_ACHATS_ACTIVE, isCentralPurchasing } from "@/lib/purchasing/central";
import { supplierAccounts } from "@/lib/services/platform/platform-catalog";
import { formatPhone } from "@/lib/contact";
import { RowHistory } from "@/components/ui/row-history";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Fournisseur" };
const day = (d: string) => d.split("-").reverse().join("/");

const OFFERS_SHOWN = 20;

export default async function SupplierPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ cree?: string }>;
}) {
  const s = await requirePage("purchases.view");
  const { id } = await params;
  const { cree } = await searchParams;
  const sup = await getSupplier(s.ctx, id);
  if (!sup) notFound();
  // Mercuriale d'un fournisseur de la Base Achats (v0.302) : établissements à cocher.
  const baseId = BASE_ACHATS_ACTIVE && isCentralPurchasing(s.user) ? (sup.platformSupplierId ?? null) : null;
  const acc = baseId ? await supplierAccounts(s.user.id, baseId) : { accounts: [], usedBy: [] };
  const ests = (await listEstablishments(s.ctx)).map((r) => r.e.id);
  const invoices = await listInvoices(s.ctx, ests, { from: "2000-01-01", to: "2999-12-31" }, { supplierId: id });
  const canManage = hasPermission(s.ctx, "purchases.manage");
  const canChangeShared = canManage && (await coversAllEstablishments(s.ctx));
  const families = canManage ? await listSupplierFamilies(s.ctx) : [];
  const central = isCentralPurchasing(s.user);
  const customerRefs = await supplierCustomerRefs(s.ctx, id);
  const canPrices = hasPermission(s.ctx, "stock.manage");
  const offers = await listOffers(s.ctx, { supplierId: id });
  const rating = (await supplierRatings(s.ctx, ests, todayParis(), { supplierIds: [id] })).get(id);
  const logo = (await suppliersWithLogo(s.ctx)).get(id) ?? null;
  const total = Money.sum(
    invoices.map((i) => (i.inv.kind === "credit_note" ? Money.of(i.inv.totalHt).negate() : Money.of(i.inv.totalHt))),
  );
  const offerTable = (rows: typeof offers) => (
    <div className="overflow-x-auto">
      <table className={`${tableClass} ${PHONE_CARDS_TROIS}`}>
        <thead>
          <tr>
            <th>Produit</th>
            <th>Référence</th>
            <th className="text-right">Prix HT</th>
            <th className="text-right">Contenu</th>
            <th className="text-right">Prix normalisé</th>
            <th>Date</th>
            {canChangeShared && <th className="sr-only">Actions</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ offer, itemName, itemUnit }) => {
            const base = comparisonBase(itemUnit);
            const n = normalizedOfferPrice(offer, base);
            return (
              <tr key={offer.id}>
                <td>
                  <Link href={`/achats/prix/${offer.itemId}`} className="max-md:font-medium hover:text-accent">
                    {itemName}
                  </Link>
                </td>
                <td className="text-xs" data-label="Référence">
                  {offer.supplierRef ?? "—"}
                </td>
                <td className="num text-right whitespace-nowrap" data-label="Prix HT">
                  {formatUnitPrice(offer.priceHt)}
                </td>
                <td className="num text-right whitespace-nowrap" data-label="Contenu">
                  {unitCount(offer.contentQuantity, offer.contentUnit)}
                </td>
                <td className="num text-right" data-label="Prix normalisé">
                  {n.value ? (
                    `${formatUnitPrice(n.value)} ${base.label}`
                  ) : (
                    <span className="text-xs text-warning">Donnée manquante ({n.reason})</span>
                  )}
                </td>
                <td className="num text-xs" data-label="Date">
                  {offer.priceDate ? day(offer.priceDate) : "—"}
                </td>
                {canChangeShared && (
                  <td className="text-right" data-supplier-product-delete>
                    <ActionForm
                      action={deleteProductAction}
                      submit="Supprimer"
                      hidden={{ itemId: offer.itemId }}
                      buttonClass="text-xs font-medium text-danger hover:underline"
                      confirm={`Supprimer le produit « ${itemName} » chez tous les fournisseurs ? Il disparaît des mercuriales et de Commandes ; commandes, factures et historique des prix restent intacts, et il se réactive depuis sa fiche produit.`}
                      className="space-y-0"
                    />
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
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
          <div className="flex flex-wrap items-center gap-3">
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
            .join(" · ") || "Fiche à compléter"}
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
          <CardTitle hint="Excel ou CSV : désignation, référence, prix HT, unité">Mercuriale de {sup.name}</CardTitle>
          <PriceImportForm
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
          <CardTitle hint={`${pluriel(invoices.length, "pièce")} · ${formatEUR(total)} HT au total`}>
            Factures et avoirs
          </CardTitle>
          {!invoices.length ? (
            <EmptyState title="Aucune facture saisie pour ce fournisseur" />
          ) : (
            <div className="overflow-x-auto">
              <table className={`${tableClass} ${PHONE_CARDS}`}>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>N°</th>
                    <th>Établissement</th>
                    <th className="text-right">HT</th>
                    <th className="text-right">TTC</th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.map(({ inv, establishmentName }) => (
                    <tr key={inv.id}>
                      <td className="num" data-label="Date">
                        {day(inv.invoiceDate)}
                      </td>
                      <td data-label="N°">
                        {central ? (
                          <Link href={`/achats/factures/${inv.id}`} className="hover:text-accent">
                            {inv.invoiceNumber}
                          </Link>
                        ) : (
                          inv.invoiceNumber
                        )}
                        {inv.kind === "credit_note" && (
                          <Badge tone="warning" className="ml-2">
                            Avoir
                          </Badge>
                        )}
                      </td>
                      <td className="text-xs text-muted" data-label="Établissement">
                        {establishmentName}
                      </td>
                      <td className="num text-right" data-label="HT">
                        {formatEUR(inv.kind === "credit_note" ? Money.of(inv.totalHt).negate() : Money.of(inv.totalHt))}
                      </td>
                      <td className="num text-right text-muted" data-label="TTC">
                        {formatEUR(
                          inv.kind === "credit_note" ? Money.of(inv.totalTtc).negate() : Money.of(inv.totalTtc),
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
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
        <Card className="xl:col-span-2" data-supplier-rating>
          <CardTitle hint="Commandes, réceptions, factures et avoirs des 6 derniers mois">
            Note du fournisseur
          </CardTitle>
          <SupplierScoreDetail rating={rating} />
        </Card>
        <Card id="modifier" className="scroll-mt-20">
          <CardTitle>Fiche</CardTitle>
          {canManage ? (
            <SupplierForm supplier={sup} families={families} />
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
          {canChangeShared && !sup.deletedAt && (
            <form action={archiveSupplierAction} className="mt-6 border-t border-border pt-4">
              <FormPending />
              <input type="hidden" name="id" value={sup.id} />
              <input type="hidden" name="archived" value={sup.archivedAt ? "0" : "1"} />
              <Button type="submit" variant="ghost" size="sm">
                {sup.archivedAt ? "Réactiver ce fournisseur" : "Archiver ce fournisseur"}
              </Button>
            </form>
          )}
        </Card>
        <Card className="xl:col-span-2" data-supplier-offers>
          <CardTitle
            hint="Prix normalisé au kg, au litre ou à l'unité de stock (FIN-PURCH-006)"
            action={
              canChangeShared && offers.length > 0 ? (
                <div data-supplier-mercuriale-delete>
                  <ActionForm
                    action={archiveSupplierOffersAction}
                    submit="Supprimer toute la mercuriale"
                    hidden={{ supplierId: sup.id }}
                    buttonClass="text-sm font-semibold text-danger hover:underline"
                    confirm={`Supprimer toute la mercuriale de ${sup.name} (${offers.length} ligne${offers.length > 1 ? "s" : ""}) ? Les commandes, réceptions et factures passées restent intactes.`}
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
              {offerTable(offers.slice(0, OFFERS_SHOWN))}
              {offers.length > OFFERS_SHOWN && (
                // Audit Achats 23/12 : 125 produits = 14 000 px au téléphone. Les 20 premiers restent visibles, la suite
                // se déplie ici (rien n'est retiré) ou s'ouvre dans Mercuriales, filtrée sur ce fournisseur.
                <details className="mt-3" data-supplier-offers-more>
                  <summary className="cursor-pointer py-2 text-sm font-semibold text-accent">
                    Afficher les {offers.length - OFFERS_SHOWN} autres produits
                  </summary>
                  {offerTable(offers.slice(OFFERS_SHOWN))}
                </details>
              )}
              {offers.length > OFFERS_SHOWN && (
                <Link
                  href={`/achats/mercuriales?fournisseur=${sup.id}`}
                  className="mt-2 inline-block text-sm font-medium text-accent hover:underline"
                >
                  Chercher dans la mercuriale de {sup.name} →
                </Link>
              )}
            </>
          )}
        </Card>
      </div>
    </>
  );
}
