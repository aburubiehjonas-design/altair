/**
 * Tableau en cartes au téléphone (moins de 768 px) : une carte par ligne, chaque case précédée de son `data-label`. Une case
 * sans `data-label` prend toute la largeur (nom du produit, bouton). À ajouter à la classe du tableau.
 */
export const phoneCardsClass =
  "max-md:block max-md:w-full max-md:[&_tbody]:block max-md:[&_tbody_tr]:block max-md:[&_tbody_tr]:border-b max-md:[&_tbody_tr]:border-border max-md:[&_tbody_tr]:py-2.5 max-md:[&_td:empty]:hidden max-md:[&_td]:block max-md:[&_td]:border-0 max-md:[&_td]:px-0 max-md:[&_td]:py-1 max-md:[&_td]:text-left max-md:[&_td[data-label]]:flex max-md:[&_td[data-label]]:items-center max-md:[&_td[data-label]]:justify-between max-md:[&_td[data-label]]:gap-3 max-md:[&_td[data-label]]:before:shrink-0 max-md:[&_td[data-label]]:before:text-xs max-md:[&_td[data-label]]:before:font-normal max-md:[&_td[data-label]]:before:text-muted max-md:[&_td[data-label]]:before:content-[attr(data-label)] max-md:[&_thead]:sr-only";
/** Même présentation sous le nom employé par le chantier Commande (v0.894). */
export const PHONE_CARDS = phoneCardsClass;
