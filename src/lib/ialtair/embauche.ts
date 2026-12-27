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

const AUGMENTATION = /(?<= |^)(?:augmentation|augment(?:er|e|ais))(?= |$)/;
const POUR_TOUS = /(?<= )(?:tout le monde|chacun|toute l equipe|equipe|salaries|employes|serveurs|cuisiniers)(?= |$)/;
const HORAIRE = /(?<= )(\d{1,2}(?:,\d{1,2})?) ?(?:€|euros?)(?: brut)? (?:de l |par |l |\/ ?)(?:h|heure)(?= |$)/;
const PAS_UN_SALAIRE =
  /(?<= |^)(?:prix|cartes?|menus?|plats?|cafes?|tarifs?|ventes?|chiffre|marge|ticket|couverts?|loyers?|charges?|budget|stock|fournisseurs?|electricite|assurance)(?= |$)/;

/** « Je peux augmenter Yanis ? », « si j'augmente Lou de 5 % » : un salaire, jamais un prix de vente (CA15-155). */
export const salaireAugmente = (texte: string) =>
  /(?<= |^)(?:(?:j|je|on|nous|faut il|puis je|peux|dois|veux|vais|voudrais|faut) augment(?:e|er|ais|ons)|augmentation)(?= |$)/.test(
    texte,
  ) &&
  !PAS_UN_SALAIRE.test(texte) &&
  // « Je veux augmenter Lou » : le guide de l'Aide montre où changer le salaire.
  (/\d/.test(texte) || !/^(?:je|on|nous) (?:veux|veut|voudrais|voudrait|vais|va|souhaite|dois|doit) /.test(texte)) &&
  !/(?<= |^)(?:heures?|absences?|retards?|horaires?|temps)(?= |$)/.test(texte);

export interface Embauche {
  /** Le brut par mois écrit dans la question, ou rien. */
  brut: string | null;
  /** Le brut par heure, ou rien. */
  horaire: string | null;
  /** Le mot « brut » est écrit ; sinon la réponse dit qu'elle lit le montant comme du brut. */
  dit: boolean;
  heures: number;
  smic: boolean;
  /** « Une augmentation de 200 € » : le montant s'ajoute à un salaire, ce n'est pas une embauche. */
  augmentation: boolean;
  /** « Tout le monde », « mes salariés » : le montant vaut pour chaque personne. */
  pourTous: boolean;
  /** « Par an » est demandé. */
  parAn: boolean;
}

/** `nommee` : une personne de l'équipe est citée, « je veux augmenter Lou de 100 € ». */
export function embaucheDemandee(texte: string, nommee = false): Embauche | null {
  // « Une augmentation de 150 € » d'une seule personne, même sans son métier ; jamais celle du loyer ou d'un prix.
  const augmentation = AUGMENTATION.test(texte);
  if (augmentation && PAS_UN_SALAIRE.test(texte)) return null;
  // « Une augmentation d'un euro de l'heure pour tout le monde » : le coût est demandé, même sans le mot.
  // « Je peux augmenter tout le monde ? » demande un avis : la règle du métier y répond.
  const avis =
    POUR_TOUS.test(texte) && /^(?:est ce qu ?e? ?)?(?:je |on )?(?:peux|peut|puis|dois|doit)(?= )/.test(texte);
  const evident =
    augmentation &&
    !avis &&
    (nommee || POUR_TOUS.test(texte) || HORAIRE.test(texte) || new RegExp(`(?<= )${METIER}(?= |$)`).test(texte));
  if ((!COUT.test(texte) && !evident) || AUTRE.test(augmentation ? texte.replace(/^(?:et )?si /, "") : texte))
    return null;
  if (!augmentation && !new RegExp(`(?<= |^)${METIER}(?= |$)`).test(texte)) return null;
  const montant =
    (augmentation
      ? /(?<= )(\d{2,4}(?:,\d{1,2})?) ?(?:€|euros?)(?= |$)(?! (?:de l |par |l )heure)/
      : /(?<= )(\d{3,5}(?:,\d{1,2})?)(?! ?h(?:eures?)?(?= |$))(?= |$)/
    ).exec(texte)?.[1] ?? null;
  if (augmentation && !montant && !HORAIRE.test(texte)) return null;
  const horaire = HORAIRE.exec(texte)?.[1] ?? null;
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
    augmentation,
    pourTous: POUR_TOUS.test(texte),
    parAn: /(?<= )(?:par|sur (?:un|l)|a l) (?:an|annee)(?= |$)|(?<= )annuel\w*(?= |$)/.test(texte),
  };
}
