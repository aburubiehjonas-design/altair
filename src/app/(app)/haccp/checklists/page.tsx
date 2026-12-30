import { entryNote } from "@/lib/haccp/offline-time";
import { DitEnregistre } from "@/components/haccp/dit-enregistre";
import { StagedRows } from "@/components/ui/staged-rows";
import { ActionForm } from "@/components/ui/action-form";
import type { Metadata } from "next";
import { heure } from "@/lib/haccp/now";
import { haccpNow } from "@/lib/services/haccp/haccp-now";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listChecklistRuns, listChecklistTemplates } from "@/lib/services/haccp/haccp-listes-controle";
import { todayParis } from "@/lib/web/scope";
import { Badge, Card, CardTitle, EmptyState, PageHeader, buttonClass, tableClass } from "@/components/ui/primitives";
import { PagesRegistre, pageDuRegistre } from "../pages-registre";
import { PhoneMore } from "@/components/ui/phone-more";
import { loadScope } from "../../scope-data";
import { archiveChecklistTemplateAction } from "../actions";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { fmtDateTime } from "@/lib/format/date-heure";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Listes de contrôle" };
const minus = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

export default async function ChecklistsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const canRecord = hasPermission(s.ctx, "haccp.record"),
    canManage = hasPermission(s.ctx, "haccp.manage");
  const today = todayParis();
  const [templates, runs, now] = est
    ? await Promise.all([
        listChecklistTemplates(s.ctx, est.id, { includeArchived: canManage }),
        listChecklistRuns(s.ctx, [est.id], { from: minus(today, 30), to: today }),
        haccpNow(s.ctx, est.id),
      ])
    : [[], [], null];
  // Mêmes heures limites et mêmes jours fermés que « À faire maintenant » (C01-146).
  const waiting = new Map(now?.tasks.map((t) => [t.key, t]));
  const registre = pageDuRegistre(runs, sp.p);
  const active = templates.filter((t) => !t.template.archivedAt);
  return (
    <>
      {sp.fait === "1" && <DitEnregistre texte="Liste de contrôle enregistrée." />}
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Listes de contrôle"
        description="Ouverture, fermeture, réception… Chaque point reçoit Oui, Non ou Non évalué ; un « Non » demande ce qui a été fait."
        actions={
          <>
            <EstablishmentPicker
              action="/haccp/checklists"
              establishments={scope.establishments}
              selected={est?.id ?? ""}
            />
            {canManage && est && (
              <Link href={`/haccp/checklists/modeles?e=${est.id}`} className={buttonClass("secondary") + " self-end"}>
                Nouvelle liste de contrôle
              </Link>
            )}
          </>
        }
      />
      {!est ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="space-y-6">
          {!active.length ? (
            <EmptyState title="Aucune liste de contrôle">
              {canManage ? (
                <Link href={`/haccp/checklists/modeles?e=${est.id}`} className="text-accent hover:underline">
                  Créer une liste de contrôle
                </Link>
              ) : (
                "Demandez à votre responsable de créer les listes de contrôle."
              )}
            </EmptyState>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {active.map(({ template: t, lastDoneAt, doneToday }) => (
                <div
                  key={t.id}
                  className="flex flex-col gap-3 rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 grow basis-40 [overflow-wrap:anywhere]">
                      <p className="font-semibold">{t.name}</p>
                      <p className="text-xs text-muted">
                        {pluriel(t.items.length, "point")} ·{" "}
                        {lastDoneAt ? `dernière le ${fmtDateTime(lastDoneAt)}` : "jamais remplie"}
                      </p>
                    </div>
                    {(() => {
                      const task = waiting.get(`liste:${t.id}`);
                      return Number(doneToday) > 0 ? (
                        <Badge tone="success">Faite aujourd&apos;hui</Badge>
                      ) : !now?.open ? (
                        <Badge>Fermé aujourd&apos;hui</Badge>
                      ) : task?.dueBy ? (
                        <Badge tone={task.state === "en_retard" ? "danger" : "warning"}>
                          {task.state === "en_retard"
                            ? `En retard (avant ${heure(task.dueBy)})`
                            : `À faire avant ${heure(task.dueBy)}`}
                        </Badge>
                      ) : (
                        <Badge>À partir de demain</Badge>
                      );
                    })()}
                  </div>
                  <div className="mt-auto flex flex-wrap items-center gap-1">
                    {canRecord && (
                      <Link
                        href={`/haccp/checklists/${t.id}`}
                        aria-label={`Remplir ${t.name}`}
                        className={buttonClass("primary") + " mr-2"}
                      >
                        Remplir
                      </Link>
                    )}
                    {canManage && (
                      <Link
                        href={`/haccp/checklists/modeles?e=${est.id}&edit=${t.id}`}
                        aria-label={`Modifier ${t.name}`}
                        className={buttonClass("ghost", "sm")}
                      >
                        Modifier
                      </Link>
                    )}
                    {canManage && (
                      <ActionForm
                        action={archiveChecklistTemplateAction}
                        hidden={{ id: t.id, archived: "1" }}
                        className="space-y-0"
                        submit="Archiver"
                        quoi={t.name}
                        pending="…"
                        buttonClass={buttonClass("ghost", "sm")}
                      />
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
          {canManage && templates.some((t) => t.template.archivedAt) && (
            <div className="flex flex-wrap items-center gap-x-3 text-xs text-muted">
              Archivées&nbsp;:
              {templates
                .filter((t) => t.template.archivedAt)
                .map((t) => (
                  <ActionForm
                    key={t.template.id}
                    action={archiveChecklistTemplateAction}
                    hidden={{ id: t.template.id, archived: "0" }}
                    className="space-y-0"
                    submit="Réactiver"
                    quoi={t.template.name}
                    pending="…"
                    buttonClass="inline-flex items-center text-accent underline underline-offset-2 pointer-coarse:h-11"
                  >
                    {t.template.name}{" "}
                  </ActionForm>
                ))}
            </div>
          )}
          <Card id="registre" className="scroll-mt-20">
            <CardTitle hint="30 derniers jours">Historique</CardTitle>
            {!runs.length ? (
              <EmptyState title="Aucune liste de contrôle remplie">Rien pour l&apos;instant.</EmptyState>
            ) : (
              <PhoneMore count={registre.lignes.length} step={10}>
                <div className="overflow-x-auto">
                  <table data-cartes className={tableClass}>
                    <thead>
                      <tr>
                        <th>Date et heure</th>
                        <th>Liste de contrôle</th>
                        <th>Résumé</th>
                        <th>Fait par</th>
                      </tr>
                    </thead>
                    <tbody>
                      <StagedRows
                        first={30}
                        rows={registre.lignes.map(({ run: r, by }) => (
                          <tr key={r.id} className={`hover:bg-surface-2 ${r.cancelledAt ? "ligne-annulee" : ""}`}>
                            <td className="num whitespace-nowrap">
                              {/* Tour 11 : lien de 44 px au doigt (17 px avant) ; pas de lien étendu à la ligne, Safari ignore « relative » sur un <tr>. */}
                              <Link
                                href={`/haccp/checklists/resultats/${r.id}`}
                                className="hover:text-accent pointer-coarse:-my-3 pointer-coarse:flex pointer-coarse:min-h-11 pointer-coarse:items-center"
                              >
                                {fmtDateTime(r.doneAt)}
                              </Link>
                            </td>
                            <td data-label="Liste de contrôle" data-suite="">
                              <Link
                                href={`/haccp/checklists/resultats/${r.id}`}
                                className="hover:text-accent pointer-coarse:-my-3 pointer-coarse:flex pointer-coarse:min-h-11 pointer-coarse:items-center"
                              >
                                {r.templateName}
                              </Link>
                              {entryNote(r.doneAt, r.createdAt) && (
                                <p className="text-xs text-warning first-letter:uppercase">
                                  {entryNote(r.doneAt, r.createdAt)}
                                </p>
                              )}
                              {r.cancelledAt && (
                                <p className="text-xs">
                                  <Badge>Annulée</Badge> {r.cancelReason}
                                </p>
                              )}
                            </td>
                            <td data-label="Résumé" data-suite="" className="text-xs">
                              {/* C01-249 : « 0 non · 0 non évalué » sur chaque ligne cachait la seule liste avec un « Non ». */}
                              <span className="text-success">{r.yesCount} oui</span>
                              {r.noCount > 0 && <span className="font-semibold text-danger"> · {r.noCount} non</span>}
                              {r.naCount > 0 && ` · ${pluriel(r.naCount, "non évalué", "non évalués")}`}
                            </td>
                            <td data-label="Fait par" data-suite="par " className="text-xs">
                              {by}
                            </td>
                          </tr>
                        ))}
                      />
                    </tbody>
                  </table>
                </div>
              </PhoneMore>
            )}
            <PagesRegistre
              chemin="/haccp/checklists"
              etablissement={est.id}
              page={registre.page}
              pages={registre.pages}
            />
          </Card>
        </div>
      )}
    </>
  );
}
