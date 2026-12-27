/**
 * Étudiant étranger : 964 heures de travail par an au plus sans autorisation de travail (R5221-26, C02-235). L'année court sur
 * 12 mois depuis la délivrance du titre, et non du 1er janvier (Service-Public F2713, lu le 27/12/2026 : titre du 1er septembre
 * 2025, 964 h jusqu'au 31 août 2026). Un étudiant algérien suit une autre règle, donnée sur sa fiche. Module pur.
 */
import { addMonths } from "./development";
import { addDays } from "./planning";
import type { WorkPermit } from "./work-permits";

export const STUDENT_YEAR_HOURS = 964;
/** Rappel d'organisation, pas un seuil légal : il reste alors une centaine d'heures. */
export const STUDENT_WARN_HOURS = 860;

const isStudent = (type: string | null) => !!type && /« Étudiant(?! Algérien)/.test(type);

/** Premier jour de l'année des 964 heures en cours ; null si la limite ne s'applique pas ou ne peut pas être située. */
export function studentYearStart(permits: readonly WorkPermit[], contractKind: string, today: string): string | null {
  // En apprentissage ou en contrat de professionnalisation, le travail fait partie des études.
  if (["apprentissage", "professionnalisation", "stage", "dirigeant"].includes(contractKind)) return null;
  const valid = permits.filter(
    (p) => p.type && !p.pending && (!p.validFrom || p.validFrom <= today) && (!p.expiry || p.expiry >= today),
  );
  // Un autre titre valable, ou une autorisation de travail accordée, lève la limite. Un récépissé ou une attestation, non.
  const temporary = (type: string | null) => /^(Récépissé|Attestation)/.test(type ?? "");
  if (valid.some((p) => p.authorizationDate || !(isStudent(p.type) || temporary(p.type)))) return null;
  const last = valid
    .filter((p) => isStudent(p.type))
    .sort((a, b) => (a.validFrom ?? "").localeCompare(b.validFrom ?? ""))
    .at(-1);
  if (!last) return null;
  let years = 1;
  if (last.validFrom) {
    while (addMonths(last.validFrom, 12 * years) <= today) years++;
    return addMonths(last.validFrom, 12 * (years - 1));
  }
  if (!last.expiry) return null;
  // Date de début non notée : l'année finit le jour où le titre expire.
  const from = () => addDays(addMonths(last.expiry!, -12 * years), 1);
  while (from() > today) years++;
  return from();
}
