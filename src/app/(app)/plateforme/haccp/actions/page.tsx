import type { Metadata } from "next";
import { listAllCorrectiveActions, listOversightPlaces } from "@/lib/services/platform/platform-oversight";
import { Badge, Card, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { PlatformTabs, dateTimeFr } from "../../tabs";
import { SupervisionFilter, parsePlace } from "../../supervision-filter";
import { requirePole } from "../../pole";

export const metadata: Metadata = { title: "Actions correctives · Administration ALTAIR" };
export const dynamic = "force-dynamic";

const STATES = { ouvertes: "Ouvertes", fermees: "Fermées" };

/** Actions correctives HACCP de tous les établissements (v0.330), en lecture ; le restaurant les ferme chez lui. */
export default async function PlatformCorrectiveActionsPage({
  searchParams,
}: {
  searchParams: Promise<{ lieu?: string; etat?: string }>;
}) {
  const { s, access } = await requirePole("haccp");
  const sp = await searchParams;
  const [places, rows] = await Promise.all([
    listOversightPlaces(s.user.id, "haccp"),
    listAllCorrectiveActions(s.user.id, { ...parsePlace(sp.lieu), status: sp.etat }),
  ]);
  return (
    <>
      <PageHeader title="Administration ALTAIR" />
      <PlatformTabs active="actions" admin={access.admin} poles={access.poles} />
      <Card className="p-0 sm:p-0">
        <SupervisionFilter places={places} lieu={sp.lieu} etat={sp.etat} states={STATES} />
        {rows.length === 0 ? (
          <div className="p-4">
            <EmptyState title="Aucune action corrective" />
          </div>
        ) : (
          <div className="overflow-x-auto px-2 pb-2">
            <p className="px-2 pt-3 text-sm text-muted">
              {rows.length} action{rows.length > 1 ? "s" : ""} · {rows.filter((r) => !r.closedAt).length} ouverte
              {rows.filter((r) => !r.closedAt).length > 1 ? "s" : ""}
            </p>
            <table className={tableClass} data-supervision-actions>
              <thead>
                <tr>
                  <th>Détectée</th>
                  <th>Client</th>
                  <th>Établissement</th>
                  <th>Problème</th>
                  <th>Action menée</th>
                  <th>État</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap">{dateTimeFr(r.detectedAt)}</td>
                    <td>{r.organizationName}</td>
                    <td className="text-muted">{r.establishmentName}</td>
                    <td>
                      <p className="font-medium">{r.title}</p>
                      {r.detail && <p className="text-xs text-muted">{r.detail}</p>}
                    </td>
                    <td className="text-muted">{r.actionTaken ?? "—"}</td>
                    <td className="whitespace-nowrap">
                      {r.closedAt ? (
                        <Badge tone="success">Fermée le {dateTimeFr(r.closedAt)}</Badge>
                      ) : (
                        <Badge tone="danger">Ouverte</Badge>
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
