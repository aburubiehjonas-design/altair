import { fmtHours, realWorkedMinutes, workedMinutes } from "@/lib/team/planning";
import { hm } from "./format";
import type { WeekShiftData } from "./week-row";

import type { PlanningClocked, PlanningShift, PlanningWeek } from "./types";

/** Données des cartes de shift et heures réalisées (validées, sinon pointées). Code déplacé de page.tsx (ARC-03, v0.621). */
export function shiftHelpers({
  allShifts,
  clocked,
  w,
}: {
  allShifts: PlanningShift[];
  clocked: PlanningClocked;
  w: PlanningWeek;
}) {
  type Shift = PlanningShift;
  /** Heures réelles d'un shift : validées, sinon pointées ce jour-là (seulement s'il n'y a qu'un shift ce jour, et pour les rôles qui voient la pointeuse). */
  const realOf = (x: Shift): { label: string; minutes: number } | null => {
    if (x.validatedAt) {
      if (x.noShow) return { label: "Absent", minutes: 0 };
      const m = realWorkedMinutes(x);
      return x.actualStart && x.actualEnd && m !== null
        ? { label: `${hm(x.actualStart)} - ${hm(x.actualEnd)}`, minutes: m }
        : null;
    }
    if (!x.employeeId || !clocked) return null;
    const same = allShifts.filter((y) => y.employeeId === x.employeeId && y.date === x.date);
    const c0 = clocked.get(`${x.employeeId}|${x.date}`);
    if (!c0 || same.length !== 1 || c0.minutes === null) return null;
    return {
      label: c0.label
        .replace(/(\d{2}):(\d{2})/g, (_m, h: string, mm: string) => `${Number(h)}h${mm}`)
        .replace(/–/g, " - "),
      minutes: c0.minutes,
    };
  };
  /**
   * Heures réalisées de la semaine : journée entièrement validée, sinon pointée (même règle que la paie, `chooseDayMinutes`,
   * RH-15 v0.542 ; le planning non confirmé n'y est pas compté puisqu'il s'agit d'heures réalisées).
   */
  const workedWeek = (empId: string) =>
    w.days.reduce((n, d) => {
      const sh = allShifts.filter((x) => x.employeeId === empId && x.date === d);
      if (sh.length && sh.every((x) => x.validatedAt))
        return n + sh.reduce((t, x) => t + (realWorkedMinutes(x) ?? 0), 0);
      return n + (clocked?.get(`${empId}|${d}`)?.minutes ?? 0);
    }, 0);

  /** Données d'une carte de la vue Semaine, dessinée par `WeekShift` (week-row.tsx). */
  const card = (x: Shift): WeekShiftData => {
    const real = x.noShow ? null : realOf(x);
    return {
      id: x.id,
      date: x.date,
      start: x.startTime,
      end: x.endTime,
      team: x.team,
      ...(x.breakMinutes && { pause: x.breakMinutes }),
      ...(x.tag && { tag: x.tag }),
      ...(x.color && { color: x.color }),
      ...(x.meals && { meals: x.meals }),
      ...(x.note && { note: x.note }),
      ...(x.validatedAt && { validated: true as const }),
      ...(x.noShow && { noShow: true as const }),
      ...(real && { real: { label: real.label, delta: real.minutes - workedMinutes(x) } }),
    };
  };

  /** Heures réellement pointées (pointeuse), dans la vue Jour : seulement pour les rôles qui voient la pointeuse. */
  const clockedLine = (empId: string, d: string) => {
    const c0 = clocked?.get(`${empId}|${d}`);
    if (!c0) return null;
    return (
      <p
        className="num text-xs leading-tight text-muted"
        data-clocked
        title="Heures réellement pointées (visible des responsables seulement)"
      >
        Pointé {c0.label}
        {c0.minutes !== null ? ` · ${fmtHours(c0.minutes)}` : ""}
      </p>
    );
  };
  return { workedWeek, card, clockedLine };
}
