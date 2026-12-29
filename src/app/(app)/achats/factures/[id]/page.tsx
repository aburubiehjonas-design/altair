import { LienIci, RestaurantFiche } from "@/components/ui/lien-ici";
import { PHONE_CARDS } from "@/components/ui/phone-cards";
import { unitCount } from "@/lib/format/quantite";
import { requireCentralPurchasingPage } from "@/lib/purchasing/central-guard";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getInvoice } from "@/lib/services/purchasing/purchases";
import {
  EXPENSE_CATEGORIES,
  Money,
  computePurchaseTotals,
  formatEUR,
  formatUnitPrice,
  formatVatRate,
  type DataStatus,
} from "@/lib/finance";
import { Alert, Badge, Card, CardTitle, PageHeader, tableClass } from "@/components/ui/primitives";
import { StatusBadge } from "@/components/finance/figure";
import { CancelInvoiceForm } from "./cancel-form";
import { CREDIT_STATUS_LABELS, type CreditStatus } from "@/lib/services/finance/credit-requests-commun";
import { creditRequestsFor } from "@/lib/services/finance/credit-requests-lecture";
import { buttonClass } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Facture d'achat" };
const day = (d: string) => d.split("-").reverse().join("/");
export default async function InvoicePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ cree?: string }>;
}) {
  // La garde du layout ne suffit pas : Next.js rend la page en parallèle et enverrait ses données avant la redirection.
  await requireCentralPurchasingPage();
  const s = await requirePage("purchases.view");
  const { id } = await params;
  const { cree } = await searchParams;
  const data = await getInvoice(s.ctx, id);
  if (!data) notFound();
  const { inv, lines } = data;
  const totals = computePurchaseTotals(
    lines.map((l) => ({ quantity: l.quantity, unitPriceHt: l.unitPriceHt, vatRate: l.vatRate })),
  );
  const credit = inv.kind === "credit_note";
  const requests = credit ? [] : await creditRequestsFor(s.ctx, { invoiceId: inv.id });
  return (
    <>
      <RestaurantFiche id={inv.establishmentId} />
      <PageHeader
        eyebrow={credit ? "Avoir fournisseur" : "Facture fournisseur"}
        title={`${data.supplierName} · n° ${inv.invoiceNumber}`}
        description={
          <>
            Du {day(inv.invoiceDate)} · {data.establishmentName} · saisie par {data.createdByName} le{" "}
            {inv.createdAt.toLocaleString("fr-FR", {
              timeZone: "Europe/Paris",
              dateStyle: "short",
              timeStyle: "short",
            })}
          </>
        }
        actions={
          <LienIci href="/achats" className="text-sm text-muted hover:text-fg max-sm:hidden">
            ← Retour aux achats
          </LienIci>
        }
      />
      <div className="mb-4 space-y-3">
        {cree && (
          <Alert tone="success" title={credit ? "Avoir enregistré." : "Facture enregistrée."}>
            Les montants sont maintenant pris en compte dans les achats et le résultat estimé.
          </Alert>
        )}
        {inv.cancelledAt && (
          <Alert tone="danger" title="Pièce annulée">
            Le {inv.cancelledAt.toLocaleString("fr-FR", { timeZone: "Europe/Paris" })}. Motif : {inv.cancellationReason}
            . Elle n&apos;est plus comptée dans les achats.
          </Alert>
        )}
        {data.possibleDuplicates.length > 0 && (
          <Alert tone="warning" title="Doublon possible" data-invoice-duplicates>
            Même fournisseur, même montant TTC et date proche :{" "}
            {data.possibleDuplicates.map((d, i) => (
              <span key={d.id}>
                {i > 0 && ", "}
                <Link href={`/achats/factures/${d.id}`} className="text-accent hover:underline">
                  n° {d.invoiceNumber} du {day(d.invoiceDate)}
                </Link>
              </span>
            ))}
            . Vérifiez qu&apos;il ne s&apos;agit pas de la même pièce saisie deux fois.
          </Alert>
        )}
        {data.printedGap && (
          <Alert
            tone="warning"
            title={`Écart de ${formatEUR(Money.of(data.printedGap))} avec le TTC imprimé (${formatEUR(Money.of(inv.printedTtc!))})`}
          >
            Vérifiez les lignes. Si la saisie est fausse, annulez cette pièce et ressaisissez-la.
          </Alert>
        )}
      </div>
      <div className="grid gap-6 xl:grid-cols-[2fr_1fr]">
        <Card>
          <CardTitle hint={`${pluriel(lines.length, "ligne")}`}>Lignes</CardTitle>
          <div className="overflow-x-auto">
            <table className={`${tableClass} ${PHONE_CARDS}`}>
              <thead>
                <tr>
                  <th>Désignation</th>
                  <th className="text-right">Qté</th>
                  <th className="text-right">Prix unitaire HT</th>
                  <th className="text-right">TVA</th>
                  <th className="text-right">Total HT</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.id}>
                    <td>
                      <p className="font-medium">
                        {l.itemId ? (
                          <Link href={`/achats/prix/${l.itemId}`} className="hover:text-accent">
                            {l.label}
                          </Link>
                        ) : (
                          l.label
                        )}
                      </p>
                      <p className="text-xs text-muted">
                        {EXPENSE_CATEGORIES.find((c) => c.code === l.category)?.label}
                      </p>
                    </td>
                    <td data-label="Qté" className="num text-right whitespace-nowrap">
                      {unitCount(l.quantity, l.unit)}
                    </td>
                    <td data-label="Prix unitaire HT" className="num text-right">
                      {formatUnitPrice(l.unitPriceHt)}
                    </td>
                    <td data-label="TVA" className="num text-right">
                      {formatVatRate(l.vatRate)}
                    </td>
                    <td data-label="Total HT" className="num text-right">
                      {formatEUR(Money.of(l.lineHt))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        <div className="space-y-6">
          <Card>
            <CardTitle action={<StatusBadge status={inv.dataStatus as DataStatus} />}>
              Totaux{" "}
              {credit && (
                <Badge tone="warning" className="ml-1">
                  Avoir
                </Badge>
              )}
            </CardTitle>
            <dl className="grid grid-cols-[1fr_auto] gap-y-1 text-sm">
              {totals.byRate.map((r) => (
                <div key={r.rate.toString()} className="contents text-muted">
                  <dt>
                    TVA {formatVatRate(r.rate)} sur {formatEUR(r.ht)}
                  </dt>
                  <dd className="num text-right">{formatEUR(r.vat)}</dd>
                </div>
              ))}
              <dt className="mt-2 font-medium">Total HT</dt>
              <dd className="num mt-2 text-right font-medium">{formatEUR(Money.of(inv.totalHt))}</dd>
              <dt>Total TVA</dt>
              <dd className="num text-right">{formatEUR(Money.of(inv.totalVat))}</dd>
              <dt className="font-semibold">Total TTC</dt>
              <dd className="num text-right font-semibold">{formatEUR(Money.of(inv.totalTtc))}</dd>
              <dt className="mt-2 text-muted">Échéance</dt>
              <dd className="num mt-2 text-right">{inv.dueDate ? day(inv.dueDate) : "—"}</dd>
              <dt className="mt-2 text-muted">Paiement</dt>
              <dd className="mt-2 text-right">
                {credit
                  ? inv.paidAt
                    ? `Utilisé le ${day(inv.paidAt)}`
                    : "À déduire"
                  : inv.paidAt
                    ? `Payée le ${day(inv.paidAt)}`
                    : "À payer"}
              </dd>
            </dl>
            <p className="mt-3 text-xs text-muted">
              HT de ligne = quantité × prix unitaire, arrondi au centime ; TVA calculée par taux sur le total HT du
              taux.
            </p>
            {inv.notes && <p className="mt-3 text-sm">{inv.notes}</p>}
          </Card>
          {!credit && !inv.cancelledAt && (requests.length > 0 || hasPermission(s.ctx, "purchases.manage")) && (
            <Card>
              <CardTitle hint="Produit manquant, abîmé ou mal facturé">Demande d&apos;avoir</CardTitle>
              {requests.map((r) => (
                <p key={r.id} className="mb-1 text-sm">
                  <Link href={`/achats/avoirs/${r.id}`} className="font-medium text-accent hover:underline">
                    {r.number}
                  </Link>{" "}
                  · {formatEUR(Money.of(r.totalHt))} HT · {CREDIT_STATUS_LABELS[r.status as CreditStatus]}
                </p>
              ))}
              {hasPermission(s.ctx, "purchases.manage") && (
                <Link
                  href={`/achats/avoirs/nouvelle?facture=${inv.id}`}
                  className={buttonClass("secondary", "sm") + " mt-2"}
                >
                  Demander un avoir
                </Link>
              )}
            </Card>
          )}
          {inv.creditRequestId && (
            <Card>
              <p className="text-sm">
                Cet avoir est rattaché à la{" "}
                <Link
                  href={`/achats/avoirs/${inv.creditRequestId}`}
                  className="font-medium text-accent hover:underline"
                >
                  demande d&apos;avoir
                </Link>
                .
              </p>
            </Card>
          )}
          {!inv.cancelledAt && hasPermission(s.ctx, "purchases.cancel") && (
            <Card>
              <CardTitle hint="Une pièce n'est jamais modifiée ni effacée : annulez-la puis ressaisissez-la.">
                Annuler la pièce
              </CardTitle>
              <CancelInvoiceForm id={inv.id} />
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
