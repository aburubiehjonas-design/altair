import { Check } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { dayTasks } from "@/lib/services/steering/tasks";
import { describeTaskRule, taskCategoryLabel } from "@/lib/ops/rules";
import { Alert, Badge, Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { CancelForm } from "../haccp/cancel-form";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { fmtTime } from "@/lib/format/date-heure";
import { cancelCompletionAction } from "./actions";
import { DoneButton } from "./done-button";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Tâches du jour" };

export default async function TasksTodayPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("tasks.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const canDo = hasPermission(s.ctx, "tasks.do"),
    canManage = hasPermission(s.ctx, "tasks.manage");
  const d = est ? await dayTasks(s.ctx, est.id) : null;
  const todo = d ? d.tasks.filter((t) => !t.completion) : [];
  const done = d ? d.tasks.filter((t) => t.completion) : [];
  const dateLabel = new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(new Date());
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Opérations"
        title="Tâches du jour"
        description={`${dateLabel.charAt(0).toUpperCase()}${dateLabel.slice(1)} : ce qui est prévu, avec l'heure limite. Chaque tâche cochée garde l'heure et la personne.`}
        actions={
          <EstablishmentPicker action="/taches" establishments={scope.establishments} selected={est?.id ?? ""} />
        }
      />
      {!est || !d ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : !d.tasks.length ? (
        <EmptyState
          title="Aucune tâche prévue aujourd'hui"
          action={
            canManage ? (
              <Link href={`/taches/gestion?e=${est.id}`} className="text-sm text-accent hover:underline">
                Prévoir des tâches
              </Link>
            ) : undefined
          }
        >
          Les tâches récurrentes (commandes, poubelles, inventaire, détartrage…) se prévoient dans « Tâches prévues ».
        </EmptyState>
      ) : (
        <div className="max-w-3xl space-y-6">
          {d.late > 0 ? (
            <Alert tone="danger" title={`${pluriel(d.late, "tâche")} en retard`} />
          ) : todo.length === 0 ? (
            <Alert tone="success" title="Toutes les tâches du jour sont faites." />
          ) : null}
          {todo.length > 0 && (
            <Card className="min-w-0">
              <h2 className="mb-4 text-body font-semibold leading-snug text-fg">À faire ({todo.length})</h2>
              <ul className="space-y-3">
                {todo.map(({ task: t, assignee, late, mine }) => (
                  <li
                    key={t.id}
                    className={`flex items-start gap-3 rounded-xl border p-4 ${late ? "border-danger/30 bg-danger/8" : "border-border bg-surface-2/60"}`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-fg">{t.title}</p>
                      <p className="text-xs text-muted">
                        {t.dueTime ? (
                          <span className={late ? "font-semibold text-danger" : ""}>
                            Avant {t.dueTime.replace(":", " h ")}
                            {late ? " : en retard" : ""}
                          </span>
                        ) : (
                          "Dans la journée"
                        )}{" "}
                        · {taskCategoryLabel(t.category)}
                      </p>
                      {assignee ? (
                        <p className="mt-1">
                          <Badge tone={mine ? "accent" : "neutral"}>{mine ? "Pour vous" : assignee}</Badge>
                        </p>
                      ) : t.team ? (
                        <p className="mt-1">
                          <Badge tone="neutral">Équipe {t.team}</Badge>{" "}
                          <Link href={`/service?e=${est.id}`} className="text-xs text-accent hover:underline">
                            qui est de service ?
                          </Link>
                        </p>
                      ) : null}
                      {t.instructions && (
                        <details className="mt-1 text-xs">
                          <summary className="cursor-pointer text-muted">Consignes</summary>
                          <p className="mt-1 whitespace-pre-line">{t.instructions}</p>
                        </details>
                      )}
                    </div>
                    {canDo && <DoneButton taskId={t.id} title={t.title} photoRequired={t.photoRequired} />}
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {done.length > 0 && (
            <Card className="min-w-0">
              <h2 className="mb-4 text-body font-semibold leading-snug text-fg">Faites ({done.length})</h2>
              <ul className="divide-y divide-border">
                {done.map(({ task: t, completion: c }) => (
                  <li key={t.id} className="flex items-start gap-3 py-3 text-sm">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-success">
                        <Check aria-hidden className="inline h-4 w-4 -mt-0.5 shrink-0" /> {t.title}
                      </p>
                      <p className="text-xs text-muted">
                        {fmtTime(c!.doneAt)} · {c!.by}
                        {c!.comment && ` · ${c!.comment}`} · {describeTaskRule(t, t.dueTime)}
                        {c!.hasPhoto && (
                          <>
                            {" "}
                            ·{" "}
                            <a
                              href={`/taches/photo/${c!.id}`}
                              target="_blank"
                              rel="noreferrer"
                              className="text-accent hover:underline"
                            >
                              photo
                            </a>
                          </>
                        )}
                      </p>
                    </div>
                    {canManage && <CancelForm id={c!.id} action={cancelCompletionAction} />}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      )}
    </>
  );
}
