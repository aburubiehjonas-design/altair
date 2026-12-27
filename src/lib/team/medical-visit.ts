/**
 * Prochaine visite de suivi en santé au travail (C02-234). Une visite notée sans date suivante ne donnait plus jamais d'alerte :
 * le délai légal la remplace. 5 ans au plus en suivi simple (R4624-16), 4 ans en suivi renforcé (R4624-28), lus le 27/12/2026 sur
 * le Code du travail numérique. Le médecin du travail peut fixer moins : la date saisie, plus proche, l'emporte alors (3 ans au
 * plus pour un travailleur de nuit, handicapé ou en invalidité, R4624-17 : à saisir). Module pur.
 */
import { addMonths } from "./development";
import { isEmployment } from "./embauches";
import { addDays, ageOn } from "./planning";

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
}): NextMedicalVisit | null {
  const typed = e.next && (!e.last || e.next > e.last) ? e.next : null;
  const limit = e.last ? addMonths(e.last, e.reinforced ? 48 : 60) : null;
  if (typed && (!limit || typed <= limit)) return { on: typed, legal: false };
  return limit ? { on: limit, legal: true } : null;
}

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
