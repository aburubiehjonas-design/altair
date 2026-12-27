/**
 * Texte sélectionné à la souris dans une fenêtre, bouton relâché à côté : le navigateur envoie alors le clic à la fenêtre
 * elle-même, comme un clic sur le voile. Elle se fermait, et la saisie disparaissait (C14-210). Vaut pour toutes les
 * fenêtres d'ALTAIR, natives ou non.
 */
export function clicVenuDuContenu(depart: EventTarget | null, cible: EventTarget | null): boolean {
  const fenetre = cible as Element | null;
  return (
    !!depart &&
    depart !== cible &&
    !!fenetre?.matches?.('dialog, [role="dialog"]') &&
    fenetre.contains(depart as unknown as Node)
  );
}

/** Écoute sur `window`, avant React : le clic est arrêté sans que chaque fenêtre ait à y penser. */
export function garderFenetreOuverte(w: Window): () => void {
  let depart: EventTarget | null = null;
  const appui = (e: Event) => {
    depart = e.target;
  };
  const clic = (e: Event) => {
    if (clicVenuDuContenu(depart, e.target)) e.stopPropagation();
    depart = null;
  };
  w.addEventListener("pointerdown", appui, true);
  w.addEventListener("click", clic, true);
  return () => {
    w.removeEventListener("pointerdown", appui, true);
    w.removeEventListener("click", clic, true);
  };
}
