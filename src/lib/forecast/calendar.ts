/**
 * Calendrier des prévisions (cahier des charges §18 et §8 « planning proposé ») : jours fériés, vacances scolaires et
 * événements, sans appel réseau.
 *
 * - Jours fériés de métropole : calculés (date de Pâques par l'algorithme de Meeus / Jones / Butcher), aucune source externe.
 * - Vacances scolaires : périodes officielles par zone A, B, C recopiées des arrêtés du ministère de l'Éducation nationale
 *   (calendriers 2024-2025, 2025-2026 et 2026-2027). L'API officielle (data.education.gouv.fr) n'est pas joignable depuis
 *   l'environnement de développement (refus réseau le 01/12/2026) : voir INTEGRATION_REGISTRY.md. Une organisation peut
 *   toujours ajouter ou corriger une période dans ses événements.
 * - Zone scolaire d'un établissement : déduite du département de son code postal (académies), sinon « Donnée manquante ».
 *
 * Convention : une période de vacances va du premier jour sans classe (samedi) au dernier jour sans classe (dimanche
 * avant la reprise), bornes incluses.
 */

export type SchoolZone = "A" | "B" | "C";

export interface SchoolHoliday { label: string; from: string; to: string; zones: readonly SchoolZone[] }

/** Date de vérification de la table ci-dessous (recopiée des calendriers officiels publiés). */
export const SCHOOL_CALENDAR_CHECKED_ON = "2026-12-01";
export const SCHOOL_CALENDAR_SOURCE = "Calendrier scolaire officiel (education.gouv.fr), arrêtés 2024-2025, 2025-2026 et 2026-2027 ; zones A, B, C.";
const ALL: readonly SchoolZone[] = ["A", "B", "C"];

export const SCHOOL_HOLIDAYS: readonly SchoolHoliday[] = [
  // 2024-2025
  { label: "Vacances de la Toussaint", from: "2024-10-19", to: "2024-11-03", zones: ALL },
  { label: "Vacances de Noël", from: "2024-12-21", to: "2025-01-05", zones: ALL },
  { label: "Vacances d'hiver", from: "2025-02-22", to: "2025-03-09", zones: ["A"] },
  { label: "Vacances d'hiver", from: "2025-02-08", to: "2025-02-23", zones: ["B"] },
  { label: "Vacances d'hiver", from: "2025-02-15", to: "2025-03-02", zones: ["C"] },
  { label: "Vacances de printemps", from: "2025-04-19", to: "2025-05-04", zones: ["A"] },
  { label: "Vacances de printemps", from: "2025-04-05", to: "2025-04-21", zones: ["B"] },
  { label: "Vacances de printemps", from: "2025-04-12", to: "2025-04-27", zones: ["C"] },
  { label: "Pont de l'Ascension", from: "2025-05-29", to: "2025-06-01", zones: ALL },
  { label: "Vacances d'été", from: "2025-07-05", to: "2025-08-31", zones: ALL },
  // 2025-2026
  { label: "Vacances de la Toussaint", from: "2025-10-18", to: "2025-11-02", zones: ALL },
  { label: "Vacances de Noël", from: "2025-12-20", to: "2026-01-04", zones: ALL },
  { label: "Vacances d'hiver", from: "2026-02-07", to: "2026-02-22", zones: ["A"] },
  { label: "Vacances d'hiver", from: "2026-02-14", to: "2026-03-01", zones: ["B"] },
  { label: "Vacances d'hiver", from: "2026-02-21", to: "2026-03-08", zones: ["C"] },
  { label: "Vacances de printemps", from: "2026-04-04", to: "2026-04-19", zones: ["A"] },
  { label: "Vacances de printemps", from: "2026-04-11", to: "2026-04-26", zones: ["B"] },
  { label: "Vacances de printemps", from: "2026-04-18", to: "2026-05-03", zones: ["C"] },
  { label: "Pont de l'Ascension", from: "2026-05-14", to: "2026-05-17", zones: ALL },
  { label: "Vacances d'été", from: "2026-07-04", to: "2026-08-31", zones: ALL },
  // 2026-2027
  { label: "Vacances de la Toussaint", from: "2026-10-17", to: "2026-11-01", zones: ALL },
  { label: "Vacances de Noël", from: "2026-12-19", to: "2027-01-03", zones: ALL },
  { label: "Vacances d'hiver", from: "2027-02-13", to: "2027-02-28", zones: ["A"] },
  { label: "Vacances d'hiver", from: "2027-02-20", to: "2027-03-07", zones: ["B"] },
  { label: "Vacances d'hiver", from: "2027-02-06", to: "2027-02-21", zones: ["C"] },
  { label: "Vacances de printemps", from: "2027-04-10", to: "2027-04-25", zones: ["A"] },
  { label: "Vacances de printemps", from: "2027-04-17", to: "2027-05-02", zones: ["B"] },
  { label: "Vacances de printemps", from: "2027-04-03", to: "2027-04-18", zones: ["C"] },
  { label: "Pont de l'Ascension", from: "2027-05-06", to: "2027-05-09", zones: ALL },
  { label: "Vacances d'été", from: "2027-07-03", to: "2027-08-31", zones: ALL },
];

/** Premier et dernier jour couverts par la table (au-delà : « Donnée manquante » pour les vacances). */
export const SCHOOL_CALENDAR_RANGE = { from: "2024-09-01", to: "2027-08-31" } as const;

/* Académies → zone (départements de métropole). Corse et outre-mer : pas de zone A/B/C. */
const ZONE_A = ["25", "39", "70", "90", "24", "33", "40", "47", "64", "03", "15", "43", "63", "21", "58", "71", "89", "07", "26", "38", "73", "74", "19", "23", "87", "01", "42", "69", "16", "17", "79", "86"];
const ZONE_C = ["75", "77", "93", "94", "78", "91", "92", "95", "11", "30", "34", "48", "66", "09", "12", "31", "32", "46", "65", "81", "82"];

/** Zone scolaire d'après un code postal français ; null si inconnu, en Corse ou outre-mer. */
export function schoolZoneOf(postalCode: string | null | undefined): SchoolZone | null {
  const cp = (postalCode ?? "").replace(/\s/g, "");
  if (!/^\d{5}$/.test(cp)) return null;
  const dept = cp.slice(0, 2);
  if (dept === "20" || dept === "97" || dept === "98") return null;
  if (ZONE_A.includes(dept)) return "A";
  if (ZONE_C.includes(dept)) return "C";
  return "B";
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const plus = (date: string, n: number) => iso(new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000));

/** Dimanche de Pâques (calendrier grégorien). */
export function easterSunday(year: number): string {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Les 11 jours fériés légaux de métropole (Code du travail, art. L3133-1). */
export function publicHolidays(year: number): { date: string; label: string }[] {
  const easter = easterSunday(year);
  return [
    { date: `${year}-01-01`, label: "Jour de l'an" },
    { date: plus(easter, 1), label: "Lundi de Pâques" },
    { date: `${year}-05-01`, label: "Fête du Travail" },
    { date: `${year}-05-08`, label: "Victoire 1945" },
    { date: plus(easter, 39), label: "Ascension" },
    { date: plus(easter, 50), label: "Lundi de Pentecôte" },
    { date: `${year}-07-14`, label: "Fête nationale" },
    { date: `${year}-08-15`, label: "Assomption" },
    { date: `${year}-11-01`, label: "Toussaint" },
    { date: `${year}-11-11`, label: "Armistice 1918" },
    { date: `${year}-12-25`, label: "Noël" },
  ].sort((x, y) => x.date.localeCompare(y.date));
}

const holidayCache = new Map<number, Map<string, string>>();
export function publicHolidayOn(date: string): string | null {
  const y = Number(date.slice(0, 4));
  if (!holidayCache.has(y)) holidayCache.set(y, new Map(publicHolidays(y).map((h) => [h.date, h.label])));
  return holidayCache.get(y)!.get(date) ?? null;
}

/** Vacances scolaires d'une zone à une date : libellé, null si jour de classe, undefined si hors de la table (inconnu). */
export function schoolHolidayOn(date: string, zone: SchoolZone): string | null | undefined {
  if (date < SCHOOL_CALENDAR_RANGE.from || date > SCHOOL_CALENDAR_RANGE.to) return undefined;
  return SCHOOL_HOLIDAYS.find((h) => h.zones.includes(zone) && date >= h.from && date <= h.to)?.label ?? null;
}

/** Événement saisi par l'organisation (salon, concert, travaux, match…) avec un effet attendu facultatif. */
export interface CalendarEvent { id?: string; establishmentId: string | null; label: string; from: string; to: string; impactPct: string | null }

export interface DayContext {
  date: string;
  publicHoliday: string | null;
  /** Libellé des vacances, null = période scolaire, undefined = calendrier inconnu (zone ou année). */
  schoolHoliday: string | null | undefined;
  events: CalendarEvent[];
}

/** Contexte d'un jour pour un établissement (zone null = vacances inconnues). */
export function dayContext(date: string, zone: SchoolZone | null, events: readonly CalendarEvent[], establishmentId: string): DayContext {
  return {
    date,
    publicHoliday: publicHolidayOn(date),
    schoolHoliday: zone ? schoolHolidayOn(date, zone) : undefined,
    events: events.filter((e) => (e.establishmentId === null || e.establishmentId === establishmentId) && date >= e.from && date <= e.to),
  };
}

/** Type d'un jour pour mesurer un effet : férié prime sur vacances. */
export type DayKind = "ferie" | "vacances" | "normal" | "inconnu";
export function dayKind(c: DayContext): DayKind {
  if (c.publicHoliday) return "ferie";
  if (c.schoolHoliday === undefined) return "inconnu";
  return c.schoolHoliday ? "vacances" : "normal";
}
