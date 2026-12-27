/**
 * Date limite déjà passée sur un produit tracé (appli HACCP, tour 149). « Étiquette enregistrée » se lisait comme « tout va
 * bien ». Le champ sert à la DLC et à la DDM : la phrase dit quoi faire dans les deux cas. null si la date est bonne ou vide.
 */
export function avisDatePassee(date: string | null | undefined, aujourdhui: string): string | null {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date >= aujourdhui) return null;
  return `Attention, la date du ${date.split("-").reverse().join("/")} est déjà passée. Si c'est une DLC, n'utilisez pas le produit : refusez-le ou jetez-le. Si c'est une DDM, vérifiez son aspect.`;
}
