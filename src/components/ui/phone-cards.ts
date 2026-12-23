/**
 * Tableau en cartes au téléphone (à ajouter à `tableClass`) : une carte par ligne, chaque cellule précédée de son titre
 * (`data-label`), les cellules vides masquées. Le tableau reste un tableau à partir de 768 px.
 */
export const PHONE_CARDS =
  "max-md:block max-md:w-full max-md:[&_tbody]:block max-md:[&_tbody_tr]:block max-md:[&_tbody_tr]:border-b max-md:[&_tbody_tr]:border-border max-md:[&_tbody_tr]:py-2 max-md:[&_td:empty]:hidden max-md:[&_td]:flex max-md:[&_td]:justify-between max-md:[&_td]:gap-3 max-md:[&_td]:border-0 max-md:[&_td]:py-0.5 max-md:[&_td[data-label]]:before:shrink-0 max-md:[&_td[data-label]]:before:text-muted max-md:[&_td[data-label]]:before:content-[attr(data-label)] max-md:[&_thead]:sr-only";
