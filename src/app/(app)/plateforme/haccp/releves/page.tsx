import type { Metadata } from "next";
import { listAllReadings, listOversightPlaces } from "@/lib/services/platform/platform-oversight";
import { Badge, Card, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { PlatformTabs, dateTimeFr } from "../../tabs";
import { SupervisionFilter, parsePlace } from "../../supervision-filter";
import { requirePole } from "../../pole";

export const metadata: Metadata = { title: "Relevés de température · Administration ALTAIR" };
export const dynamic = "force-dynamic";

const STATES = { non: "Non conformes", oui: "Conformes" };
const range = (min: string | null, max: string | null) => ((min ?? max) ? `${min ?? "…"} à ${max ?? "…"} °C` : "—");

/** Relevés de température de tous les établissements (500 derniers, v0.330), en lecture. */
export default async function PlatformReadingsPage({
  searchParams,
}: {
  searchParams: Promise<{ lieu?: string; etat?: string }>;
}) {
  const { s, access } = await requirePole("haccp");
  const sp = await searchParams;
  const [places, rows] = await Promise.all([
    listOversightPlaces(s.user.id, "haccp"),
    listAllReadings(s.user.id, { ...parsePlace(sp.lieu), status: sp.etat }),
  ]);
  return (
    <>
      <PageHeader title="Administration ALTAIR" />
      <PlatformTabs active="releves" admin={access.admin} poles={access.poles} />
      <Card className="p-0 sm:p-0">
        <SupervisionFilter places={places} lieu={sp.lieu} etat={sp.etat} states={STATES} />
        {rows.length === 0 ? (
          <div className="p-4">
            <EmptyState title="Aucun relevé" />
          </div>
        ) : (
          <div className="overflow-x-auto px-2 pb-2">
            <p className="px-2 pt-3 text-sm text-muted">
              {rows.length === 500 ? "500 derniers relevés" : `${rows.length} relevé${rows.length > 1 ? "s" : ""}`}
            </p>
            <table className={tableClass} data-supervision-releves>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Client</th>
                  <th>Établissement</th>
                  <th>Équipement</th>
                  <th className="text-right">Température</th>
                  <th>Plage</th>
                  <th>État</th>
                  <th>Action corrective</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap">{dateTimeFr(r.readAt)}</td>
                    <td>{r.organizationName}</td>
                    <td className="text-muted">{r.establishmentName}</td>
                    <td>
                      {r.equipmentName}
                      {r.sensor && (
                        <Badge tone="info" className="ml-1.5">
                          Sonde
                        </Badge>
                      )}
                    </td>
                    <td className="num text-right font-medium">{r.temperature} °C</td>
                    <td className="whitespace-nowrap text-muted">{range(r.tempMin, r.tempMax)}</td>
                    <td>
                      {r.conform ? <Badge tone="success">Conforme</Badge> : <Badge tone="danger">Non conforme</Badge>}
                    </td>
                    <td className="text-muted">{r.correctiveAction ?? "—"}</td>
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
