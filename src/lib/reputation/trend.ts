/**
 * Avis par mois et explication d'une baisse (v0.635, audit Marketing lot 2, MKX-16). Règles pures, sans base.
 * Question posée par l'audit : une baisse du nombre d'avis (295 en octobre, 62 en novembre) est-elle réelle ou vient-elle
 * d'une lecture incomplète des avis Google ? On compare le nombre d'avis lus par ALTAIR au total annoncé par Google.
 * Aucune cause n'est inventée : si la lecture est complète, la baisse est dite réelle, sans en deviner la raison.
 */

import { nombre } from "@/lib/format/nombre";

export interface MonthCount {
  /** « AAAA-MM » */
  month: string;
  n: number;
}
export interface ReviewReading {
  /** Total d'avis annoncé par Google à la dernière lecture (null : jamais lu). */
  googleTotal: number | null;
  /** Avis Google enregistrés dans ALTAIR. */
  inAltair: number;
  /** Reprise des avis anciens terminée (tous les lots de 1 000 lus). */
  backfillDone: boolean;
}
export interface ReviewTrend {
  months: MonthCount[];
  complete: boolean | null;
  /** Variation du dernier mois complet par rapport au précédent, en % (null : pas de base). */
  change: number | null;
  message: string;
}

const MONTHS_FR = [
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
export const monthLabel = (m: string) => MONTHS_FR[Number(m.slice(5, 7)) - 1] ?? m;
const MONTHS_SHORT = [
  "janv.",
  "févr.",
  "mars",
  "avr.",
  "mai",
  "juin",
  "juil.",
  "août",
  "sept.",
  "oct.",
  "nov.",
  "déc.",
];
/** Mois abrégé à la française (« oct. », « déc. »), pour les colonnes étroites. */
export const monthShort = (m: string) => MONTHS_SHORT[Number(m.slice(5, 7)) - 1] ?? m;

/** Les `count` derniers mois jusqu'au mois de `today` (inclus), les mois sans avis à 0 (un vrai zéro : aucun avis lu ce mois-là). */
export function lastMonths(today: string, rows: readonly MonthCount[], count = 6): MonthCount[] {
  const by = new Map(rows.map((r) => [r.month, r.n]));
  let y = Number(today.slice(0, 4)),
    m = Number(today.slice(5, 7));
  const out: MonthCount[] = [];
  for (let i = 0; i < count; i++) {
    const key = `${y}-${String(m).padStart(2, "0")}`;
    out.unshift({ month: key, n: by.get(key) ?? 0 });
    m -= 1;
    if (m === 0) {
      m = 12;
      y -= 1;
    }
  }
  return out;
}

/** Lecture complète : ALTAIR a au moins autant d'avis que Google en annonce. */
export function readingComplete(r: ReviewReading): boolean | null {
  if (r.googleTotal === null) return null;
  return r.inAltair >= r.googleTotal;
}

export function explainReviewTrend(today: string, rows: readonly MonthCount[], reading: ReviewReading): ReviewTrend {
  const months = lastMonths(today, rows, 6);
  const complete = readingComplete(reading);
  // Dernier mois complet = avant-dernier de la liste (le dernier est le mois en cours).
  const last = months[months.length - 2]!,
    prev = months[months.length - 3]!;
  const change = prev.n > 0 ? Math.round(((last.n - prev.n) / prev.n) * 100) : null;
  let message: string;
  if (complete === null)
    message =
      "Google n'a pas encore donné son nombre total d'avis : impossible de dire si tous les avis sont lus. Reliez la fiche Google puis attendez la prochaine lecture.";
  else if (!complete)
    message = `ALTAIR a lu ${nombre(reading.inAltair)} avis sur ${nombre(reading.googleTotal ?? 0)} annoncés par Google${
      reading.backfillDone ? "" : " (lecture des avis anciens en cours, 1 000 de plus à chaque passage)"
    } : les mois anciens peuvent être incomplets, la comparaison n'est pas encore fiable.`;
  else if (change !== null && change <= -30)
    message = `Tous les avis annoncés par Google (${nombre(reading.googleTotal ?? 0)}) sont lus : la baisse de ${-change} % entre ${monthLabel(
      prev.month,
    )} et ${monthLabel(last.month)} est réelle, ce n'est pas un défaut de lecture. ALTAIR ne connaît pas sa cause (fréquentation, demandes d'avis, avis retirés par Google).`;
  else
    message = `Tous les avis annoncés par Google (${nombre(reading.googleTotal ?? 0)}) sont lus : les chiffres par mois sont complets.`;
  return { months, complete, change, message };
}
