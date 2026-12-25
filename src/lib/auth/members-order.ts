/**
 * Ordre de la liste des membres : propriétaire, puis invitations en attente ou expirées, puis les autres. Au-delà de
 * 20 membres, la personne qu'on vient d'inviter restait cachée derrière « Tout afficher » (C07-068).
 */
export function waitingFirst<
  M extends { role: string; lastLoginAt: Date | null; inviteUntil: Date | null; hidden: boolean },
>(members: M[]): M[] {
  const rank = (m: M) => (m.role === "owner" ? 0 : !m.hidden && !m.lastLoginAt && m.inviteUntil ? 1 : 2);
  return [...members].sort((a, b) => rank(a) - rank(b));
}
