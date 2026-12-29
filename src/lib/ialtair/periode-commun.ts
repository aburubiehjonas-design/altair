/** Ce que partagent les règles de lecture des périodes : noms, nombres, dates et bornes. */
import type { Period } from "@/lib/finance";
import { addDaysIso, monthOf, weekOf } from "@/lib/reports/period";

export const PASSE = "dernier|derniere|passe|passee|precedent|precedente|d avant";
export type Nature = "jour" | "semaine" | "mois" | "annee" | "plage";
export interface PeriodeLue {
  nature: Nature;
  /** Bornes calculées : limitées à hier quand la période est en cours. */
  period: Period;
  /** Bornes entières (la semaine complète, le mois complet) : planning, prévisions, objectifs. */
  entiere: Period;
  enCours: boolean;
  /** Jours retirés à la fin d'une période qui va jusqu'à hier : leurs ventes ne sont pas reçues. */
  arret?: number;
  /** « hier », « le mois dernier »… : ce que la personne a écrit, repris dans la réponse. */
  dit: string;
  /** Aucune période écrite : la période habituelle a été prise, et la réponse le dit. */
  parDefaut: boolean;
}

export const MOIS = [
  "janvier",
  "fevrier",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "aout",
  "septembre",
  "octobre",
  "novembre",
  "decembre",
] as const;
export const MOIS_FR = [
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
] as const;
export const JOURS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"] as const;
export const M = MOIS.join("|"),
  J = JOURS.join("|");
export const NOMBRES: Record<string, number> = {
  un: 1,
  une: 1,
  deux: 2,
  trois: 3,
  quatre: 4,
  cinq: 5,
  six: 6,
  sept: 7,
  huit: 8,
  dix: 10,
  onze: 11,
  douze: 12,
  treize: 13,
  quatorze: 14,
  quinze: 15,
  seize: 16,
  vingt: 20,
  trente: 30,
};
export const NB = `\\d{1,3}|${Object.keys(NOMBRES).join("|")}`;
export const nombre = (s: string) => NOMBRES[s] ?? Number(s);

export const p2 = (n: number) => String(n).padStart(2, "0");
export const annee = (d: string) => Number(d.slice(0, 4));
/** « Semaine 3 jours » : le nombre compte autre chose, ce n'est pas un numéro de semaine. */
export const COMPTE =
  "(?:\\d|jours?|heures?|h|fois|couverts?|clients?|personnes?|salariee?s?|serveu\\w+|services?|%|€|euros?|kg|litres?|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)";
/** Rang du jour dans la semaine : 0 = lundi. */
export const rangJour = (d: string) => (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7;
export const nomJour = (d: string) => JOURS[rangJour(d)]!;

/** Date réelle ou null (31 février). */
export function dateDe(y: number, m: number, d: number): string | null {
  const s = `${String(y).padStart(4, "0")}-${p2(m)}-${p2(d)}`;
  const x = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(x.getTime()) || x.toISOString().slice(0, 10) !== s ? null : s;
}

/** Lundi de la semaine n d'une année (ISO 8601), ou null : la semaine 53 n'existe que certaines années (C19-510). */
export function lundiDeSemaine(y: number, n: number): string | null {
  const lundi = addDaysIso(weekOf(`${y}-01-04`).from, (n - 1) * 7);
  return n >= 1 && lundi < weekOf(`${y + 1}-01-04`).from ? lundi : null;
}

export const nbJours = (p: Period) =>
  Math.round((Date.parse(`${p.to}T00:00:00Z`) - Date.parse(`${p.from}T00:00:00Z`)) / 86_400_000) + 1;

/** Date écrite : « 15/11 », « 15/11/2026 », « 15 novembre », « 1er novembre 2025 », « 15 ». */
export const DATE = `(?:(\\d{1,2})/(\\d{1,2})(?:/(\\d{2,4}))?|(1er|\\d{1,2}) (${M})(?: (20\\d\\d))?)`;

/** Sans année écrite : la date la plus proche dans le sens demandé (passé pour un bilan, futur pour une prévision). */
export function lireDate(g: readonly (string | undefined)[], today: string, futur: boolean): string | null {
  const [d1, m1, y1, d2, m2, y2] = g;
  const day = d1 ? Number(d1) : d2 === "1er" ? 1 : Number(d2);
  const month = m1 ? Number(m1) : MOIS.indexOf(m2 as (typeof MOIS)[number]) + 1;
  const y = y1 ?? y2;
  if (y) return dateDe(y.length === 2 ? 2000 + Number(y) : Number(y), month, day);
  const ici = dateDe(annee(today), month, day);
  if (!ici) return null;
  if (futur) return ici < today ? dateDe(annee(today) + 1, month, day) : ici;
  return ici > today ? dateDe(annee(today) - 1, month, day) : ici;
}

/** « Le 24 décembre de l'an dernier » : la date sans année prend celle de l'an dernier. */
export const AN_DERNIER = / (?:(?:de |d )?l )?(?:an|annee) (?:dernier|derniere|passe|passee|precedente?)(?= |$)/;
export const an = (y: number): Period => ({ from: `${y}-01-01`, to: `${y}-12-31` });
export const frCourt = (d: string) => d.split("-").reverse().join("/");

export function trimestre(d: string): Period {
  const t = Math.floor((Number(d.slice(5, 7)) - 1) / 3);
  return { from: `${d.slice(0, 4)}-${p2(t * 3 + 1)}-01`, to: monthOf(`${d.slice(0, 4)}-${p2(t * 3 + 3)}-01`).to };
}
export function dernierJour(nom: string, jusqua: string): string {
  const ecart = (rangJour(jusqua) - JOURS.indexOf(nom as (typeof JOURS)[number]) + 7) % 7;
  return addDaysIso(jusqua, -ecart);
}
export function prochainJour(nom: string, today: string, strict: boolean): string {
  const ecart = (JOURS.indexOf(nom as (typeof JOURS)[number]) - rangJour(today) + 7) % 7;
  return addDaysIso(today, ecart === 0 && strict ? 7 : ecart);
}

/** Une question en cours de lecture : son texte, le jour de la demande et de quoi écrire la période trouvée. */
export interface Lecture {
  texte: string;
  today: string;
  /** Une prévision regarde devant, un bilan derrière. */
  futur: boolean;
  has: (re: string) => RegExpExecArray | null;
  hier: string;
  faire: (nature: Nature, entiere: Period, dit: string) => PeriodeLue;
  jour: (d: string, dit: string) => PeriodeLue;
  fr: (d: string) => string;
  plage: (from: string, to: string) => PeriodeLue;
  /** Le mois nommé, déjà commencé pour un bilan, à venir pour une prévision. */
  moisNomme: (nom: string, y?: string) => Period;
  /** Relit un morceau de la question, comme un bilan. */
  relire: (morceau: string) => PeriodeLue | null;
}
