/**
 * Objectif et analyses de l'établissement (v0.805) : calculs purs, sans base ni flottant.
 * Un seul chiffre est tapé (l'objectif du mois). Il est réparti sur les jours d'après les ventes des 8 semaines qui précèdent
 * le mois (ou aujourd'hui, si le mois est plus loin), les fermetures et les événements saisis, au centime près : la somme des jours redonne toujours l'objectif.
 * Une vente ou un couvert absent reste null (« Donnée manquante »), jamais zéro.
 */
import { typedNumber } from "@/lib/format/nombre-saisi";
import { D, Money, addDays, allocate, type DataStatus } from "@/lib/finance";
import { mondayOf } from "@/lib/team/planning";

export const HISTORY_DAYS = 56;
/** Il faut deux semaines de ventes pour connaître le poids de chaque jour. */
const MIN_HISTORY_DAYS = 14;
export const MONTH_KEY = /^\d{4}-(0[1-9]|1[0-2])$/;

export interface DaySales {
  date: string;
  ttc: string;
  ht: string;
  /** null : au moins une vente du jour n'a pas ses couverts. */
  covers: number | null;
  status: DataStatus;
}
export interface DayGoal {
  date: string;
  /** Objectif TTC du jour ; null quand le mois n'a pas d'objectif. */
  goal: string | null;
  sales: string | null;
  salesHt: string | null;
  covers: number | null;
  /** Jour fermé d'habitude, ou fermeture saisie. */
  closed: boolean;
  labels: string[];
}

/** Fin (exclue) des 8 semaines de référence : le 1er du mois, ou aujourd'hui pour un mois préparé à l'avance. */
export const historyEnd = (monthStart: string, today: string) => (today < monthStart ? today : monthStart);

const iso = (d: Date) => d.toISOString().slice(0, 10);
export const shiftMonth = (month: string, by: number): string => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return iso(new Date(Date.UTC(y, m - 1 + by, 1))).slice(0, 7);
};
export const monthPeriod = (month: string) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return { from: `${month}-01`, to: iso(new Date(Date.UTC(y, m, 0))) };
};
/** Jours au format AAAA-MM-JJ entre deux dates incluses. Hors des années 1000-9999 (adresse trafiquée « 9999-12 »), la
 *  date suivante ne se compare plus comme une chaîne : la boucle s'arrête donc sur une date mal formée et après 4 000 jours. */
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 4_000;
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; DAY.test(d) && d <= to && out.length < MAX_DAYS; d = addDays(d, 1)) out.push(d);
  return out;
}
/** 1 = lundi … 7 = dimanche. */
export const isoWeekday = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay() || 7;

/** Semaines du lundi au dimanche, coupées aux bords du mois. */
export function weeksOfMonth(month: string): { from: string; to: string }[] {
  const p = monthPeriod(month);
  const out: { from: string; to: string }[] = [];
  for (let d = p.from; DAY.test(d) && d <= p.to && out.length < 6;) {
    const sunday = addDays(mondayOf(d), 6);
    const to = sunday < p.to ? sunday : p.to;
    out.push({ from: d, to });
    d = addDays(to, 1);
  }
  return out;
}

export interface WeekdayProfile {
  /** Vente TTC moyenne d'un jour ouvert, de lundi (0) à dimanche (6) ; null : fermé d'habitude. */
  average: (D | null)[];
  /** Vrai : le profil vient des ventes. Faux : pas assez de ventes, les jours comptent tous pareil. */
  known: boolean;
}
export function weekdayProfile(history: readonly Pick<DaySales, "date" | "ttc">[]): WeekdayProfile {
  const sold = history.filter((h) => new D(h.ttc).gt(0));
  if (sold.length < MIN_HISTORY_DAYS) return { average: Array.from({ length: 7 }, () => new D(1)), known: false };
  const first = sold.reduce((a, h) => (h.date < a ? h.date : a), sold[0]!.date);
  const weeks = new Set(history.filter((h) => h.date >= first).map((h) => mondayOf(h.date))).size;
  return {
    known: true,
    average: Array.from({ length: 7 }, (_, i) => {
      const own = sold.filter((h) => isoWeekday(h.date) === i + 1);
      // Une ouverture exceptionnelle (moins d'une semaine sur quatre) ne fait pas un jour d'ouverture.
      if (!own.length || own.length * 4 < weeks) return null;
      return own.reduce((a, h) => a.plus(h.ttc), new D(0)).div(own.length);
    }),
  };
}

export interface CalendarNote {
  date: string;
  closed: boolean;
  labels: string[];
  /** Effets saisis sur les événements du jour, en %. */
  impacts: string[];
}
/**
 * Poids de chaque jour du mois dans l'objectif : 0 un jour fermé. Rien d'ouvert de tout le mois : les jours comptent tous
 * pareil, pour que l'objectif garde sa somme.
 */
export function monthWeights(
  month: string,
  profile: WeekdayProfile,
  notes: ReadonlyMap<string, CalendarNote>,
): { date: string; weight: D; closed: boolean }[] {
  const p = monthPeriod(month);
  const days = daysBetween(p.from, p.to).map((date) => {
    const n = notes.get(date);
    const base = profile.average[isoWeekday(date) - 1] ?? null;
    const factor = (n?.impacts ?? []).reduce((a, x) => a.times(new D(1).plus(new D(x).div(100))), new D(1));
    const weight = n?.closed || base === null || factor.lt(0) ? new D(0) : base.times(factor);
    return { date, weight, closed: weight.isZero() };
  });
  return days.some((d) => !d.closed) ? days : days.map((d) => ({ ...d, weight: new D(1) }));
}
/** Objectif TTC de chaque jour du mois, au centime près. */
export function spreadGoal(
  month: string,
  goalTtc: string | null,
  profile: WeekdayProfile,
  notes: ReadonlyMap<string, CalendarNote>,
): Map<string, { goal: string | null; closed: boolean; labels: string[] }> {
  const days = monthWeights(month, profile, notes);
  const parts =
    goalTtc === null
      ? null
      : allocate(
          Money.of(goalTtc),
          days.map((d) => d.weight),
        );
  return new Map(
    days.map((d, i) => [
      d.date,
      { goal: parts?.[i]?.toFixed() ?? null, closed: d.closed, labels: notes.get(d.date)?.labels ?? [] },
    ]),
  );
}

const sum = (xs: readonly (string | null)[]) => {
  const known = xs.filter((x): x is string => x !== null);
  return known.length ? known.reduce((a, x) => a.plus(x), new D(0)).toFixed(2) : null;
};
export interface Totals {
  goal: string | null;
  sales: string | null;
  salesHt: string | null;
  covers: number | null;
  gap: string | null;
  /** Réalisé ÷ objectif, en %. */
  pct: string | null;
  /** Jours ouverts d'habitude sans aucune vente importée. */
  silent: string[];
}
/** Somme de jours : l'objectif et les ventes portent sur les mêmes jours. */
export function totalsOf(days: readonly DayGoal[]): Totals {
  const goal = days.some((d) => d.goal === null) ? null : sum(days.map((d) => d.goal));
  const sales = sum(days.map((d) => d.sales));
  const sold = days.filter((d) => d.sales !== null);
  const gap = goal === null || sales === null ? null : new D(sales).minus(goal).toFixed(2);
  return {
    goal,
    sales,
    salesHt: sum(days.map((d) => d.salesHt)),
    covers: sold.length && sold.every((d) => d.covers !== null) ? sold.reduce((a, d) => a + d.covers!, 0) : null,
    gap,
    pct: gap === null || new D(goal!).isZero() ? null : new D(sales!).div(goal!).times(100).toFixed(1),
    silent: days.filter((d) => d.sales === null && !d.closed).map((d) => d.date),
  };
}

/** Prix moyen d'un couvert ; null sans couvert connu. */
export const averageCover = (sales: string | null, covers: number | null): string | null =>
  sales === null || !covers ? null : new D(sales).div(covers).toFixed(2);
/** Couverts à servir pour un objectif, au couvert supérieur. */
export const coversFor = (goal: string | null, average: string | null): number | null =>
  goal === null || average === null || new D(average).isZero()
    ? null
    : new D(goal).div(average).toDecimalPlaces(0, D.ROUND_CEIL).toNumber();

/** Écart expliqué : ce qui vient du nombre de clients, puis ce qui vient du prix moyen d'un couvert. Total = écart. */
export function explainGap(t: Totals, goalAverage: string | null): { covers: string; average: string } | null {
  if (t.gap === null || t.covers === null || t.goal === null || goalAverage === null || new D(goalAverage).isZero())
    return null;
  const planned = new D(t.goal).div(goalAverage);
  const byCovers = new D(t.covers).minus(planned).times(goalAverage).toDecimalPlaces(2);
  return { covers: byCovers.toFixed(2), average: new D(t.gap).minus(byCovers).toFixed(2) };
}

export interface DayHours {
  salesHt: string;
  budget: string;
  /** null : charges patronales ou contrats manquants. */
  hours: number | null;
}
/** Budget de personnel et heures à ne pas dépasser pour un objectif TTC. */
export function hoursFor(goalTtc: string, htRatio: D, maxPct: string, hourlyCost: string | null): DayHours {
  const ht = new D(goalTtc).times(htRatio);
  const budget = ht.times(maxPct).div(100);
  return {
    salesHt: ht.toFixed(2),
    budget: budget.toFixed(2),
    hours: hourlyCost === null ? null : budget.div(hourlyCost).toDecimalPlaces(0, D.ROUND_FLOOR).toNumber(),
  };
}

export const SLOTS = ["Matin", "Déjeuner", "Après-midi", "Soir"] as const;
/** Créneau d'une heure de caisse : la nuit après minuit compte avec le soir. */
export const slotOf = (hour: number) => (hour < 5 || hour >= 18 ? 3 : hour < 11 ? 0 : hour < 15 ? 1 : 2);
/** Objectif de chaque jour réparti par créneau, selon la part de chaque créneau ce jour de la semaine-là. */
export function slotGrid(
  days: readonly { date: string; goal: string | null }[],
  sold: readonly { weekday: number; hour: number; ttc: string }[],
): (string[] | null)[] | null {
  if (!sold.length) return null;
  return days.map((d) => {
    const own = sold.filter((s) => s.weekday === isoWeekday(d.date));
    const w = SLOTS.map((_, i) =>
      own.filter((s) => slotOf(s.hour) === i).reduce((a, s) => a.plus(s.ttc), new D(0)),
    ).map((x) => (x.lt(0) ? new D(0) : x));
    if (d.goal === null || !w.some((x) => x.gt(0))) return null;
    return allocate(Money.of(d.goal), w).map((m) => m.toFixed());
  });
}

const MONTHS = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];
export const monthName = (month: string) => MONTHS[Number(month.slice(5, 7)) - 1]!;
export const monthTitle = (month: string) => `${monthName(month)} ${month.slice(0, 4)}`;
/** « de novembre », « d'octobre ». */
export const ofMonth = (month: string) => {
  const n = monthName(month);
  return /^[ao]/.test(n) ? `d'${n}` : `de ${n}`;
};
const nth = (d: string) => (d.slice(8) === "01" ? "1er" : String(Number(d.slice(8))));
export const dayLabel = (d: string) => `${WEEKDAYS[isoWeekday(d) - 1]!.toLowerCase()} ${nth(d)}`;
/** Semaine sans toutes ses ventes : encore « en cours », ou finie avec des ventes pas encore reçues (C05-117). */
export const openWeekLabel = (to: string, today: string) => (to >= today ? "En cours" : "Ventes à compléter");
/**
 * Où en est une semaine : « à venir » seulement si elle n'a pas commencé. Une semaine passée sans aucune vente reçue est
 * « sans ventes », pas « à venir » (C05-131).
 */
export const weekState = (
  w: { from: string; to: string },
  through: string | null,
  today: string,
): "a_venir" | "en_cours" | "sans_ventes" | "finie" => {
  if (through !== null && through >= w.to) return "finie";
  if (w.from > today) return "a_venir";
  return w.to < today && (through === null || through < w.from) ? "sans_ventes" : "en_cours";
};
/** Créneaux vides, à l'écran et sur le PDF : vrai aussi quand aucune vente n'est encore importée (C05-131). */
export const NO_SLOTS =
  "Donnée manquante : aucune vente avec l'heure du ticket dans les 8 semaines d'avant. Le détail par créneau apparaît dès que la caisse la donne.";
export const WEEKDAYS = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"];
export const WEEKDAYS_SHORT = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];
/** « 1er au 6 », « 30 ». */
export const rangeLabel = (from: string, to: string) => (from === to ? nth(from) : `${nth(from)} au ${nth(to)}`);
/** « du 28 décembre au 3 janvier », « du 14 au 20 décembre ». */
export const weekLabel = (from: string, to: string) =>
  from.slice(0, 7) === to.slice(0, 7)
    ? `du ${nth(from)} au ${nth(to)} ${monthName(to)}`
    : `du ${nth(from)} ${monthName(from)} au ${nth(to)} ${monthName(to)}`;

const group = (s: string) => s.replace(/\B(?=(\d{3})+(?!\d))/g, "\u202f");
/** Montant arrondi à l'euro : « 118 600 € ». */
export const euros = (v: string | null): string => {
  if (v === null) return "Donnée manquante";
  const r = new D(v).toDecimalPlaces(0, D.ROUND_HALF_UP);
  return `${r.lt(0) ? "−" : ""}${group(r.abs().toFixed(0))}\u00a0€`;
};
/** Montant au centime : « 31,69 € ». */
export const cents = (v: string | null): string => {
  if (v === null) return "Donnée manquante";
  const [a, b] = new D(v).abs().toFixed(2).split(".");
  return `${new D(v).lt(0) ? "−" : ""}${group(a!)},${b}\u00a0€`;
};
export const signed = (v: string, format: (x: string) => string = euros) => (new D(v).gt(0) ? "+" : "") + format(v);
export const percent = (v: string | null, digits = 1): string =>
  v === null
    ? "Donnée manquante"
    : `${new D(v).lt(0) ? "−" : ""}${new D(v).abs().toDecimalPlaces(digits, D.ROUND_HALF_UP).toString().replace(".", ",")}\u00a0%`;
export const whole = (n: number | null) => (n === null ? "Donnée manquante" : group(String(n)));
/** Évolution en % entre deux montants. */
export const growth = (now: string | null, before: string | null): string | null =>
  now === null || before === null || new D(before).lte(0)
    ? null
    : new D(now).div(before).minus(1).times(100).toFixed(1);
export const signedPercent = (v: string) => (new D(v).gt(0) ? "+" : "") + percent(v);
export const isNegative = (v: string) => new D(v).lt(0);

export interface Insight {
  title: string;
  text: string;
}
/** Une journée d'écart ne se commente qu'au-delà de 3 % de l'objectif de la semaine. */
const matters = (gap: string, goal: string) => new D(gap).abs().times(100).gte(new D(goal).times(3));
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Ce qu'il faut retenir de la semaine : trois phrases au plus, tirées des chiffres. */
export function weekInsights(
  days: readonly DayGoal[],
  month: Totals,
  monthKey: string,
  through: string | null,
): Insight[] {
  const out: Insight[] = [];
  const t = totalsOf(days);
  const gaps = days.flatMap((d) =>
    d.goal !== null && d.sales !== null ? [{ date: d.date, gap: new D(d.sales).minus(d.goal).toFixed(2) }] : [],
  );
  if (t.goal !== null && gaps.length > 1) {
    const sorted = [...gaps].sort((a, b) => new D(a.gap).cmp(b.gap));
    const worst = sorted[0]!,
      best = sorted[sorted.length - 1]!;
    if (isNegative(worst.gap) && matters(worst.gap, t.goal))
      out.push({
        title: `${cap(dayLabel(worst.date))} a pesé.`,
        text: `${euros(new D(worst.gap).abs().toFixed(2))} sous l'objectif du jour.`,
      });
    if (!isNegative(best.gap) && matters(best.gap, t.goal))
      out.push({
        title: `${cap(dayLabel(best.date))}, bonne journée.`,
        text: `${euros(best.gap)} au-dessus de l'objectif du jour.`,
      });
    if (!out.length)
      out.push({ title: "Une semaine régulière.", text: "Aucun jour ne s'écarte vraiment de son objectif." });
  }
  if (t.silent.length)
    out.push({
      title: t.silent.length > 1 ? "Des jours sans vente." : "Un jour sans vente.",
      text: `${cap(t.silent.map(dayLabel).join(", "))} : restaurant fermé, ou ventes pas encore importées.`,
    });
  if (month.gap !== null && through)
    out.push({
      title: isNegative(month.gap) ? "Le mois est en retard." : "Le mois est en avance.",
      text: `${euros(month.sales)} au ${nth(through)} ${monthName(monthKey)} pour ${euros(month.goal)} visés.`,
    });
  return out.slice(0, 4);
}

/**
 * Semaines que l'on peut classer entre elles : un écart connu, et au moins quatre jours dans le mois. « La semaine la plus
 * dure : 30 » comparait un seul jour, le dernier du mois, à des semaines entières (C19-380). Le graphique les montre toutes.
 */
export const rankedWeeks = <T extends { from: string; to: string; totals: Totals }>(weeks: readonly T[]): T[] =>
  weeks
    .filter((w) => w.totals.gap !== null && daysBetween(w.from, w.to).length >= 4)
    .sort((a, b) => new D(b.totals.gap!).cmp(a.totals.gap!));

/** Pourquoi le mois finit au-dessus ou en dessous : phrases tirées des chiffres, jamais d'une supposition. */
export function monthInsights(o: {
  totals: Totals;
  average: string | null;
  goalAverage: string | null;
  goalCovers: number | null;
  weeks: readonly { from: string; to: string; totals: Totals }[];
}): Insight[] {
  const { totals: t } = o;
  const out: Insight[] = [];
  const why = explainGap(t, o.goalAverage);
  if (why) {
    out.push({
      title: `Le couvert moyen : ${signed(why.average)}.`,
      text: `${cents(o.average)} pour ${cents(o.goalAverage)} visés.`,
    });
    const diff = t.covers! - (o.goalCovers ?? t.covers!);
    out.push({
      title: `Les couverts : ${signed(why.covers)}.`,
      text: diff
        ? `${whole(Math.abs(diff))} ${Math.abs(diff) > 1 ? "clients" : "client"} de ${diff < 0 ? "moins" : "plus"} que prévu.`
        : "Autant de clients que prévu.",
    });
  }
  const weeks = rankedWeeks(o.weeks);
  if (t.gap !== null && weeks.length > 1) {
    const worst = weeks.at(-1)!;
    if (isNegative(worst.totals.gap!)) {
      const without = new D(t.gap).minus(worst.totals.gap!);
      const closed = worst.totals.silent.length
        ? ` Aucune vente le ${worst.totals.silent.map(dayLabel).join(", le ")}.`
        : "";
      out.push({
        title: `La semaine la plus dure : du ${rangeLabel(worst.from, worst.to)}.`,
        text:
          `Elle finit à ${signed(worst.totals.gap!)}.${closed}` +
          (isNegative(t.gap) && without.gte(0) ? " Sans elle, l'objectif était atteint." : ""),
      });
    }
  }
  return out;
}

/** Saisie de l'objectif : « 132 000 », « 132000,50 ». */
export const amountInput = (v: string): string | null => {
  const s = typedNumber(v);
  return /^\d{1,9}(\.\d{1,2})?$/.test(s) && new D(s).gt(0) ? s : null;
};

/** Petites opérations d'affichage, en décimal exact : null dès qu'une valeur manque. */
export const minus = (a: string | null, b: string | null): string | null =>
  a === null || b === null ? null : new D(a).minus(b).toFixed(2);
/** Somme de valeurs connues ; une valeur absente ne compte pas. */
export const plus = (a: string | null, b: string | null): string | null =>
  a === null ? b : b === null ? a : new D(a).plus(b).toFixed(2);
export const divide = (a: string | null, by: number | string | null): string | null =>
  a === null || by === null || new D(by).isZero() ? null : new D(a).div(by).toFixed(2);
/** Part d'un tout, en %, arrondie seulement à l'affichage : arrondie deux fois, 42,46 % s'écrivait 43 % (C05-108). */
export const shareOf = (part: string | null, whole: string | null): string | null =>
  part === null || whole === null || new D(whole).isZero() ? null : new D(part).div(whole).times(100).toFixed(6);
/** « 118,6 » : milliers d'euros d'un graphique. */
export const thousands = (v: string) => new D(v).div(1000).toFixed(1).replace(".", ",");
/** Masse salariale face à son maximum : « Tenue » ou les points de trop. */
export const payrollGap = (pct: string | null, max: string | null): { text: string; good: boolean } | null => {
  if (pct === null || max === null) return null;
  const d = new D(pct).minus(max).toDecimalPlaces(1, D.ROUND_HALF_UP);
  return d.gt(0)
    ? { text: `+${d.toString().replace(".", ",")} point${d.gte(2) ? "s" : ""}`, good: false }
    : { text: "Tenue", good: true };
};

/** Libellé d'un jour de fermeture noté au calendrier. */
export const CLOSED = "Fermé";
/** Note d'une semaine : un jour (`to` égal à `date`), des jours de suite, ou toute la semaine (`date` nulle : vacances). */
export type WeekNote = { date: string | null; to: string | null; label: string };
/**
 * Notes datées d'une semaine. Le même libellé sur des jours de suite tient en une note « du … au … ». Un libellé n'était écrit
 * que pour son premier jour : deux jours fermés se lisaient comme un seul (C05-124).
 */
export function datedNotes(days: readonly { date: string; labels: readonly string[] }[]): WeekNote[] {
  const out: (WeekNote & { to: string })[] = [];
  for (const d of days)
    for (const label of new Set(d.labels)) {
      const run = out.find((x) => x.label === label && addDays(x.to, 1) === d.date);
      if (run) run.to = d.date;
      else out.push({ date: d.date, to: d.date, label });
    }
  return out;
}
