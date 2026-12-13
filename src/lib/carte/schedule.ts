/**
 * Cartes de l'année (v0.396) : chaque carte peut avoir ses dates (« du 10 au 15 février », « chaque année » ou une seule
 * fois). Le lien permanent de l'établissement (QR des tables, fiche Google) montre tout seul la carte du jour.
 * Règles pures, sans base ni horloge implicite.
 *
 * Carte du jour : parmi les cartes dont les dates couvrent le jour, la plus courte gagne (une carte « Saint-Valentin »
 * passe devant la « Carte d'hiver ») ; à égalité, la plus récemment modifiée. Une carte avec une saison et sans dates
 * suit sa saison chaque année. Sans carte datée ce jour-là : la carte sans dates la plus récemment modifiée, sinon la
 * carte de saison terminée le plus récemment (elle reste jusqu'à la suivante), sinon la plus récemment modifiée.
 */
import { z } from "zod";
import type { Season } from "./rules";

export type CardSchedule = { from: string; to: string; yearly: boolean };

const ISO = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
export const scheduleSchema = z.object({ from: z.string().regex(ISO), to: z.string().regex(ISO), yearly: z.boolean() });

const validDay = (iso: string) => { const d = new Date(`${iso}T12:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso; };

/** Relecture (jsonb) : dates mal formées ou impossibles = pas de dates. */
export function parseSchedule(v: unknown): CardSchedule | null {
  const p = scheduleSchema.safeParse(v);
  if (!p.success || !validDay(p.data.from) || !validDay(p.data.to)) return null;
  // Une seule fois : la fin ne précède jamais le début. Chaque année : « du 21/12 au 20/03 » passe par le 1er janvier.
  if (!p.data.yearly && p.data.to < p.data.from) return null;
  return p.data;
}

/** Dates tapées dans l'éditeur ; erreur lisible, ou null (« toute l'année »). */
export function readSchedule(input: { from?: string | null; to?: string | null; yearly?: boolean }): { ok: true; schedule: CardSchedule | null } | { ok: false; message: string } {
  const from = (input.from ?? "").trim(), to = (input.to ?? "").trim();
  if (!from && !to) return { ok: true, schedule: null };
  if (!from || !to) return { ok: false, message: "Choisissez les deux dates." };
  const s = parseSchedule({ from, to, yearly: !!input.yearly });
  if (!s) return { ok: false, message: input.yearly ? "Dates invalides." : "La fin est avant le début." };
  return { ok: true, schedule: s };
}

/**
 * Saisons (pour une carte qui a une saison et pas de dates) : mois-jour de début et de fin, chaque année. Saisons « du
 * 1er du mois » (été = juin à août), comme les cartes de restaurant changent en pratique. Le 29 février suit l'hiver
 * fini la veille (carte de saison terminée le plus récemment).
 */
export const SEASON_DAYS: Record<Season, [string, string]> = {
  printemps: ["03-01", "05-31"], ete: ["06-01", "08-31"], automne: ["09-01", "11-30"], hiver: ["12-01", "02-28"],
};

/** Raccourcis d'une touche dans l'éditeur (mois-jour, chaque année). */
export const PRESETS: { key: string; label: string; from: string; to: string }[] = [
  { key: "ete", label: "Été", from: "06-01", to: "08-31" },
  { key: "automne", label: "Automne", from: "09-01", to: "11-30" },
  { key: "hiver", label: "Hiver", from: "12-01", to: "02-28" },
  { key: "printemps", label: "Printemps", from: "03-01", to: "05-31" },
  { key: "saint-valentin", label: "Saint-Valentin", from: "02-12", to: "02-15" },
  { key: "fetes", label: "Fêtes", from: "12-20", to: "12-31" },
];

/** Dates d'un raccourci pour l'année du jour (le début tombe cette année ; une fin avant le début passe à l'année suivante). */
export function presetSchedule(key: string, today: string): CardSchedule | null {
  const p = PRESETS.find((x) => x.key === key);
  if (!p) return null;
  const y = Number(today.slice(0, 4));
  return { from: `${y}-${p.from}`, to: `${p.to < p.from ? y + 1 : y}-${p.to}`, yearly: true };
}

const md = (iso: string) => iso.slice(5, 10);

/** Le jour (AAAA-MM-JJ, heure de Paris) est-il dans les dates ? */
export function covers(s: CardSchedule, day: string): boolean {
  if (!s.yearly) return s.from <= day && day <= s.to;
  const a = md(s.from), b = md(s.to), d = md(day);
  return a <= b ? a <= d && d <= b : d >= a || d <= b;
}

/** Nombre de jours couverts (pour départager : la carte la plus courte gagne). */
export function spanDays(s: CardSchedule): number {
  const days = (iso: string) => Date.UTC(2001, Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 86_400_000;
  if (!s.yearly) return Math.round((Date.parse(`${s.to}T00:00:00Z`) - Date.parse(`${s.from}T00:00:00Z`)) / 86_400_000) + 1;
  const a = days(s.from), b = days(s.to);
  return (b >= a ? b - a : 365 - a + b) + 1;
}

/** Dates effectives d'une carte : les siennes, sinon celles de sa saison (chaque année), sinon aucune. */
export function effectiveSchedule(c: { schedule: CardSchedule | null; season: Season | null }, year = 2001): CardSchedule | null {
  if (c.schedule) return c.schedule;
  if (!c.season) return null;
  const [a, b] = SEASON_DAYS[c.season];
  return { from: `${year}-${a}`, to: `${b < a ? year + 1 : year}-${b}`, yearly: true };
}

export type SchedulableCard = { id: string; schedule: CardSchedule | null; season: Season | null; updatedAt: Date };

/** Carte du jour d'un établissement (voir l'en-tête), ou null s'il n'a aucune carte. */
export function activeCard<T extends SchedulableCard>(cards: T[], day: string): T | null {
  if (!cards.length) return null;
  const recent = (a: T, b: T) => b.updatedAt.getTime() - a.updatedAt.getTime();
  const dated = cards.flatMap((c) => { const s = effectiveSchedule(c); return s && covers(s, day) ? [{ c, span: spanDays(s) }] : []; });
  if (dated.length) return dated.sort((a, b) => a.span - b.span || recent(a.c, b.c))[0]!.c;
  const undated = cards.filter((c) => !effectiveSchedule(c)).sort(recent);
  if (undated[0]) return undated[0];
  // Entre deux périodes : la carte longue (saison, plus d'un mois) qui s'est terminée le plus récemment reste en place
  // jusqu'à la suivante ; un événement terminé (Saint-Valentin) ne revient jamais tout seul.
  const ended = cards.flatMap((c) => {
    const s = effectiveSchedule(c)!;
    if (spanDays(s) <= 31) return [];
    const gap = daysSinceEnd(s, day);
    return gap === null ? [] : [{ c, gap }];
  }).sort((a, b) => a.gap - b.gap || recent(a.c, b.c));
  return ended[0]?.c ?? [...cards].sort(recent)[0]!;
}

/** Jours écoulés depuis la fin de la période (chaque année : la dernière fin passée), null si elle n'est pas encore finie. */
function daysSinceEnd(s: CardSchedule, day: string): number | null {
  const t = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;
  if (!s.yearly) return s.to < day ? t(day) - t(s.to) : null;
  const y = Number(day.slice(0, 4));
  const end = `${y}-${s.to.slice(5)}` < day ? `${y}-${s.to.slice(5)}` : `${y - 1}-${s.to.slice(5)}`;
  return t(day) - t(end);
}

const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const frDay = (iso: string, withYear: boolean) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}${withYear ? ` ${iso.slice(0, 4)}` : ""}`;

/** « 12 févr. → 15 févr. · chaque année », « 1 mars 2027 → 3 mars 2027 ». */
export function scheduleLabel(s: CardSchedule): string {
  return s.yearly ? `${frDay(s.from, false)} → ${frDay(s.to, false)} · chaque année` : `${frDay(s.from, true)} → ${frDay(s.to, true)}`;
}
