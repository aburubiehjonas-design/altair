import type { Metadata } from "next";
import Link from "next/link";
import { listOversightPlaces, marketingOverview } from "@/lib/services/platform/platform-oversight";
import { Badge, Card, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { PlatformTabs } from "../tabs";
import { SupervisionFilter, parsePlace } from "../supervision-filter";
import { requirePole } from "../pole";

export const metadata: Metadata = { title: "Marketing · Administration ALTAIR" };
export const dynamic = "force-dynamic";

/** Marketing de tous les établissements (v0.330) : fichiers rangés, avis et posts Google, en lecture. */
export default async function PlatformMarketingPage({ searchParams }: { searchParams: Promise<{ lieu?: string }> }) {
  const { s, access } = await requirePole("marketing");
  const sp = await searchParams;
  const [places, rows] = await Promise.all([
    listOversightPlaces(s.user.id, "marketing"),
    marketingOverview(s.user.id, parsePlace(sp.lieu)),
  ]);
  const unanswered = rows.reduce((n, r) => n + r.unanswered, 0);
  return (
    <>
      <PageHeader title="Administration ALTAIR" />
      <PlatformTabs active="marketing" admin={access.admin} poles={access.poles} />
      <Card className="p-0 sm:p-0">
        <SupervisionFilter places={places} lieu={sp.lieu} />
        {rows.length === 0 ? (
          <div className="p-4">
            <EmptyState title="Aucun établissement" />
          </div>
        ) : (
          <div className="overflow-x-auto px-2 pb-2">
            <p className="px-2 pt-3 text-sm text-muted">
              {rows.length} établissement{rows.length > 1 ? "s" : ""}
              {unanswered > 0 && (
                <>
                  {" "}
                  ·{" "}
                  <Link
                    href="/plateforme/marketing/avis?etat=sans-reponse"
                    className="font-medium text-warning hover:underline"
                  >
                    {unanswered} avis sans réponse
                  </Link>
                </>
              )}
            </p>
            <table className={tableClass} data-supervision-marketing>
              <thead>
                <tr>
                  <th>Client</th>
                  <th>Établissement</th>
                  <th className="text-right">Fichiers</th>
                  <th className="text-right">Avis</th>
                  <th className="text-right">Note</th>
                  <th className="text-right">Sans réponse</th>
                  <th className="text-right">Posts Google publiés</th>
                  <th className="text-right">Programmés</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.establishmentId}>
                    <td>{r.organizationName}</td>
                    <td className="font-medium">{r.establishmentName}</td>
                    <td className="num text-right">{r.files}</td>
                    <td className="num text-right">
                      <Link
                        href={`/plateforme/marketing/avis?lieu=e:${r.establishmentId}`}
                        className="hover:text-accent"
                      >
                        {r.reviews}
                      </Link>
                    </td>
                    <td className="num text-right">
                      {r.rating ? `${r.rating.replace(".", ",")} / 5` : <span className="text-muted">—</span>}
                    </td>
                    <td className="num text-right">
                      {r.unanswered ? (
                        <Badge tone="warning">{r.unanswered}</Badge>
                      ) : (
                        <span className="text-muted">0</span>
                      )}
                    </td>
                    <td className="num text-right">{r.postsPublished}</td>
                    <td className="num text-right">{r.postsScheduled}</td>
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
