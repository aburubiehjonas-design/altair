/** Document unique : actions à mener et éléments retirés du brouillon. */
import { actionStatusLabel, hazardLabel } from "@/lib/compliance/duerp";
import { removedFromDuerp } from "@/lib/services/compliance/compliance-duerp-saisie";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle } from "@/components/ui/primitives";
import { completeAction, restoreRiskAction, restoreUnitAction } from "./actions";
import { pluriel } from "@/lib/format/pluriel";
import { LongList } from "../../administratif/long-list";
import { opener, small } from "./styles";
import { fr, type Duerp } from "./duerp-commun";

/** Actions de prévention à mener, toutes unités réunies : la plus urgente d'abord, terminée en un geste. */
export function ActionsCard({ d, manage, gone }: { d: Duerp; manage: boolean; gone: ReadonlyMap<string, string> }) {
  const open = d.units
    .flatMap((u) => u.risks.map((r) => ({ ...r, unit: u.name })))
    .filter((r) => r.plannedAction && r.actionStatus !== "faite")
    .sort((a, b) => (a.actionDue ?? "9999").localeCompare(b.actionDue ?? "9999"));
  if (!open.length) return null;
  return (
    <Card id="actions" className="mb-5 scroll-mt-24" data-duerp-actions>
      <CardTitle hint="De la plus urgente à la plus lointaine">Actions à mener ({open.length})</CardTitle>
      <LongList
        first={5}
        rows={open.map((r) => (
          <li
            key={r.id}
            className="flex flex-col gap-2 py-2.5 text-sm sm:flex-row sm:items-center sm:justify-between"
            data-duerp-action={r.plannedAction}
          >
            <div className="min-w-0">
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium">
                <span className="min-w-0 break-words">{r.plannedAction}</span>
                {r.late && <Badge tone="danger">En retard</Badge>}
              </p>
              <p className="break-words text-xs text-muted">
                {[
                  r.unit,
                  r.situation,
                  r.actionOwner,
                  r.actionDue ? `pour le ${fr(r.actionDue)}` : "sans date",
                  actionStatusLabel(r.actionStatus).toLowerCase(),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              {gone.has(r.id) && (
                <p className="mt-1 text-xs text-warning" data-owner-gone>
                  {gone.get(r.id)} n&apos;est plus dans l&apos;équipe.{" "}
                  <a href={`#unite-${r.unitId}`} className="font-medium underline">
                    Changer le responsable
                  </a>
                </p>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {manage && (
                <ActionForm
                  action={completeAction}
                  hidden={{ id: r.id }}
                  submit="Marquer terminée"
                  buttonClass={small}
                />
              )}
            </div>
          </li>
        ))}
      />
    </Card>
  );
}

/** Retirés par erreur : l'évaluation et l'action reviennent telles quelles. */
export function RemovedCard({ removed }: { removed: Awaited<ReturnType<typeof removedFromDuerp>> }) {
  const rows = [
    ...removed.units.map((u) => ({
      id: u.id,
      at: u.at!,
      title: u.name,
      detail: `unité de travail, ${pluriel(u.risks, "risque")}`,
      action: restoreUnitAction,
    })),
    ...removed.risks.map((r) => ({
      id: r.id,
      at: r.at!,
      title: r.situation,
      detail: `${hazardLabel(r.hazard)} · ${r.unit}`,
      action: restoreRiskAction,
    })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());
  if (!rows.length) return null;
  return (
    <Card className="mb-5" data-duerp-removed>
      <details>
        <summary className={opener}>Retirés du brouillon ({rows.length})</summary>
        <LongList
          first={5}
          rows={rows.map((r) => (
            <li
              key={r.id}
              className="flex flex-col gap-2 py-2.5 text-sm sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <p className="break-words font-medium">{r.title}</p>
                <p className="break-words text-xs text-muted">
                  {r.detail} · retiré le {r.at.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}
                </p>
              </div>
              <ActionForm action={r.action} hidden={{ id: r.id }} submit="Remettre" buttonClass={small} />
            </li>
          ))}
        />
      </details>
    </Card>
  );
}
