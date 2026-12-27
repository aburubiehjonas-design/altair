/**
 * Prochaine visite de suivi en santé au travail (C02-234). Une visite notée sans date suivante ne donnait plus jamais d'alerte :
 * le délai légal la remplace. 5 ans au plus en suivi simple (R4624-16), 4 ans en suivi renforcé (R4624-28), lus le 27/12/2026 sur
 * le Code du travail numérique. Le médecin du travail peut fixer moins : la date saisie, plus proche, l'emporte alors (3 ans au
 * plus pour un travailleur de nuit, handicapé ou en invalidité, R4624-17 : à saisir). Module pur.
 */
import { addMonths } from "./development";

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
