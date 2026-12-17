/**
 * FIN-14 : un fichier trop lourd est refusé dans le navigateur avant l'envoi, avec un message clair
 * (sinon l'envoi dépasse la limite du serveur et donne une erreur technique).
 */
export const MAX_UPLOAD_MB = 5;

export function checkFileSize(input: HTMLInputElement, maxMb = MAX_UPLOAD_MB) {
  const f = input.files?.[0];
  input.setCustomValidity(f && f.size > maxMb * 1024 * 1024 ? `Fichier trop volumineux (${maxMb} Mo maximum).` : "");
  if (f && f.size > maxMb * 1024 * 1024) input.reportValidity();
}
