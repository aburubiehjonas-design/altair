/**
 * Début d'un texte pour une liste : coupé entre deux mots, jamais au milieu d'un émoji (« 🍷 » coupé en deux s'affichait « � »),
 * avec « … » seulement s'il manque quelque chose. Un texte sans espace (chinois) est coupé au caractère.
 */
export function apercu(texte: string, max: number): string {
  const net = texte.replace(/\s+/g, " ").trim();
  // Compté en caractères entiers : `slice` compte en demi-émojis.
  const lettres = Array.from(net);
  if (lettres.length <= max) return net;
  const debut = lettres.slice(0, max).join("");
  const espace = lettres[max] === " " ? debut.length : debut.lastIndexOf(" ");
  // Un mot très long ne réduit pas l'aperçu à presque rien. Pas de liaison d'émoji ni de ponctuation orpheline avant « … ».
  return `${(espace > debut.length / 2 ? debut.slice(0, espace) : debut).replace(/[\s,;:.\u200d\ufe0f-]+$/, "")}…`;
}
