/** Sous cette taille, le champ attend un code ou un nom court : arriver au bout est normal. */
const TEXTE_LIBRE = 100;

/** Champ de texte libre rempli jusqu'à sa limite : la phrase à montrer, ou null. Le navigateur coupe la suite sans le dire. */
export function texteCoupe(champ: unknown): string | null {
  const { maxLength, value } = (champ ?? {}) as { maxLength?: number; value?: string };
  if (!maxLength || maxLength < TEXTE_LIBRE || typeof value !== "string" || value.length < maxLength) return null;
  return `Ce champ garde ${maxLength} caractères au plus : relisez la fin du texte.`;
}
