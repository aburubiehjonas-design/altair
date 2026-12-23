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
