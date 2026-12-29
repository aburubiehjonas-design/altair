import type { EmargementRow } from "@/lib/services/team/emargement";
import { realDuration, type EmargementStatus } from "@/lib/team/emargement";
import { plannedVu } from "@/lib/team/planning";

/** `vu` : les horaires prévus affichés quand la ligne a été touchée. */
export type Draft = {
  mode: "hours" | "noshow" | "empty";
  start: string;
  end: string;
  pause: string;
  meal: boolean;
  vu?: string;
  day?: string;
};
export const STATUS_CLASS: Record<EmargementStatus, string> = {
  valide: "bg-success/12 text-success",
  absent_valide: "bg-surface-3 text-muted",
  a_traiter: "bg-warning/12 text-warning",
  pointage_a_valider: "bg-warning/12 text-warning",
  en_cours: "bg-info/12 text-info",
  en_retard: "bg-danger/12 text-danger",
  a_venir: "bg-surface-3 text-muted",
  sans_shift: "bg-danger/12 text-danger",
  annule: "bg-surface-3 text-muted",
};
export const hm = (t: string) => t.replace(":", "h");
export const dur = (m: number) => `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}`;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
export const field = "h-9 rounded-lg border border-border bg-field px-2 text-sm text-fg shadow-xs";

export function initialDraft(r: EmargementRow): Draft {
  const vu = r.planned ? plannedVu(r.planned) : undefined,
    day = r.day;
  if (r.real)
    return {
      vu,
      day,
      mode: "hours",
      start: r.real.start,
      end: r.real.end,
      pause: String(r.real.breakMinutes),
      meal: r.meals > 0 || r.mealTaken,
    };
  return {
    vu,
    day,
    mode: "empty",
    // Départ oublié : l'arrivée pointée est gardée, il ne reste que la fin à saisir.
    start: r.clocked.in?.time ?? r.planned?.start ?? "",
    end: r.planned?.end ?? "",
    pause: String(r.planned?.breakMinutes ?? 0),
    meal: r.meals > 0 || r.mealTaken,
  };
}
export const draftMinutes = (d: Draft) =>
  d.mode === "hours" && TIME_RE.test(d.start) && TIME_RE.test(d.end) && d.start !== d.end
    ? realDuration(d.start, d.end, Number(d.pause) || 0, d.day)
    : null;
