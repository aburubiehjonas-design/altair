/**
 * Lignes d'un registre reliées par des corrections (fonction pure) : une ligne corrigée deux fois donne trois versions du même
 * fait, dont une seule doit rester active. Rend toutes les versions, `start` compris.
 */
export function relatedTo<T>(start: T, links: readonly (readonly [T, T])[]): Set<T> {
  const seen = new Set<T>([start]);
  for (let grown = true; grown;) {
    grown = false;
    for (const [a, b] of links)
      if (seen.has(a) !== seen.has(b)) {
        seen.add(a).add(b);
        grown = true;
      }
  }
  return seen;
}
