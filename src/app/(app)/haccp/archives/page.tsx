import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { Card, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { listHaccpArchives } from "@/lib/services/haccp/haccp-archive";

export const metadata: Metadata = { title: "Archives HACCP" };
const fr = (iso: string) => iso.split("-").reverse().join("/");

/** HX-22 (v0.612) : registres HACCP des établissements supprimés, en lecture seule. */
export default async function HaccpArchivesPage() {
  const s = await requirePage("haccp.view");
  const full = s.ctx.establishmentIds === null;
  const rows = full ? await listHaccpArchives(s.ctx) : [];
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Archives"
        description="Registres HACCP des établissements supprimés, gardés en lecture seule."
      />
      {!full ? (
        <EmptyState title="Réservé aux personnes qui voient tous les établissements">
          Demandez à la direction de consulter ces registres avec vous, ou de vous ouvrir tous les restaurants.
        </EmptyState>
      ) : !rows.length ? (
        <EmptyState title="Aucune archive">
          Quand vous supprimez un établissement, ses registres HACCP restent consultables ici.
        </EmptyState>
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <table data-cartes className={tableClass}>
              <thead>
                <tr>
                  <th>Établissement</th>
                  <th>Période</th>
                  <th>Archivé le</th>
                  <th>
                    <span className="sr-only">PDF</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="font-medium">{r.establishmentName}</td>
                    <td data-label="Période" className="whitespace-nowrap">
                      {fr(r.periodFrom)} → {fr(r.periodTo)}
                    </td>
                    <td data-label="Archivé le" className="whitespace-nowrap text-sm">
                      {r.createdAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}
                    </td>
                    <td className="text-right">
                      <a href={`/haccp/archives/pdf?id=${r.id}`} className="font-semibold text-accent underline">
                        PDF
                      </a>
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
