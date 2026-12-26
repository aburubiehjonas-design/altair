/**
 * Lettres tapées entre « Ctrl K » et l'ouverture de la fenêtre de recherche (C08-191). La fenêtre se charge à part : sans
 * cette attente, les premières lettres se perdaient, et un « n » pouvait toucher le bouton « Nouveau » de la page.
 * `null` : aucune recherche n'est en train de s'ouvrir.
 */
export function earlyKey(typed: string | null, key: string): { typed: string | null; taken: boolean } {
  if (typed === null) return { typed, taken: false };
  if (key === "Escape") return { typed: null, taken: true };
  if (key === "Backspace") return { typed: typed.slice(0, -1), taken: true };
  // « Shift », « Tab », « Dead »… : rien à écrire, le navigateur garde la main.
  if ([...key].length !== 1) return { typed, taken: key === "Enter" };
  return { typed: typed + key, taken: true };
}
