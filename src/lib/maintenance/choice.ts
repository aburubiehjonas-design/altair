/** Choix de l'équipement en panne : au-delà de quelques-uns, chercher va plus vite que faire défiler. */
export const CHOICE_MANY = 14;
const FIRST = 8;

type Choice = { id: string; name: string; location: string | null };

const plain = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("fr");

/** Le texte contient chaque mot cherché, sans tenir compte des accents ni des majuscules. */
export const matchesWords = (text: string, query: string) =>
  plain(query)
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => plain(text).includes(w));

/** « Frigo 2 » avant « Frigo 10 ». */
export const byNaturalName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name, "fr", { numeric: true });

/**
 * Équipements à montrer : tous s'ils sont peu nombreux, sinon les premiers, ou ceux dont le nom ou l'emplacement
 * contient chaque mot cherché. L'équipement déjà choisi reste visible parmi les premiers.
 */
export function equipmentChoices<T extends Choice>(
  all: T[],
  opts: { query: string; showAll: boolean; chosen: string },
) {
  if (opts.query.trim())
    return { shown: all.filter((e) => matchesWords(`${e.name} ${e.location ?? ""}`, opts.query)), cut: false };
  const cut = all.length > CHOICE_MANY && !opts.showAll;
  return { shown: cut ? all.filter((e, i) => i < FIRST || e.id === opts.chosen) : all, cut };
}
