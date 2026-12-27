/**
 * Ordre des listes lues par une personne. La base (PostgreSQL Alpine) range les noms octet par octet : « Épicerie » et
 * « metro » passaient après « Zoé », « Frigo 10 » avant « Frigo 2 ». Ici : accents et majuscules ignorés, nombres comptés.
 */
/** Préparé au premier tri, pas à l'ouverture de chaque page qui importe ce fichier. */
let comparateur: Intl.Collator | undefined;

/** Compare deux noms. */
export const compareNoms = (a: string, b: string): number =>
  (comparateur ??= new Intl.Collator("fr", { numeric: true })).compare(a, b);

/** Même liste, rangée par nom ; plusieurs clés possibles (nom puis prénom). La liste d'origine ne change pas. */
export function rangerParNom<T>(liste: readonly T[], ...cles: ((x: T) => string)[]): T[] {
  return [...liste].sort((a, b) => {
    for (const cle of cles) {
      const d = compareNoms(cle(a), cle(b));
      if (d) return d;
    }
    return 0;
  });
}
