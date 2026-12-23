/** Nombre entier à la française, avec espace des milliers : 13205 → « 13 205 » (tour 5 Marketing). */
export function nombre(n: number): string {
  return n.toLocaleString("fr-FR");
}
