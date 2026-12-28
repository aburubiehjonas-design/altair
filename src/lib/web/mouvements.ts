type Mouvement = Pick<PointerEvent, "clientX" | "clientY">;

/**
 * Tous les points parcourus par le doigt depuis le dernier dessin de l'écran. Le navigateur les regroupe en un seul
 * mouvement par image : sur une tablette lente, un trait ou une signature devenait anguleux (C11-191).
 */
export function mouvements(e: PointerEvent): Mouvement[] {
  const l = e.getCoalescedEvents?.() ?? [];
  return l.length ? l : [e];
}

/** Le tracé prolongé par ces points, sans ceux qui touchent presque le précédent (0 à 1 = largeur de la page). */
export function prolonge(trace: [number, number][], points: [number, number][], ecart: number): [number, number][] {
  const suite = [...trace];
  for (const p of points) {
    const last = suite.at(-1);
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > ecart) suite.push(p);
  }
  return suite;
}
