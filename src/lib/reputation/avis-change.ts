/**
 * Avis Google modifié par le client après la réponse du restaurant et tombé à 1 ou 2 ★ (appli MARKETING, tour 90). Une seule
 * alerte partait ; ensuite l'avis passait pour traité, avec une réponse publique écrite pour l'ancien (« Merci pour vos
 * 5 étoiles »). Rappelé 14 jours, ou jusqu'à la nouvelle réponse.
 */
export const REWRITTEN_DAYS = 14;
/** Google peut dater l'avis juste après notre réponse sans que le client y ait touché. */
export const REWRITTEN_MARGIN_MIN = 5;
export const REWRITTEN_NOTICE =
  "Le client a modifié son avis après cette réponse : relisez-la, elle peut encore parler de l'ancien avis.";

export function avisChange(
  r: { rating: number; replyText: string | null; repliedAt: Date | null; externalUpdatedAt: Date | null },
  now: Date,
): boolean {
  if (r.rating > 2 || !r.replyText || !r.repliedAt || !r.externalUpdatedAt) return false;
  const changed = r.externalUpdatedAt.getTime();
  return (
    changed > r.repliedAt.getTime() + REWRITTEN_MARGIN_MIN * 60_000 &&
    changed >= now.getTime() - REWRITTEN_DAYS * 86_400_000
  );
}
