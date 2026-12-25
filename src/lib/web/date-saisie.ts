/**
 * Année d'une date saisie (audit du 23/12, tour 36) : au clavier, taper « 26 » dans l'année d'un champ date donne l'an 0026, et
 * une frappe de trop l'an 20266. Le navigateur accepte les deux et la date partait telle quelle (DLC, contrat, facture).
 */
export function anneeRefusee(value: string): string | null {
  const annee = /^(\d{4,6})-\d{2}-\d{2}/.exec(value)?.[1];
  if (!annee || (annee.length === 4 && annee >= "1900" && annee <= "2199")) return null;
  return `L'année ${annee} n'est pas possible : écrivez-la en quatre chiffres. Rien n'est envoyé, votre saisie est gardée.`;
}
