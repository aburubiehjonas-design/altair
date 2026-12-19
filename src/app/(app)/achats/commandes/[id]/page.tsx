import { francoAmount } from "@/lib/purchasing/franco";
import { isCentralPurchasing } from "@/lib/purchasing/central";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { OTHER, OtherEstablishment, unlessOtherEstablishment } from "@/components/purchasing/other-establishment";
import { Mail } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { orderMailboxes } from "@/lib/services/purchasing/purchases";
import { hasPermission } from "@/lib/auth/permissions";
import {
  ORDER_STATUS_LABELS,
  backorderLinks,
  feeRule,
  getOrder,
  orderCatalog,
  orderEmailText,
  otherOrderableItems,
  receptionControl,
  type OrderLinePrice,
  type OrderStatus,
} from "@/lib/services/purchasing/orders";
import { CONTROL_ORIGIN_LABEL, fmtThreshold, type D as Dec } from "@/lib/finance";
import { D, Money, formatEUR, formatQuantity, formatUnitPrice } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { orderVat } from "@/lib/purchasing/product-vat";
import { Alert, Badge, Button, Card, CardTitle, PageHeader, buttonClass, tableClass } from "@/components/ui/primitives";
import { RECEPTION_CATEGORIES } from "@/lib/haccp/rules";
import { guessReceptionCategory } from "@/lib/haccp/reception-category";
import { CancelOrderForm, OrderEditor, ReceptionForm, ReorderForm, type CatalogRow } from "../order-forms";
import { confirmOrderAction, deleteDraftOrderAction } from "../actions";
import { deliveryNoteControl, pennylaneInvoiceControl } from "@/lib/services/purchasing/supplier-control";
import { SupplierControlCard } from "./supplier-control-card";
import { OrderPdfButton } from "./pdf-button";
import { orderPdfFileName } from "@/lib/purchasing/order-pdf-link";
import { parisDate } from "@/lib/team/clock";
import { ApprovalActions } from "@/components/purchasing/approval-actions";
import { COST_CENTER_LABELS, isCostCenter } from "@/lib/purchasing/cost-centers";
import { CREDIT_STATUS_LABELS, creditRequestsFor, type CreditStatus } from "@/lib/services/finance/credit-requests";
import { RowHistory } from "@/components/ui/row-history";
import { orderMailStates } from "@/lib/services/purchasing/order-mail";
import { ORDER_MAIL_LABELS, ORDER_MAIL_TONES, needsTransmission } from "@/lib/purchasing/order-mail-state";
import { OrderMailNotice } from "@/components/purchasing/order-mail-notice";

export const metadata: Metadata = { title: "Bon de commande" };
const tomorrow = (iso: string) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};
const day = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");

export default async function OrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string; mail?: string; haccp?: string }>;
}) {
  const s = await requirePage("purchases.view");
  const { id } = await params;
  const { ok, mail: mailResult, haccp: haccpResult } = await searchParams;
  const data = await unlessOtherEstablishment(getOrder(s.ctx, id));
  if (data === OTHER)
    return <OtherEstablishment what="bon de commande" back="/achats/commandes" backLabel="Mes commandes" />;
  if (!data) notFound();
  const { order: o, supplier, lines, invoice } = data;
  // TVA par taux d'après le taux de chaque produit (v0.290) ; un produit sans taux rend la TVA incomplète.
  const vat = orderVat(
    lines.map((l) => ({ lineHt: l.line.lineHt, vatRate: l.vatRate })),
    o.deliveryFeeHt,
  );
  const status = o.status as OrderStatus;
  const canManage = hasPermission(s.ctx, "purchases.manage");
  let catalog: CatalogRow[] = [],
    others: CatalogRow[] = [];
  if (status === "draft" && canManage) {
    const cat = await orderCatalog(s.ctx, id);
    catalog = cat.map((c) => ({
      itemId: c.itemId,
      name: c.name,
      unit: c.unit,
      netQuantity: c.netQuantity,
      netUnit: c.netUnit,
      family: c.family,
      supplierRef: c.supplierRef,
      packLabel: c.packLabel,
      packSize: c.packSize?.toString() ?? null,
      stock: c.stock?.toString() ?? null,
      incoming: c.incoming.toString(),
      status: c.status,
      price: c.price?.price ?? null,
      priceSource: c.price?.source ?? null,
      priceHint: priceHint(c.price, c.unit),
      suggested: c.suggested?.toString() ?? null,
    }));
    others = (
      await otherOrderableItems(
        s.ctx,
        catalog.map((c) => c.itemId),
        undefined,
        o.supplierId,
      )
    ).map((i) => ({
      itemId: i.id,
      name: i.name,
      unit: i.unit,
      netQuantity: i.netQuantity,
      netUnit: i.netUnit,
      family: null,
      supplierRef: null,
      packLabel: i.packLabel,
      packSize: i.packSize,
      stock: null,
      incoming: "0",
      status: "inconnu",
      price: i.price,
      priceSource: i.priceSource,
      priceHint:
        i.priceSource === "offre"
          ? `Prix de l'offre ${supplier.name}${i.priceDate ? ` du ${frDate(i.priceDate)}` : ""}, par ${i.unit}`
          : i.priceSource
            ? "Prix catalogue de la fiche produit"
            : null,
      suggested: null,
    }));
  }
  const boxes = orderMailboxes(supplier);
  const mail = boxes.length && o.number ? orderEmailText(data, s.org.name) : null;
  const mailto = mail
    ? `mailto:${boxes.join(",")}?subject=${encodeURIComponent(mail.subject)}&body=${encodeURIComponent(mail.body)}`
    : null;
  // Ce que le fournisseur a vraiment reçu (AC-01, AC-02) : « À transmettre » tant qu'aucun e-mail n'est parti.
  const mailState = (await orderMailStates(s.ctx, [o])).get(id) ?? null;
  const toTransmit = status === "sent" && needsTransmission(mailState);
  const requests = status === "received" ? await creditRequestsFor(s.ctx, { orderId: id }) : [];
  // Contrôle des quantités et des poids (FIN-PURCH-007) : commandé, reçu, facturé, écarts et tolérance.
  const control = status === "received" ? await receptionControl(s.ctx, id) : null;
  // Contrôle fournisseur au détail près : bon de livraison lu sur photo, facture Pennylane rapprochée.
  const supplierCheck = status === "sent" || status === "confirmed" || status === "received";
  const bl = supplierCheck ? await deliveryNoteControl(s.ctx, id) : null;
  const pl = status === "received" ? await pennylaneInvoiceControl(s.ctx, id) : null;
  const gapPct = (d: Dec | null) =>
    d === null ? "Donnée manquante" : `${d.gt(0) ? "+" : d.lt(0) ? "−" : ""}${d.abs().toString().replace(".", ",")} %`;
  const links = await backorderLinks(s.ctx, id);
  const receiving = (status === "sent" || status === "confirmed") && canManage;
  /** Alertes de gestion (TVA manquante…) : responsables seulement, pas le personnel ni les tablettes (A-09). */
  const manager = !s.tablet && hasPermission(s.ctx, "purchases.approve");
  const receivedRows = lines.map((l) => ({
    ...l,
    gap: l.line.receivedQuantity !== null && !new D(l.line.receivedQuantity).eq(l.line.quantity),
  }));
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Achats"
        title={o.number ? `Commande ${o.number}` : "Bon de commande (brouillon)"}
        description={`${supplier.name} · ${data.establishmentName}${isCostCenter(o.costCenter) ? ` · ${COST_CENTER_LABELS[o.costCenter]}` : ""} · livraison souhaitée le ${day(o.expectedDate)}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              tone={
                toTransmit && mailState
                  ? ORDER_MAIL_TONES[mailState.kind]
                  : status === "received"
                    ? "success"
                    : status === "cancelled"
                      ? "danger"
                      : status === "draft" && o.approvalRequestedAt
                        ? "warning"
                        : status === "confirmed"
                          ? "info"
                          : "neutral"
              }
            >
              {status === "draft" && o.approvalRequestedAt
                ? "À valider"
                : toTransmit && mailState
                  ? ORDER_MAIL_LABELS[mailState.kind]
                  : ORDER_STATUS_LABELS[status]}
            </Badge>
            {status !== "draft" && o.number && (
              <OrderPdfButton
                orderId={id}
                fileName={orderPdfFileName({
                  number: o.number,
                  supplier: supplier.name,
                  orderedOn: parisDate(o.orderedAt ?? o.createdAt),
                })}
              />
            )}
            {mailto && (status === "sent" || status === "confirmed") && (
              <a href={mailto} className={buttonClass("secondary", "sm")}>
                <Mail className="h-4 w-4" /> E-mail au fournisseur
              </a>
            )}
            {/* Téléphone : le fil d'Ariane fait déjà le retour (AC-15), un seul « ‹ Commandes ». */}
            <Link href="/achats/commandes" className="text-sm text-muted hover:text-fg max-sm:hidden">
              ← Commandes
            </Link>
          </div>
        }
      />
      <RowHistory ctx={s.ctx} entityType="purchase_order" entityId={id} className="-mt-3 mb-4" />
      {status === "draft" && o.approvalRequestedAt && (
        <div className="mb-4 rounded-2xl border border-warning/40 bg-warning/10 p-4" data-order-approval>
          <p className="font-semibold">
            {ok === "a_valider"
              ? "Budget dépassé : envoyée pour validation."
              : "À valider : budget de la semaine dépassé."}
          </p>
          {hasPermission(s.ctx, "purchases.approve") ? (
            <div className="mt-3 max-w-md">
              <ApprovalActions orderId={id} />
            </div>
          ) : (
            <p className="text-meta text-muted">
              Elle partira chez le fournisseur dès qu&apos;un responsable la valide.
            </p>
          )}
        </div>
      )}
      {status === "draft" && !o.approvalRequestedAt && o.rejectedAt && (
        <div className="mb-4" data-order-rejected>
          <Alert tone="danger" title={`Refusée${o.rejectReason ? ` : ${o.rejectReason}` : ""}`}>
            Modifiez-la puis renvoyez-la.
          </Alert>
        </div>
      )}
      {ok === "recommande" && status === "draft" && (
        <div className="mb-4">
          <Alert tone="success" title="Nouveau brouillon prérempli depuis la commande précédente.">
            Vérifiez les quantités et les prix (derniers prix connus), puis validez la commande.
          </Alert>
        </div>
      )}
      {ok === "envoyee" &&
        o.number &&
        status !== "draft" &&
        (mailResult === "ok" && o.emailedTo ? (
          <div className="mb-4" data-order-emailed>
            <Alert tone="success" title={`Commande ${o.number} validée, e-mail en route vers ${o.emailedTo}.`}>
              Elle attend maintenant sa livraison dans Réceptions, le {day(o.expectedDate)}.
            </Alert>
          </div>
        ) : mailResult ? (
          <div className="mb-4">
            <Alert tone="warning" title={`Commande ${o.number} validée, mais pas envoyée.`}>
              {mailResult === "sans_boite"
                ? "Aucune boîte d'envoi n'est reliée (Réglages › E-mails)."
                : mailResult === "limite_envoi"
                  ? "Limite d'envoi d'e-mails du jour atteinte."
                  : mailResult === "sans_adresse" || mailResult === "adresse_invalide"
                    ? "L'adresse du fournisseur manque ou est invalide sur sa fiche."
                    : "L'e-mail n'a pas pu être préparé."}
            </Alert>
          </div>
        ) : (
          // Envoi sans e-mail demandé : validée ; l'encadré « À transmettre » dessous dit quoi faire.
          <div className="mb-4">
            <Alert tone="success" title={`Commande ${o.number} validée.`} />
          </div>
        ))}
      {mailState &&
        (status === "sent" || status === "confirmed") &&
        !(ok === "envoyee" && mailState.kind === "parti") && (
          <OrderMailNotice
            state={mailState}
            phone={supplier.phone?.trim() || null}
            mailto={mailto}
            canManage={canManage}
          />
        )}
      {haccpResult === "erreur" && (
        <div className="mb-4">
          <Alert tone="warning" title="Températures non versées au registre HACCP">
            La réception est enregistrée, mais le contrôle HACCP n&apos;a pas pu l&apos;être. Saisissez-le dans HACCP ›
            Réceptions pour garder la traçabilité.
          </Alert>
        </div>
      )}
      {ok === "recue" && status === "received" && o.receivedHt && (
        <div className="mb-4">
          <Alert
            tone="success"
            title={`Réception enregistrée : ${new D(o.receivedHt).toFixed(2).replace(".", ",")} € HT livrés. Le stock est à jour.`}
          />
        </div>
      )}
      {o.groupId && (
        <div className="mb-4">
          <Alert tone="info" title="Ce bon fait partie d'une commande groupée.">
            Il garde ses propres lignes, sa réception et sa facture ; les frais de livraison sont répartis entre les
            établissements et l&apos;envoi se fait en une fois.{" "}
            <Link href={`/achats/commandes-groupees/${o.groupId}`} className="underline">
              Voir la commande groupée
            </Link>
          </Alert>
        </div>
      )}
      {links.parent && (
        <div className="mb-4">
          <Alert tone="info" title={`Reliquat de la commande ${links.parent.number ?? ""}`}>
            Reste non livré à la première réception, déjà commandé chez le fournisseur : il se réceptionne ici.{" "}
            <Link href={`/achats/commandes/${links.parent.id}`} className="underline">
              Voir la commande d&apos;origine
            </Link>
          </Alert>
        </div>
      )}
      {links.children.length > 0 && (
        <div className="mb-4">
          <Alert tone="info" title="Livraison partielle : le reste suit dans un reliquat.">
            {links.children.map((c, i) => (
              <span key={c.id}>
                {i ? " · " : ""}
                <Link href={`/achats/commandes/${c.id}`} className="underline">
                  {c.number}
                </Link>{" "}
                ({ORDER_STATUS_LABELS[c.status as OrderStatus].toLowerCase()}, prévu le {day(c.expectedDate)})
              </span>
            ))}
          </Alert>
        </div>
      )}
      {data.late && (
        <div className="mb-4">
          <Alert tone="danger" title="Livraison en retard">
            La date souhaitée ({day(o.expectedDate)}) est dépassée et la commande n&apos;est pas réceptionnée.
          </Alert>
        </div>
      )}
      {status === "draft" && canManage && manager && !data.customerRef && (
        <div className="mb-4" data-order-no-customer-ref>
          <Alert tone="info" title={`Numéro client manquant chez ${supplier.name} pour ${data.establishmentName}.`}>
            Vous pouvez envoyer quand même : le bon indiquera « Code client : À communiquer ». Le numéro se saisit dans
            Admin ALTAIR, sur la fiche du client.
          </Alert>
        </div>
      )}
      {status === "draft" && canManage && (
        <Card>
          <CardTitle
            hint={
              [
                data.franco ? `Minimum ${francoAmount(data.franco.unit, data.franco.min)}` : null,
                supplier.orderCutoff ? `heure limite ${supplier.orderCutoff}` : null,
              ]
                .filter(Boolean)
                .join(" · ") || undefined
            }
            action={
              <form action={deleteDraftOrderAction}>
                <input type="hidden" name="id" value={id} />
                <Button type="submit" variant="ghost" size="sm">
                  Supprimer le brouillon
                </Button>
              </form>
            }
          >
            Produits à commander
          </CardTitle>
          <OrderEditor
            orderId={id}
            today={todayParis()}
            catalog={catalog}
            others={others}
            supplier={{
              franco: o.groupId ? null : data.franco,
              cutoff: supplier.orderCutoff,
              fee: feeRule(supplier),
              email: orderMailboxes(supplier).join(", ") || null,
            }}
            group={o.groupId ? { href: `/achats/commandes-groupees/${o.groupId}`, number: null } : null}
            initial={{
              expectedDate: o.expectedDate,
              comment: o.comment ?? "",
              lines: lines.map((l) => ({
                itemId: l.line.itemId,
                amount: l.line.packs ?? l.line.quantity,
                unitPriceHt: l.line.unitPriceHt,
              })),
            }}
          />
          <p className="mt-4 text-xs text-muted">
            « Valider la commande » lui attribue un numéro et, si la case est cochée, l&apos;envoie par e-mail au
            fournisseur depuis votre boîte d&apos;envoi. Elle apparaît ensuite dans Réceptions.
          </p>
        </Card>
      )}
      {(status === "sent" || status === "confirmed") && canManage && (
        <Card className="mb-6 scroll-mt-20" id="reception" data-reception-first>
          <CardTitle hint="Touchez un produit seulement s'il y a un écart">Réceptionner la livraison</CardTitle>
          <ReceptionForm
            key={bl?.scan?.id ?? "commande"}
            orderId={id}
            today={todayParis()}
            prefill={bl?.prefill ?? null}
            deliveryNoteNumber={bl?.number ?? null}
            haccp={hasPermission(s.ctx, "haccp.record")}
            lines={lines.map((l) => {
              const cat = RECEPTION_CATEGORIES.find(
                (c) => c.code === guessReceptionCategory(l.name, l.family, l.category),
              );
              return {
                id: l.line.id,
                name: l.name,
                unit: l.unit,
                quantity: l.line.quantity,
                unitPriceHt: l.line.unitPriceHt,
                packs: l.line.packs,
                packLabel: l.line.packLabel,
                temp: cat?.max != null ? { category: cat.code, label: cat.label, max: cat.max } : null,
              };
            })}
          />
        </Card>
      )}
      {bl && receiving && (
        <Card className="mb-6">
          <SupplierControlCard
            orderId={id}
            canManage={canManage}
            canScan={canManage}
            bl={bl}
            pl={pl}
            ackAt={o.supplierGapsAckAt}
            connectLink={!s.tablet}
          />
        </Card>
      )}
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
              <table className={tableClass}>
                <thead>
                  <tr>
                    <th>Produit</th>
                    <th className="text-right">Commandé</th>
                    <th className="text-right">Prix HT</th>
                    <th className="text-right">Montant HT</th>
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
                      <td>
                        {l.name}
                        {l.line.receptionNote && <p className="text-xs text-warning">{l.line.receptionNote}</p>}
                      </td>
                      <td className="num text-right">
                        {formatQuantity(l.line.quantity)} {l.unit}
                        {l.line.packs && (
                          <p className="text-xs text-muted">
                            {formatQuantity(l.line.packs)} {l.line.packLabel}
                          </p>
                        )}
                      </td>
                      <td className="num text-right">{formatUnitPrice(l.line.unitPriceHt)}</td>
                      <td className="num text-right">{formatEUR(Money.of(l.line.lineHt))}</td>
                      {status === "received" && (
                        <>
                          <td className={`num text-right ${l.gap ? "text-warning" : ""}`}>
                            {formatQuantity(l.line.receivedQuantity ?? "0")} {l.unit}
                          </td>
                          <td className="num text-right">{formatEUR(Money.of(l.line.receivedLineHt ?? "0"))}</td>
                        </>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <dl className="mt-4 grid grid-cols-[1fr_auto] gap-y-1 text-sm">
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
                  <table className={tableClass}>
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
                          <td className="num text-right">
                            {formatQuantity(l.ordered)} {l.unit}
                          </td>
                          <td className="num text-right">
                            {formatQuantity(l.received)} {l.unit}
                          </td>
                          <td className={`num text-right ${l.control.receivedOutside ? "text-warning" : ""}`}>
                            {gapPct(l.control.receivedGapPct)}
                          </td>
                          <td className="num text-right">
                            {l.invoiced === null ? (
                              <span className="text-xs text-muted" title={l.invoicedReason ?? undefined}>
                                Donnée manquante
                              </span>
                            ) : (
                              `${formatQuantity(l.invoiced)} ${l.unit}`
                            )}
                          </td>
                          <td className={`num text-right ${l.control.invoicedOutside ? "text-warning" : ""}`}>
                            {l.invoiced === null
                              ? "—"
                              : l.control.invoicedNotDelivered
                                ? "facturé non livré"
                                : gapPct(l.control.invoicedGapPct)}
                          </td>
                          <td>
                            <Badge
                              tone={
                                l.control.status === "ok"
                                  ? "success"
                                  : l.control.status === "ecart"
                                    ? "warning"
                                    : "neutral"
                              }
                            >
                              {l.control.status === "ok"
                                ? "OK"
                                : l.control.status === "ecart"
                                  ? "Hors tolérance"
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
                    Écart hors tolérance : une demande d&apos;avoir propose les quantités manquantes et la quantité
                    facturée en trop.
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
                  Commande validée le {o.orderedAt ? day(o.orderedAt.toISOString().slice(0, 10)) : "—"}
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
                <ReorderForm id={id} today={todayParis()} defaultDate={tomorrow(todayParis())} />
              </div>
            )}
          </Card>
        </div>
      )}
      {bl && !receiving && (
        <Card className="mt-6">
          <SupplierControlCard
            orderId={id}
            canManage={canManage}
            canScan={canManage}
            bl={bl}
            pl={pl}
            ackAt={o.supplierGapsAckAt}
            connectLink={!s.tablet}
          />
        </Card>
      )}
    </>
  );
}

const frDate = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");
/** Infobulle de la source du prix prérempli (K-122). */
function priceHint(p: OrderLinePrice | null, unit: string): string | null {
  if (!p) return null;
  if (p.source === "offre") {
    const o = p.offer;
    return `Prix de l'offre ${p.supplier}${p.date ? ` du ${frDate(p.date)}` : ""}${o?.supplierRef ? ` (réf. ${o.supplierRef})` : ""}${o?.label ? ` — ${o.label}` : ""}, par ${unit}${o && o.count > 1 ? ` ; ${o.count} offres actives, retenue : référence de la fiche produit, sinon la plus récente` : ""}`;
  }
  if (p.source === "catalogue") return `Prix catalogue de la fiche produit${p.date ? ` (${frDate(p.date)})` : ""}`;
  if (p.source === "transfert")
    return `Dernier prix connu : transfert entre établissements${p.date ? ` du ${frDate(p.date)}` : ""}`;
  return `Dernier prix payé${p.date ? ` le ${frDate(p.date)}` : ""}${p.supplier ? `, fournisseur ${p.supplier}` : ""} (${p.source === "reception" ? "réception" : p.source === "pennylane" ? "facture Pennylane" : "facture"})`;
}
