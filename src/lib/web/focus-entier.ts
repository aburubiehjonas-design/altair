import { pageZoom } from "./page-zoom";

type Bords = { left: number; right: number };

/** De combien faire défiler de côté pour que `el` tienne dans `libre` : 0 s'il y est déjà ; trop large, son début d'abord. */
export function decalage(el: Bords, libre: Bords): number {
  if (el.left < libre.left || el.right - el.left > libre.right - libre.left) return el.left - libre.left;
  return el.right > libre.right ? el.right - libre.right : 0;
}

/** Partie visible de la zone, sans les colonnes figées (nom à gauche, total à droite) de la même ligne. */
function placeLibre(zone: Element, el: Element): Bords {
  let { left, right } = zone.getBoundingClientRect();
  for (const cellule of el.closest("tr")?.children ?? []) {
    if (cellule.contains(el) || getComputedStyle(cellule).position !== "sticky") continue;
    const c = cellule.getBoundingClientRect();
    if (getComputedStyle(cellule).left !== "auto") left = Math.max(left, c.right);
    else right = Math.min(right, c.left);
  }
  return { left, right };
}

/**
 * Touche Tab dans une rangée d'onglets ou un tableau qui défile de côté (C11-156) : le navigateur ne défile pas dès qu'un bout
 * de l'élément dépasse, et ignore les colonnes figées. On choisissait un onglet hors de l'écran, ou un jour caché par « Total ».
 */
export function montrerEntier(el: EventTarget | null): void {
  if (!(el instanceof HTMLElement) || !el.matches(":focus-visible")) return;
  let zone = el.parentElement;
  while (zone && !(zone.scrollWidth > zone.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(zone).overflowX)))
    zone = zone.parentElement;
  if (!zone || zone === document.body || zone === document.documentElement) return;
  const cellule = el.closest("td, th");
  if (cellule && zone.contains(cellule) && getComputedStyle(cellule).position === "sticky") return;
  const ecart = decalage(el.getBoundingClientRect(), placeLibre(zone, el));
  if (Math.abs(ecart) >= 1) zone.scrollBy({ left: ecart / pageZoom(zone), behavior: "instant" });
}

export function ecouterFocus(): () => void {
  // Après le défilement que le navigateur fait lui-même.
  const f = (e: Event) => void requestAnimationFrame(() => montrerEntier(e.target));
  document.addEventListener("focusin", f);
  return () => document.removeEventListener("focusin", f);
}
