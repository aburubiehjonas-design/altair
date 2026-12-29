/**
 * Planning proposé automatiquement (cahier des charges §8 et §16 : planning optimisé selon les prévisions), règle TEAM-AUTO-001.
 *
 * 1. Heures nécessaires d'un jour = CA HT prévu (corrigé du calendrier) ÷ productivité visée (CA HT par heure planifiée,
 *    paramètre « productivité minimale » de la masse salariale ; à défaut, productivité habituelle des 8 dernières semaines).
 *    Sans prévision : heures habituelles de ce jour de semaine.
 * 2. Forme de la journée = shifts habituels de ce jour de semaine (équipe, début, fin, pause) sur les 8 dernières semaines,
 *    nombre moyen par semaine, mis à l'échelle des heures nécessaires (au moins un shift par équipe qui travaille ce jour-là).
 *    Les shifts déjà posés dans la semaine comptent et ne sont jamais modifiés.
 * 3. Attribution : salariés de l'équipe sous contrat ce jour-là, sans absence, sans chevauchement, dans les limites HCR
 *    (11 h 30 par jour en salle, 11 h en cuisine, 48 h par semaine, 11 h de repos, 2 jours de repos). Préférence à qui
 *    fait d'habitude ce shift, puis à qui a le plus d'heures de contrat restantes. Sinon « à pourvoir ».
 *    Personne n'est proposé contre une règle qui lui est propre (audit 360°, C02-025) : disponibilités déclarées, moins de
 *    18 ans, temps partiel, titre de travail ; mêmes contrôles que les alertes du planning (`checkEmployeeWeek`).
 *
 * Rien n'est écrit ici : la proposition est relue puis ajoutée en brouillon (jamais publiée sans une personne).
 * Calcul des heures en décimal (aucun flottant sur des montants).
 */
import { souffleur } from "@/lib/web/souffleur";
import { D } from "@/lib/finance/decimal";
import { fmtHours, workedMinutes, type PlannedAbsence, type PlannedShift, type WeekCheckOptions } from "./planning";
import { habitsOf, pKey, productivityOf, shiftCounts, weekdayOf, type UsualShift } from "./auto-planning-habitudes";
import { staffPlan, type StaffPlan } from "./auto-planning-personnes";

export const AUTO_HISTORY_WEEKS = 8;

export interface HistoryShift {
  employeeId: string | null;
  team: string;
  date: string;
  startTime: string;
  endTime: string;
  breakMinutes: number;
  tag: string | null;
}
export interface AutoEmployee {
  id: string;
  name: string;
  team: string;
  /** Minutes hebdomadaires du contrat (null = inconnu). */ contractMinutes: number | null;
  activeDays: string[];
  /** Règles propres à la personne (âge, disponibilités, temps partiel, titre de travail). */
  checks?: WeekCheckOptions;
}
export interface AutoDayInput {
  date: string;
  forecastHt: string | null;
  closed: boolean;
  labels: string[];
}

export interface AutoPlanningInput {
  monday: string;
  days: AutoDayInput[];
  /** Productivité visée (CA HT par heure planifiée), décimal ; null = productivité habituelle. */
  targetProductivityHt: string | null;
  /** CA HT réel des semaines d'historique (pour la productivité habituelle), null si inconnu. */
  historyRevenueHt: string | null;
  /** Minutes planifiées en face de ce CA (`revenueBasis`) ; absentes : tout l'historique. */
  historyRevenueMinutes?: number | null;
  /** Aujourd'hui : aucun shift n'est proposé avant ce jour. */
  today?: string;
  history: HistoryShift[];
  /** Nombre de semaines d'historique réellement lues. */
  historyWeeks: number;
  employees: AutoEmployee[];
  existing: PlannedShift[];
  /** Shifts des mêmes salariés dans un autre établissement : pris en compte pour eux, jamais pour couvrir le besoin d'ici. */
  elsewhere?: PlannedShift[];
  /** Shifts de la veille du lundi (repos de 11 h). */
  previousDay: PlannedShift[];
  /** Shifts du lundi suivant (repos de 11 h après le dimanche). */
  nextDay?: PlannedShift[];
  absences: PlannedAbsence[];
}

export interface ProposedShift {
  /** Jour, horaire et personne : si la proposition change, la clé change. */
  key: string;
  date: string;
  team: string;
  employeeId: string | null;
  employeeName: string | null;
  startTime: string;
  endTime: string;
  breakMinutes: number;
  tag: string | null;
  reason: string;
}
export interface AutoPlanningDay {
  date: string;
  forecastHt: string | null;
  closed: boolean;
  labels: string[];
  neededMinutes: number | null;
  usualMinutes: number;
  existingMinutes: number;
  proposedMinutes: number;
  note: string | null;
}
export interface AutoPlanningResult {
  productivity: { value: string | null; source: "parametre" | "habituelle" | "inconnue" };
  days: AutoPlanningDay[];
  shifts: ProposedShift[];
  unassigned: number;
  warnings: string[];
}

const dayIndex = (monday: string, date: string) =>
  Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${monday}T00:00:00Z`)) / 86_400_000);

/** Arrondi au quart d'heure le plus proche. */
const roundQuarter = (minutes: D) => Number(minutes.div(15).toDecimalPlaces(0, D.ROUND_HALF_UP).times(15).toFixed(0));

/** La personne à qui proposer ce shift, ou null si aucune ne peut le prendre. */
function choose(
  x: UsualShift,
  date: string,
  employees: AutoEmployee[],
  { planOf, minutesOf, isFree, breaksOwnRules }: StaffPlan,
  habit: Map<string, number>,
): AutoEmployee | null {
  const candidates = employees.filter((e) => e.team === x.p.team && isFree(e, date, x.p));
  const score = (e: AutoEmployee) => {
    const same = x.employees.get(e.id) ?? 0;
    const any = habit.get(`${e.id}|${pKey(x.p)}`) ?? 0;
    const remaining = e.contractMinutes === null ? 0 : e.contractMinutes - minutesOf(e.id);
    const fits = e.contractMinutes !== null && remaining >= workedMinutes(x.p) ? 1 : 0;
    const otherServiceToday = planOf(e.id).some((s) => s.date === date) ? 1 : 0;
    return [fits, same, any, otherServiceToday, remaining];
  };
  const scores = new Map(candidates.map((e) => [e, score(e)]));
  candidates.sort((a, b) => {
    const sa = scores.get(a)!,
      sb = scores.get(b)!;
    for (let k = 0; k < sa.length; k++) if (sa[k] !== sb[k]) return sb[k]! - sa[k]!;
    return a.name.localeCompare(b.name);
  });
  // Du meilleur au moins bon : les règles propres à chacun ne se vérifient que jusqu'au premier qui les respecte (C10-166).
  return candidates.find((e) => !breaksOwnRules(e, date, x.p)) ?? null;
}

/** Pourquoi cette personne, dit à l'écran (le shift est déjà compté dans son planning). */
function reasonOf(x: UsualShift, chosen: AutoEmployee | null, { minutesOf }: StaffPlan): string {
  return chosen
    ? x.employees.get(chosen.id)
      ? "fait d'habitude ce shift ce jour-là"
      : chosen.contractMinutes !== null && chosen.contractMinutes - minutesOf(chosen.id) >= 0
        ? "heures de contrat disponibles"
        : chosen.contractMinutes === null
          ? "disponible, mais sans heures de contrat connues"
          : "au-delà de son contrat : personne n'a assez d'heures disponibles"
    : "personne de l'équipe n'est disponible dans les limites légales";
}

export async function proposePlanning(input: AutoPlanningInput): Promise<AutoPlanningResult> {
  const souffler = souffleur();
  const warnings: string[] = [];
  const weeks = Math.max(1, input.historyWeeks);

  const productivity = productivityOf(input);
  if (productivity.source === "inconnue")
    warnings.push(
      "Productivité visée inconnue (ni paramètre de masse salariale, ni ventes et planning des 8 dernières semaines) : la proposition reprend les heures habituelles.",
    );
  if (!input.history.length)
    warnings.push(
      "Aucun shift sur les 8 dernières semaines : posez au moins une semaine type pour que la proposition connaisse vos horaires.",
    );

  const { patternsByWeekday, usualByWeekday, habit } = habitsOf(input);
  const staff = staffPlan(input);
  const proposals: ProposedShift[] = [];
  const outDays: AutoPlanningDay[] = [];

  for (const d of input.days) {
    const w = weekdayOf(d.date);
    const usual = Math.round((usualByWeekday.get(w) ?? 0) / weeks);
    const existing = input.existing.filter((s) => s.date === d.date);
    const existingMinutes = existing.reduce((n, s) => n + workedMinutes(s), 0);
    const day: AutoPlanningDay = {
      date: d.date,
      forecastHt: d.forecastHt,
      closed: d.closed,
      labels: d.labels,
      neededMinutes: null,
      usualMinutes: usual,
      existingMinutes,
      proposedMinutes: 0,
      note: null,
    };
    outDays.push(day);
    if (d.closed) {
      day.neededMinutes = 0;
      day.note = "Établissement fermé ce jour-là : aucun shift proposé.";
      continue;
    }
    const patterns = [...(patternsByWeekday.get(w)?.values() ?? [])];
    if (!patterns.length) {
      day.note = "Aucun shift habituel ce jour de semaine : rien n'est proposé.";
      continue;
    }

    let needed: number;
    if (d.forecastHt !== null && productivity.value !== null) {
      needed = roundQuarter(new D(d.forecastHt).div(productivity.value).times(60));
    } else {
      needed = usual;
      day.note =
        d.forecastHt === null
          ? "Pas de prévision de CA : heures habituelles de ce jour."
          : "Productivité inconnue : heures habituelles de ce jour.";
    }
    day.neededMinutes = needed;
    if (input.today && d.date < input.today) {
      day.note = "Jour déjà passé : rien n'est proposé.";
      continue;
    }
    const toAdd = needed - existingMinutes;
    if (toAdd <= 0) {
      day.note ??=
        needed === 0
          ? "Aucune vente prévue ce jour-là : rien n'est proposé."
          : "Les shifts déjà posés couvrent le besoin.";
      continue;
    }

    const counts = shiftCounts(patterns, existing, { needed, usual, toAdd, weeks });
    // Attribution, dans l'ordre des heures de début.
    const wanted = patterns
      .flatMap((x) => Array.from({ length: counts.get(pKey(x.p)) ?? 0 }, () => x))
      .sort((a, b) => a.p.startTime.localeCompare(b.p.startTime));
    let i = 0;
    for (const x of wanted) {
      await souffler();
      const chosen = choose(x, d.date, input.employees, staff, habit);
      const key = `${d.date}|${pKey(x.p)}|${i++}|${chosen?.id ?? ""}`;
      const s: PlannedShift = {
        id: `auto-${key}`,
        employeeId: chosen?.id ?? null,
        team: x.p.team,
        date: d.date,
        startTime: x.p.startTime,
        endTime: x.p.endTime,
        breakMinutes: x.p.breakMinutes,
      };
      staff.addToPlan(s);
      proposals.push({
        key,
        date: d.date,
        team: x.p.team,
        employeeId: chosen?.id ?? null,
        employeeName: chosen?.name ?? null,
        startTime: x.p.startTime,
        endTime: x.p.endTime,
        breakMinutes: x.p.breakMinutes,
        tag: x.p.tag,
        reason: reasonOf(x, chosen, staff),
      });
      day.proposedMinutes += workedMinutes(x.p);
    }
  }
  // Ordre d'affichage stable.
  proposals.sort(
    (a, b) =>
      dayIndex(input.monday, a.date) - dayIndex(input.monday, b.date) ||
      a.startTime.localeCompare(b.startTime) ||
      a.team.localeCompare(b.team),
  );
  // Du plus grand dépassement au plus petit : l'écran replie la fin de la liste (C02-317).
  const overContract = input.employees
    .flatMap((e) => {
      const over = e.contractMinutes === null ? 0 : staff.minutesOf(e.id) - e.contractMinutes;
      return over > 0 ? [{ name: e.name, over }] : [];
    })
    .sort((a, b) => b.over - a.over || a.name.localeCompare(b.name, "fr"));
  for (const e of overContract)
    warnings.push(`${e.name} : ${fmtHours(e.over)} au-delà du contrat (heures supplémentaires à valider).`);
  return {
    productivity,
    days: outDays,
    shifts: proposals,
    unassigned: proposals.filter((p) => !p.employeeId).length,
    warnings,
  };
}
