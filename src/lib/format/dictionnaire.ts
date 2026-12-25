/**
 * Chercher un mot reçu (fichier, formulaire, adresse) dans une table de l'application. `mot in TABLE` et `TABLE[mot]`
 * trouvent aussi « constructor » ou « toString », que tout objet porte : l'erreur technique arrivait plus loin (C13-110).
 */
export const connu = <T extends object>(table: T, mot: PropertyKey): mot is keyof T => Object.hasOwn(table, mot);

export const valeurDe = <V>(table: Readonly<Record<string, V>>, mot: string): V | undefined =>
  Object.hasOwn(table, mot) ? table[mot] : undefined;
