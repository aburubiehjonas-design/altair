import { UtensilsCrossed } from "lucide-react";
import { fmtHours, realWorkedMinutes, shiftColor, workedMinutes } from "@/lib/team/planning";
import { cn } from "@/components/ui/cn";
import { ShiftCard } from "./grid";
import { ValidatedMark } from "./validated-mark";
import { hm, deltaLabel } from "./format";

import type { PlanningClocked, PlanningShift, PlanningWeek } from "./types";

/** Cartes de shift et heures réalisées (validées, sinon pointées). Code déplacé de page.tsx (ARC-03, v0.621). */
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

  const card = (x: Shift) => {
    const real = realOf(x),
      planned = workedMinutes(x),
      col = shiftColor(x);
    const title = `${x.tag ? `${x.tag} · ` : ""}${hm(x.startTime)} - ${hm(x.endTime)}${x.breakMinutes ? `, pause ${x.breakMinutes} min` : ""}${x.meals ? ` · ${x.meals} repas` : ""}${x.note ? ` · ${x.note}` : ""}`;
    return (
      <ShiftCard
        key={x.id}
        shift={{
          id: x.id,
          date: x.date,
          startTime: x.startTime,
          endTime: x.endTime,
          breakMinutes: x.breakMinutes,
          tag: x.tag,
          employeeId: x.employeeId,
          team: x.team,
          validated: !!x.validatedAt,
          title,
          meals: x.meals,
        }}
        className={cn("block rounded-md border border-l-[3px] px-1.5 py-1 text-xs leading-tight", col.cls)}
      >
        <span className="flex items-center justify-between gap-1">
          <span className="truncate font-semibold">
            {x.tag ?? "Shift"}
            {x.meals > 0 && !x.noShow && (
              <span
                className="ml-1"
                role="img"
                aria-label={`${x.meals} repas sur place (avantage en nature)`}
                title={`${x.meals} repas sur place (avantage en nature)`}
                data-shift-meal
              >
                <UtensilsCrossed aria-hidden className="inline h-3.5 w-3.5 -mt-0.5" />
                {x.meals > 1 ? `×${x.meals}` : ""}
              </span>
            )}
          </span>
          {x.validatedAt &&
            (x.noShow ? (
              <span className="text-danger" title="Absent">
                absent
              </span>
            ) : (
              <ValidatedMark />
            ))}
        </span>
        <span className="num block">
          {hm(x.startTime)} - {hm(x.endTime)}
          {x.breakMinutes ? ` (${x.breakMinutes}mn)` : ""}
        </span>
        {real && !x.noShow && (
          <span
            className="mt-0.5 flex flex-wrap items-center gap-1"
            data-real
            title="Heures réelles (pointées ou validées)"
          >
            <span className="num rounded bg-surface/80 px-1">{real.label}</span>
            <span
              className={cn(
                "num rounded px-1 font-semibold text-white",
                real.minutes - planned === 0 ? "bg-success" : "bg-fg/80",
              )}
            >
              {deltaLabel(real.minutes - planned)}
            </span>
          </span>
        )}
      </ShiftCard>
    );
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
