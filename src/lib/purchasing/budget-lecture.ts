/**
 * Temps de lecture des mercuriales reçues par e-mail (C13-125). L'adresse est donnée à des tiers et une page très dense occupe la
 * lecture de documents plus d'une minute : sans plafond, quelques e-mails la prenaient aux équipes pendant des heures.
 */
/** Au-delà, les pièces suivantes de l'e-mail ne sont pas lues : le restaurant est prévenu. */
export const LECTURE_PAR_MAIL_MS = 5 * 60_000;
/** Au-delà, sur 24 heures, les e-mails suivants de la même adresse attendent leur tour ; ceux des autres passent. */
export const LECTURE_PAR_JOUR_MS = 30 * 60_000;
const JOUR = 86_400_000;

/** Lectures de chaque adresse (en mémoire : une copie du serveur qui redémarre repart de zéro). */
const lectures = new Map<string, { le: number; ms: number }[]>();

export function noterLecture(adresseId: string, ms: number, now: Date): void {
  const le = now.getTime();
  lectures.set(adresseId, [...(lectures.get(adresseId) ?? []).filter((x) => le - x.le < JOUR), { le, ms }]);
}

export const lectureDisponible = (adresseId: string, now: Date): boolean =>
  (lectures.get(adresseId) ?? []).reduce((a, x) => (now.getTime() - x.le < JOUR ? a + x.ms : a), 0) <
  LECTURE_PAR_JOUR_MS;
