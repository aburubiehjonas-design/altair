import { pageZoom } from "@/lib/web/page-zoom";

/**
 * Petits volets « <details> » posés par-dessus la page (Annuler, Retirer, Exporter…), audit 360°, chantier 11.
 * Ils ne se refermaient qu'en touchant de nouveau leur bouton : ouverts, ils cachaient le bouton de la ligne suivante.
 * Un volet qui pousse le contenu (repli ordinaire) n'est pas concerné.
 */
type Volet = Pick<HTMLDetailsElement, "open" | "contains" | "children">;

/** Vrai si le contenu du volet flotte au-dessus de la page. */
export function estFlottant(d: Pick<Volet, "children">, position: (e: Element) => string): boolean {
  return [...d.children].some((c) => c.tagName !== "SUMMARY" && ["absolute", "fixed"].includes(position(c)));
}

/** Volets à refermer quand on touche `cible` (null : touche Échap) ; celui qu'on utilise reste ouvert. */
export function aRefermer<T extends Volet>(
  ouverts: readonly T[],
  cible: Node | null,
  position: (e: Element) => string,
): T[] {
  return ouverts.filter((d) => !(cible && d.contains(cible)) && estFlottant(d, position));
}

/** Décalage horizontal qui ramène un volet entier dans l'écran, à 8 px du bord (0 s'il y est déjà). */
export function decalage(gauche: number, droite: number, ecran: number, marge = 8): number {
  if (droite > ecran - marge) return Math.max(ecran - marge - droite, marge - gauche);
  if (gauche < marge) return marge - gauche;
  return 0;
}

/** Ramène un volet flottant dans l'écran : ouvert près d'un bord, son contenu était coupé au téléphone. */
export function garderDansEcran(volet: HTMLElement): void {
  // « Réduire les animations » donne une transition à tout : la mesure lirait l'ancienne position.
  volet.style.transition = "none";
  volet.style.marginLeft = volet.style.marginRight = "";
  const r = volet.getBoundingClientRect();
  // Position et largeur de la fenêtre à l’échelle de l’écran (`clientWidth` de la racine ne suit pas le zoom) ; marge avant zoom.
  const z = pageZoom(volet);
  const dx = decalage(r.left, r.right, document.documentElement.clientWidth);
  if (!dx) return;
  // Une marge et non `translate` : la page gardait la largeur du volet d'avant et glissait de côté au doigt.
  volet.style.marginLeft = `${dx / z}px`;
  if (Math.abs(volet.getBoundingClientRect().left - r.left - dx) < 1) return;
  // Volet accroché à droite : c'est sa marge droite qui le déplace.
  volet.style.marginLeft = "";
  volet.style.marginRight = `${-dx / z}px`;
}

/** `ref` d'un volet affiché seulement quand il est ouvert (bulle « ? », menu Mon compte) : ramené dans l'écran. */
export const placerVolet = (volet: HTMLElement | null) => {
  if (volet) garderDansEcran(volet);
};
