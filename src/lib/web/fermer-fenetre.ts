/**
 * Fermeture immédiate d'une fenêtre `<dialog>` (audit 360°, chantier 10, tour 44). Quand elle se ferme, le navigateur rend
 * toute la page de nouveau utilisable d'un bloc : jusqu'à 0,5 s sur une tablette lente et une longue page, pendant laquelle
 * la fenêtre restait affichée. Elle disparaît maintenant d'abord ; la page est rendue juste après l'image suivante.
 */
type Fenetre = Pick<HTMLDialogElement, "open" | "close" | "showModal" | "dataset">;

/** `suite` : après la prochaine image, ou au bout de 100 ms si l'onglet est caché (aucune image n'est alors dessinée). */
export function apresImage(suite: () => void): void {
  let fait = false;
  const une = () => {
    if (fait) return;
    fait = true;
    suite();
  };
  requestAnimationFrame(() => setTimeout(une, 0));
  setTimeout(une, 100);
}

export function fermerFenetre(d: Fenetre | null | undefined, apres = apresImage): void {
  if (!d?.open || d.dataset.ferme !== undefined) return;
  d.dataset.ferme = "";
  apres(() => {
    // Rouverte entre-temps (Ctrl K juste après Échap) : elle reste.
    if (d.dataset.ferme === undefined) return;
    if (d.open) d.close();
    delete d.dataset.ferme;
  });
}

export function ouvrirFenetre(d: Fenetre | null | undefined): void {
  if (!d) return;
  delete d.dataset.ferme;
  if (!d.open) d.showModal();
}

/** `onCancel` (Échap, retour du téléphone) d'une fenêtre ; l'annulation d'un choix de fichier remonte aussi, sans la fermer. */
export function surAnnulation(e: {
  target: EventTarget;
  currentTarget: HTMLDialogElement;
  preventDefault: () => void;
}): void {
  if (e.target !== e.currentTarget) return;
  e.preventDefault();
  fermerFenetre(e.currentTarget);
}
