import { sansAccent } from "./sans-accent";

const MOIS: [RegExp, string][] = (
  [
    "janv(?:ier)?|jan",
    "fevr?(?:ier)?",
    "mars",
    "avr(?:il)?",
    "mai",
    "juin",
    "juil(?:let)?",
    "aout",
    "sept(?:embre)?",
    "oct(?:obre)?",
    "nov(?:embre)?",
    "dec(?:embre)?",
  ] as const
).map((m, i) => [new RegExp(`^(?:${m})$`), String(i + 1).padStart(2, "0")]);
const JOUR = "lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|lun|mar|mer|jeu|ven|sam|dim";
const EN_LETTRES = new RegExp(
  `^\\s*(?:(?:le )?(?:${JOUR})?\\.?,? ?)?(\\d{1,2})(?:er)?[ -]([a-zà-ÿ]{3,9})\\.?[ -](\\d{4})(?!\\d)`,
  "i",
);

/**
 * « 1er février 2026 », « sam. 7 nov. 2026 08:42 », « 7-nov-2026 » → la même date en chiffres (« 01/02/2026 »), la suite gardée.
 * Tout autre texte est rendu tel quel. Un export de logiciel écrit souvent le mois en toutes lettres (C12-414).
 */
export function jourEnChiffres(raw: string): string {
  const m = EN_LETTRES.exec(raw.slice(0, 60));
  const mois = m && MOIS.find(([re]) => re.test(sansAccent(m[2]!)))?.[1];
  return mois ? `${m[1]!.padStart(2, "0")}/${mois}/${m[3]}${raw.slice(m[0].length)}` : raw;
}
