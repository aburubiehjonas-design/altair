/** Semaine du planning : alertes par salarié (durées et repos HCR, titre de travail, prévenance, contrat). Aucune lecture en base. */
import { pluriel } from "@/lib/format/pluriel";
import {
  type ComplianceAlert,
  checkEmployeeWeek,
  shortNoticeDays,
  publishedForTeam,
  weekDates,
} from "@/lib/team/planning";
import { weekContract, workRegime } from "@/lib/team/heures-legales";
import { employeeWorkPermits, currentWorkPermit } from "@/lib/team/work-permits";
import type { LecturesSemaine, indisponibilites, semainesAvant } from "@/lib/services/team/planning-semaine-lectures";
import type { LigneSalarie } from "@/lib/services/team/planning-semaine-salaries";

/** Contrats où un salarié a souvent moins de 18 ans. */
const YOUNG_CONTRACTS = ["apprentissage", "professionnalisation", "stage"];

/**
 * Audit RH v0.631 (P1-2) : date à contrôler pour le titre de travail. null = rien à contrôler (aucun titre saisi, ou titre
 * sans fin comme la carte de résident) ; "" = titre attendu mais pas encore reçu ; sinon la fin de validité.
 */
export function permitCheck(e: Parameters<typeof employeeWorkPermits>[0]): string | null {
  const cur = currentWorkPermit(employeeWorkPermits(e));
  if (!cur) return null;
  if (cur.pending) return "";
  return cur.expiry ?? null;
}

export function alertesSemaine(
  rows: LigneSalarie[],
  s: {
    monday: string;
    week: LecturesSemaine["week"];
    weekShifts: LecturesSemaine["shiftRows"];
    absences: LecturesSemaine["allAbsences"];
    idleShifts: LecturesSemaine["idleShifts"];
    previousWeeks: Awaited<ReturnType<typeof semainesAvant>>;
    places?: ReadonlyMap<string, string>;
    availabilityRows: Awaited<ReturnType<typeof indisponibilites>>;
  },
): ComplianceAlert[] {
  const { monday, week, weekShifts, absences, idleShifts, previousWeeks, availabilityRows } = s;
  const alerts: ComplianceAlert[] = [];
  for (const r of rows) {
    const own = weekContract(weekDates(monday).map((d) => r.contractByDay[d]));
    alerts.push(
      ...checkEmployeeWeek(r.employee.id, r.employee.team, monday, weekShifts, absences, {
        idle: idleShifts,
        places: s.places,
        regime: workRegime(r.contract),
        birthDate: r.employee.birthDate,
        previousWeeksMinutes: [...previousWeeks(r.employee.id)],
        ...own,
        workPermitExpiry: permitCheck(r.employee),
        availability: availabilityRows.filter((a) => a.employeeId === r.employee.id),
      }),
    );
    // RHP-24 (v0.598) : une seule convention avec la pointeuse (journée de service jusqu'à 5 h) ; un shift qui commence
    // avant 3 h appartient à la nuit de la veille ; entre 3 h et 5 h, c'est une ouverture (Pointeuse, tours 17 à 19).
    for (const s of r.shifts)
      if (s.startTime < "03:00")
        alerts.push({
          employeeId: r.employee.id,
          date: s.date,
          level: "warning",
          message: `Shift du ${s.date.split("-").reverse().slice(0, 2).join("/")} qui commence à ${s.startTime.slice(0, 5)} : la pointeuse le compte dans la nuit de la veille. Saisissez-le la veille (ex. 23:00 – 03:00)`,
        });
    // RHP-10 (v0.597) : temps partiel, horaire changé après publication moins de 7 jours avant.
    if (own.partTime)
      for (const s of r.shifts) {
        // Shift émargé : sa dernière modification est la validation des heures réelles, pas un changement d'horaire.
        if (s.validatedAt) continue;
        // Chez lui, sa semaine est publiée avec l'équipe de sa fiche, même un jour posé dans une autre équipe (tour 157).
        const team = s.establishmentId === r.employee.establishmentId ? r.employee.team : s.team;
        const left = shortNoticeDays(
          s.date,
          s.updatedAt ?? s.createdAt,
          publishedForTeam(week, team) ? week!.publishedAt : null,
        );
        if (left !== null)
          alerts.push({
            employeeId: r.employee.id,
            date: s.date,
            level: "warning",
            message: `Temps partiel : horaire du ${s.date.split("-").reverse().slice(0, 2).join("/")} changé ${left === 0 ? "le jour même" : `${pluriel(left, "jour")} avant`}, délai de prévenance de 7 jours (3 avec son accord écrit)`,
          });
      }
    // Sans date de naissance, les règles d'avant 18 ans ne sont pas vérifiées : à dire là où l'âge est souvent en jeu (tour 210).
    if (!r.employee.birthDate && r.shifts.length && YOUNG_CONTRACTS.includes(r.contract?.kind ?? ""))
      alerts.push({
        employeeId: r.employee.id,
        date: null,
        level: "warning",
        message:
          "Date de naissance absente de sa fiche : les règles des moins de 18 ans (nuit, durée, repos) ne sont pas vérifiées",
      });
    for (const s of r.shifts)
      if (!r.contractByDay[s.date])
        alerts.push({
          employeeId: r.employee.id,
          date: s.date,
          level: "warning",
          message: `Aucun contrat en cours le ${s.date.split("-").reverse().slice(0, 2).join("/")}`,
        });
  }
  return alerts;
}
