/**
 * Texte d'un champ de formulaire. Le navigateur envoie chaque retour à la ligne sur deux caractères : un texte à la limite
 * affichée par le champ était ensuite refusé comme trop long, ou perdait sa fin (C01-286).
 */
export const str = (f: FormData, k: string) => String(f.get(k) ?? "").replace(/\r\n/g, "\n");
