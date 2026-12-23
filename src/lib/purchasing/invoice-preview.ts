/**
 * Pourquoi les totaux d'une facture en cours de saisie ne s'affichent pas encore, en mots simples (audit 360°, C03-016 : une
 * facture vide affichait « prix unitaire ligne 1 : format décimal invalide « » »). `null` : toutes les cases sont lisibles.
 */
export function totalsHint(lines: readonly { quantity: string; unitPriceHt: string }[]): string | null {
  const readable = (v: string) => /^-?\d+(\.\d+)?$/.test(v);
  for (const [field, name] of [
    ["quantity", "la quantité"],
    ["unitPriceHt", "le prix"],
  ] as const) {
    const i = lines.findIndex((l) => l[field] !== "" && !readable(l[field]));
    if (i >= 0) return `Vérifiez ${name} de la ligne ${i + 1} : un nombre est attendu, par exemple 12,50.`;
  }
  const empty = lines.findIndex((l) => l.quantity === "" || l.unitPriceHt === "");
  if (empty < 0) return null;
  return lines.length === 1
    ? "Les totaux s'affichent dès que la quantité et le prix sont saisis."
    : `Les totaux s'affichent dès que la quantité et le prix de la ligne ${empty + 1} sont saisis.`;
}
