/**
 * Molette de la souris au-dessus d'une case de nombre encore active (C11-144) : le navigateur changeait le nombre au lieu de faire
 * défiler la page. On réglait « 10 visites », on descendait vers le bouton, et 9 s'enregistrait. La case rend la main avant que
 * le navigateur ne lise la molette : la page défile et le nombre reste. Les flèches du clavier et de la case marchent toujours.
 */
export function lacherAvantMolette(e: Pick<Event, "target">, actif: Element | null = document.activeElement): void {
  if (actif instanceof HTMLInputElement && actif.type === "number" && e.target === actif) actif.blur();
}

export function ecouterMolette(): () => void {
  const f = (e: Event) => lacherAvantMolette(e);
  document.addEventListener("wheel", f, { capture: true, passive: true });
  return () => document.removeEventListener("wheel", f, { capture: true });
}
