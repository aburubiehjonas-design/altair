import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { platformAccess } from "@/lib/services/platform/platform";
import { listAllOrders, listSupervisionPlaces } from "@/lib/services/platform/platform-supervision";
import { ORDER_STATUS_LABELS } from "@/lib/services/purchasing/orders";
import { Money, formatEUR } from "@/lib/finance";
import { Badge, Card, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { PlatformTabs, dateFr } from "../tabs";
import { SupervisionFilter, parsePlace } from "../supervision-filter";

export const metadata: Metadata = { title: "Commandes · Administration ALTAIR" };
export const dynamic = "force-dynamic";

const ORDER_TONE = {
  draft: "neutral",
  sent: "info",
  confirmed: "info",
  received: "success",
  cancelled: "neutral",
} as const;

/** Commandes de tous les établissements, en lecture (v0.242 ; super-administrateur ou pôle Achats). */
export default async function PlatformOrdersPage({
  searchParams,
}: {
  searchParams: Promise<{ lieu?: string; etat?: string }>;
}) {
  const s = await requirePage();
  const access = await platformAccess(s.user.id);
  if (!access || !(access.admin || access.poles.includes("achats"))) notFound();
  const sp = await searchParams;
  const [places, rows] = await Promise.all([
    listSupervisionPlaces(s.user.id),
    listAllOrders(s.user.id, { ...parsePlace(sp.lieu), status: sp.etat }),
  ]);
  const total = rows
    .filter((r) => r.status !== "cancelled" && r.status !== "draft")
    .reduce((a, r) => a.add(Money.of(r.receivedHt ?? r.totalHt)), Money.zero());
  return (
    <>
      <PageHeader title="Administration ALTAIR" />
      <PlatformTabs active="commandes" admin={access.admin} achats />
      <Card className="p-0 sm:p-0">
        <SupervisionFilter places={places} lieu={sp.lieu} etat={sp.etat} states={ORDER_STATUS_LABELS} />
        {rows.length === 0 ? (
          <div className="p-4">
            <EmptyState title="Aucune commande" />
          </div>
        ) : (
          <div className="overflow-x-auto px-2 pb-2">
            <p className="px-2 pt-3 text-sm text-muted">
              {rows.length} commande{rows.length > 1 ? "s" : ""} ·{" "}
              <span className="num font-medium text-fg">{formatEUR(total)} HT</span> hors brouillons et annulées
            </p>
            <table className={tableClass} data-supervision-commandes>
              <thead>
                <tr>
                  <th>Livraison</th>
                  <th>Client</th>
                  <th>Établissement</th>
                  <th>Fournisseur</th>
                  <th>N°</th>
                  <th className="text-right">Produits</th>
                  <th className="text-right">Total HT</th>
                  <th>État</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <Link href={`/plateforme/commandes/${r.id}`} className="font-medium text-fg hover:text-accent">
                        {dateFr(new Date(`${r.expectedDate}T12:00:00Z`))}
                      </Link>
                    </td>
                    <td>{r.organizationName}</td>
                    <td className="text-muted">{r.establishmentName}</td>
                    <td>{r.supplierName}</td>
                    <td className="text-muted">{r.number ?? "—"}</td>
                    <td className="num text-right">{r.lines}</td>
                    <td className="num text-right">{formatEUR(Money.of(r.receivedHt ?? r.totalHt))}</td>
                    <td>
                      <Badge tone={ORDER_TONE[r.status]}>{ORDER_STATUS_LABELS[r.status]}</Badge>
                    </td>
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
