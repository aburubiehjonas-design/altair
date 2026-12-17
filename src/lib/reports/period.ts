/** Périodes des rapports (dates civiles AAAA-MM-JJ, calculées en UTC pour ignorer les changements d'heure). */
import { Money, type Period } from "@/lib/finance";

const d = (iso: string) => new Date(`${iso}T00:00:00Z`);
const iso = (x: Date) => x.toISOString().slice(0, 10);
export const addDaysIso = (s: string, n: number) => iso(new Date(d(s).getTime() + n * 86_400_000));

export const monthOf = (day: string): Period => {
  const y = Number(day.slice(0, 4)),
    m = Number(day.slice(5, 7)) - 1;
  return { from: iso(new Date(Date.UTC(y, m, 1))), to: iso(new Date(Date.UTC(y, m + 1, 0))) };
};
/** Semaine du lundi au dimanche contenant `day`. */
export const weekOf = (day: string): Period => {
  const wd = (d(day).getUTCDay() + 6) % 7;
  const from = addDaysIso(day, -wd);
  return { from, to: addDaysIso(from, 6) };
};
/** Jour ISO de la semaine d'une date civile (1 = lundi … 7 = dimanche), calculé en UTC. */
export const isoWeekdayOf = (day: string) => ((d(day).getUTCDay() + 6) % 7) + 1;

/**
 * Occurrence la plus récente déjà passée d'un envoi quotidien (K-142, ADR-109) : un jour coché O (≤ aujourd'hui) à l'heure
 * `sendTime` (heure de Paris). Aujourd'hui compte s'il est coché et que `hhmm` ≥ `sendTime` (envoi normal) ; sinon on remonte
 * au plus `lookbackDays` jours (rattrapage, `catchUp`). Période envoyée : la veille de l'occurrence. null si aucun jour coché
 * dans la fenêtre. Une seule occurrence, la plus récente : les plus anciennes ne sont jamais renvoyées.
 */
export function dailyOccurrence(
  today: string,
  hhmm: string,
  sendTime: string,
  weekdays: readonly number[],
  lookbackDays = 7,
): { occurrence: string; period: Period; catchUp: boolean } | null {
  const at = (occurrence: string, catchUp: boolean) => {
    const y = addDaysIso(occurrence, -1);
    return { occurrence, period: { from: y, to: y }, catchUp };
  };
  if (weekdays.includes(isoWeekdayOf(today)) && hhmm >= sendTime) return at(today, false);
  for (let j = 1; j <= lookbackDays; j++) {
    const day = addDaysIso(today, -j);
    if (weekdays.includes(isoWeekdayOf(day))) return at(day, true);
  }
  return null;
}

export const lastMonth = (today: string): Period => monthOf(addDaysIso(monthOf(today).from, -1));
export const lastWeek = (today: string): Period => weekOf(addDaysIso(weekOf(today).from, -1));

/** Période précédente de même nature (mois précédent pour un mois entier, sinon même nombre de jours juste avant). */
export function previousPeriod(p: Period): Period {
  const m = monthOf(p.from);
  if (m.from === p.from && m.to === p.to) return monthOf(addDaysIso(p.from, -1));
  const days = Math.round((d(p.to).getTime() - d(p.from).getTime()) / 86_400_000) + 1;
  return { from: addDaysIso(p.from, -days), to: addDaysIso(p.from, -1) };
}

/**
 * Même période `years` ans plus tôt (FIN-COMPARE-002) : mois entier → même mois de l'année visée ;
 * un 29 février devient le 28 quand l'année visée n'est pas bissextile.
 */
export function sameYearsBack(p: Period, years: number): Period {
  if (!Number.isInteger(years) || years < 1) throw new Error("Nombre d'années invalide");
  const back = (s: string) => {
    const y = Number(s.slice(0, 4)) - years,
      md = s.slice(5);
    const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    return `${String(y).padStart(4, "0")}-${md === "02-29" && !leap ? "02-28" : md}`;
  };
  const m = monthOf(p.from);
  if (m.from === p.from && m.to === p.to) return monthOf(back(p.from));
  return { from: back(p.from), to: back(p.to) };
}

/** Même période un an plus tôt (N-1). */
export const sameLastYear = (p: Period): Period => sameYearsBack(p, 1);

export const PRESETS = [
  { code: "mois-dernier", label: "Mois dernier" },
  { code: "mois", label: "Ce mois-ci" },
  { code: "semaine-derniere", label: "Semaine dernière" },
  { code: "semaine", label: "Cette semaine" },
] as const;

export function resolvePeriod(
  preset: string | undefined,
  from: string | undefined,
  to: string | undefined,
  today: string,
): { period: Period; preset: string } {
  const ok = (s: string | undefined) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(d(s).getTime());
  if (preset === "perso" && ok(from) && ok(to) && from! <= to! && to! <= today) {
    const days = (d(to!).getTime() - d(from!).getTime()) / 86_400_000;
    if (days <= 366) return { period: { from: from!, to: to! }, preset: "perso" };
  }
  switch (preset) {
    case "mois":
      return { period: { from: monthOf(today).from, to: today }, preset };
    case "semaine":
      return { period: { from: weekOf(today).from, to: today }, preset };
    case "semaine-derniere":
      return { period: lastWeek(today), preset };
    default:
      return { period: lastMonth(today), preset: "mois-dernier" };
  }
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
export function periodLabel(p: Period): string {
  const m = monthOf(p.from);
  if (m.from === p.from && m.to === p.to) return `${MONTHS[Number(p.from.slice(5, 7)) - 1]} ${p.from.slice(0, 4)}`;
  const f = (s: string) => s.split("-").reverse().join("/");
  if (p.from === p.to) return `le ${f(p.from)}`;
  return `du ${f(p.from)} au ${f(p.to)}`;
}

/** Cellule CSV (« ; », guillemets, neutralisation des formules Excel). */
export const csvCell = (v: string | number | null | undefined) => {
  const s = v === null || v === undefined ? "" : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d+([.,]\d+)?$/.test(s) ? `'${s}` : s;
  return /[;"\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
export const csvDoc = (head: string[], rows: (string | number | null)[][]) =>
  "﻿" + [head.map(csvCell).join(";"), ...rows.map((r) => r.map(csvCell).join(";"))].join("\r\n");
/** Montant décimal « 1234.5000 » → « 1234,50 » (format Excel français). */
export const csvAmount = (v: string | null) => (v === null ? "" : Money.of(v).toFixed().replace(".", ","));
