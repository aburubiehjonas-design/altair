import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { haccpGroupBoard, type GroupLevel } from "@/lib/services/haccp/haccp-group";
import { Badge, Card, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { fmtDateTime } from "@/lib/format/date-heure";

export const metadata: Metadata = { title: "HACCP : vue de groupe" };

const LEVEL: Record<GroupLevel, { tone: "danger" | "warning" | "success"; label: string }> = {
  rouge: { tone: "danger", label: "Écart ouvert" },
  orange: { tone: "warning", label: "À surveiller" },
  vert: { tone: "success", label: "À jour" },
};

/**
 * Vue de groupe HACCP (HX-20, audit v0.610) : tous les établissements accessibles, du plus grave au moins grave.
 * Lecture seule : chaque ligne mène à l'accueil HACCP du site.
 */
export default async function HaccpGroupPage() {
  const s = await requirePage("haccp.view");
  const sites = await haccpGroupBoard(s.ctx);
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Vue de groupe"
        description="Tous vos établissements, du plus urgent au plus à jour."
      />
      {!sites.length ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <table data-cartes className={tableClass} data-testid="haccp-groupe">
              <thead>
                <tr>
                  <th>Établissement</th>
                  <th>État</th>
                  <th>Écarts ouverts</th>
                  <th>Relevés du jour</th>
                  <th>Non conformes (7 j)</th>
                </tr>
              </thead>
              <tbody>
                {sites.map((x) => (
                  <tr key={x.establishmentId} data-level={x.level}>
                    <td className="font-medium">
                      <Link
                        href={`/haccp?e=${x.establishmentId}`}
                        className="inline-flex min-h-11 items-center hover:underline"
                      >
                        {x.name}
                      </Link>
                    </td>
                    <td data-label="État">
                      {/* C01-053 : sans équipement suivi, rien n'est contrôlé ; « À jour » en vert serait faux. */}
                      {x.level === "vert" && !x.readings.expected ? (
                        <Badge>À configurer</Badge>
                      ) : (
                        <Badge tone={LEVEL[x.level].tone}>{LEVEL[x.level].label}</Badge>
                      )}
                    </td>
                    <td data-label="Écarts ouverts" className="text-sm">
                      {x.openActions ? (
                        <Link
                          href={`/haccp/actions-correctives?e=${x.establishmentId}`}
                          className="inline-flex min-h-11 flex-col justify-center font-semibold text-danger hover:underline"
                        >
                          {x.openActions}
                          {x.oldestOpen && (
                            <span className="text-xs font-normal text-muted">depuis {fmtDateTime(x.oldestOpen)}</span>
                          )}
                        </Link>
                      ) : (
                        "0"
                      )}
                    </td>
                    <td data-label="Relevés du jour" className="text-sm">
                      {!x.readings.expected
                        ? "Aucun équipement suivi"
                        : !x.openToday && !x.readings.done
                          ? "Fermé aujourd'hui"
                          : `${x.readings.done}/${x.readings.expected}`}
                    </td>
                    <td data-label="Non conformes (7 j)" className="text-sm">
                      {x.nonConform ? (
                        <Link
                          href={x.nonConform.href}
                          className="inline-flex min-h-11 flex-col justify-center font-semibold hover:underline"
                        >
                          {x.nonConform7d}
                          <span className="text-xs font-normal text-muted">{x.nonConform.hint}</span>
                        </Link>
                      ) : (
                        "0"
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </>
  );
}
