/** Recherche : deux personnes du même nom se distinguent (C08-238). Fonction pure. */
import { searchKey } from "@/lib/search/pages";

/**
 * Deux « Jean Martin » sans visite donnaient deux lignes identiques : il fallait ouvrir chaque fiche pour trouver la
 * bonne. Quand un titre revient, chaque ligne dit en plus ce qui la distingue (téléphone, date d'entrée). Un nom porté
 * par une seule personne ne change pas.
 */
export function distinguer<T extends { title: string; detail: string; repere?: string | null }>(
  items: readonly T[],
): Omit<T, "repere">[] {
  const seen = new Map<string, number>();
  for (const x of items) seen.set(searchKey(x.title), (seen.get(searchKey(x.title)) ?? 0) + 1);
  return items.map(({ repere, ...x }) =>
    repere && seen.get(searchKey(x.title))! > 1 ? { ...x, detail: [repere, x.detail].filter(Boolean).join(" · ") } : x,
  );
}
