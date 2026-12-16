/** Lance le téléchargement d'un fichier servi par ALTAIR (PDF, export) sans quitter la page en cours. */
export function downloadFile(url: string): void {
  const a = document.createElement("a");
  a.href = url;
  a.download = "";
  document.body.append(a);
  a.click();
  a.remove();
}
