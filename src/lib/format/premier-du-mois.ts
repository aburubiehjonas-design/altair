import { formatDiffere } from "@/lib/format/format-differe";

const PREMIER =
  /(^|[^\d])1 (?=(?:janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre|janv\.|févr\.|avr\.|juil\.|sept\.|oct\.|nov\.|déc\.)(?![a-zà-ÿ]))/g;

/** « vendredi 1 janvier » devient « vendredi 1er janvier » : le navigateur et Node écrivent « 1 » dans une date française. */
export const premierDuMois = (texte: string) => texte.replace(PREMIER, (_, avant: string) => `${avant}1er `);

/** Un format par jeu d'options : le créer coûte cher dans une liste de plusieurs centaines de jours. */
const FORMATS = new Map<string, ReturnType<typeof formatDiffere>>();

/**
 * Date française avec le mois en toutes lettres ou abrégé, premier du mois compris (« 1er déc. ») : à prendre partout à la
 * place de `Intl.DateTimeFormat("fr-FR", …)` (audit 360°, C11-110 ; un test l'impose).
 */
export const dateFr = (options: Intl.DateTimeFormatOptions) => {
  const key = JSON.stringify(options);
  let f = FORMATS.get(key);
  if (!f) FORMATS.set(key, (f = formatDiffere("fr-FR", options)));
  return { format: (d: Date | number) => premierDuMois(f.format(d)) };
};
