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
  volet.style.translate = "";
  const r = volet.getBoundingClientRect();
  // Position à l'échelle de l'écran, `translate` avant le zoom de densité de l'ordinateur.
  const z = pageZoom(volet);
  const dx = decalage(r.left, r.right, document.documentElement.clientWidth * pageZoom());
  if (dx) volet.style.translate = `${dx / z}px 0`;
}

/** `ref` d'un volet affiché seulement quand il est ouvert (bulle « ? », menu Mon compte) : ramené dans l'écran. */
export const placerVolet = (volet: HTMLElement | null) => {
  if (volet) garderDansEcran(volet);
};
