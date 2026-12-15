import type { ImgHTMLAttributes } from "react";

/**
 * Balise image d'ALTAIR, utilisée à la place de `next/image` partout (règle `@next/next/no-img-element`) :
 * - images privées (photos de pointage, signatures, tampons, documents, aperçus Canva) : derrière la connexion,
 *   elles ne doivent jamais passer par le cache partagé de l'optimiseur d'images ;
 * - aperçus locaux (`blob:`, `data:`) que l'optimiseur ne lit pas ;
 * - captures du site et icônes déjà en WebP ou SVG aux bonnes dimensions (`width`/`height` donnés, `loading="lazy"`),
 *   sans calcul d'image en plus sur le serveur partagé.
 * Toujours donner un `alt` (vide si décoratif).
 */
export function Img({ alt, ...props }: ImgHTMLAttributes<HTMLImageElement> & { alt: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- raisons ci-dessus : images privées, locales ou déjà optimisées.
  return <img alt={alt} {...props} />;
}
