/**
 * Heure et journée de service à Paris, à part des règles de la pointeuse (`clock.ts`) : les écrans HACCP n'en veulent pas
 * davantage, et téléchargeaient toute la pointeuse sur un téléphone de cuisine (appli HACCP, tour 233).
 */
import { formatDiffere } from "@/lib/format/format-differe";

/** Heure (Paris) avant laquelle un pointage compte pour la journée de la veille. */
export const SERVICE_DAY_CUTOFF_HOUR = 5;

// Créé une seule fois : un Intl.DateTimeFormat coûte cher à construire et la page Planning l'appelait des centaines de fois.
const PARIS_PARTS = formatDiffere("en-GB", {
  timeZone: "Europe/Paris",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
type ParisParts = { y: string; m: string; d: string; h: number; min: number };
const computeParts = (d: Date | number): ParisParts => {
  const p = PARIS_PARTS.formatToParts(d);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "00";
  return { y: g("year"), m: g("month"), d: g("day"), h: Number(g("hour")), min: Number(g("minute")) };
};
/**
 * Le décalage de Paris est gardé en mémoire pour chaque jour UTC, puis l'heure s'en déduit sans appeler Intl. La mémoire
 * d'avant, par quart d'heure, ne tenait que 83 jours : trois ans de pointages la vidaient sans cesse. Un jour de
 * changement d'heure (`null`), ou avant 1912 (décalage de 9 min 21 s), le calcul reste direct.
 */
const DAY = 86_400_000;
const SINCE_1912 = Date.UTC(1912, 0, 1);
const offsets = new Map<number, number | null>();
const offsetAt = (t: number) => {
  const p = computeParts(t);
  return Date.UTC(Number(p.y), Number(p.m) - 1, Number(p.d), p.h, p.min) - t;
};
const two = (n: number) => String(n).padStart(2, "0");
const parts = (d: Date): ParisParts => {
  const t = d.getTime();
  if (!(t >= SINCE_1912)) return computeParts(d);
  const day = Math.floor(t / DAY);
  let offset = offsets.get(day);
  if (offset === undefined) {
    const start = offsetAt(day * DAY);
    offset = start === offsetAt((day + 1) * DAY) ? start : null;
    // Un jour tient en quelques octets : 20 000 jours font 54 ans.
    if (offsets.size >= 20_000) offsets.clear();
    offsets.set(day, offset);
  }
  if (offset === null) return computeParts(d);
  const local = new Date(t + offset);
  return {
    y: String(local.getUTCFullYear()),
    m: two(local.getUTCMonth() + 1),
    d: two(local.getUTCDate()),
    h: local.getUTCHours(),
    min: local.getUTCMinutes(),
  };
};

/** Heure de Paris « HH:MM ». */
export function parisHHMM(d: Date): string {
  const p = parts(d);
  return `${String(p.h).padStart(2, "0")}:${String(p.min).padStart(2, "0")}`;
}

/** Date de Paris « AAAA-MM-JJ ». */
export function parisDate(d: Date): string {
  const p = parts(d);
  return `${p.y}-${p.m}-${p.d}`;
}

/** Journée de service d'un pointage (avant 5 h : la veille). L'HACCP a sa propre limite (src/lib/haccp/service-time.ts). */
export function serviceDay(at: Date, cutoffHour: number = SERVICE_DAY_CUTOFF_HOUR): string {
  const p = parts(at);
  if (p.h >= cutoffHour) return `${p.y}-${p.m}-${p.d}`;
  const prev = new Date(Date.UTC(Number(p.y), Number(p.m) - 1, Number(p.d) - 1));
  return prev.toISOString().slice(0, 10);
}
