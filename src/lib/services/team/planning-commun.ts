/** Règles communes aux services du planning (C12-009 : planning.ts, 3 655 lignes, rangé par sujet). */
import { z } from "zod";
import { type DB } from "@/lib/db/pool";
import { contractWeek, paidAbsenceTenths } from "@/lib/team/hour-bank-absences";
import { dueWeeklyHours } from "@/lib/team/hr";
import { TIME_RE, CONTRACT_EXEMPT_ABSENCE_KINDS } from "@/lib/team/planning";
import { DomainError } from "@/lib/errors";
import { isCalendarDay, jourParis } from "@/lib/format/date-heure";

export class PlanningError extends DomainError {}
export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

export const isUuid = (v: string) => z.string().uuid().safeParse(v).success;
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
  .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année.");
export const time = z.string().regex(TIME_RE, "Heure au format HH:MM");

export const todayParis = () => jourParis();

/**
 * Heures attendues d'un salarié sur une semaine : contrat de chaque jour (avenant en milieu de semaine : C02-027), moins les
 * congés, maladies, formations… au même crédit que la bande d'heures (1/5 de semaine par jour, 5 jours au plus, jamais le
 * dimanche ; un congé du mercredi au dimanche ne dispense donc pas du lundi et du mardi, C02-029).
 * Null sans contrat cette semaine-là ; « inconnu » si la durée du contrat n'est pas saisie.
 */
export function weekDue(
  days: string[],
  contractOn: (day: string) => { weeklyHours: string | null; timeMeasure?: string | null } | undefined,
  absences: { date: string; kind: string; part: string }[],
): number | null | "inconnu" {
  const week = contractWeek(
    days.map((date) => {
      const c = contractOn(date),
        hours = dueWeeklyHours(c);
      return { date, weeklyMinutes: c && (hours ? Math.round(Number(hours) * 60) : null) };
    }),
  );
  if (week.unknown.size) return "inconnu";
  if (week.base === null) return null;
  const excused = paidAbsenceTenths(absences.filter((a) => CONTRACT_EXEMPT_ABSENCE_KINDS.has(a.kind)));
  return Math.max(0, week.base - Math.round([...excused].reduce((n, [d, t]) => n + week.credit(d, t), 0)));
}
