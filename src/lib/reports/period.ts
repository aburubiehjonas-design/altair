/** Périodes des rapports (dates civiles AAAA-MM-JJ, calculées en UTC pour ignorer les changements d'heure). */
import { Money, type Period } from "@/lib/finance";
import { comparisonPeriod, wholeMonths } from "@/lib/finance/profit";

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

export const lastMonth = (today: string): Period => monthOf(addDaysIso(monthOf(today).from, -1));
export const lastWeek = (today: string): Period => weekOf(addDaysIso(weekOf(today).from, -1));

/** Période précédente : autant de mois entiers juste avant pour des mois entiers (C19-265), sinon même nombre de jours. */
export function previousPeriod(p: Period): Period {
  if (wholeMonths(p)) return comparisonPeriod(p, "previous")!;
  const days = Math.round((d(p.to).getTime() - d(p.from).getTime()) / 86_400_000) + 1;
  // De 2 à 6 jours : un week-end face à un week-end, jamais face à un jeudi et un vendredi (C19-175).
  if (days > 1 && days < 7) return { from: addDaysIso(p.from, -7), to: addDaysIso(p.to, -7) };
  return { from: addDaysIso(p.from, -days), to: addDaysIso(p.from, -1) };
}

/**
 * Période de comparaison `whole` de `p`, quand les ventes de `p` ne sont reçues que jusqu'à `until` : autant de jours,
 * comptés depuis le début. Retirer les jours manquants par la fin ne marche pas quand les deux mois n'ont pas la même
 * longueur : 10 jours de mars se comparaient à 7 jours de février (C12-199).
 */
export function comparedUntil(whole: Period, p: Period, until: string): Period {
  const elapsed = Math.round((d(until).getTime() - d(p.from).getTime()) / 86_400_000);
  const to = addDaysIso(whole.from, elapsed);
  return { from: whole.from, to: to < whole.to ? to : whole.to };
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
  // Mois entiers : la fin reste une fin de mois (janvier et février 2028, 29 février compris, vus depuis 2029).
  if (wholeMonths(p)) return { from: back(p.from), to: monthOf(back(monthOf(p.to).from)).to };
  return { from: back(p.from), to: back(p.to) };
}

/** Même période un an plus tôt (N-1). */
export const sameLastYear = (p: Period): Period => sameYearsBack(p, 1);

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
export const csvLine = (r: readonly (string | number | null | undefined)[]) => r.map(csvCell).join(";");
/** Lignes déjà préparées, en-tête compris (la marque du début fait lire les accents à Excel). */
export const csvJoin = (lines: readonly string[]) => "\uFEFF" + lines.join("\r\n");
export const csvDoc = (head: string[], rows: (string | number | null)[][]) => csvJoin([head, ...rows].map(csvLine));
/** Montant décimal « 1234.5000 » → « 1234,50 » (format Excel français). */
export const csvAmount = (v: string | null) => (v === null ? "" : Money.of(v).toFixed().replace(".", ","));
