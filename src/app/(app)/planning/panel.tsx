import Link from "next/link";
import { X } from "lucide-react";
import { DAY_LABELS, absenceLabel, shortDate } from "@/lib/team/planning";
import { Card, CardTitle, buttonClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { DialogKeyboard } from "@/components/ui/dialog-keyboard";
import { AbsenceEditor, BulkDeleteForm, ShiftEditor, ValidationForm } from "./editors";
import { PART } from "./format";
import type { absenceSuites } from "@/lib/services/team/planning-absence-suite";
import type { LeaveRule } from "./holiday-hint";

import type { PlanningClocked, PlanningShift, PlanningTemplates, PlanningWeek } from "./types";

/** Fenêtre ouverte par-dessus la grille (shift, absence, suppression en série). Code déplacé de page.tsx (ARC-03, v0.621). */
export function planningPanel({
  bulk,
  canManage,
  closeHref,
  c,
  w,
  shownTeams,
  editShift,
  addFor,
  absFor,
  suites,
  editDate,
  employees,
  templates,
  today,
  clocked,
}: {
  bulk: boolean;
  canManage: boolean;
  closeHref: string;
  c: { leaveRule: LeaveRule; establishmentId: string; vue: "jour" | "semaine" | "heures" | "mois" };
  w: PlanningWeek;
  shownTeams: string[];
  editShift: PlanningShift | undefined;
  addFor: string | null;
  absFor: PlanningWeek["rows"][number] | undefined;
  suites: Awaited<ReturnType<typeof absenceSuites>> | undefined;
  editDate: string;
  employees: { id: string; name: string; team: string }[];
  templates: PlanningTemplates;
  today: string;
  clocked: PlanningClocked;
}) {
  const pointe = editShift ? clocked?.get(`${editShift.employeeId}|${editShift.date}`)?.label : undefined;
  const modal = (title: string, body: React.ReactNode, wide = false) => (
    <div
      className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-fg/15 p-4 pt-[8vh]"
      data-planning-modal
    >
      {/* Annoncée comme une fenêtre, Échap la ferme et Tab y reste : le clavier partait dans la grille cachée derrière. */}
      <Card
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cn("w-full", wide ? "max-w-4xl" : "max-w-2xl")}
      >
        <DialogKeyboard />
        <CardTitle
          action={
            <Link
              href={closeHref}
              scroll={false}
              aria-label="Fermer"
              className="rounded p-1 text-muted hover:bg-surface-2 hover:text-fg"
            >
              <X className="h-4 w-4" />
            </Link>
          }
        >
          {title}
        </CardTitle>
        {body}
      </Card>
    </div>
  );
  const panel = bulk
    ? modal(
        "Supprimer des shifts sur plusieurs personnes",
        <BulkDeleteForm
          c={c}
          employees={w.rows
            .filter((r) => shownTeams.includes(r.employee.team))
            .map((r) => ({
              id: r.employee.id,
              name: `${r.employee.firstName} ${r.employee.lastName}`,
              team: r.employee.team,
            }))}
          days={w.days.map((d, i) => ({ date: d, label: `${DAY_LABELS[i]} ${shortDate(d)}` }))}
        />,
        true,
      )
    : canManage && (editShift || addFor || absFor)
      ? modal(
          editShift
            ? "Modifier le shift"
            : absFor
              ? `Repos ou absence · ${absFor.employee.firstName} ${absFor.employee.lastName}`
              : "Nouveau shift",
          absFor ? (
            <AbsenceEditor
              c={c}
              employee={{ id: absFor.employee.id, name: absFor.employee.firstName }}
              date={editDate}
              existing={absFor.absences
                .filter((a) => a.date === editDate)
                .map((a) => ({
                  id: a.id,
                  label: `${absenceLabel(a.kind)}${PART[a.part] ?? ""}`,
                  suite: suites?.get(a.id),
                }))}
            />
          ) : (
            <>
              {c.vue !== "semaine" && addFor && !addFor.startsWith("equipe:") && (
                <Link
                  href={`${closeHref}&absence=${addFor}&date=${editDate}`}
                  scroll={false}
                  className={buttonClass("secondary", "sm") + " mb-3"}
                >
                  Poser un repos ou une absence
                </Link>
              )}
              {editShift?.validatedAt && (
                <p className="mb-3 text-sm text-muted" data-testid="shift-validated">
                  Shift validé : vous pouvez le modifier ou le supprimer directement. Les nouveaux horaires remplacent
                  ses heures réelles (paie) et chaque changement est noté au journal.
                </p>
              )}
              <ShiftEditor
                c={c}
                employees={employees}
                teams={w.teams}
                shift={editShift}
                templates={templates.map((t) => ({
                  id: t.id,
                  name: t.name,
                  startTime: t.startTime,
                  endTime: t.endTime,
                  team: t.team,
                }))}
                defaults={
                  addFor
                    ? addFor.startsWith("equipe:")
                      ? { team: addFor.slice(7), date: editDate }
                      : { employeeId: addFor, date: editDate }
                    : undefined
                }
              />
              {editShift && editShift.employeeId && editShift.date <= today && (
                <div className="mt-4">
                  {!editShift.validatedAt && pointe && (
                    <p className="mb-3 rounded-xl bg-wait-soft px-3 py-2 text-sm" data-panel-clocked>
                      Pointé ce jour-là : <b className="num">{pointe}</b>. Les heures proposées plus bas sont celles du
                      planning, corrigez-les si besoin.
                    </p>
                  )}
                  <ValidationForm c={c} shift={{ ...editShift, validated: !!editShift.validatedAt }} />
                </div>
              )}
            </>
          ),
        )
      : null;
  return panel;
}
