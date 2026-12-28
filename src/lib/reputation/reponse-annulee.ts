/** Motif gardé quand une personne annule une réponse prévue sur Google. */
export const CANCELLED_BY_PERSON = "Annulée par une personne.";
/** Motif gardé quand une personne retire de Google une réponse en ligne. */
export const REMOVED_BY_PERSON = "Retirée de Google par une personne.";
/** Motif gardé quand un avis est confié à quelqu'un avant le départ de la réponse automatique. */
export const TAKEN_BY_PERSON = "Avis confié à une personne : la réponse automatique ne part pas.";
const CORRECTION_MS = 48 * 3_600_000;

/**
 * Texte d'une réponse Google annulée par une personne (appli MARKETING, tour 66) : l'écran revenait au brouillon d'ALTAIR
 * (ou à la réponse en ligne) et ce qu'elle avait écrit n'était plus visible nulle part. Une correction annulée n'est
 * reproposée que deux jours : ensuite, « Modifier » repart de la réponse en ligne.
 */
export function cancelledReplyText(
  pub: { status: string; lastError: string | null; text: string; updatedAt: Date } | null,
  replyText: string | null,
  now: Date,
): string | null {
  if (!pub || pub.status !== "cancelled" || ![CANCELLED_BY_PERSON, REMOVED_BY_PERSON].includes(pub.lastError ?? ""))
    return null;
  const text = pub.text.trim();
  if (!text || text === replyText?.trim()) return null;
  if (replyText && now.getTime() - pub.updatedAt.getTime() > CORRECTION_MS) return null;
  return pub.text;
}
