type Bloc = Pick<Element, "tagName" | "className" | "getBoundingClientRect"> & { previousElementSibling: Bloc | null };

/** Une légende ou un lien entre la liste et ses pages n'est pas la liste. */
const PETIT = 80;

/**
 * Début de la liste que ces pages découpent (C11-186) : le bloc juste au-dessus de « Précédent · 1 / 3 · Suivant », ou la
 * première de ses fiches quand elles se suivent sans bloc commun (rappels alimentaires).
 */
export function debutDeListe(pages: Bloc): Bloc | null {
  let e = pages.previousElementSibling;
  while (e?.previousElementSibling && e.getBoundingClientRect().height < PETIT) e = e.previousElementSibling;
  for (let avant = e?.previousElementSibling; e && avant; avant = avant.previousElementSibling) {
    if (avant.tagName !== e.tagName || avant.className !== e.className) break;
    e = avant;
  }
  return e;
}

/** Nom des pages touchées (« Pages des livraisons »), null pour tout autre appui. */
export const pagesTouchees = (cible: EventTarget | null): string | null =>
  (cible instanceof Element && cible.closest("a[href]")?.closest("[data-pager]")?.getAttribute("aria-label")) || null;

/**
 * « Suivant » se touche en bas de la liste : la page suivante restait ouverte sur sa fin. Elle s'ouvre sur sa première
 * ligne, sauf si le début de la liste est déjà à l'écran. Rend false quand la liste n'est pas trouvée.
 */
export function versDebutDeListe(nom: string): boolean {
  const pages = [...document.querySelectorAll("[data-pager]")].find((n) => n.getAttribute("aria-label") === nom);
  const debut = pages && (debutDeListe(pages) as Element | null);
  if (!debut) return false;
  // Sous le bandeau fixe, avec le titre de la liste s'il est juste au-dessus.
  const haut = debut.getBoundingClientRect().top - 96;
  if (haut < 0) window.scrollTo({ top: Math.max(0, window.scrollY + haut), behavior: "instant" as ScrollBehavior });
  return true;
}
