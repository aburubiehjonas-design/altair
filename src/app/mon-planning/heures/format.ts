import type { MyClockDay } from "@/lib/services/team/my-clock-days";
import { pluriel } from "@/lib/format/pluriel";
import { fmtHours } from "@/lib/team/planning";

/** « +3h », « −1h30 », « 0h » : écart ou solde signé, à la minute. */
export const signedHours = (min: number) => (min > 0 ? `+${fmtHours(min)}` : fmtHours(min));

/** Ce que le salarié doit savoir de cette journée, en phrases. */
export function punchNotes(d: MyClockDay): string[] {
  const breaks = d.validated ? d.validated.breakMinutes : d.sessions.reduce((n, x) => n + x.breakMinutes, 0);
  return [
    ...(breaks ? [`Pause : ${fmtHours(breaks)}`] : []),
    ...(d.running ? ["En cours"] : []),
    ...(d.validated
      ? [
          d.validated.hours.length
            ? `Validé par votre responsable : ${d.validated.hours.join(" et ").replaceAll(":", "h")}`
            : "Absence constatée par votre responsable",
        ]
      : d.issues),
    ...(d.waiting
      ? [`${pluriel(d.waiting, "pointage fait", "pointages faits")} sans réseau, à valider par votre responsable`]
      : []),
    ...(d.added ? [`${pluriel(d.added, "pointage saisi", "pointages saisis")} par votre responsable`] : []),
    ...(d.removed ? [`${pluriel(d.removed, "pointage retiré", "pointages retirés")} par votre responsable`] : []),
  ];
}
