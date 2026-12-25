import { PHONE_CARDS_TROIS, vide } from "@/components/ui/phone-cards";
import { unitCount } from "@/lib/format/quantite";
import { FormPending } from "@/components/ui/form-pending";
import { isCentralPurchasing } from "@/lib/purchasing/central";
import Link from "next/link";
import { hasPermission } from "@/lib/auth/permissions";
import { CONTROL_ORIGIN_LABEL, fmtThreshold } from "@/lib/finance";
import { Money, formatEUR, formatUnitPrice } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { Badge, Button, Card, CardTitle, buttonClass, tableClass } from "@/components/ui/primitives";
import { CancelOrderForm, ReorderForm } from "../order-forms";
import { confirmOrderAction } from "../actions";
import { CREDIT_STATUS_LABELS, type CreditStatus } from "@/lib/services/finance/credit-requests";
import { day } from "./order-format";
import { proposedDelivery } from "@/lib/purchasing/order-day";
import type { OrderView } from "./view-data";

/** Le reste est arrivé avec le reliquat et la facture tombe juste : plus rien à réclamer sur cette ligne. */
const inTwoParts = (l: NonNullable<OrderView["control"]>["lines"][number]) =>
  l.receivedLater.gt(0) && !l.control.invoicedOutside && l.received.plus(l.receivedLater).gte(l.ordered);

/** Détail d'une commande envoyée ou reçue : lignes, contrôle, avoirs, recommande. */
export function OrderDetails({ v }: { v: OrderView }) {
  const {
    s,
    id,
    vat,
    status,
    canManage,
    boxes,
    mailState,
    requests,
    control,
    gapPct,
    manager,
    receivedRows,
    o,
    lines,
    invoice,
  } = v;
  return (
    <>
      {status !== "draft" && (
        <div className="grid gap-6 xl:grid-cols-[1.6fr_1fr]">
          <Card>
            <CardTitle
              hint={
                status === "received"
                  ? `Reçue le ${day(o.receivedDate)}${o.receivedTime ? ` à ${o.receivedTime}` : ""}${o.deliveryNoteNumber ? ` · BL ${o.deliveryNoteNumber}` : ""}`
                  : undefined
              }
            >
              Produits
            </CardTitle>
            <div className="overflow-x-auto">
              <table className={`${tableClass} ${PHONE_CARDS_TROIS}`}>
                <thead>
                  <tr>
                    <th>Produit</th>
                    <th className="text-right">Commandé</th>
                    <th className="text-right">Prix HT</th>
                    <th className="text-right whitespace-nowrap">Montant HT</th>
                    {status === "received" && (
                      <>
                        <th className="text-right">Reçu</th>
                        <th className="text-right">Livré HT</th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {receivedRows.map((l) => (
                    <tr key={l.line.id}>
                      <td className="min-w-40 break-words">
                        {l.name}
                        {l.line.receptionNote && <p className="text-xs text-warning">{l.line.receptionNote}</p>}
                      </td>
                      <td data-label="Commandé" className="num text-right">
                        <div className="min-w-0">
                          {unitCount(l.line.quantity, l.unit)}
                          {l.line.packs && (
                            <p className="text-xs text-muted">{unitCount(l.line.packs, l.line.packLabel)}</p>
                          )}
                        </div>
                      </td>
                      {/* Tour 18 (v0.887) : « 4,20 € / kg » sur une ligne (coupé en 3 sur iPad à côté d'un nom long). */}
                      <td data-label="Prix HT" className="num text-right whitespace-nowrap">
                        <div className="min-w-0">
                          {formatUnitPrice(l.line.unitPriceHt)}
                          {/* Audit Achats 21/12 (4 tours) : unité du prix, sinon « 4,14 € » se lit comme le prix du colis commandé. */}
                          {l.unit && <span className="text-xs text-muted"> / {l.unit}</span>}
                        </div>
                      </td>
                      <td data-label="Montant HT" className="num text-right whitespace-nowrap">
                        {formatEUR(Money.of(l.line.lineHt))}
                      </td>
                      {status === "received" && (
                        <>
                          <td
                            data-label="Reçu"
                            className={`num text-right whitespace-nowrap ${l.gap ? "text-warning" : ""}`}
                          >
                            {unitCount(l.line.receivedQuantity ?? "0", l.unit)}
                          </td>
                          <td data-label="Livré HT" className="num text-right">
                            {formatEUR(Money.of(l.line.receivedLineHt ?? "0"))}
                          </td>
                        </>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
              <dt className="text-muted">Produits</dt>
              <dd className="num text-right">{formatEUR(Money.of(o.linesHt))}</dd>
              <dt className="text-muted">Frais de livraison</dt>
              <dd className="num text-right">{formatEUR(Money.of(o.deliveryFeeHt))}</dd>
              <dt className="font-semibold">Total commandé HT</dt>
              <dd className="num text-right font-semibold">{formatEUR(Money.of(o.totalHt))}</dd>
              {vat.rates.map((r) => (
                <span key={r.rate} className="contents" data-order-vat={r.label}>
                  <dt className="text-muted">
                    TVA {r.label} sur {formatEUR(r.ht)}
                  </dt>
                  <dd className="num text-right">{formatEUR(r.vat)}</dd>
                </span>
              ))}
              {vat.missing > 0
                ? manager && (
                    <>
                      <dt className="text-warning" data-order-vat-missing>
                        TVA et total TTC
                      </dt>
                      <dd className="text-right text-warning">
                        Donnée manquante : {vat.missing} produit{vat.missing > 1 ? "s" : ""} sans taux de TVA
                      </dd>
                    </>
                  )
                : lines.length > 0 && (
                    <>
                      <dt className="font-semibold">Total commandé TTC</dt>
                      <dd className="num text-right font-semibold" data-order-ttc>
                        {formatEUR(Money.of(o.totalHt).add(vat.vat))}
                      </dd>
                    </>
                  )}
              {o.receivedHt && (
                <>
                  <dt className="font-semibold">Livré HT (hors frais)</dt>
                  <dd className="num text-right font-semibold">{formatEUR(Money.of(o.receivedHt))}</dd>
                </>
              )}
            </dl>
            {o.comment && <p className="mt-3 text-sm text-muted">Commentaire : {o.comment}</p>}
            {o.receptionComment && <p className="mt-1 text-sm text-muted">Réception : {o.receptionComment}</p>}
            {o.cancelReason && <p className="mt-3 text-sm text-danger">Annulée : {o.cancelReason}</p>}
            {control && (
              <section className="mt-6 border-t border-border pt-4" data-reception-control>
                <CardTitle
                  hint={`Tolérance ${control.tolerancePct === null ? "0" : fmtThreshold(control.tolerancePct)} % (${CONTROL_ORIGIN_LABEL[control.toleranceOrigin]}) · quantités en unité de stock (poids pour un produit au kg)`}
                  action={
                    <Badge
                      tone={control.status === "ok" ? "success" : control.status === "ecart" ? "warning" : "neutral"}
                    >
                      {control.status === "ok" ? "Conforme" : control.status === "ecart" ? "Écart" : "Facture attendue"}
                    </Badge>
                  }
                >
                  Contrôle de réception
                </CardTitle>
                <div className="overflow-x-auto">
                  <table className={`${tableClass} ${PHONE_CARDS_TROIS}`}>
                    <thead>
                      <tr>
                        <th>Produit</th>
                        <th className="text-right">Commandé</th>
                        <th className="text-right">Reçu</th>
                        <th className="text-right">Écart reçu</th>
                        <th className="text-right">Facturé</th>
                        <th className="text-right">Écart facturé</th>
                        <th>État</th>
                      </tr>
                    </thead>
                    <tbody>
                      {control.lines.map((l) => (
                        <tr key={l.lineId}>
                          <td>{l.label}</td>
                          <td data-label="Commandé" className="num text-right md:whitespace-nowrap">
                            {unitCount(l.ordered, l.unit)}
                          </td>
                          <td data-label="Reçu" className="num text-right md:whitespace-nowrap">
                            <div className="min-w-0">
                              {unitCount(l.received, l.unit)}
                              {l.receivedLater.gt(0) && (
                                <span className="block text-xs text-muted">
                                  puis {unitCount(l.receivedLater, l.unit)} en reliquat
                                </span>
                              )}
                            </div>
                          </td>
                          <td
                            data-label="Écart reçu"
                            className={`num text-right ${l.control.receivedOutside ? "text-warning" : ""}`}
                          >
                            {gapPct(l.control.receivedGapPct)}
                          </td>
                          <td
                            data-label="Facturé"
                            className={`num text-right ${l.invoiced === null ? "case-large" : ""}`}
                          >
                            <div className="min-w-0">
                              {l.invoiced === null ? (
                                <span className="text-xs text-muted" title={l.invoicedReason ?? undefined}>
                                  Donnée manquante
                                </span>
                              ) : (
                                unitCount(l.invoiced, l.unit)
                              )}
                            </div>
                          </td>
                          <td
                            data-label="Écart facturé"
                            className={`num text-right ${l.control.invoicedOutside ? "text-warning" : ""} ${vide(l.invoiced === null)}`}
                          >
                            {l.invoiced === null
                              ? "—"
                              : l.control.invoicedNotDelivered
                                ? "facturé non livré"
                                : gapPct(l.control.invoicedGapPct)}
                          </td>
                          <td
                            data-label="État"
                            className={vide(
                              l.invoiced === null && !["ok", "ecart"].includes(l.control.status) && !inTwoParts(l),
                            )}
                          >
                            <Badge
                              tone={
                                l.control.status === "ok" || inTwoParts(l)
                                  ? "success"
                                  : l.control.status === "ecart"
                                    ? "warning"
                                    : "neutral"
                              }
                            >
                              {l.control.status === "ok"
                                ? "OK"
                                : l.control.status === "ecart"
                                  ? inTwoParts(l)
                                    ? "Livré en deux fois"
                                    : "Hors tolérance"
                                  : "Donnée manquante"}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {control.status === "ecart" && (
                  <p className="mt-3 text-xs text-muted">
                    {control.hasBackorder
                      ? "Écart hors tolérance : le manquant est suivi par le reliquat, seule une quantité facturée en trop se réclame."
                      : "Écart hors tolérance : une demande d'avoir propose les quantités manquantes et la quantité facturée en trop."}
                  </p>
                )}
              </section>
            )}
          </Card>
          <Card>
            {(status === "sent" || status === "confirmed") && canManage && (
              <div className="space-y-3">
                <CardTitle>Suivi</CardTitle>
                <p className="text-sm text-muted">
                  Commande validée le {o.orderedAt ? day(todayParis(o.orderedAt)) : "—"}
                  {mailState?.kind === "parti"
                    ? ` · bon PDF parti chez ${mailState.to}`
                    : mailState?.kind === "en_cours"
                      ? ` · e-mail en cours d'envoi à ${mailState.to}`
                      : boxes.length
                        ? ""
                        : " · aucun e-mail de commande sur la fiche fournisseur"}
                  .
                </p>
                {status === "sent" && (
                  <form action={confirmOrderAction}>
                    <FormPending />
                    <input type="hidden" name="id" value={id} />
                    <Button type="submit" variant="secondary" size="sm">
                      Le fournisseur a confirmé
                    </Button>
                  </form>
                )}
                <CancelOrderForm id={id} />
              </div>
            )}
            {status === "received" && isCentralPurchasing(s.user) && (
              <div className="space-y-3">
                <CardTitle>Facture</CardTitle>
                {invoice ? (
                  <p className="text-sm">
                    Facture{" "}
                    <Link href={`/achats/factures/${invoice.id}`} className="font-medium text-accent hover:underline">
                      {invoice.number}
                    </Link>{" "}
                    enregistrée.
                  </p>
                ) : (
                  <>
                    <p className="text-sm text-muted">
                      Saisissez la facture du fournisseur : les lignes reçues sont préremplies et le stock n&apos;est
                      pas compté deux fois.
                    </p>
                    {hasPermission(s.ctx, "purchases.manage") && (
                      <Link href={`/achats/factures/nouvelle?commande=${id}`} className={buttonClass("primary", "sm")}>
                        Saisir la facture
                      </Link>
                    )}
                  </>
                )}
              </div>
            )}
            {status === "received" && (
              <div className="mt-6 space-y-2 border-t border-border pt-4">
                <CardTitle hint="Manquant, abîmé, erreur de prix">Demande d&apos;avoir</CardTitle>
                {requests.map((r) => (
                  <p key={r.id} className="text-sm">
                    <Link href={`/achats/avoirs/${r.id}`} className="font-medium text-accent hover:underline">
                      {r.number}
                    </Link>{" "}
                    · {formatEUR(Money.of(r.totalHt))} HT · {CREDIT_STATUS_LABELS[r.status as CreditStatus]}
                  </p>
                ))}
                {canManage && (
                  <Link href={`/achats/avoirs/nouvelle?commande=${id}`} className={buttonClass("secondary", "sm")}>
                    Demander un avoir
                  </Link>
                )}
              </div>
            )}
            {status === "cancelled" && (
              <p className="text-sm text-muted">
                Commande annulée : elle reste consultable mais n&apos;entre pas dans le stock.
              </p>
            )}
            {!canManage && status !== "received" && status !== "cancelled" && (
              <p className="text-sm text-muted">Lecture seule.</p>
            )}
            {canManage && (
              <div className="mt-6 space-y-2 border-t border-border pt-4">
                <CardTitle hint="Mêmes produits, derniers prix connus">Commander à nouveau</CardTitle>
                <ReorderForm id={id} today={todayParis()} defaultDate={proposedDelivery(v.supplier, new Date())} />
              </div>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
