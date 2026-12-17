import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { platformAccess } from "@/lib/services/platform/platform";
import { getPlatformOrder } from "@/lib/services/platform/platform-supervision";
import { ORDER_STATUS_LABELS } from "@/lib/services/purchasing/orders";
import { Money, formatEUR } from "@/lib/finance";
import { Badge, Card, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { PlatformTabs, dateFr } from "../../tabs";

export const metadata: Metadata = { title: "Commande · Administration ALTAIR" };
export const dynamic = "force-dynamic";

const qty = (v: string) => Number(v).toLocaleString("fr-FR", { maximumFractionDigits: 3 });
const TONE = { draft: "neutral", sent: "info", confirmed: "info", received: "success", cancelled: "neutral" } as const;

/** Une commande d'un établissement client, en lecture seule (v0.242). */
export default async function PlatformOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage();
  const access = await platformAccess(s.user.id);
  if (!access || !(access.admin || access.poles.includes("achats"))) notFound();
  const { id } = await params;
  const o = await getPlatformOrder(s.user.id, id);
  if (!o) notFound();
  const received = o.status === "received";
  return (
    <>
      <PageHeader title="Administration ALTAIR" />
      <PlatformTabs active="commandes" admin={access.admin} achats />
      <Link
        href="/plateforme/commandes"
        className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-accent"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden />
        Commandes
      </Link>
      <div className="mb-4 flex flex-wrap items-baseline gap-x-4 gap-y-1" data-supervision-commande>
        <h2 className="font-display text-xl font-bold text-fg">{o.supplierName}</h2>
        <span className="text-sm text-muted">
          {o.organizationName} · {o.establishmentName} · livraison {dateFr(new Date(`${o.expectedDate}T12:00:00Z`))}
          {o.number ? ` · ${o.number}` : ""}
        </span>
        <Badge tone={TONE[o.status]}>{ORDER_STATUS_LABELS[o.status]}</Badge>
        <span className="num ml-auto text-lg font-semibold text-fg">
          {formatEUR(Money.of(o.receivedHt ?? o.totalHt))} HT
        </span>
      </div>
      {(o.comment || o.receptionComment || o.deliveryNoteNumber || o.emailedTo) && (
        <Card className="mb-4 space-y-1 text-sm">
          {o.emailedTo && (
            <p>
              <span className="text-muted">Envoyée à </span>
              {o.emailedTo}
            </p>
          )}
          {o.comment && (
            <p>
              <span className="text-muted">Commentaire : </span>
              {o.comment}
            </p>
          )}
          {o.deliveryNoteNumber && (
            <p>
              <span className="text-muted">Bon de livraison : </span>
              {o.deliveryNoteNumber}
              {o.receivedDate ? ` · reçu le ${dateFr(new Date(`${o.receivedDate}T12:00:00Z`))}` : ""}
            </p>
          )}
          {o.receptionComment && (
            <p>
              <span className="text-muted">Réception : </span>
              {o.receptionComment}
            </p>
          )}
        </Card>
      )}
      <Card className="p-0 sm:p-0">
        {o.items.length === 0 ? (
          <div className="p-4">
            <EmptyState title="Aucun produit" />
          </div>
        ) : (
          <div className="overflow-x-auto px-2 pb-2">
            <table className={tableClass} data-supervision-lignes>
              <thead>
                <tr>
                  <th>Produit</th>
                  <th className="text-right">Commandé</th>
                  <th className="text-right">Prix HT</th>
                  <th className="text-right">Total HT</th>
                  {received && (
                    <>
                      <th className="text-right">Reçu</th>
                      <th className="text-right">Reçu HT</th>
                      <th>Note</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {o.items.map((l, k) => (
                  <tr key={k}>
                    <td className="font-medium text-fg">{l.name}</td>
                    <td className="num text-right">
                      {qty(l.quantity)} {l.unit}
                    </td>
                    <td className="num text-right">{formatEUR(Money.of(l.unitPriceHt))}</td>
                    <td className="num text-right">{formatEUR(Money.of(l.lineHt))}</td>
                    {received && (
                      <>
                        <td className="num text-right">
                          {l.receivedQuantity ? `${qty(l.receivedQuantity)} ${l.unit}` : "—"}
                        </td>
                        <td className="num text-right">
                          {l.receivedLineHt ? formatEUR(Money.of(l.receivedLineHt)) : "—"}
                        </td>
                        <td className="text-muted">{l.note ?? ""}</td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
