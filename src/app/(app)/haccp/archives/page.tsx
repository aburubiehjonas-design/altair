import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { FileText } from "lucide-react";
import { buttonClass, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { frSize } from "@/lib/fichiers/rules";
import { pluriel } from "@/lib/format/pluriel";
import { archiveSites } from "@/lib/haccp/archives";
import { listHaccpArchives } from "@/lib/services/haccp/haccp-archive";

export const metadata: Metadata = { title: "Archives HACCP" };
const fr = (iso: string) => iso.split("-").reverse().join("/");

/** HX-22 (v0.612) : registres HACCP des établissements supprimés, en lecture seule. */
export default async function HaccpArchivesPage() {
  const s = await requirePage("haccp.view");
  const full = s.ctx.establishmentIds === null;
  const rows = full ? await listHaccpArchives(s.ctx) : [];
  const sites = archiveSites(rows);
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
        <div className={`grid grid-cols-1 gap-6 ${sites.length > 1 ? "xl:grid-cols-2" : ""}`}>
          {sites.map((e) => (
            <Card key={e.id} className="xl:self-start" data-archive-site={e.name}>
              <CardTitle
                hint={[
                  pluriel(e.documents.length, "document"),
                  e.from && e.to ? `du ${fr(e.from)} au ${fr(e.to)}` : null,
                  `archivé le ${e.archivedAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              >
                {e.name}
              </CardTitle>
              <ul className="divide-y divide-border">
                {e.documents.map((d) => (
                  <li key={d.id} className="flex items-center gap-3 py-3 last:pb-0">
                    <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent-text max-sm:hidden">
                      <FileText className="h-5 w-5" aria-hidden />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-sm font-medium text-fg">{d.title}</p>
                      <p className="mt-0.5 text-xs text-muted">
                        {d.detail} · {frSize(d.bytes)}
                      </p>
                    </div>
                    <a
                      href={`/haccp/archives/pdf?id=${d.id}`}
                      aria-label={`Ouvrir le PDF : ${e.name}, ${d.title}`}
                      className={`${buttonClass("secondary")} shrink-0`}
                    >
                      Ouvrir
                    </a>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
