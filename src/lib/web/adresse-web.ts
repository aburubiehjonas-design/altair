/** « www.monresto.fr/carte » → « https://www.monresto.fr/carte » ; une adresse déjà complète ou un autre texte reste tel quel. */
export function completerAdresse(v: string): string {
  const t = v.trim();
  return /^[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}(?:[/?#]\S*)?$/u.test(t) ? `https://${t}` : v;
}
