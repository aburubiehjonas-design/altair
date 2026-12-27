import { groupBy } from "@/lib/cache/memo";
import {
  HCR_DAILY_REST_MIN,
  HCR_WEEKLY_MAX_MIN,
  checkEmployeeWeek,
  dailyMaxMinutes,
  span,
  weekDates,
  workedMinutes,
  type PlannedShift,
  type WeekCheckOptions,
} from "./planning";
import type { AutoEmployee, AutoPlanningInput } from "./auto-planning";
import type { Pattern } from "./auto-planning-habitudes";

/** Du début du premier service à la fin du dernier, dans une journée : 13 h au plus, pour garder 11 h de repos. */
const AMPLITUDE_MAX_MIN = 13 * 60;

/** Planning de chacun, complété à mesure de la proposition, et qui peut encore prendre un shift. */
export function staffPlan(input: AutoPlanningInput) {
  const days = weekDates(input.monday);
  const plan: PlannedShift[] = [
    ...input.previousDay,
    ...input.existing,
    ...(input.elsewhere ?? []),
    ...(input.nextDay ?? []),
  ];
  // Services rangés par personne : tout relire pour chaque essai arrêtait le site une demi-seconde à 120 salariés (C13-209).
  const byPerson = groupBy(plan, (s) => s.employeeId ?? "");
  const planOf = (empId: string) => byPerson.get(empId) ?? [];
  const addToPlan = (s: PlannedShift) => {
    const own = byPerson.get(s.employeeId ?? "");
    if (own) own.push(s);
    else byPerson.set(s.employeeId ?? "", [s]);
  };
  const minutesOf = (empId: string, date?: string) =>
    planOf(empId)
      .filter((s) => days.includes(s.date) && (!date || s.date === date))
      .reduce((n, s) => n + workedMinutes(s), 0);
  const daysWorked = (empId: string) =>
    new Set(
      planOf(empId)
        .filter((s) => days.includes(s.date))
        .map((s) => s.date),
    ).size;
  const absMin = (iso: string) => (Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${input.monday}T00:00:00Z`)) / 60_000;
  /** Vrai si ce shift ferait naître une alerte propre à la personne, absente chez un adulte à temps plein disponible. */
  const breaksOwnRules = (e: AutoEmployee, date: string, p: Pattern): boolean => {
    if (!e.checks) return false;
    const before = planOf(e.id);
    const after = [...before, { ...p, id: "essai", employeeId: e.id, date }];
    const check = (shifts: PlannedShift[], opts: WeekCheckOptions) =>
      checkEmployeeWeek(e.id, e.team, input.monday, shifts, [], opts);
    // Repos hebdomadaire de 35 h d'affilée : deux jours de repos séparés, entre une fermeture tardive et une ouverture,
    // ne suffisent pas. Le planning proposé donnait l'alerte aussitôt ajouté (C02-212).
    const rests = (shifts: PlannedShift[]) =>
      check(shifts, e.checks!).filter((a) => a.rule === "repos_hebdo" && a.message.startsWith("Plus long repos"));
    const had = new Set(rests(before).map((a) => a.message));
    if (rests(after).some((a) => !had.has(a.message))) return true;
    // Titre de travail manquant ou expiré : jamais proposé, même si un shift posé à la main porte déjà l'alerte.
    const known = new Set(
      [...check(before, e.checks).filter((a) => a.rule !== "titre_travail"), ...check(after, {})].map((a) => a.message),
    );
    return check(after, e.checks).some(
      (a) => !known.has(a.message) && (a.rule !== "titre_travail" || a.date === null || a.date <= date),
    );
  };
  const canTake = (e: AutoEmployee, date: string, p: Pattern): boolean => {
    if (!e.activeDays.includes(date)) return false;
    if (input.absences.some((a) => a.employeeId === e.id && a.date === date)) return false;
    const sp = span(p);
    const start = absMin(date) + sp.start,
      end = absMin(date) + sp.end;
    const own = planOf(e.id).map((s) => {
      const x = span(s);
      return { date: s.date, start: absMin(s.date) + x.start, end: absMin(s.date) + x.end };
    });
    if (own.some((o) => start < o.end && o.start < end)) return false;
    // Coupure trop longue : une ouverture puis une fermeture tardive le même jour (C12-202).
    const sameDay = own.filter((o) => o.date === date);
    const first = Math.min(start, ...sameDay.map((o) => o.start)),
      last = Math.max(end, ...sameDay.map((o) => o.end));
    if (sameDay.length && last - first > AMPLITUDE_MAX_MIN) return false;
    // Repos de 11 h entre deux journées différentes.
    if (
      own.some(
        (o) =>
          o.date !== date &&
          ((o.end <= start && start - o.end < HCR_DAILY_REST_MIN) ||
            (end <= o.start && o.start - end < HCR_DAILY_REST_MIN)),
      )
    )
      return false;
    const m = workedMinutes(p);
    if (minutesOf(e.id, date) + m > dailyMaxMinutes(e.team)) return false;
    if (minutesOf(e.id) + m > HCR_WEEKLY_MAX_MIN) return false;
    if (!sameDay.length && daysWorked(e.id) >= 5) return false;
    return !breaksOwnRules(e, date, p);
  };
  return { planOf, addToPlan, minutesOf, canTake };
}
export type StaffPlan = ReturnType<typeof staffPlan>;
