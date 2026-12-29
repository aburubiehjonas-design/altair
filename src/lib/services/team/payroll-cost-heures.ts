/** Coût de la paie estimé : heures retenues chaque jour, et ce qui est déjà réel dans un autre établissement. */
import { mealValueFor } from "@/lib/team/meal-value";
import { D, type PayrollBonusInput, type PayrollDayInput } from "@/lib/finance";
import { chooseDayMinutes, type DayClockEvent, type DayShift } from "@/lib/team/day-hours";
import { mondayOf } from "@/lib/team/planning";
import { convertir, parcourir } from "@/lib/web/souffleur";
import type { LignesCoutPaie } from "@/lib/services/team/payroll-cost-lectures";

/** Une année pour une grande équipe : les autres pages passent pendant le calcul (C10-175). */
export async function heuresRetenues({
  shifts,
  weeks,
  events,
  otherShifts,
  otherEvents,
}: Pick<LignesCoutPaie, "shifts" | "weeks" | "events" | "otherShifts" | "otherEvents">) {
  const published = new Map(weeks.map((x) => [`${x.establishmentId}|${x.weekStart}`, x.teams]));
  type TeamShift = DayShift & { team: string };
  const groups = new Map<
    string,
    { est: string; emp: string; day: string; shifts: TeamShift[]; events: DayClockEvent[] }
  >();
  const group = (est: string, emp: string, day: string) => {
    const k = `${est}|${emp}|${day}`;
    const g = groups.get(k) ?? { est, emp, day, shifts: [], events: [] };
    groups.set(k, g);
    return g;
  };
  await parcourir(shifts, (x) => group(x.establishmentId, x.employeeId!, x.date).shifts.push(x));
  await parcourir(events, (e) => group(e.establishmentId, e.employeeId, e.day).events.push(...e.events));

  // Semaine publiée pour une partie des équipes : le brouillon des autres n'est pas une masse salariale prévue (C02-107).
  const hoursOf = (g: { est: string; day: string; shifts: TeamShift[]; events: DayClockEvent[] }) => {
    const teams = published.get(`${g.est}|${mondayOf(g.day)}`);
    // Semaine pas publiée : ce qui est déjà validé compte quand même, le reste attend (C12-177).
    const counted =
      teams === null ? g.shifts : g.shifts.filter((s) => s.validatedAt || (teams?.includes(s.team) ?? false));
    const all = chooseDayMinutes(g.shifts, g.events, { plannedFallback: "published", published: counted.length > 0 });
    if (all.method !== "planning" || counted.length === g.shifts.length) return all;
    const kept = chooseDayMinutes(counted, g.events, { plannedFallback: "published", published: true });
    return { ...kept, partial: all.partial, draftMinutes: all.plannedMin - kept.plannedMin };
  };
  const read = await convertir(groups.values(), (g) => ({ g, h: hoursOf(g) }));
  // FIN-PAYROLL-001 entre établissements : des heures validées ou pointées un jour dans un établissement priment sur le
  // planning (ni validé, ni pointé) du même salarié le même jour dans un autre (réaffectation sans déplacer le shift).
  // Une journée validée en partie garde toujours ses heures validées, et elles priment aussi (C12-178).
  const isReal = (h: ReturnType<typeof chooseDayMinutes>) =>
    (h.method === "validated" || h.method === "clock") && h.minutes > 0;
  const validatedMinutes = (list: DayShift[]) =>
    chooseDayMinutes(
      list.filter((s) => s.validatedAt),
      [],
      { plannedFallback: "any" },
    ).minutes;
  /** Établissements où le salarié a des heures réelles ce jour-là. */
  const real = new Map<string, Set<string>>();
  const markReal = (est: string, emp: string, day: string) => {
    const k = `${emp}|${day}`;
    real.set(k, (real.get(k) ?? new Set()).add(est));
  };
  await parcourir(read, ({ g, h }) => {
    if (isReal(h) || validatedMinutes(g.shifts) > 0) markReal(g.est, g.emp, g.day);
  });
  const elsewhere = new Map<string, { shifts: DayShift[]; events: DayClockEvent[] }>();
  for (const x of otherShifts) {
    const k = `${x.establishmentId}|${x.employeeId}|${x.date}`;
    const g = elsewhere.get(k) ?? { shifts: [], events: [] };
    g.shifts.push(x);
    elsewhere.set(k, g);
  }
  for (const e of otherEvents) {
    const k = `${e.establishmentId}|${e.employeeId}|${e.day}`;
    const g = elsewhere.get(k) ?? { shifts: [], events: [] };
    g.events.push(...e.events);
    elsewhere.set(k, g);
  }
  const siblingDays: PayrollDayInput[] = [];
  await parcourir(elsewhere, ([k, g]) => {
    const h = chooseDayMinutes(g.shifts, g.events, { plannedFallback: "published", published: false });
    const [est, emp, day] = k.split("|") as [string, string, string];
    if (isReal(h) || validatedMinutes(g.shifts) > 0) markReal(est, emp, day);
    // Seuil des heures supplémentaires : seulement les journées entièrement réelles, comme la feuille de paie.
    if (!isReal(h)) return;
    siblingDays.push({
      establishmentId: est,
      employeeId: emp,
      date: day,
      minutes: h.minutes,
      method: h.method!,
      rate: null,
      rateMethod: null,
      contractWeeklyMinutes: null,
    });
  });
  const chosen = await convertir(read, ({ g, h }) => {
    const sites = real.get(`${g.emp}|${g.day}`);
    const beaten = h.method === "planning" && !!sites && [...sites].some((est) => est !== g.est);
    if (!beaten) return { g, h, supersededMinutes: 0 };
    const kept = validatedMinutes(g.shifts);
    return { g, h: { ...h, minutes: kept, method: "validated" as const }, supersededMinutes: h.minutes - kept };
  });
  return { chosen, siblingDays };
}

/** Repas validés (avantage en nature, FIN-011) : valeur du repas en vigueur ce jour-là, sinon signalés non valorisés. */
export function repasValides(
  { shifts, params }: Pick<LignesCoutPaie, "shifts" | "params">,
  inPeriod: (day: string) => boolean,
) {
  const meals: PayrollBonusInput[] = [];
  const unvaluedMeals = new Map<string, number>();
  for (const x of shifts) {
    if (!inPeriod(x.date) || !x.validatedAt || x.noShow || !x.meals || x.meals <= 0) continue;
    // Audit RH 20/12 (lot 4) : au moins 1 minimum garanti par repas (HCR), même si la valeur saisie est ancienne.
    const v = mealValueFor(
      x.date,
      params
        .filter((p) => p.establishmentId === x.establishmentId && p.effectiveFrom <= x.date && p.mealValue !== null)
        .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1))[0]?.mealValue ?? null,
    );
    if (v === null) {
      unvaluedMeals.set(x.establishmentId, (unvaluedMeals.get(x.establishmentId) ?? 0) + x.meals);
      continue;
    }
    meals.push({
      establishmentId: x.establishmentId,
      employeeId: x.employeeId!,
      date: x.date,
      amountGross: new D(v).times(x.meals).toFixed(4),
      kind: "repas",
    });
  }
  return { meals, unvaluedMeals };
}
