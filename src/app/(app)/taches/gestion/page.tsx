import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { assignableUsers, listTasks } from "@/lib/services/steering/tasks";
import { establishmentTeams } from "@/lib/services/reservations/service-day";
import { TASK_CATEGORIES, TASK_FREQUENCIES, WEEKDAYS, describeTaskRule, taskCategoryLabel } from "@/lib/ops/rules";
import { Badge, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { ArchiveTaskButton } from "./archive-button";
import { TaskForm, type TaskInitial } from "./task-form";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Tâches prévues" };
const blank: TaskInitial = {
  title: "",
  instructions: "",
  category: "cuisine",
  frequency: "daily",
  weekdays: [],
  monthDay: "",
  onceDate: "",
  dueTime: "",
  assigneeUserId: "",
  team: "",
  photoRequired: false,
};

export default async function TaskAdminPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const s = await requirePage("tasks.view");
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const canManage = hasPermission(s.ctx, "tasks.manage");
  const [rows, users, teams] = est
    ? await Promise.all([
        listTasks(s.ctx, est.id, { includeArchived: true }),
        canManage ? assignableUsers(s.ctx) : [],
        establishmentTeams(s.ctx, est.id),
      ])
    : [[], [], []];
  const editing = typeof sp.edit === "string" ? rows.find((r) => r.task.id === sp.edit)?.task : undefined;
  const initial: TaskInitial = editing
    ? {
        id: editing.id,
        title: editing.title,
        instructions: editing.instructions ?? "",
        category: editing.category,
        frequency: editing.frequency,
        weekdays: editing.weekdays ?? [],
        monthDay: editing.monthDay ? String(editing.monthDay) : "",
        onceDate: editing.onceDate ?? "",
        dueTime: editing.dueTime ?? "",
        assigneeUserId: editing.assigneeUserId ?? "",
        team: editing.team ?? "",
        photoRequired: editing.photoRequired,
      }
    : blank;
  const active = rows.filter((r) => !r.task.archivedAt),
    archived = rows.filter((r) => r.task.archivedAt);
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Opérations"
        title="Tâches prévues"
        description="Tâches récurrentes de l'établissement : tous les jours, certains jours, une fois par mois ou une seule fois, avec une heure limite et, si besoin, une personne désignée."
        actions={
          <EstablishmentPicker
            action="/taches/gestion"
            establishments={scope.establishments}
            selected={est?.id ?? ""}
          />
        }
      />
      {!est ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
          {canManage && (
            <Card className="min-w-0 xl:self-start">
              <CardTitle>{editing ? "Modifier la tâche" : "Nouvelle tâche"}</CardTitle>
              <TaskForm
                key={editing?.id ?? "new"}
                establishmentId={est.id}
                initial={initial}
                frequencies={TASK_FREQUENCIES}
                categories={TASK_CATEGORIES}
                weekdays={WEEKDAYS}
                users={users}
                teams={teams}
              />
              {editing && (
                <Link
                  href={`/taches/gestion?e=${est.id}`}
                  className="mt-3 inline-block text-xs text-muted hover:text-fg"
                >
                  Annuler la modification
                </Link>
              )}
            </Card>
          )}
          <Card className="min-w-0 xl:self-start">
            <CardTitle hint={`${pluriel(active.length, "active")}`}>Tâches</CardTitle>
            {!active.length ? (
              <EmptyState title="Aucune tâche prévue">
                Ajoutez par exemple : commande boucher le lundi et le jeudi avant 10 h, sortir les poubelles tous les
                soirs, inventaire le dernier jour du mois.
              </EmptyState>
            ) : (
              <ul className="divide-y divide-border">
                {active.map(({ task: t, assignee }) => (
                  <li key={t.id} className="flex items-start gap-3 py-3 text-sm">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{t.title}</p>
                      <p className="text-xs text-muted">
                        {describeTaskRule(t, t.dueTime)} · {taskCategoryLabel(t.category)}
                      </p>
                      {(assignee || t.team || t.photoRequired) && (
                        <p className="mt-1 flex flex-wrap gap-1">
                          {assignee && <Badge>{assignee}</Badge>}
                          {!assignee && t.team && <Badge tone="accent">Équipe {t.team} (selon le planning)</Badge>}
                          {t.photoRequired && <Badge>Photo exigée</Badge>}
                        </p>
                      )}
                    </div>
                    {canManage && (
                      <div className="flex shrink-0 items-center gap-1">
                        <Link
                          href={`/taches/gestion?e=${est.id}&edit=${t.id}`}
                          className="inline-flex h-8 items-center rounded-btn px-2.5 text-meta font-semibold text-accent hover:bg-accent-soft"
                        >
                          Modifier
                        </Link>
                        <ArchiveTaskButton id={t.id} archived={false} />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {archived.length > 0 && (
              <details className="mt-4 text-sm">
                <summary className="cursor-pointer text-muted">Archivées ({archived.length})</summary>
                <ul className="mt-2 space-y-2">
                  {archived.map(({ task: t }) => (
                    <li key={t.id} className="flex items-center justify-between gap-3 opacity-70">
                      <span>{t.title}</span>
                      {canManage && <ArchiveTaskButton id={t.id} archived />}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
