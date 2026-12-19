import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listCompletions } from "@/lib/services/steering/tasks";
import { todayParis } from "@/lib/web/scope";
import { Badge, Card, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { CancelForm } from "../../haccp/cancel-form";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { fmtDateTime } from "@/lib/format/date-heure";
import { cancelCompletionAction } from "../actions";

export const metadata: Metadata = { title: "Historique des tâches" };
const minus = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

export default async function TaskHistoryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("tasks.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const canManage = hasPermission(s.ctx, "tasks.manage");
  const today = todayParis();
  const rows = est ? await listCompletions(s.ctx, est.id, { from: minus(today, 30), to: today }) : [];
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Opérations"
        title="Historique des tâches"
        description="Tâches cochées sur les 30 derniers jours, avec l'heure et la personne."
        actions={
          <EstablishmentPicker
            action="/taches/historique"
            establishments={scope.establishments}
            selected={est?.id ?? ""}
          />
        }
      />
      <Card>
        {!rows.length ? (
          <EmptyState title="Aucune tâche cochée">Donnée manquante.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className={tableClass}>
              <thead>
                <tr>
                  <th>Fait le</th>
                  <th>Tâche</th>
                  <th>Heure limite</th>
                  <th>Fait par</th>
                  <th>Commentaire</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ c, title, dueTime, by }) => (
                  <tr key={c.id} className={c.cancelledAt ? "opacity-50" : undefined}>
                    <td className="num whitespace-nowrap">{fmtDateTime(c.doneAt)}</td>
                    <td>{title}</td>
                    <td className="num">{dueTime ?? "—"}</td>
                    <td className="text-xs">{by}</td>
                    <td className="text-xs">
                      {c.comment}
                      {c.cancelledAt && (
                        <p>
                          <Badge>annulé</Badge> {c.cancelReason}
                        </p>
                      )}
                    </td>
                    <td className="text-right">
                      {canManage && !c.cancelledAt && <CancelForm id={c.id} action={cancelCompletionAction} />}
                    </td>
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
