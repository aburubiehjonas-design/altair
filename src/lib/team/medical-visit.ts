/**
 * Prochaine visite de suivi en santé au travail (C02-234). Une visite notée sans date suivante ne donnait plus jamais d'alerte :
 * le délai légal la remplace, lu le 27/12/2026 sur le Code du travail numérique (C02-264) :
 * - suivi simple : 5 ans au plus (R4624-16) ;
 * - travailleur handicapé (RQTH) ou travailleur de nuit (`isNightWorker`, C02-265) : 3 ans au plus (R4624-17). Une pension
 *   d'invalidité aussi, mais ALTAIR ne la connaît pas : date à saisir ;
 * - suivi renforcé : examen du médecin tous les 4 ans et visite intermédiaire au plus tard 2 ans après (R4624-28), donc jamais
 *   plus de 2 ans entre deux visites.
 * Le médecin du travail peut fixer moins : la date saisie, plus proche, l'emporte alors. Module pur.
 */
import { addMonths } from "./development";
import { isEmployment } from "./embauches";
import { addDays, ageOn } from "./planning";

/** Suivi rapproché : handicap et travail de nuit. */
const CLOSE_VISIT_MONTHS = 36;

export interface NextMedicalVisit {
  on: string;
  /** Vrai quand la date vient du délai légal, et non de la fiche. */
  legal: boolean;
}

export function nextMedicalVisit(e: {
  last: string | null | undefined;
  /** Prochaine visite saisie ; une visite faite depuis l'a remplie. */
  next: string | null | undefined;
  reinforced?: boolean;
  /** Travailleur handicapé (RQTH). */
  disability?: boolean;
  /** Travailleur de nuit : horaires habituels, lus sur les heures faites (`nightWorkersForVisits`). */
  night?: boolean;
}): NextMedicalVisit | null {
  const typed = e.next && (!e.last || e.next > e.last) ? e.next : null;
  const limit = e.last
    ? addMonths(e.last, e.reinforced ? 24 : e.disability || e.night ? CLOSE_VISIT_MONTHS : 60)
    : null;
  if (typed && (!limit || typed <= limit)) return { on: typed, legal: false };
  return limit ? { on: limit, legal: true } : null;
}

/**
 * Faut-il lire ses heures de nuit ? Seulement si la réponse peut changer l'échéance : visite faite, délai de 5 ans sinon, et 3 ans
 * atteints avant `before` (sans `before` : toujours).
 */
export const nightChangesVisit = (
  e: { last: string | null | undefined; reinforced?: boolean; disability?: boolean },
  before?: string,
) => !!e.last && !e.reinforced && !e.disability && (!before || addMonths(e.last, CLOSE_VISIT_MONTHS) <= before);

/**
 * Dernier jour pour la première visite : avant l'embauche pour un mineur (R4624-18), 2 mois pour un apprenti majeur
 * (source INRS, lue le 25/12/2026), 3 mois sinon (R4624-10). C02-150.
 */
const firstVisitLimit = (hiredOn: string, kind: string, birthDate?: string | null) =>
  birthDate && ageOn(birthDate, hiredOn) < 18
    ? addDays(hiredOn, -1)
    : kind === "apprentissage"
      ? addMonths(hiredOn, 2)
      : addDays(hiredOn, 90);

/**
 * Première visite encore à faire au jour `on` : même réponse pour RH › À faire, le dossier du salarié et le contrôle (C02-259).
 * Null sans objet : stagiaire, dirigeant, ou extra encore dans le délai (une mission de quelques jours est finie avant). Un extra
 * mineur, ou resté au-delà du délai dans le même contrat, est concerné comme les autres.
 */
export function firstVisitDue(e: { hiredOn: string; kind: string; birthDate?: string | null; on: string }) {
  if (!isEmployment(e.kind)) return null;
  const limit = firstVisitLimit(e.hiredOn, e.kind, e.birthDate),
    late = limit < e.on;
  return e.kind === "extra" && !late ? null : { limit, late };
}

/**
 * Visite de mi-carrière (C02-272) : l'année civile des 45 ans, ou avec une autre visite des deux années d'avant (L4624-2-2 ;
 * Service-Public F36290, lu le 27/12/2026). Une visite faite ou prévue cette année-là suffit ; plus ancienne, ALTAIR ne sait pas
 * si elle en tenait lieu.
 */
export function midCareerVisitDue(
  e: { birthDate?: string | null; last: string | null; next: string | null },
  today: string,
): boolean {
  const year = today.slice(0, 4);
  if (!e.birthDate || Number(year) - Number(e.birthDate.slice(0, 4)) !== 45) return false;
  return ![e.last, e.next].some((d) => d?.startsWith(year));
}
