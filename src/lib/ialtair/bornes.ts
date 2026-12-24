/** Une limite écrite dans une question d'IA.LTAIR : « plus de 8 000 € », « entre 5 et 7k », « au moins 30 % ». */
export const ici = (re: string) => new RegExp(`(?<= |^)(?:${re})(?= |$)`);
export const NOMBRE = "(\\d+(?:,\\d+)?) ?(k|mille|millions?)?(?: ?(?:d )?(?:€|euros?))?";
/** « 10k », « 12,5 mille », « 9000 » : le montant écrit, en chaîne décimale. */
export const montant = (n: string, milliers: string | undefined): string => {
  if (!milliers) return n.replace(",", ".");
  const [entier, decimales = ""] = n.split(","),
    zeros = milliers.startsWith("million") ? 6 : 3;
  return `${entier}${decimales.padEnd(zeros, "0").slice(0, zeros)}${decimales.length > zeros ? `.${decimales.slice(zeros)}` : ""}`;
};

const PAS_DES_EUROS = "(?! ?(?:tables?|heures?|h|%|pour cent|jours?|minutes?|semaines?|mois|ans?|kg|kilos?|litres?))";
const QUI_COMPTE = "(?: ?(couverts?|clients?|personnes?))?";
const AU_DESSUS = ici(
  `(plus de|au dessus de|(?:depasse\\w*)(?: les| la barre des?)?|superieure?s? a|au moins) ${NOMBRE}${PAS_DES_EUROS}${QUI_COMPTE}`,
);
const AU_DESSOUS = ici(
  `(?:moins de|en dessous de|au dessous de|sous(?: les| la barre des?)?|inferieure?s? a) ${NOMBRE}${PAS_DES_EUROS}${QUI_COMPTE}`,
);
const ENTRE = ici(`(?:entre|de) (?:les )?${NOMBRE} (?:et|a) (?:les )?${NOMBRE}${PAS_DES_EUROS}${QUI_COMPTE}`);
const EST_UNE_ANNEE = /^20[1-4]\d$/;

/** Le montant écrit comme une limite : « plus de 8 000 € », « entre 5 et 7k », « moins de 100 couverts ». */
export function borneEcrite(
  texte: string,
): { de?: string; a?: string; compris?: true; personnes: boolean; dit: string } | null {
  const entre = ENTRE.exec(texte);
  if (entre && !(EST_UNE_ANNEE.test(entre[1]!) && EST_UNE_ANNEE.test(entre[3]!))) {
    // « Entre 5 et 7k » : les deux sont en milliers.
    const milliers = entre[2] ?? (entre[1]!.length <= entre[3]!.length ? entre[4] : undefined);
    const [de, a] = [montant(entre[1]!, milliers), montant(entre[3]!, entre[4])];
    // « Entre le 5 et le 7 », « de 2 à 4 » : des dates ou des heures, pas des montants.
    if (de.split(".")[0]!.length >= 3 || /€|euros?/.test(entre[0]) || entre[5])
      return { de, a, personnes: !!entre[5], dit: entre[0] };
  }
  const plus = AU_DESSUS.exec(texte);
  if (plus)
    return {
      de: montant(plus[2]!, plus[3]),
      ...(plus[1] === "au moins" ? { compris: true as const } : {}),
      personnes: !!plus[4],
      dit: plus[0],
    };
  const moins = AU_DESSOUS.exec(texte);
  return moins ? { a: montant(moins[1]!, moins[2]), personnes: !!moins[3], dit: moins[0] } : null;
}

const PCT = ici(
  "(?:(plus de|au dessus de|(?:depasse\\w*)(?: les)?|superieure?s? a|au moins)|(?:moins de|en dessous de|au dessous de|sous(?: les)?|inferieure?s? a)) (\\d{1,3}(?:,\\d+)?) ?(?:%|pour cent|pourcents?)",
);
/** « Plus de 30 % », « moins de 25 pour cent » : la limite, en pour cent. */
export function pourcentageEcrit(texte: string): { de?: string; a?: string; compris?: true; dit: string } | null {
  const m = PCT.exec(texte);
  if (!m) return null;
  const n = m[2]!.replace(",", ".");
  return m[1] ? { de: n, ...(m[1] === "au moins" ? { compris: true as const } : {}), dit: m[0] } : { a: n, dit: m[0] };
}
