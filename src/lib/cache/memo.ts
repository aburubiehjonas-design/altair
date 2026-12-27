/**
 * Résultat gardé en mémoire pour une fonction PURE à un seul argument (texte ou nombre), taille bornée (audit vitesse du
 * 23/12/2026). Les écrans d'équipe et de finance refont les mêmes calculs de dates des dizaines de milliers de fois par page
 * (« lundi de la semaine », « lendemain ») sur quelques centaines de dates différentes. Une erreur n'est jamais gardée :
 * une date refusée est refusée à chaque fois. La valeur rendue est partagée : jamais un tableau ou un objet modifiable
 * (texte, nombre ou Decimal, immuable). Au-delà de `max`, tout est vidé (les valeurs se recalculent).
 */
export function memoize<K extends string | number, V extends NonNullable<unknown>>(
  fn: (k: K) => V,
  max = 8000,
): (k: K) => V {
  const map = new Map<K, V>();
  return (k) => {
    const hit = map.get(k);
    if (hit !== undefined) return hit;
    const v = fn(k);
    if (map.size >= max) map.clear();
    map.set(k, v);
    return v;
  };
}

/**
 * Ajoute `value` à la liste rangée sous `key`. Recopier la liste à chaque ajout (`[...(m.get(k) ?? []), v]`) coûte le carré de
 * sa longueur : 20 000 lignes d'un même mois figeaient le site 2 secondes (C13-225).
 */
export function pushTo<K, T>(map: Map<K, T[]>, key: K, value: T): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** Lignes rangées par clé en un seul passage (au lieu de refiltrer toute la liste pour chaque jour de chaque salarié). */
export function groupBy<T>(rows: readonly T[], key: (r: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const r of rows) pushTo(m, key(r), r);
  return m;
}

/**
 * Compare chaque paire de textes une seule fois, le temps d'un tableau : rapprocher mille commandes de mille factures refaisait
 * les mêmes comparaisons de noms pendant dix secondes (C13-206).
 */
export function oncePerPair(compare: (a: string, b: string) => number): (a: string, b: string) => number {
  const seen = new Map<string, number>();
  return (a, b) => {
    const pair = JSON.stringify([a, b]);
    let score = seen.get(pair);
    if (score === undefined) seen.set(pair, (score = compare(a, b)));
    return score;
  };
}
