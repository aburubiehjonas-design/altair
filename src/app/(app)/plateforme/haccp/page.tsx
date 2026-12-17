import type { Metadata } from "next";
import Link from "next/link";
import { haccpOverview, listOversightPlaces } from "@/lib/services/platform/platform-oversight";
import { Badge, Card, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { PlatformTabs, dateTimeFr } from "../tabs";
import { SupervisionFilter, parsePlace } from "../supervision-filter";
import { requirePole } from "../pole";

export const metadata: Metadata = { title: "HACCP · Administration ALTAIR" };
export const dynamic = "force-dynamic";

/** HACCP de tous les établissements (v0.330) : une ligne par établissement, 7 derniers jours, en lecture. */
export default async function PlatformHaccpPage({ searchParams }: { searchParams: Promise<{ lieu?: string }> }) {
  const { s, access } = await requirePole("haccp");
  const sp = await searchParams;
  const [places, rows] = await Promise.all([
    listOversightPlaces(s.user.id, "haccp"),
    haccpOverview(s.user.id, parsePlace(sp.lieu)),
  ]);
  const silent = rows.filter((r) => r.readings === 0).length;
  const open = rows.reduce((n, r) => n + r.openActions, 0);
  return (
    <>
      <PageHeader title="Administration ALTAIR" />
      <PlatformTabs active="haccp" admin={access.admin} poles={access.poles} />
      <Card className="p-0 sm:p-0">
        <SupervisionFilter places={places} lieu={sp.lieu} />
        {rows.length === 0 ? (
          <div className="p-4">
            <EmptyState title="Aucun établissement" />
          </div>
        ) : (
          <div className="overflow-x-auto px-2 pb-2">
            <p className="px-2 pt-3 text-sm text-muted">
              {rows.length} établissement{rows.length > 1 ? "s" : ""} · 7 derniers jours
              {silent > 0 && (
                <>
                  {" "}
                  · <span className="font-medium text-warning">{silent} sans relevé</span>
                </>
              )}
              {open > 0 && (
                <>
                  {" "}
                  ·{" "}
                  <Link
                    href="/plateforme/haccp/actions?etat=ouvertes"
                    className="font-medium text-danger hover:underline"
                  >
                    {open} action{open > 1 ? "s" : ""} corrective{open > 1 ? "s" : ""} ouverte{open > 1 ? "s" : ""}
                  </Link>
                </>
              )}
            </p>
            <table className={tableClass} data-supervision-haccp>
              <thead>
                <tr>
                  <th>Client</th>
                  <th>Établissement</th>
                  <th className="text-right">Relevés</th>
                  <th className="text-right">Non conformes</th>
                  <th>Dernier relevé</th>
                  <th className="text-right">Nettoyages</th>
                  <th className="text-right">Réceptions</th>
                  <th className="text-right">Actions ouvertes</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.establishmentId}>
                    <td>{r.organizationName}</td>
                    <td>
                      <Link
                        href={`/plateforme/haccp/releves?lieu=e:${r.establishmentId}`}
                        className="font-medium text-fg hover:text-accent"
                      >
                        {r.establishmentName}
                      </Link>
                    </td>
                    <td className="num text-right">{r.readings || <Badge tone="warning">Aucun</Badge>}</td>
                    <td className="num text-right">
                      {r.nonConform ? (
                        <Badge tone="danger">{r.nonConform}</Badge>
                      ) : (
                        <span className="text-muted">0</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap text-muted">{dateTimeFr(r.lastReadingAt)}</td>
                    <td className="num text-right">{r.cleanings}</td>
                    <td className="num text-right">
                      {r.receptions}
                      {r.refused > 0 && (
                        <Badge tone="danger" className="ml-1.5">
                          {r.refused} refusée{r.refused > 1 ? "s" : ""}
                        </Badge>
                      )}
                    </td>
                    <td className="num text-right">
                      {r.openActions ? (
                        <Link href={`/plateforme/haccp/actions?etat=ouvertes&lieu=e:${r.establishmentId}`}>
                          <Badge tone="danger">{r.openActions}</Badge>
                        </Link>
                      ) : (
                        <span className="text-muted">0</span>
                      )}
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
