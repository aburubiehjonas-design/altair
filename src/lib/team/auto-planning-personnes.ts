import { groupBy, memoize } from "@/lib/cache/memo";
import {
  HCR_DAILY_REST_MIN,
  HCR_WEEKLY_MAX_MIN,
  checkEmployeeWeek,
  dailyMaxMinutes,
  span,
  weekDates,
  workedMinutes,
  type ComplianceAlert,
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
  const absMin = memoize(
    (iso: string) => (Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${input.monday}T00:00:00Z`)) / 60_000,
  );
  /** Début, fin et durée d'un shift déjà posé : relus à chaque essai, ils se calculent une fois (C10-166). */
  const measured = new WeakMap<PlannedShift, { date: string; start: number; end: number; minutes: number }>();
  const measure = (s: PlannedShift) => {
    let m = measured.get(s);
    if (!m) {
      const x = span(s),
        from = absMin(s.date);
      m = {
        date: s.date,
        start: from + x.start,
        end: from + x.end,
        minutes: days.includes(s.date) ? workedMinutes(s) : 0,
      };
      measured.set(s, m);
    }
    return m;
  };
  const minutesOf = (empId: string, date?: string) =>
    planOf(empId).reduce((n, s) => (!date || s.date === date ? n + measure(s).minutes : n), 0);
  const daysWorked = (empId: string) =>
    new Set(
      planOf(empId)
        .filter((s) => days.includes(s.date))
        .map((s) => s.date),
    ).size;
  const check = (e: AutoEmployee, shifts: PlannedShift[], opts: WeekCheckOptions) =>
    checkEmployeeWeek(e.id, e.team, input.monday, shifts, [], opts);
  /** Alertes du planning déjà tenu par chacun, relues seulement quand un shift s'y ajoute (vitesse, C10-140). */
  const current = new Map<string, { shifts: number; alerts: ComplianceAlert[] }>();
  const alertsNow = (e: AutoEmployee): ComplianceAlert[] => {
    const own = planOf(e.id);
    const kept = current.get(e.id);
    if (kept?.shifts === own.length) return kept.alerts;
    const alerts = check(e, own, e.checks!);
    current.set(e.id, { shifts: own.length, alerts });
    return alerts;
  };
  // Repos hebdomadaire de 35 h d'affilée : deux jours de repos séparés, entre une fermeture tardive et une ouverture,
  // ne suffisent pas. Le planning proposé donnait l'alerte aussitôt ajouté (C02-212).
  const isRest = (a: ComplianceAlert) => a.rule === "repos_hebdo" && a.message.startsWith("Plus long repos");
  /** Vrai si ce shift ferait naître une alerte propre à la personne, absente chez un adulte à temps plein disponible. */
  const ownRulesBroken = (e: AutoEmployee, checks: WeekCheckOptions, date: string, p: Pattern): boolean => {
    const after = [...planOf(e.id), { ...p, id: "essai", employeeId: e.id, date }];
    const before = alertsNow(e);
    // Titre de travail manquant ou expiré : jamais proposé, même si un shift posé à la main porte déjà l'alerte.
    const known = new Set(before.filter((a) => a.rule !== "titre_travail").map((a) => a.message));
    const born = check(e, after, checks).filter(
      (a) => !known.has(a.message) && (a.rule !== "titre_travail" || a.date === null || a.date <= date),
    );
    if (!born.length) return false;
    if (born.some(isRest)) return true;
    // Alerte nouvelle : celle que n'importe quel adulte à temps plein aurait aussi ne compte pas.
    const common = new Set(check(e, after, {}).map((a) => a.message));
    return born.some((a) => !common.has(a.message));
  };
  /** Même shift, même journée, même planning : la réponse ne change pas (un shift habituel se propose plusieurs fois). */
  const answers = new Map<string, { shifts: number; broken: boolean }>();
  const breaksOwnRules = (e: AutoEmployee, date: string, p: Pattern): boolean => {
    if (!e.checks) return false;
    const key = `${e.id}|${date}|${p.startTime}|${p.endTime}|${p.breakMinutes}|${p.team}`,
      shifts = planOf(e.id).length;
    const kept = answers.get(key);
    if (kept?.shifts === shifts) return kept.broken;
    const broken = ownRulesBroken(e, e.checks, date, p);
    answers.set(key, { shifts, broken });
    return broken;
  };
  /** Contrat, absence, chevauchement, repos et durées : sans les règles propres à la personne, bien plus longues à vérifier. */
  const isFree = (e: AutoEmployee, date: string, p: Pattern): boolean => {
    if (!e.activeDays.includes(date)) return false;
    if (input.absences.some((a) => a.employeeId === e.id && a.date === date)) return false;
    const sp = span(p);
    const start = absMin(date) + sp.start,
      end = absMin(date) + sp.end;
    const own = planOf(e.id).map(measure);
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
    return true;
  };
  const canTake = (e: AutoEmployee, date: string, p: Pattern) => isFree(e, date, p) && !breaksOwnRules(e, date, p);
  return { planOf, addToPlan, minutesOf, isFree, breaksOwnRules, canTake };
}
export type StaffPlan = ReturnType<typeof staffPlan>;
