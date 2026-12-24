/**
 * Explications au survol, lisibles au doigt (audit 360°, chantier 17, tour 12). Une centaine d'écrans expliquent un chiffre ou
 * un mot dans l'attribut `title` : une souris le montre, un téléphone ou une tablette jamais. Un toucher l'affiche désormais.
 */

/** Toucher ces éléments fait déjà quelque chose : pas de bulle par-dessus. */
const GESTE =
  "a, button, input, select, textarea, label, summary, iframe, [role=button], [role=tab], [contenteditable=true], [data-day-track], [data-shift-edge], [draggable=true]";

type Element_ = Pick<Element, "closest" | "getAttribute" | "textContent">;

/** L'élément touché et son explication, ou rien : pas d'explication, déjà un geste, ou le même texte que celui affiché en entier. */
export function explicationDe<T extends Element_>(
  cible: { closest(s: string): T | null },
  coupe: (e: T) => boolean,
): { element: T; texte: string } | null {
  if (cible.closest(GESTE)) return null;
  const element = cible.closest("[title]");
  const texte = element?.getAttribute("title")?.trim();
  if (!element || !texte) return null;
  if (element.textContent?.trim() === texte && !coupe(element)) return null;
  return { element, texte };
}
