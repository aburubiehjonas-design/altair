const PREMIER =
  /(^|[^\d])1 (?=(?:janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre)(?![a-zà-ÿ]))/g;

/** « vendredi 1 janvier » devient « vendredi 1er janvier » : le navigateur et Node écrivent « 1 » dans une date française. */
export const premierDuMois = (texte: string) => texte.replace(PREMIER, (_, avant: string) => `${avant}1er `);
