/** Charge nommée, libellé de sa catégorie, nom à écrire. */
const CHARGES_DITES: readonly (readonly [RegExp, RegExp, string])[] = [
  [
    /(?<= |^)(?:commissions?|prend|prennent|coutent?).*(?<= |^)(?:livraisons?|plateformes?)(?= |$)/,
    /plateforme/,
    "commissions des plateformes",
  ],
  [/(?<= |^)loyers?(?= |$)/, /loyer/, "loyer"],
  [
    /(?<= |^)(?:electricite|gaz|energie|edf|engie|eau(?! (?:minerale|gazeuse|plate|petillante)))(?= |$)/,
    /energie/,
    "énergie",
  ],
  [/(?<= |^)assurances?(?= |$)/, /assurance/, "assurance"],
  [/(?<= |^)comptables?(?= |$)/, /honoraire|comptab/, "comptable"],
  [/(?<= |^)(?:telephone|internet|telecom)(?= |$)/, /telecom|telephon|internet/, "téléphone"],
  [/(?<= |^)(?:publicite|pub|marketing)(?= |$)/, /marketing|publicite/, "publicité"],
  // C19-270 : la redevance de franchise est une charge, et non un salaire.
  [/(?<= |^)redevances?(?= |$)/, /redevance/, "redevances"],
  [
    /(?<= |^)(?:bancaires?|banque|carte bleue|cb|tpe|terminal)(?= |$)/,
    /bancaire/,
    "frais bancaires et commissions carte",
  ],
  [
    /(?<= |^)(?:entretien|reparations?|maintenance|plombier|electricien|depanneur|depannage|frigoriste|chauffagiste)(?= |$)/,
    /entretien|maintenance|reparation/,
    "entretien",
  ],
];

const SALAIRES_DITS = /(?<= |^)(?:salaires?|paies?|personnel|masse salariale|equipe)(?= |$)/;
const ACHATS_DITS = /(?<= |^)(?:achats?|marchandises?|matieres?(?: premieres?)?|nourriture)(?= |$)/;
const HORS_POSTE =
  /(?<= |^)(?:hors|sans|sauf|en dehors d\w*)(?: compter)? (?:les? |la |l |des |de la |du |mes |mon |ma )?(.+)$/;
/** « Charges hors loyer », « résultat sans les salaires » : le poste à mettre de côté, et ses catégories. */
export function posteRetire(texte: string): { libelle: RegExp; dit: string } | null {
  const apres = HORS_POSTE.exec(texte)?.[1];
  if (!apres) return null;
  if (SALAIRES_DITS.test(apres)) return { libelle: /salaire|personnel/, dit: "salaires" };
  if (ACHATS_DITS.test(apres)) return { libelle: /^achats|marchandises/, dit: "achats de marchandises" };
  const charge = chargeDite(apres);
  return charge && { libelle: charge[1], dit: charge[2] };
}
/** « Résultat sans le loyer » : le résultat, et non la charge nommée. */
export const resultatSansPoste = (texte: string) =>
  /(?<= |^)(?:resultat|benefices?|gagne|gagnerais?)(?= |$)/.test(texte) && posteRetire(texte) !== null;

export const chargeDite = (texte: string) => CHARGES_DITES.find(([mot]) => mot.test(texte)) ?? null;
