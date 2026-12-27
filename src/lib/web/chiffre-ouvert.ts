/**
 * « D'où vient ce chiffre ? » au téléphone : la carte ouverte prend toute la largeur (C11-153), donc celle de droite passe sous
 * sa voisine et pouvait sortir de l'écran. La page défile d'autant, avant l'affichage : le mot touché reste sous le doigt.
 */
export function suivreChiffre(
  e: Pick<Event, "target">,
  apres: (f: () => void) => void = (f) => void requestAnimationFrame(f),
): void {
  const mot = e.target instanceof Element ? e.target.closest("[data-figure] summary") : null;
  if (!mot) return;
  const avant = mot.getBoundingClientRect().top;
  apres(() => {
    const ecart = mot.getBoundingClientRect().top - avant;
    if (Math.abs(ecart) > 1) window.scrollBy({ top: ecart, behavior: "instant" });
  });
}

export function ecouterChiffre(): () => void {
  const f = (e: Event) => suivreChiffre(e);
  document.addEventListener("click", f, true);
  return () => document.removeEventListener("click", f, true);
}
