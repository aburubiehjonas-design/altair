/**
 * Captures du site public en plusieurs largeurs (audit du site vitrine SV-07, v0.586) : le navigateur choisit la plus
 * petite qui suffit à l'écran. Les fichiers réduits sont produits par `node scripts/site-variantes.mjs`.
 */
export const SHOT_WIDTHS = { d: [640, 960], t: [480, 800], m: [280] } as const;
const FULL = { d: 1600, t: 1200, m: 560 } as const;

/** « srcset » d'une capture /site/<nom>-<d|t|m>.webp ; undefined pour toute autre image. */
export function shotSrcSet(src: string): string | undefined {
  const m = /^(\/site\/.+)-(d|t|m)\.webp$/.exec(src);
  if (!m) return undefined;
  const [, base, kind] = m as unknown as [string, string, keyof typeof SHOT_WIDTHS];
  return [...SHOT_WIDTHS[kind].map((w) => `${base}-${kind}-${w}.webp ${w}w`), `${src} ${FULL[kind]}w`].join(", ");
}

/** Image de partage JPEG 1200 × 630 d'une capture d'ordinateur (audit SV-22) : /site/<nom>-og.jpg. */
export function shotOg(src: string, alt: string) {
  return { url: src.replace(/-d\.webp$/, "-og.jpg"), width: 1200, height: 630, alt };
}
