import type { Metadata } from "next";
import { listAllReviews, listOversightPlaces } from "@/lib/services/platform/platform-oversight";
import { Badge, Card, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { PlatformTabs, dateFr } from "../../tabs";
import { SupervisionFilter, parsePlace } from "../../supervision-filter";
import { requirePole } from "../../pole";

export const metadata: Metadata = { title: "Avis clients · Administration ALTAIR" };
export const dynamic = "force-dynamic";

const STATES = { "sans-reponse": "Sans réponse" };

/** Avis clients de tous les établissements (300 derniers, v0.330), en lecture : on y répond depuis le compte du client. */
export default async function PlatformReviewsPage({
  searchParams,
}: {
  searchParams: Promise<{ lieu?: string; etat?: string }>;
}) {
  const { s, access } = await requirePole("marketing");
  const sp = await searchParams;
  const [places, rows] = await Promise.all([
    listOversightPlaces(s.user.id, "marketing"),
    listAllReviews(s.user.id, { ...parsePlace(sp.lieu), status: sp.etat }),
  ]);
  return (
    <>
      <PageHeader title="Administration ALTAIR" />
      <PlatformTabs active="avis" admin={access.admin} poles={access.poles} />
      <Card className="p-0 sm:p-0">
        <SupervisionFilter places={places} lieu={sp.lieu} etat={sp.etat} states={STATES} />
        {rows.length === 0 ? (
          <div className="p-4">
            <EmptyState title="Aucun avis" />
          </div>
        ) : (
          <div className="overflow-x-auto px-2 pb-2">
            <p className="px-2 pt-3 text-sm text-muted">
              {rows.length === 300 ? "300 derniers avis" : `${rows.length} avis`}
            </p>
            <table className={tableClass} data-supervision-avis>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Client</th>
                  <th>Établissement</th>
                  <th className="text-right">Note</th>
                  <th>Avis</th>
                  <th>Réponse</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap">{dateFr(new Date(`${r.reviewedOn}T12:00:00Z`))}</td>
                    <td>{r.organizationName}</td>
                    <td className="text-muted">{r.establishmentName}</td>
                    <td className="num whitespace-nowrap text-right font-medium">{r.rating} / 5</td>
                    <td className="max-w-[28rem]">
                      <p className="text-xs text-muted">
                        {r.author ?? "Anonyme"} · {r.source}
                      </p>
                      <p className="line-clamp-2">{r.text ?? "—"}</p>
                    </td>
                    <td>
                      {r.replied ? <Badge tone="success">Répondu</Badge> : <Badge tone="warning">Sans réponse</Badge>}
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
