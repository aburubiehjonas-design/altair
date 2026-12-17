import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { platformAccess } from "@/lib/services/platform/platform";
import { listAllCredits, listSupervisionPlaces } from "@/lib/services/platform/platform-supervision";
import { CREDIT_STATUS_LABELS } from "@/lib/services/finance/credit-requests";
import { Money, formatEUR } from "@/lib/finance";
import { Badge, Card, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { creditTone } from "../../achats/avoirs/ui";
import { PlatformTabs, dateFr } from "../tabs";
import { SupervisionFilter, parsePlace } from "../supervision-filter";

export const metadata: Metadata = { title: "Avoirs · Administration ALTAIR" };
export const dynamic = "force-dynamic";

/** Demandes d'avoir de tous les établissements, en lecture (v0.242 ; super-administrateur ou pôle Achats). */
export default async function PlatformCreditsPage({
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
    listAllCredits(s.user.id, { ...parsePlace(sp.lieu), status: sp.etat }),
  ]);
  return (
    <>
      <PageHeader title="Administration ALTAIR" />
      <PlatformTabs active="avoirs" admin={access.admin} achats />
      <Card className="p-0 sm:p-0">
        <SupervisionFilter places={places} lieu={sp.lieu} etat={sp.etat} states={CREDIT_STATUS_LABELS} />
        {rows.length === 0 ? (
          <div className="p-4">
            <EmptyState title="Aucune demande d'avoir" />
          </div>
        ) : (
          <div className="overflow-x-auto px-2 pb-2">
            <table className={tableClass} data-supervision-avoirs>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Client</th>
                  <th>Établissement</th>
                  <th>Fournisseur</th>
                  <th>N°</th>
                  <th>Commande</th>
                  <th className="text-right">Demandé HT</th>
                  <th className="text-right">Obtenu HT</th>
                  <th>État</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="font-medium text-fg">{dateFr(new Date(`${r.requestDate}T12:00:00Z`))}</td>
                    <td>{r.organizationName}</td>
                    <td className="text-muted">{r.establishmentName}</td>
                    <td>{r.supplierName}</td>
                    <td className="text-muted">{r.number}</td>
                    <td>
                      {r.orderId ? (
                        <Link href={`/plateforme/commandes/${r.orderId}`} className="text-accent hover:underline">
                          {r.orderNumber ?? "Voir"}
                        </Link>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="num text-right">{formatEUR(Money.of(r.totalHt))}</td>
                    <td className="num text-right">{r.creditedHt ? formatEUR(Money.of(r.creditedHt)) : "—"}</td>
                    <td>
                      <Badge tone={creditTone[r.status]}>{CREDIT_STATUS_LABELS[r.status]}</Badge>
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
