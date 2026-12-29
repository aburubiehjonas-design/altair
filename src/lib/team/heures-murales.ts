/**
 * Durée d'un shift d'après ses heures de Paris, changement d'heure compris. Module sans autre import : lu par le planning, la
 * pointeuse et la paie, qui comptaient chacun à leur façon un service prévu la nuit du changement d'heure (tour 151).
 */
export const toMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
/** Début et fin en minutes depuis minuit du jour du shift ; fin ≤ début = lendemain. */
export function span(s: { startTime: string; endTime: string }) {
  const a = toMinutes(s.startTime);
  let b = toMinutes(s.endTime);
  if (b <= a) b += 1440;
  return { start: a, end: b };
}
/**
 * Minutes travaillées d'un shift. Quand sa date est connue, la nuit du changement d'heure compte le temps réellement
 * écoulé (fin mars : 22:00–06:00 = 7 h ; fin octobre : 9 h), sans rien saisir (v0.677). Ailleurs : heures murales.
 */
export const workedMinutes = (s: { startTime: string; endTime: string; breakMinutes: number; date?: unknown }) => {
  const { start, end } = span(s);
  if (typeof s.date === "string" && isDstWeekendDay(s.date))
    return Math.max(0, elapsedSpanMinutes(s.date, s.startTime, s.endTime) - s.breakMinutes);
  return Math.max(0, end - start - s.breakMinutes);
};
/** Dernier dimanche de mars ou d'octobre (changement d'heure en France) ou sa veille (shift de nuit qui le traverse). */
export function isDstWeekendDay(day: string): boolean {
  if (!/^\d{4}-(03|10)-\d{2}$/.test(day)) return false;
  const y = +day.slice(0, 4),
    m = +day.slice(5, 7) - 1,
    d = +day.slice(8, 10);
  const last = new Date(Date.UTC(y, m + 1, 0));
  const lastSunday = last.getUTCDate() - last.getUTCDay();
  return d === lastSunday || d === lastSunday - 1;
}

// Audit RH v0.631 (P1-6) : un DateTimeFormat créé à chaque appel coûtait 20 s sur la masse salariale de 3 000 salariés.
// Règle de l'Union européenne (directive 2000/84/CE, appliquée depuis 1996) : heure d'été du dernier dimanche de mars
// 01:00 UTC au dernier dimanche d'octobre 01:00 UTC. Avant 1996, formateur unique mis en cache.
const lastSundayUtc = (year: number, month: number) => {
  const last = new Date(Date.UTC(year, month + 1, 0));
  return Date.UTC(year, month, last.getUTCDate() - last.getUTCDay(), 1);
};
/** Début et fin de l'heure d'été d'une année, calculés une fois : cherchés quatre fois par service lu (C10-165). */
const ete = new Map<number, readonly [number, number]>();
function heureEte(year: number) {
  let bornes = ete.get(year);
  if (!bornes) {
    bornes = [lastSundayUtc(year, 2), lastSundayUtc(year, 9)];
    if (ete.size < 200) ete.set(year, bornes);
  }
  return bornes;
}
let parisFormat: Intl.DateTimeFormat | null = null;
export function parisOffsetMin(at: Date): number {
  const y = at.getUTCFullYear();
  if (y >= 1996) {
    const t = at.getTime();
    const [debut, fin] = heureEte(y);
    return t >= debut && t < fin ? 120 : 60;
  }
  parisFormat ??= new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Paris",
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
  const parts = parisFormat.formatToParts(at);
  const g = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  return (Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute")) - at.getTime()) / 60000;
}
/** Instant d'une heure murale de Paris (heure absente au passage à l'été : l'heure qui suit ; heure doublée à l'hiver : la seconde). */
export function parisWall(day: string, hhmm: string, plusDays: number): number {
  const guess = Date.UTC(
    +day.slice(0, 4),
    +day.slice(5, 7) - 1,
    +day.slice(8, 10) + plusDays,
    toMinutes(hhmm) / 60,
    toMinutes(hhmm) % 60,
  );
  const first = parisOffsetMin(new Date(guess - 60 * 60000));
  const t = guess - first * 60000;
  const off = parisOffsetMin(new Date(t));
  return off === first ? t : guess - off * 60000;
}

/**
 * Instant de fin d'un service commencé à `start`. La nuit d'octobre, 2 h sonne deux fois : un service prévu jusqu'à 2 h finit à
 * la première, comme le salarié qui part. Compté jusqu'à la seconde, 18:00–02:00 valait 9 h (tour 194).
 */
export function parisWallEnd(day: string, hhmm: string, plusDays: number, start: number): number {
  const t = parisWall(day, hhmm, plusDays),
    first = t - 60 * 60000;
  return first > start && parisOffsetMin(new Date(first)) > parisOffsetMin(new Date(t)) ? first : t;
}

/**
 * Durée écoulée réelle d'un shift daté (audit ChatGPT PEO-18) : un shift de nuit qui traverse le changement d'heure dure une
 * heure de moins (fin mars) ou de plus (fin octobre) que ce que disent ses heures murales.
 */
export function elapsedSpanMinutes(day: string, startTime: string, endTime: string): number {
  const { start, end } = span({ startTime, endTime });
  // Hors week-end de changement d'heure, le temps écoulé est celui des heures murales : rien à convertir (C10-165).
  if (start < 1440 && end <= 2880 && day >= "1996" && /^\d{4}-\d{2}-\d{2}$/.test(day) && !isDstWeekendDay(day))
    return end - start;
  const a = parisWall(day, startTime, 0);
  const b = parisWallEnd(day, endTime, end >= 1440 ? 1 : 0, a);
  const elapsed = Math.round((b - a) / 60000);
  // Garde-fou : jamais plus d'une heure d'écart avec les heures murales.
  return Math.abs(elapsed - (end - start)) <= 60 ? elapsed : end - start;
}

/**
 * Ce que le salarié lit sous son service quand l'heure change (tour 206) : sa nuit affiche 18:00 – 03:30 et 8 h 30 sans qu'il
 * sache pourquoi, et le dimanche on arrive une heure trop tard en mars. Null les autres jours.
 */
export function clockChangeNote(day: string, startTime: string, endTime: string): string | null {
  if (!isDstWeekendDay(day)) return null;
  const summer = day.slice(5, 7) === "03",
    season = summer ? "l'heure d'été" : "l'heure d'hiver";
  const { start, end } = span({ startTime, endTime });
  if (elapsedSpanMinutes(day, startTime, endTime) !== end - start)
    return `Passage à ${season} : ${summer ? "une heure de moins" : "une heure de plus"} cette nuit-là`;
  // Le samedi, un service fini avant le changement ne bouge pas ; le dimanche, l'heure a déjà changé.
  if (new Date(`${day}T12:00:00Z`).getUTCDay() !== 0) return null;
  return `${summer ? "Heure d'été" : "Heure d'hiver"} depuis cette nuit : ${summer ? "2 h est devenu 3 h" : "3 h est redevenu 2 h"}`;
}
