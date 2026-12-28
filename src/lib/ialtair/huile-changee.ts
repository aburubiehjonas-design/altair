import { normaliser } from "./texte";

const mot = (re: string) => new RegExp(`(?<= |^)(?:${re})(?= |$)`);

/** Pas encore fait, pas fait, pas sûr, ou fait à un autre moment que juste après le contrôle : dans le doute, « à changer ». */
const DOUTE = [
  mot(
    "pas|non|jamais|aucune?|sans|sera|serait|seront|va|vais|vont|faut|faudra|doit|doivent|devra|devrait|aurait|changer|remplacer|renouveler",
  ),
  mot(
    "bientot|demain|soir|moitie|partie|partiellement|en cas|au besoin|besoin|apres|prochaine?|prevue?s?|prevoir|commandee?s?|attente|quand|des que|si|verifier|demander",
  ),
  mot(
    "hier|veille|avant|matin|midi|nuit|semaine|mois|derniere?|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|il y a|depuis|le \\d+",
  ),
];
/** Un participe passé : « changement d'huile » ou « je change l'huile » ne disent pas que c'est fait (CA01-13). */
const FAIT = [
  mot("(?:huiles?|bains?)(?: \\w+){0,2} (?:changee?s?|remplacee?s?|renouvelee?s?)"),
  mot("(?:ai|a|avons|ont) (?:\\w+ )?(?:change|remplace|renouvele) (?:l |le |toute l |tout le )?(?:huile|bain)"),
  mot("(?:changement|remplacement|renouvellement) (?:d |de l |du )(?:huile|bain) (?:fait|effectue|realise|termine)"),
];

/**
 * « Huile changée », écrit en action corrective d'un contrôle non conforme : l'huile est bien neuve, même sans ligne
 * « Changement d'huile » (C01-497).
 */
export function huileChangee(action: string | null): boolean {
  if (!action || action.includes("?")) return false;
  const t = normaliser(action);
  return !DOUTE.some((re) => re.test(t)) && FAIT.some((re) => re.test(t));
}
