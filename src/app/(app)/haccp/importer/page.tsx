import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { Badge, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { fmtDateTime } from "@/lib/format/date-heure";
import { pluriel } from "@/lib/format/pluriel";
import { IMPORT_KINDS, importKindLabel, MAX_IMPORT_BYTES, MIXED } from "@/lib/imports/haccp-history";
import { listHaccpImports } from "@/lib/services/haccp/haccp-import";
import { importsAReprendre } from "@/lib/services/haccp/haccp-import-relecture";
import { ActionForm } from "@/components/ui/action-form";
import { loadScope } from "../../scope-data";
import { CancelForm } from "../cancel-form";
import { cancelImportAction, relireImportAction } from "./actions";
import { HaccpImportForm } from "./import-form";

export const metadata: Metadata = { title: "Importer l'historique HACCP" };
const fr = (iso: string) => iso.split("-").reverse().join("/");

export default async function HaccpImportPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.manage");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const imports = est ? await listHaccpImports(s.ctx, est.id, { limit: 100 }) : [];
  const aReprendre = await importsAReprendre(
    s.ctx,
    imports.filter((x) => !x.cancelledAt).map((x) => x.id),
  );
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Importer l'historique"
        description="Reprenez les enregistrements de votre ancien logiciel."
        actions={
          <EstablishmentPicker
            action="/haccp/importer"
            establishments={scope.establishments}
            selected={est?.id ?? ""}
          />
        }
      />
      {!est ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <Card className="xl:self-start">
            <CardTitle hint={est.name}>Vos fichiers</CardTitle>
            <p className="mb-4 text-sm text-muted">
              Dans votre ancien logiciel, exportez chaque registre en Excel, en CSV ou, à défaut, en PDF. Choisissez
              ensuite tous les fichiers d&apos;un coup&nbsp;: ALTAIR vous montre ce qu&apos;il a lu avant
              d&apos;enregistrer.
            </p>
            <HaccpImportForm
              key={est.id}
              establishmentId={est.id}
              maxBytes={MAX_IMPORT_BYTES}
              kinds={IMPORT_KINDS.map(({ code, label }) => ({ code, label }))}
              labels={Object.fromEntries(
                [...IMPORT_KINDS.map((k) => k.code), MIXED].map((c) => [c, importKindLabel(c)]),
              )}
            />
            <p className="mt-4 text-xs leading-relaxed text-muted">
              Les enregistrements importés portent la mention «&nbsp;Importé&nbsp;» partout, y compris dans le dossier
              remis au contrôleur. Ils ne comptent pas dans vos taux.
            </p>
          </Card>
          <Card className="xl:self-start">
            <CardTitle>Fichiers importés</CardTitle>
            {!imports.length ? (
              <p className="text-sm text-muted">Aucun fichier importé pour l&apos;instant.</p>
            ) : (
              <ul className="divide-y divide-border text-sm" data-import-list>
                {imports.map((x) => (
                  <li key={x.id} className="flex items-start justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <a
                        href={`/haccp/importer/fichier?id=${x.id}`}
                        className="inline-flex min-h-11 items-center break-all font-medium text-accent hover:underline sm:min-h-0"
                      >
                        {x.fileName}
                      </a>
                      <span className="block text-xs text-muted">
                        {[
                          importKindLabel(x.kind),
                          x.recordCount ? pluriel(x.recordCount, "enregistrement") : "document",
                          x.periodFrom && x.periodTo ? `du ${fr(x.periodFrom)} au ${fr(x.periodTo)}` : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                      <span className="block text-xs text-muted">
                        {fmtDateTime(x.createdAt)} par {x.by}
                      </span>
                      {aReprendre.has(x.id) && (
                        <div className="mt-1 text-xs text-danger" data-a-reprendre>
                          {pluriel(aReprendre.get(x.id)!, "ligne")} à la conformité mal lue par ALTAIR. Le fichier
                          d&apos;origine est gardé&nbsp;: relisez-le, l&apos;ancien import sera annulé et remplacé.
                          <ActionForm
                            action={relireImportAction}
                            submit="Relire ce fichier"
                            quoi={x.fileName}
                            hidden={{ id: x.id }}
                            className="mt-2"
                            uneFois
                          />
                        </div>
                      )}
                      {x.cancelReason && (
                        <span className="block text-xs text-danger">Motif&nbsp;: {x.cancelReason}</span>
                      )}
                    </div>
                    {x.cancelledAt ? (
                      <Badge tone="neutral">Annulé</Badge>
                    ) : (
                      <CancelForm id={x.id} action={cancelImportAction} quoi={x.fileName} />
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
