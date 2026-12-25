import "./phone-cards.css";

/**
 * Tableau en cartes au téléphone (moins de 768 px) : une carte par ligne, chaque case précédée de son `data-label`. Une case
 * sans `data-label` prend toute la largeur (nom du produit, bouton). À ajouter à la classe du tableau.
 */
export const PHONE_CARDS = "cartes-tel";

/** Même repli, une ligne serrée par case : libellé à gauche, valeur à droite. */
export const PHONE_ROWS = "lignes-tel";

/** Cartes à trois petites cases côte à côte sous le nom : listes longues de chiffres. `case-large` : deux places ; `case-ligne` : toute la ligne. */
export const PHONE_CARDS_TROIS = "cartes-tel cartes-tel-trois";

/** Les mêmes, gardées sur une tablette, droite ou couchée (moins de 1280 px) : tableaux de huit colonnes ou plus. */
export const PHONE_CARDS_TABLETTE = `${PHONE_CARDS_TROIS} cartes-tablette`;

/**
 * Case à passer au téléphone : vide (« — »), ou qui répète un manque déjà dit sur la même carte (C03-163). Une donnée
 * manquante reste toujours écrite une fois ; à l'ordinateur, toutes les colonnes restent.
 */
export const vide = (oui: boolean) => (oui ? "max-md:hidden!" : "");
