import { ClosedDays } from "@/components/purchasing/closed-days";
import { RestaurantFiche } from "@/components/ui/lien-ici";
import { MailLink } from "@/components/purchasing/mail-link";
import { todayParis } from "@/lib/web/scope";
import { HolidayDelivery } from "../holiday-delivery";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { OTHER, OtherEstablishment, unlessOtherEstablishment } from "@/components/purchasing/other-establishment";
import { Camera, FileImage } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { ORDER_STATUS_LABELS } from "@/lib/services/purchasing/orders-commun";
import { closedDeliveryDays, getOrder } from "@/lib/services/purchasing/orders-lecture";
import { Badge, Card, PageHeader, buttonClass } from "@/components/ui/primitives";
import { SupplierControlCard } from "./supplier-control-card";
import { OrderPdfButton } from "./pdf-button";
import { orderPdfFileName } from "@/lib/purchasing/order-pdf-link";
import { parisDate } from "@/lib/team/clock";
import { COST_CENTER_LABELS, isCostCenter } from "@/lib/purchasing/cost-centers";
import { ORDER_MAIL_LABELS, ORDER_MAIL_TONES } from "@/lib/purchasing/order-mail-state";
import { loadOrderView } from "./view-data";
import { OrderNotices } from "./order-notices";
import { OrderDraftActions } from "./order-draft-actions";
import { OrderDetails } from "./order-details";
import { day } from "./order-format";

export const metadata: Metadata = { title: "Bon de commande" };

export default async function OrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string; mail?: string; haccp?: string; compte?: string; retires?: string }>;
}) {
  const s = await requirePage("purchases.view");
  const { id } = await params;
  const { ok, mail: mailResult, haccp: haccpResult, compte, retires } = await searchParams;
  const data = await unlessOtherEstablishment(getOrder(s.ctx, id));
  if (data === OTHER)
    return <OtherEstablishment what="bon de commande" back="/achats/commandes" backLabel="Mes commandes" />;
  if (!data) notFound();
  const v = await loadOrderView(s, id, ok, mailResult, haccpResult, data);
  const { status, canManage, mailto, mailState, toTransmit, bl, notePages, pl, receiving, o, supplier } = v;
  // Commande reçue ou annulée : plus de date à choisir, sauf « Commander à nouveau » (même restaurant).
  const closed = await closedDeliveryDays(s.ctx, o.establishmentId, todayParis());
  return (
    <ClosedDays days={closed}>
      <RestaurantFiche id={v.o.establishmentId} />
      <PageHeader
        eyebrow="ALTAIR Achats"
        // Tour 11 (v0.846) : le numéro « BC-2026-0094 » se coupait au trait d'union sur iPad ; il reste sur une ligne.
        title={
          o.number ? (
            <>
              Commande <span className="whitespace-nowrap">{o.number}</span>
            </>
          ) : (
            "Bon de commande (brouillon)"
          )
        }
        meta={`${supplier.name} · ${data.establishmentName}${isCostCenter(o.costCenter) ? ` · ${COST_CENTER_LABELS[o.costCenter]}` : ""} · livraison souhaitée le ${day(o.expectedDate)}`}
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
            {/* Le bon est sous la réception, tout en bas d'une commande reçue : un geste depuis le haut (demande de Jonas, 25/12). */}
            {(notePages.length > 0 || (receiving && bl)) && (
              <a href="#bon-de-livraison" className={buttonClass("secondary", "sm")} data-note-shortcut>
                {notePages.length > 0 ? (
                  <>
                    <FileImage className="h-4 w-4" aria-hidden /> Bon de livraison
                  </>
                ) : (
                  <>
                    <Camera className="h-4 w-4" aria-hidden /> Photographier le bon
                  </>
                )}
              </a>
            )}
            {mailto && (status === "sent" || status === "confirmed") && (
              <MailLink mail={mailto} label="E-mail au fournisseur" />
            )}
          </div>
        }
      />
      <OrderNotices v={v} countedOn={compte} skipped={retires} />
      {(status === "sent" || status === "confirmed") && o.expectedDate >= todayParis() && (
        <div className="mb-4">
          <HolidayDelivery date={o.expectedDate} />
        </div>
      )}
      <OrderDraftActions v={v} />
      <OrderDetails v={v} />
      {bl && !receiving && (
        <Card className="mt-6">
          <SupplierControlCard
            orderId={id}
            canManage={canManage}
            canScan={canManage}
            bl={bl}
            notePages={notePages}
            pl={pl}
            order={o}
            connectLink={!s.tablet}
          />
        </Card>
      )}
    </ClosedDays>
  );
}
