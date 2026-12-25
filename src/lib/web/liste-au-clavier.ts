/** Touches qui changent la valeur d'une liste fermée sous Windows et Linux : flèches, début, fin, lettres. */
const DEPLACE = new Set(["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End", "PageDown", "PageUp"]);

export function changeSansOuvrir(e: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean }): boolean {
  if (e.ctrlKey || e.metaKey || e.altKey) return false;
  return DEPLACE.has(e.key) || (e.key.length === 1 && e.key !== " ");
}

/**
 * Liste qui s'applique dès qu'on la change (restaurant, établissement), à poser en `onKeyDown` (audit 360°, chantier 08,
 * tour 37). Au clavier, la première flèche choisissait déjà le restaurant suivant : le troisième était hors d'atteinte.
 * La flèche ouvre maintenant la liste, on s'y déplace librement et Entrée choisit. Safari l'ouvre déjà de lui-même.
 */
export function listeAuClavier(
  e: Parameters<typeof changeSansOuvrir>[0] & { currentTarget: HTMLSelectElement; preventDefault: () => void },
) {
  const liste = e.currentTarget;
  if (!changeSansOuvrir(e) || typeof liste.showPicker !== "function") return;
  try {
    liste.showPicker();
    e.preventDefault();
  } catch {
    /* ouverture refusée par le navigateur : la touche garde son effet habituel */
  }
}
