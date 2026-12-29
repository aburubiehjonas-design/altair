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
  /** « Une prime de 200 € » : une seule fois, et non chaque mois. */
  prime?: boolean;
  /** « 300 € nets » : le brut est plus élevé, et je ne le devine pas (CA15-162). */
  net?: boolean;
  /** « Tout le monde », « mes salariés » : le montant vaut pour chaque personne. */
  pourTous: boolean;
  /** « Par an » est demandé. */
  parAn: boolean;
  /** « Il gagne combien net ? » : ce que la personne reçoit, et non ce qu'elle coûte (CA15-199). */
  recu?: boolean;
}

/** « Sacha demande une augmentation de 10 % » : une personne, et non un fournisseur ni le propriétaire (CA15-158). */
export const demandeUneAugmentation = (texte: string) =>
  /^(?:un |une |mon |ma |le |la )?(?!(?:\w+ )?(?:fournisseu\w*|proprietaire|bailleur|bouche\w*|poissonni\w*|primeur|boulang\w*|grossiste|brasseur|banque|metro)(?= |$))\w+(?: \w+)? (?:me |nous |m |vient de )?(?:a )?(?:demande|demander|reclame|veut|voudrait|souhaite|exige) (?:une |son )?augmentation(?= |$)/.test(
    texte,
  );

/** « Une prime de 200 € pour Sacha » : versée une fois, avec les mêmes charges (CA15-158). */
const PRIME = /(?<= |^)primes? (?!cost)(?:\w+ ){0,6}?(?:de |d |a )?(\d{2,5}(?:,\d{1,2})?) ?(?:€|euros?)(?= |$)/;
const EUROS_DE_PRIME =
  /(?<= |^)(\d{2,5}(?:,\d{1,2})?) ?(?:€|euros?) (?:nets? |brute?s? )?(?:de |en )primes?(?! cost)(?= |$)/;
const PAS_UNE_PRIME = /(?<= |^)(?:assurances?|recue?s?|touche\w*|energie|cee|embaucher?|par mois|chaque mois)(?= |$)/;

/** « Estimation du net au smic », « une prime de 200 € » : la somme et ce qu'elle est sont dits. */
function netOuPrime(texte: string): Embauche | null {
  const recu = /^estimation du net (?:au smic|pour (\d{3,5}(?:,\d{1,2})?) euros brut)(?: a (\d{1,2}) heures)?$/.exec(
    texte,
  );
  if (recu)
    return {
      brut: recu[1]?.replace(",", ".") ?? null,
      horaire: null,
      dit: true,
      heures: Math.min(Math.max(Number(recu[2] ?? 35), 1), 48),
      smic: !recu[1],
      augmentation: false,
      pourTous: false,
      parAn: false,
      recu: true,
    };
  const prime = PAS_UNE_PRIME.test(texte) ? null : (PRIME.exec(texte) ?? EUROS_DE_PRIME.exec(texte))?.[1];
  if (prime)
    return {
      brut: prime.replace(",", "."),
      horaire: null,
      dit: / brut(?= |$)/.test(texte),
      heures: 35,
      smic: false,
      augmentation: true,
      prime: true,
      net: /(?<= |^)net(?:s|te|tes)?(?= |$)/.test(texte),
      pourTous: POUR_TOUS.test(texte),
      parAn: false,
    };
  return null;
}

/** Une augmentation dont le coût est demandé, même sans le mot. */
function coutEvident(texte: string, nommee: boolean): boolean {
  // « Une augmentation d'un euro de l'heure pour tout le monde » : le coût est demandé, même sans le mot.
  // « Je peux augmenter tout le monde ? » demande un avis : la règle du métier y répond.
  const avis =
    POUR_TOUS.test(texte) && /^(?:est ce qu ?e? ?)?(?:je |on )?(?:peux|peut|puis|dois|doit)(?= )/.test(texte);
  return (
    !avis &&
    (nommee ||
      demandeUneAugmentation(texte) ||
      POUR_TOUS.test(texte) ||
      HORAIRE.test(texte) ||
      new RegExp(`(?<= )${METIER}(?= |$)`).test(texte))
  );
}

/** `nommee` : une personne de l'équipe est citée, « je veux augmenter Lou de 100 € ». */
export function embaucheDemandee(texte: string, nommee = false): Embauche | null {
  const autre = netOuPrime(texte);
  if (autre) return autre;
  // « Une augmentation de 150 € » d'une seule personne, même sans son métier ; jamais celle du loyer ou d'un prix.
  const augmentation = AUGMENTATION.test(texte);
  if (augmentation && PAS_UN_SALAIRE.test(texte)) return null;
  const evident = augmentation && coutEvident(texte, nommee);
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
  const plein = /(?<= )(\d{1,2}) ?h(?:eures?)?(?: ?(30))?(?= |$)/.exec(texte);
  // Un mi-temps : la moitié de la durée légale, 17 h 30.
  const h = plein ? `${plein[1]}${plein[2] ? ".5" : ""}` : /(?<= )mi temps(?= |$)/.test(texte) ? "17.5" : undefined;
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
