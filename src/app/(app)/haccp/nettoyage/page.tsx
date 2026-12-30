import { pageDemandee } from "@/lib/format/pagination";
import { entryNote } from "@/lib/haccp/offline-time";
import type { Metadata } from "next";
import Link from "next/link";
import { Camera } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { cleaningPlan } from "@/lib/services/haccp/haccp-nettoyage-plan";
import { countCleaningRecords, listCleaningRecords } from "@/lib/services/haccp/haccp-nettoyage-releves";
import { cleaningFrequencyLabel } from "@/lib/haccp/rules";
import { Badge, Card, CardTitle, EmptyState, PageHeader, buttonClass, tableClass } from "@/components/ui/primitives";
import { Pager } from "@/components/ui/pager";
import { PhoneMore } from "@/components/ui/phone-more";
import { ActionForm } from "@/components/ui/action-form";
import { todayParis } from "@/lib/web/scope";
import { loadScope } from "../../scope-data";
import { cancelCleaningAction, cleaningPresetAction } from "../actions";
import { CancelForm } from "../cancel-form";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { fmtDateTime } from "@/lib/format/date-heure";
import { CleaningForm } from "./cleaning-form";

export const metadata: Metadata = { title: "Plan de nettoyage" };
/** Lignes d'historique par page : 14 jours d'une grande cuisine font des milliers de lignes (tour 245 : 85 000 éléments). */
const PAGE_SIZE = 50;
const minus = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

export default async function CleaningPage({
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
  const periode = { from: minus(today, 13), to: today };
  const [plan, total] = est
    ? await Promise.all([cleaningPlan(s.ctx, est.id), countCleaningRecords(s.ctx, est.id, periode)])
    : [[], 0];
  const { page, pages, debut } = pageDemandee(sp.p, total, PAGE_SIZE);
  const history = est ? await listCleaningRecords(s.ctx, [est.id], periode, undefined, PAGE_SIZE, debut) : [];
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Plan de nettoyage"
        description="Cochez ce qui est fait. Photo si besoin."
        actions={
          <>
            <EstablishmentPicker
              action="/haccp/nettoyage"
              establishments={scope.establishments}
              selected={est?.id ?? ""}
            />
            {canManage && est && (
              <Link href={`/haccp/nettoyage/plan?e=${est.id}`} className={`${buttonClass("secondary")} self-end`}>
                Modifier le plan
              </Link>
            )}
          </>
        }
      />
      {!est ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : !plan.length ? (
        <EmptyState title="Aucun plan de nettoyage">
          {canManage ? (
            <div className="mt-3 space-y-3">
              <ActionForm
                action={cleaningPresetAction}
                hidden={{ establishmentId: est.id }}
                submit="Créer un plan type (cuisine, plonge, salle, sanitaires)"
              />
              <Link href={`/haccp/nettoyage/plan?e=${est.id}`} className="text-sm text-accent hover:underline">
                ou créer le plan vous-même
              </Link>
            </div>
          ) : (
            "Demandez à votre responsable de créer le plan de nettoyage."
          )}
        </EmptyState>
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="mx-auto w-full max-w-xl md:max-w-none lg:max-w-5xl">
            {canRecord ? (
              <CleaningForm
                establishmentId={est.id}
                zones={plan.map((z) => ({
                  id: z.zone.id,
                  name: z.zone.name,
                  tasks: z.tasks.map((t) => ({
                    id: t.id,
                    name: t.name,
                    method: t.method,
                    frequency: cleaningFrequencyLabel(t.frequency),
                    due: t.due,
                    late: t.late,
                    dueBy: t.due ? t.limit : t.dueBy,
                    last: t.lastDoneAt ? `${fmtDateTime(t.lastDoneAt)} par ${t.lastBy}` : null,
                  })),
                }))}
              />
            ) : (
              <p className="text-sm text-muted">Consultation seule.</p>
            )}
          </div>
          <Card id="registre" className="scroll-mt-20 xl:self-start">
            <CardTitle hint="14 derniers jours">Historique</CardTitle>
            {!history.length ? (
              <EmptyState title="Aucun nettoyage enregistré">Rien pour l&apos;instant.</EmptyState>
            ) : (
              <>
                {/* Appli HACCP, tour 2 : une ligne par nettoyage au téléphone (« Fait par » était hors de l'écran). */}
                <PhoneMore key={page} count={history.length} tablet partout>
                  <ul className="divide-y divide-border sm:hidden" data-cleaning-list>
                    {history.map(({ record: r, task, zone, by, hasPhoto }) => (
                      <li key={r.id} className={`py-2 ${r.cancelledAt ? "ligne-annulee" : ""}`}>
                        <div className="flex items-baseline justify-between gap-3">
                          <p className="min-w-0 font-medium text-fg">{task}</p>
                          <p className="num shrink-0 text-xs text-muted">{fmtDateTime(r.doneAt)}</p>
                        </div>
                        {/* C01-261 : « Annuler » à côté du détail, sans prendre une ligne à lui seul. */}
                        <div className="flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-xs text-muted">{[zone, by, r.comment].filter(Boolean).join(" · ")}</p>
                            {entryNote(r.doneAt, r.createdAt) && (
                              <p className="text-xs text-warning first-letter:uppercase">
                                {entryNote(r.doneAt, r.createdAt)}
                              </p>
                            )}
                            {r.cancelledAt && (
                              <p className="text-xs">
                                <Badge>Annulé</Badge> {r.cancelReason}
                              </p>
                            )}
                            {hasPhoto && (
                              <a
                                href={`/haccp/nettoyage/photo/${r.id}`}
                                target="_blank"
                                rel="noopener"
                                className="inline-flex min-h-11 items-center gap-1 text-xs font-semibold text-accent underline underline-offset-2"
                              >
                                <Camera className="h-3.5 w-3.5" aria-hidden />
                                photo
                              </a>
                            )}
                          </div>
                          {canManage && !r.cancelledAt && (
                            <CancelForm
                              id={r.id}
                              action={cancelCleaningAction}
                              quoi={`${task}, ${fmtDateTime(r.doneAt)}`}
                            />
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                  <div className="hidden overflow-x-auto sm:block">
                    <table className={tableClass}>
                      <thead>
                        <tr>
                          <th>Date et heure</th>
                          <th>Poste</th>
                          <th>
                            <span className="sr-only">Actions</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {history.map(({ record: r, task, zone, by, hasPhoto }) => (
                          <tr key={r.id} className={r.cancelledAt ? "ligne-annulee" : undefined}>
                            <td className="num whitespace-nowrap">
                              {fmtDateTime(r.doneAt)}
                              <p className="text-xs font-normal text-muted">par {by}</p>
                            </td>
                            <td>
                              {task}
                              {hasPhoto && (
                                <a
                                  href={`/haccp/nettoyage/photo/${r.id}`}
                                  target="_blank"
                                  rel="noopener"
                                  className="ml-2 inline-flex items-center gap-1 text-xs font-semibold text-accent underline underline-offset-2"
                                  data-cleaning-photo-link
                                >
                                  <Camera className="h-3.5 w-3.5" aria-hidden />
                                  photo
                                </a>
                              )}
                              <p className="text-xs text-muted">
                                {zone}
                                {r.comment ? ` · ${r.comment}` : ""}
                              </p>
                              {entryNote(r.doneAt, r.createdAt) && (
                                <p className="text-xs text-warning first-letter:uppercase">
                                  {entryNote(r.doneAt, r.createdAt)}
                                </p>
                              )}
                              {r.cancelledAt && (
                                <p className="text-xs">
                                  <Badge>Annulé</Badge> {r.cancelReason}
                                </p>
                              )}
                            </td>
                            <td className="text-right">
                              {canManage && !r.cancelledAt && (
                                <CancelForm
                                  id={r.id}
                                  action={cancelCleaningAction}
                                  quoi={`${task}, ${fmtDateTime(r.doneAt)}`}
                                />
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </PhoneMore>
                <Pager
                  className="mt-4"
                  page={page}
                  pages={pages}
                  label="Pages de l'historique"
                  href={(n) => `/haccp/nettoyage?e=${est.id}${n > 1 ? `&p=${n}` : ""}#registre`}
                />
              </>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
