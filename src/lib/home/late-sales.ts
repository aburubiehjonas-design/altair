/**
 * Ventes qui s'arrêtent avant la fin d'une période (C19-124, C19-125) : combien de jours d'ouverture n'ont rien reçu. Module
 * pur ; l'accueil garde sa propre règle (`lateSales`), qui ne dit que « en retard ou non ».
 */
import type { DailyActual, Period } from "@/lib/finance";
import { weekdayOf } from "@/lib/finance/forecast";
import { publicHolidayOn } from "@/lib/forecast/calendar";
import { closedWeekdays } from "@/lib/home/figures";
import { addDaysIso } from "@/lib/reports/period";

export interface LateSales {
  id: string;
  /** Dernier jour de vente reçu. */
  until: string;
  /** Jours d'ouverture habituels sans vente depuis, jusqu'à la fin de la période. */
  missing: number;
}

/**
 * Jours de fermeture habituels, jours fériés et fermetures notées écartés. Des ventes après la période : c'était une
 * fermeture, rien ne manque. Un restaurant sans aucune vente lue n'est pas compté (son chiffre d'affaires est « manquant »).
 */
export function missingSales(
  rows: readonly DailyActual[],
  establishmentIds: readonly string[],
  period: Period,
  noted: readonly { establishmentId: string; date: string }[],
): LateSales[] {
  const off = new Set(noted.map((n) => `${n.establishmentId}|${n.date}`));
  return establishmentIds.flatMap((id) => {
    const until = rows.reduce<string | null>(
      (a, r) => (r.establishmentId === id && (!a || r.date > a) ? r.date : a),
      null,
    );
    if (!until || until >= period.to) return [];
    const closed = closedWeekdays(rows, id, addDaysIso(until, 1));
    let missing = 0;
    for (let d = [addDaysIso(until, 1), period.from].sort()[1]!; d <= period.to; d = addDaysIso(d, 1))
      if (!closed.has(weekdayOf(d)) && !off.has(`${id}|${d}`) && !publicHolidayOn(d)) missing++;
    return missing ? [{ id, until, missing }] : [];
  });
}

/**
 * Vue de plusieurs restaurants : ceux qui n'ont aucune vente lue alors que d'autres en ont (C07-231). Leurs charges entrent dans
 * le total du groupe sans rien en face, et aucune des règles ci-dessus n'en parle. `booked` : chiffre d'affaires du comptable.
 */
export function silentRestaurants(
  rows: readonly DailyActual[],
  establishmentIds: readonly string[],
  booked: ReadonlySet<string>,
): string[] {
  const sold = new Set([...rows.map((r) => r.establishmentId), ...booked]);
  const silent = establishmentIds.filter((id) => !sold.has(id));
  return silent.length < establishmentIds.length ? silent : [];
}

/** Phrase des restaurants sans aucune vente ; null s'il n'y en a pas. */
export function silentRestaurantsNotice(silent: readonly string[], names: ReadonlyMap<string, string>): string | null {
  const known = silent.flatMap((id) => names.get(id) ?? []);
  if (!known.length) return null;
  const many = known.length > 1;
  // Un groupe de soixante restaurants ne lit pas soixante noms : trois, puis le nombre des autres.
  const others = known.length - 3;
  const list = known.slice(0, 3).join(", ") + (others > 0 ? ` et ${others} autre${others > 1 ? "s" : ""}` : "");
  return `${list} : aucune vente reçue. ${many ? "Leurs" : "Ses"} charges connues comptent dans le total, sans ventes en face.`;
}

/** Rythme d'ouverture lu dans les jours vendus ; le même sert à tous les mois d'un restaurant (vitesse, tour 110). */
export interface SalesRhythm {
  sold: ReadonlySet<string>;
  first: string | null;
  last: string | null;
  /** Par jour de la semaine, entre la première et la dernière vente : jours passés et jours vendus. */
  seen: readonly { all: number; sold: number }[];
}

export function salesRhythm(soldDates: readonly string[]): SalesRhythm {
  const sold = new Set(soldDates);
  const sorted = [...sold].sort();
  const [first, last] = [sorted[0] ?? null, sorted.at(-1) ?? null];
  const seen = Array.from({ length: 7 }, () => ({ all: 0, sold: 0 }));
  if (first && last)
    for (let d = first; d <= last; d = addDaysIso(d, 1)) {
      const w = seen[weekdayOf(d)]!;
      w.all++;
      if (sold.has(d)) w.sold++;
    }
  return { sold, first, last, seen };
}

/**
 * Jours d'ouverture habituels sans aucune vente dans la période (C19-127, C19-128). Un jour de la semaine est « ouvert » s'il a
 * vendu au moins une fois sur deux entre la première et la dernière vente lue : la règle vaut aussi les premières semaines et
 * juste après un trou. Jours fériés et fermetures notées écartés. Aucune vente lue : rien n'est dit ici.
 */
export function emptyOpenDays(soldDates: readonly string[], period: Period, noted: ReadonlySet<string>): string[] {
  return emptyDaysOf(salesRhythm(soldDates), period, noted);
}

function emptyDaysOf({ sold, first, seen }: SalesRhythm, period: Period, noted: ReadonlySet<string>): string[] {
  if (!first) return [];
  const out: string[] = [];
  for (let d = period.from; d <= period.to; d = addDaysIso(d, 1)) {
    const w = seen[weekdayOf(d)]!;
    if (w.sold && w.sold * 2 >= w.all && !sold.has(d) && !noted.has(d) && !publicHolidayOn(d)) out.push(d);
  }
  return out;
}

export interface SalesHole {
  id: string;
  from: string;
  to: string;
  /** Jours d'ouverture habituels sans vente, à la suite. */
  days: number;
}

/** Un trou plus court est le plus souvent un jour de repos ou une fermeture d'un soir. */
export const HOLE_DAYS = 3;

/** Trous au milieu des ventes (C19-128) : au moins trois jours d'ouverture de suite sans rien, avec des ventes avant et après. */
export function salesHoles(
  rows: readonly DailyActual[],
  establishmentIds: readonly string[],
  period: Period,
  noted: readonly { establishmentId: string; date: string }[],
): SalesHole[] {
  return establishmentIds.flatMap((id) =>
    holesOf(id, salesRhythm(rows.filter((r) => r.establishmentId === id).map((r) => r.date)), period, noted),
  );
}

/** Trous d'un restaurant dont le rythme est déjà connu : plusieurs mois de suite sans relire toute son année. */
export function holesOf(
  id: string,
  rhythm: SalesRhythm,
  period: Period,
  noted: readonly { establishmentId: string; date: string }[],
): SalesHole[] {
  const { sold, first, last } = rhythm;
  if (!first || !last) return [];
  const off = new Set(noted.filter((n) => n.establishmentId === id).map((n) => n.date));
  const holes: SalesHole[] = [];
  let run: SalesHole | null = null;
  let previous = "";
  for (const d of emptyDaysOf(rhythm, period, off)) {
    if (d < first || d > last) continue;
    let sameRun = !!run;
    for (let x = addDaysIso(previous || d, 1); run && x < d; x = addDaysIso(x, 1)) if (sold.has(x)) sameRun = false;
    if (run && sameRun) {
      run.to = d;
      run.days++;
    } else holes.push((run = { id, from: d, to: d, days: 1 }));
    previous = d;
  }
  return holes.filter((h) => h.days >= HOLE_DAYS);
}

const fr = (iso: string) => iso.split("-").reverse().join("/");

/** Phrase des trous de ventes : trois au plus, les plus longs d'abord, le nombre des autres est dit. */
export function salesHolesNotice(holes: readonly SalesHole[], names: ReadonlyMap<string, string>): string | null {
  if (!holes.length) return null;
  const shown = [...holes].sort((a, b) => b.days - a.days || b.from.localeCompare(a.from)).slice(0, 3);
  const text = shown.map((h) => {
    const name = names.size > 1 ? names.get(h.id) : null;
    return `${name ? `${name} : ` : ""}du ${fr(h.from)} au ${fr(h.to)}, ${h.days} jours d'ouverture.`;
  });
  const others = holes.length - shown.length;
  return [
    ...text,
    ...(others ? [`Et ${others} autre${others > 1 ? "s" : ""} période${others > 1 ? "s" : ""}.`] : []),
  ].join(" ");
}

/** Phrase de l'alerte ; null sous deux jours d'ouverture sans vente (l'import de la veille arrive souvent le matin). */
export function lateSalesNotice(late: readonly LateSales[], names: ReadonlyMap<string, string>): string | null {
  const shown = late.filter((l) => l.missing >= 2);
  if (!shown.length) return null;
  return shown
    .map((l) => {
      const name = names.size > 1 ? names.get(l.id) : null;
      return `${name ? `${name} : dernière` : "Dernière"} vente reçue le ${l.until.split("-").reverse().join("/")}, ${l.missing} jours d'ouverture sans vente depuis.`;
    })
    .join(" ");
}

/** Première vente connue d'un restaurant, après le début d'une période de comparaison. */
export interface SalesStart {
  id: string;
  from: string;
}

/** Une ouverture dans la première semaine ne change presque rien à la comparaison. */
const START_DAYS = 7;
/** En dessous d'un mois, une ouverture se voit d'elle-même et une semaine creuse passerait pour une ouverture. */
const MONTH_DAYS = 28;

/**
 * Restaurants dont les ventes commencent en cours de période, ou après quand un autre vendait déjà (C19-295) : la période ne
 * compte alors qu'une partie des ventes, et l'écart avec elle ne mesure que l'ouverture. Aucune vente du tout : le chiffre est
 * manquant, il n'y a pas d'écart.
 */
export function lateStarts(firsts: readonly SalesStart[], period: Period): SalesStart[] {
  if (addDaysIso(period.from, MONTH_DAYS - 1) > period.to || !firsts.some((f) => f.from <= period.to)) return [];
  return firsts.filter((f) => f.from >= addDaysIso(period.from, START_DAYS));
}

export function lateStartsNotice(starts: readonly SalesStart[], names: ReadonlyMap<string, string>): string | null {
  if (!starts.length) return null;
  const dits = starts.map((x) => {
    const name = names.size > 1 ? names.get(x.id) : null;
    return name ? `${name} le ${fr(x.from)}` : `le ${fr(x.from)}`;
  });
  return `Premières ventes connues : ${dits.join(", ")}. La période comparée n'est pas complète : l'écart avec elle est trompeur.`;
}
