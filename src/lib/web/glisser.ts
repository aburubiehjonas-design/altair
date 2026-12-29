/** Un doigt posé puis levé : où et quand. */
export type Touch = { x: number; y: number; at: number };

/**
 * Glissement franc et à plat : « after » vers la gauche (la suite), « before » vers la droite. Parti du bord, c'est le « Retour »
 * du téléphone ; lent ou en biais, c'est un défilement.
 */
export function swipeOf(from: Touch, to: Touch, width: number): "before" | "after" | null {
  const dx = to.x - from.x,
    dy = to.y - from.y;
  if (from.x < 28 || from.x > width - 28) return null;
  if (Math.abs(dx) < 64 || Math.abs(dx) < Math.abs(dy) * 2.5 || to.at - from.at > 700) return null;
  return dx < 0 ? "after" : "before";
}
