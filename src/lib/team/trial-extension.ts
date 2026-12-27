/**
 * Fin d'essai repoussée par les absences (C02-239). Une absence du salarié suspend l'essai, qui reprend ensuite pour la durée
 * restante, en jours calendaires. Lu le 27/12/2026 : Service-Public F317 (maladie, accident du travail, maladie
 * professionnelle) et Éditions Tissot « Prolongation de la période d'essai » (toute absence, quelle qu'en soit la cause).
 * Module pur.
 */
import { ABSENT_ALL_DAY_KINDS, addDays } from "./planning";

/** Repos qui remplacent des heures ou un férié déjà travaillés, et férié chômé par tous : ils ne repoussent rien. */
const KEEPS_RUNNING: ReadonlySet<string> = new Set([
  "recuperation",
  "ferie",
  "repos_comp_nuit",
  "recup_ferie",
  "recup_bande",
]);
/** Jours sans travail compris dans l'absence quand elle continue après eux. */
const BETWEEN: ReadonlySet<string> = new Set(["repos_hebdo", "ferie"]);

export interface TrialExtension {
  /** Fin d'essai, jours d'absence rendus. */
  end: string;
  /** Jours calendaires d'absence. */
  days: number;
}

/** Null si aucune absence d'une journée entière ne tombe pendant l'essai. */
export function extendTrial(
  startDate: string,
  trialEnd: string,
  absences: readonly { date: string; kind: string; part: string }[],
): TrialExtension | null {
  const full = absences.filter((a) => a.part === "journee" && a.date >= startDate);
  const away = new Set(
    full.filter((a) => ABSENT_ALL_DAY_KINDS.has(a.kind) && !KEEPS_RUNNING.has(a.kind)).map((a) => a.date),
  );
  if (!away.size) return null;
  const rest = new Set(full.filter((a) => BETWEEN.has(a.kind)).map((a) => a.date));
  for (const first of [...away]) {
    const gap: string[] = [];
    let d = addDays(first, 1);
    for (; rest.has(d) && !away.has(d); d = addDays(d, 1)) gap.push(d);
    if (away.has(d)) for (const g of gap) away.add(g);
  }
  let end = trialEnd,
    days = 0;
  for (let d = startDate; d <= end; d = addDays(d, 1))
    if (away.has(d)) {
      end = addDays(end, 1);
      days++;
    }
  return days ? { end, days } : null;
}

/**
 * Arrêt pour accident du travail ou maladie professionnelle le jour demandé : l'essai ne peut pas être rompu, sauf faute grave,
 * par la procédure de licenciement (Service-Public F317, lu le 27/12/2026 ; C02-240). L'accident de trajet n'est pas protégé.
 */
export const protectedLeave = (
  absences: readonly { date: string; kind: string; part: string }[],
  on: string,
): boolean =>
  absences.some((a) => a.date === on && a.part === "journee" && ["accident_travail", "maladie_pro"].includes(a.kind));
export const PROTECTED_LEAVE =
  "Arrêt pour accident du travail ou maladie professionnelle : l'essai ne peut pas être rompu pendant l'arrêt, sauf faute grave.";

const fr = (iso: string) => iso.split("-").reverse().join("/");
/** « repoussée au 08/02/2027 par 8 jours d'absence ». */
export const extensionText = (x: TrialExtension) =>
  `repoussée au ${fr(x.end)} par ${x.days} jour${x.days > 1 ? "s" : ""} d'absence`;
