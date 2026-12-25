/**
 * Secteur géographique écrit dans la clause de mobilité d'un CDI quand le restaurant n'en a pas saisi (audit 360° C07-105).
 * Avant, « la commune de Paris et la petite couronne » partait dans tous les contrats, même pour un restaurant de Lyon.
 */
const PETITE_COURONNE = new Set(["75", "92", "93", "94"]);

/** « de Lyon », « d'Arles », « du Havre », « des Ulis », « de La Rochelle ». */
export function deLaVille(city: string): string {
  const nom = city.trim();
  if (/^le\s/i.test(nom)) return `du ${nom.slice(3).trim()}`;
  if (/^les\s/i.test(nom)) return `des ${nom.slice(4).trim()}`;
  return /^[aeiouyhàâéèêëîïôûœæ]/i.test(nom) ? `d'${nom}` : `de ${nom}`;
}

export function secteurParDefaut(department: string | null, city: string | null): string {
  if (department && PETITE_COURONNE.has(department))
    return "la commune de Paris et la petite couronne (Hauts-de-Seine, Seine-Saint-Denis et Val-de-Marne)";
  // « Lyon 2e », « Marseille 08 » : la commune, sans l'arrondissement.
  const commune = (city ?? "").replace(/\s+\d.*$/, "").trim();
  if (!commune) return "la commune où se trouve l'établissement et les communes limitrophes";
  return `la commune ${deLaVille(commune)} et les communes limitrophes`;
}
