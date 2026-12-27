/**
 * Valeur d'un champ (lot, DLC) après la lecture d'une étiquette. Ce que l'équipe a tapé reste. Ce qu'ALTAIR avait lui-même
 * rempli suit la photo : sinon le lot d'une photo retirée restait pour le produit suivant, annoncé « Lu sur la photo »
 * (audit 360°, C12-255).
 */
export function afterReading(field: string, filled: string, read: string | null): { value: string; filled: string } {
  if (field && field !== filled) return { value: field, filled: "" };
  return { value: read ?? "", filled: read ?? "" };
}
