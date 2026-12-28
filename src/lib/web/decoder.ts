/** `decodeURIComponent` qui ne casse pas la page : un lien d'e-mail coupé ou abîmé (« abc% ») est rendu tel quel (C11-161). */
export function decoder(texte: string): string {
  try {
    return decodeURIComponent(texte);
  } catch {
    return texte;
  }
}
