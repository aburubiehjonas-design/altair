import { normaliser } from "./texte";

/**
 * « Huile changée », écrit en action corrective d'un contrôle non conforme : l'huile est bien neuve, même sans ligne
 * « Changement d'huile » (C01-497). « À changer ce soir » ou « pas changée » ne comptent pas.
 */
export function huileChangee(action: string | null): boolean {
  if (!action) return false;
  const t = normaliser(action);
  // « À changer », « pas changée », « changée demain » : rien n'est encore fait.
  if (/(?<= |^)(?:pas|non|jamais|sera|bientot|demain|prevue?|faut|doit|changer|remplacer|renouveler)(?= |$)/.test(t))
    return false;
  return /(?<= |^)(?:huiles?|bains?)(?: \w+){0,2} (?:changee?s?|remplacee?s?|renouvelee?s?|neuve?s?)(?= |$)|(?<= |^)(?:change|remplace|renouvele|changement|remplacement|renouvellement) (?:de |d |du |de l |l |le |total )*(?:huile|bain)(?= |$)/.test(
    t,
  );
}
