/**
 * « Combien va me coûter un nouveau serveur à 35 heures ? », « je veux embaucher un cuisinier à 2 200 € brut » (audit 360°,
 * C15-400) : le salaire brut et les heures écrits dans la question. Sans base ni réseau, aucun flottant.
 */
const METIER =
  "(?:serveu\\w*|cuisini\\w*|commis|plongeu\\w*|barmans?|barmaids?|runners?|managers?|salariee?s?|employee?s?|chef|second|pizzaiolos?|patissi\\w*|quelqu un|personne|embauches?|embaucher|recruter|recrutement)";
const COUT =
  /(?<= |^)(?:coute|couter|coutera|couterait|coutent|revient|revenir|reviendra|reviendrait|cout|budget)(?= |$)/;
/** Un extra, une soirée, un apprenti ou un total déjà payé : d'autres règles répondent. */
const AUTRE =
  /(?<= |^)(?:extras?|apprenti\w*|alternan\w*|stagiaires?|soiree?|journee|jours?|hier|a coute|ont coute|ventes?|chiffre|gagn\w*|rapport\w*|couverts?|rompre|licenci\w*|demission|formation|repas|absen\w*|arret|sup|supplementaires?|si|pendant|financer|payer|net|patron)(?= |$)/;

export interface Embauche {
  /** Le brut par mois écrit dans la question, ou rien. */
  brut: string | null;
  /** Le brut par heure, ou rien. */
  horaire: string | null;
  /** Le mot « brut » est écrit ; sinon la réponse dit qu'elle lit le montant comme du brut. */
  dit: boolean;
  heures: number;
  smic: boolean;
}

export function embaucheDemandee(texte: string): Embauche | null {
  if (!COUT.test(texte) || AUTRE.test(texte) || !new RegExp(`(?<= |^)${METIER}(?= |$)`).test(texte)) return null;
  const montant = /(?<= )(\d{3,5}(?:,\d{1,2})?)(?! ?h(?:eures?)?(?= |$))(?= |$)/.exec(texte)?.[1] ?? null;
  const horaire =
    /(?<= )(\d{1,2}(?:,\d{1,2})?) ?(?:€|euros?)(?: brut)? (?:de l |par |l |\/ ?)(?:h|heure)(?= |$)/.exec(texte)?.[1] ??
    null;
  const h = /(?<= )(\d{1,2}) ?h(?:eures?)?(?= |$)/.exec(texte)?.[1];
  const smic = /(?<= )smic(?= |$)/.test(texte);
  const heures = h ? Number(h) : 35;
  if (heures < 1 || heures > 48) return null;
  // Sans salaire, sans heures et sans SMIC, « combien coûte un serveur ? » demande plutôt ce que l'équipe coûte.
  if (
    !montant &&
    !horaire &&
    !smic &&
    !h &&
    !/(?<= |^)(?:nouve\w+|embauche\w*|recrut\w*|temps plein|plein temps|(?:en|de) plus)(?= |$)/.test(texte)
  )
    return null;
  return {
    brut: montant?.replace(",", ".") ?? null,
    horaire: montant ? null : (horaire?.replace(",", ".") ?? null),
    dit: / brut(?= |$)/.test(texte),
    heures,
    smic,
  };
}
