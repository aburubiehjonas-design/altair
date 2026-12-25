/** Mises en forme partagées des pages Admin ALTAIR › Base de données. */
const nf = new Intl.NumberFormat("fr-FR");
export const num = (n: number) => nf.format(n);
export function bytes(n: number): string {
  if (n < 1024) return `${n} o`;
  const units = ["Ko", "Mo", "Go", "To"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toLocaleString("fr-FR", { maximumFractionDigits: v < 10 ? 1 : 0 })} ${units[i]}`;
}
export const READ_ONLY_NOTE =
  "Lecture seule (la base refuse toute écriture depuis ces pages) · données personnelles jamais affichées · chaque fiche ouverte est inscrite au journal.";
/** Canal d'une écriture du journal, en clair (Sources et Qui a fait quoi). */
export const CHANNEL: Record<string, string> = {
  web: "Site (saisie ou clic)",
  systeme: "Automatique (planificateur, synchronisations)",
  planificateur: "Automatique (rappel à heure fixe)",
  assistance: "Assistance ALTAIR",
  tablette: "Tablette",
  api: "API",
  import: "Import",
};
