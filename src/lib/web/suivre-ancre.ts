import { cibleAncre } from "@/lib/web/ancre";

/** Temps laissé à la page visée pour s'afficher. */
const ATTENTE_MS = 8000;
let timer = 0;

/** Amène le curseur sur la cible du lien dès qu'elle est affichée. Chargé seulement au premier lien ouvert au clavier. */
export function suivreAncre(lien: HTMLAnchorElement, hash: string, pathname: string) {
  window.clearTimeout(timer);
  const fin = Date.now() + ATTENTE_MS;
  const suivre = () => {
    const actif = document.activeElement;
    // La personne est déjà passée à autre chose : on ne lui reprend pas la main.
    if (actif && actif !== document.body && actif !== lien && actif.id !== "contenu") return;
    const cible =
      window.location.hash === hash && window.location.pathname === pathname && !document.querySelector("dialog[open]")
        ? cibleAncre()
        : null;
    if (cible) {
      cible.focus({ preventScroll: true });
      if (document.activeElement !== cible) {
        cible.tabIndex = -1;
        cible.focus({ preventScroll: true });
      }
    } else if (Date.now() < fin) timer = window.setTimeout(suivre, 100);
  };
  timer = window.setTimeout(suivre, 100);
}
