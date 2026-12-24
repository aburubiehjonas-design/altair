/**
 * Césure des mots longs dans une colonne étroite (petit téléphone) : le navigateur ajoute un trait d'union au bon endroit
 * au lieu de couper net (« satisfaisa / nt »). Invisible quand le mot tient. Réservé à l'affichage : le trait conditionnel
 * reste dans le texte copié ou cherché.
 */
const MOTS: [RegExp, string][] = [
  [/(satis)(faisant)/gi, "$1\u00ad$2"],
  [/(rémuné)(ration)/gi, "$1\u00ad$2"],
  [/(sep)(tembre)/gi, "$1\u00ad$2"],
  [/(d'ur)(gence)/gi, "$1\u00ad$2"],
  [/(d’ur)(gence)/gi, "$1\u00ad$2"],
];

export const cesure = (texte: string): string => MOTS.reduce((t, [mot, coupe]) => t.replace(mot, coupe), texte);
