import type { Metadata } from "next";
import { listAllEmployees, listOversightPlaces } from "@/lib/services/platform/platform-oversight";
import { contractKindLabel } from "@/lib/team/hr";
import { todayParis } from "@/lib/web/scope";
import { Badge, Card, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { PlatformTabs, dateFr } from "../tabs";
import { SupervisionFilter, parsePlace } from "../supervision-filter";
import { requirePole } from "../pole";

export const metadata: Metadata = { title: "Salariés · Administration ALTAIR" };
export const dynamic = "force-dynamic";

const day = (iso: string | null) => (iso ? dateFr(new Date(`${iso}T12:00:00Z`)) : "—");

/**
 * Salariés de tous les établissements (v0.330), en lecture : nom, équipe, contrat en cours. Aucune donnée sensible
 * (sécurité sociale, IBAN, santé, titre de séjour) : pour cela, « Se connecter » sur le compte du client.
 */
export default async function PlatformEmployeesPage({ searchParams }: { searchParams: Promise<{ lieu?: string }> }) {
  const { s, access } = await requirePole("rh");
  const sp = await searchParams;
  const [places, rows] = await Promise.all([
    listOversightPlaces(s.user.id, "rh"),
    listAllEmployees(s.user.id, parsePlace(sp.lieu), todayParis()),
  ]);
  return (
    <>
      <PageHeader title="Administration ALTAIR" />
      <PlatformTabs active="salaries" admin={access.admin} poles={access.poles} />
      <Card className="p-0 sm:p-0">
        <SupervisionFilter places={places} lieu={sp.lieu} />
        {rows.length === 0 ? (
          <div className="p-4">
            <EmptyState title="Aucun salarié" />
          </div>
        ) : (
          <div className="overflow-x-auto px-2 pb-2">
            <p className="px-2 pt-3 text-sm text-muted">
              {rows.length} salarié{rows.length > 1 ? "s" : ""}
            </p>
            <table className={tableClass} data-supervision-salaries>
              <thead>
                <tr>
                  <th>Nom</th>
                  <th>Client</th>
                  <th>Établissement</th>
                  <th>Équipe</th>
                  <th>Poste</th>
                  <th>Contrat</th>
                  <th className="text-right">Heures / sem.</th>
                  <th>Entrée</th>
                  <th>Fin</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap font-medium">
                      {r.name}
                      {r.hasAccount && (
                        <Badge tone="info" className="ml-1.5" title="A son accès salarié ALTAIR">
                          Appli
                        </Badge>
                      )}
                    </td>
                    <td>{r.organizationName}</td>
                    <td className="text-muted">{r.establishmentName}</td>
                    <td>{r.team}</td>
                    <td>{r.position ?? <span className="text-muted">Donnée manquante</span>}</td>
                    <td>
                      {r.contractKind ? (
                        contractKindLabel(r.contractKind)
                      ) : (
                        <span className="text-muted">Donnée manquante</span>
                      )}
                    </td>
                    <td className="num text-right">{r.weeklyHours ? r.weeklyHours.replace(/\.?0+$/, "") : "—"}</td>
                    <td className="whitespace-nowrap">{day(r.startDate)}</td>
                    <td className="whitespace-nowrap">{r.endDate ? day(r.endDate) : "—"}</td>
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
