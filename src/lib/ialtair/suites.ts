/**
 * Une question courte posée après une réponse, réécrite en question complète (IA.LTAIR, audit 360°, C15-231) : « et le
 * pire ? » après le meilleur jour, « ticket moyen » après des couverts, « il me restera combien ? » après les sorties
 * d'argent. Lue seule, elle partait vers un autre sujet ou perdait la période.
 */
import type { IntentionId } from "./intentions";

export type Avant = {
  sujets: readonly IntentionId[];
  /** La question d'avant, déjà normalisée. */
  question: string;
  /** Les mots de sa période : « novembre », « samedi prochain ». Vide si elle n'en avait pas. */
  quand: string;
  /** Le produit de la question d'avant, quand elle en nommait un. */
  produit: string | null;
};

type Suite = {
  mots: RegExp;
  /** Vide : après n'importe quelle réponse. */
  apres?: readonly IntentionId[];
  /** La question d'avant doit aussi dire cela. */
  dite?: RegExp;
  question: (a: Avant, m: RegExpExecArray) => string | null;
};

const seule = (re: string) => new RegExp(`^(?:(?:et|ok|oui|mais|donc|alors) )*(?:${re})$`);
/** « pire jour de décembre », et non « pire jour décembre ». */
const duMois = (quand: string) => (/^(?:ce|cette|la|le|l|du|de|des|en|\d+) |^$/.test(quand) ? quand : `de ${quand}`);
const avec = (question: string) => (a: Avant) => `${question} ${a.quand}`.trim();
const pareil = (a: Avant) => a.question;

const MOIS =
  /(?<= |^)(?:mois|annee|an|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?= |$)/;
const VENTES: readonly IntentionId[] = ["ca", "meilleures_ventes", "ventes_detail"];
const JOUR_CLASSE = /(?<= |^)(meilleure?|pire|plus (?:grosse?|forte?|faible|calme)) (jour|journee|semaine|mois)(?= |$)/;
const ENVERS = seule(
  "(?:quel(?:le)? (?:est |etait )?)?(?:le |la )?(pire|moins bonne?|plus (?:faible|calme|mauvaise?)|meilleure?|plus (?:forte?|grosse?))",
);

const SUITES: readonly Suite[] = [
  // « Meilleur jour de décembre », puis « et le pire ? ».
  {
    mots: ENVERS,
    apres: VENTES,
    dite: JOUR_CLASSE,
    question: (a, m) =>
      `${/^(?:meilleur|plus (?:fort|gros))/.test(m[1]!) ? "meilleur" : "pire"} ${JOUR_CLASSE.exec(a.question)![2]} ${duMois(a.quand)}`.trim(),
  },
  // « Meilleur jour », « compte rendu du week-end », puis « grâce à quoi ? ».
  {
    mots: seule("(?:c est )?(?:grace a quoi|du a quoi|a cause de quoi)"),
    apres: ["compte_rendu", ...VENTES],
    question: avec("pourquoi le ca"),
  },
  // « Qui travaille demain ? », puis « ça fait combien d'heures ? ».
  {
    mots: seule(
      "(?:(?:ca|cela) (?:fait|represente) )?combien d heures(?: (?:ca|cela) (?:fait|represente))?(?: en tout| au total)?",
    ),
    apres: ["equipe_jour", "planning_propose"],
    question: avec("combien d heures au planning"),
  },
  // « Combien de couverts samedi ? », puis « combien de personnes travaillaient ? ».
  {
    mots: seule(
      "(?:qui|combien (?:de personnes|d employes|de salaries)) (?:travaillaient|travaillait|bossaient|bossait)",
    ),
    dite: /(?<= |^)(?:hier|aujourd|demain|(?:lun|mar|mercre|jeu|vendre|same)di|dimanche|\d{1,2}(?:er)? [a-z]{3,}|\d{2}\/\d{2}\/\d{4})(?= |$)/,
    question: (a) => (JOUR_CLASSE.test(a.question) ? null : `qui travaillait ${a.quand}`.trim()),
  },
  // « Prévision de la semaine prochaine », puis « quel jour sera le plus fort ? ».
  {
    mots: seule(
      "(?:quel(?:le)? (?:jour|journee) (?:sera |va etre |est )?|(?:le |la )(?:jour|journee) )?(?:le |la )?(?:meilleure?|plus (?:forte?|grosse?|chargee?|gros|calme|faible)|pire)(?: jour| journee)?",
    ),
    apres: ["prevision_ca"],
    question: (a) => `quel jour sera le plus fort ${a.quand || "la semaine prochaine"}`,
  },
  // « Stock de tomates », puis « j'en commande combien ? ».
  {
    mots: seule(
      "(?:(?:j |on |je )?(?:en )?(?:commande|rachete|prends|achete) combien|combien (?:j |on |je |il faut )?(?:en )?(?:commander?|racheter?|acheter?))",
    ),
    apres: ["stock"],
    question: (a) => (a.produit ? `stock de ${a.produit}` : null),
  },
  // « Combien j'ai vendu de formules midi en octobre ? », puis « ça fait combien d'euros ? », « et par jour ? ».
  {
    mots: seule("(?:(?:ca|cela) (?:fait|represente) )?combien d (?:euros|argent)(?: (?:ca|cela) (?:fait|represente))?"),
    apres: VENTES,
    question: pareil,
  },
  {
    mots: seule("(?:combien )?par jour(?: en moyenne)?|(?:en )?moyenne par jour"),
    apres: ["ca", "meilleures_ventes"],
    question: (a) =>
      // « Pour faire 220 000 € » dit déjà combien par jour.
      /(?<= |^)(?:manque|objectif|atteindre)(?= |$)/.test(a.question)
        ? a.question
        : `${a.produit ? `ventes de ${a.produit}` : "ca moyen"} par jour ${a.quand}`.trim(),
  },
  // « Où en est mon objectif ? », puis « il me manque combien ? ».
  {
    mots: seule(
      "(?:il )?(?:me |nous )?(?:manque|reste) combien|combien (?:il )?(?:me |nous )?(?:manque|reste)(?: t il)?|(?:est ce que )?(?:je|on) (?:peux|peut|vais|va) (?:y arriver|le faire|l atteindre)|c est (?:possible|faisable|jouable)",
    ),
    apres: ["objectif"],
    question: pareil,
  },
  // « Factures de novembre », puis « et le total ? ».
  {
    mots: seule("(?:(?:ca|cela) fait )?(?:le |un )?(?:montant )?totale?(?: de combien)?|(?:c est )?tva comprise|ttc"),
    apres: ["achats"],
    question: (a) => (/(?<= )chez /.test(a.question) ? a.question : `total des achats ${a.quand}`.trim()),
  },
  // « Sorties d'argent ce mois-ci », puis « et qu'est-ce qui rentre ? », « il me restera combien ? ».
  {
    mots: seule("(?:la |quelle est la |c est quoi la )?plus (?:grosse|grande)(?: (?:sortie|depense))?"),
    apres: ["tresorerie"],
    dite: /(?<= |^)(?:sort\w*|depenses?)(?= |$)/,
    question: pareil,
  },
  {
    mots: seule(
      "(?:(?:qu est ce qui|ce qui|combien|il) (?:va )?(?:rentrer?|rentre)|(?:les |mes )?(?:rentrees|entrees))(?: combien)?",
    ),
    apres: ["tresorerie"],
    question: avec("rentrees d argent prevues"),
  },
  {
    mots: seule(
      "(?:il )?(?:me |nous )?(?:restera|reste) combien|combien (?:il )?(?:me |nous )?(?:restera|reste)(?: t il)?",
    ),
    apres: ["tresorerie"],
    question: avec("combien il me restera en banque"),
  },
  // « Seuil de rentabilité », puis « en couverts ? », « j'y suis ? », « à quelle date ? ».
  {
    mots: seule("(?:ca fait )?(?:en |combien (?:en |de ))(?:couverts?|clients?)"),
    apres: ["seuil"],
    question: avec("combien de couverts pour etre rentable"),
  },
  {
    mots: seule(
      "(?:est ce que )?(?:j y suis|on y est|j y suis arrive|c est (?:fait|passe|bon))|(?:a )?quelle date|(?:depuis )?quand",
    ),
    apres: ["seuil"],
    question: avec("seuil de rentabilite"),
  },
  // « Résultat d'octobre sans les salaires », puis « avant impôts ? ».
  {
    mots: seule("(avant|sans|apres|hors) (?:les |l )?impots?"),
    apres: ["resultat"],
    question: (a, m) => `resultat ${m[1]} impots ${a.quand}`.trim(),
  },
  // « Meilleure semaine de l'année », puis « la pire ? » : la même réponse donne les deux.
  { mots: ENVERS, apres: VENTES, dite: /semaine par semaine|semaine(?= |$)/, question: pareil },
  // « Combien d'heures samedi ? », puis « ça coûte combien ? ».
  {
    mots: seule("(?:ca |cela )?(?:me |nous )?coute combien|combien (?:ca |cela )?(?:me |nous )?coute"),
    apres: ["equipe_jour", "absences", "personnel"],
    dite: /(?<= |^)(?:heures?|qui travaill\w*|plannings?)(?= |$)/,
    // Un mois entier n'a pas de coût de planning : il se lit à la semaine.
    question: (a) =>
      /heures? sup/.test(a.question) || MOIS.test(a.quand) ? null : `combien coute le planning ${a.quand}`.trim(),
  },
  // « Et par jour ? » (la moyenne), puis « le meilleur ? ».
  {
    mots: ENVERS,
    apres: ["ca"],
    dite: /^ca moyen par jour(?= |$)/,
    question: (a, m) =>
      `${/^(?:meilleur|plus (?:fort|gros))/.test(m[1]!) ? "meilleur" : "pire"} jour ${duMois(a.quand)}`.trim(),
  },
  // « Qui est le plus souvent en retard ? », puis « combien de fois ? ».
  { mots: seule("(?:de )?combien(?: de (?:fois|minutes|temps))?"), apres: ["retards"], question: pareil },
  // « Mes plus gros fournisseurs », puis « combien chez le premier ? ».
  { mots: seule("combien (?:chez |pour )(?:le |la )?(?:premiere?|plus gros)"), apres: ["achats"], question: pareil },
  // « Réservations du 31 », puis « il reste de la place ? ».
  {
    mots: seule(
      "(?:il |est ce qu il )?reste (?:t il )?(?:de la place|des (?:places|tables))|on est complets?|c est complet",
    ),
    apres: ["reservations"],
    question: pareil,
  },
  // « Résume-moi l'année », puis « les points faibles ? ».
  {
    mots: seule(
      "(?:(?:quels sont )?(?:les |mes )?)?(?:points? (?:faibles?|noirs?|a ameliorer)|faiblesses|ce qui (?:ne va pas|va mal|cloche))",
    ),
    apres: ["compte_rendu", "resultat", "ca"],
    question: avec("comment etre plus rentable"),
  },
  // « Marge sur le vin », puis « et sur la bière ? » ; « couverts hier », puis « et de boissons ? ».
  {
    mots: seule("sur (?:le |la |les |l )?([a-z]{3,}(?: [a-z]{3,})?)"),
    dite: /(?<= |^)marges? (?:sur|du|de)(?= )/,
    question: (a, m) => `marge sur ${m[1]} ${a.quand}`.trim(),
  },
  {
    mots: seule("(?:de |des |d )(boissons?|desserts?|entrees?|vins?|bieres?|cafes?|cocktails?|menus?)"),
    apres: ["couverts"],
    question: (a, m) => `ventes de ${m[1]} ${a.quand}`.trim(),
  },
  // « Mon jour le plus rentable », puis « et le moins rentable ? ».
  {
    mots: seule("(?:le |quel est le )?(plus|moins) rentable"),
    apres: ["resultat"],
    dite: /(?<= |^)quel jour(?= |$)/,
    question: (a, m) => `quel jour je gagne le ${m[1]} d argent ${a.quand}`.trim(),
  },
  // « Température des frigos », puis « un problème ? ».
  {
    mots: seule(
      "(?:il y a |y a t il |y a )?(?:un |des |aucun )?(?:problemes?|soucis?|alertes?|anomalies?)|tout va bien",
    ),
    apres: ["haccp"],
    question: pareil,
  },
  // « TVA de novembre », « je la paie quand ? », puis « et octobre ? ».
  {
    mots: seule(
      "(?:en |de |d |celle (?:de |d ))?(janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)",
    ),
    apres: ["tva"],
    dite: /(?<= |^)(?:quand|payer?|echeance)(?= |$)/,
    question: (_, m) => `tva de ${m[1]}`,
  },
  // « Masse salariale par restaurant », puis « combien d'heures en trop ? ».
  {
    mots: seule(
      "(?:combien (?:d heures |d argent |d euros )?(?:c est |j ai |on a )?(?:en|de) trop|(?:c est )?(?:de )?combien (?:en|de) trop)",
    ),
    apres: ["personnel"],
    question: avec("masse salariale"),
  },
  // « Mes plus grosses dépenses », puis « combien j'économiserais avec 10 % de moins ? ».
  {
    mots: seule(
      "(?:combien (?:je |j |on )?(?:gagne\\w*|economis\\w*)|(?:ca|cela) (?:ferait|fait|donne|donnerait) (?:combien|quoi))?(?: )?(?:avec |si (?:je |on )(?:la |les |le )?(?:baisse|reduis|diminue|reduit) de )(\\d{1,2}(?:,\\d+)? ?%)(?: (?:de |en )moins)?",
    ),
    apres: ["charges", "rentabilite", "personnel", "achats"],
    question: (a, m) => {
      const quoi = a.sujets.includes("personnel") ? "personnel" : a.sujets.includes("achats") ? "achats" : "charges";
      return `si ${quoi === "personnel" ? "le" : "mes"} ${quoi} baisse${quoi === "personnel" ? "" : "nt"} de ${m[1]} ${a.quand}`.trim();
    },
  },
  // « Résultat du mois dernier », puis « et si j'enlève le loyer ? ».
  {
    mots: seule(
      "(?:si )?(?:(?:j |on |je )?(?:enleve|retire|compte pas|ne compte pas)|sans|hors|sans compter) ((?:le |la |les |l |mes |mon )?\\w+(?: \\w+)?)",
    ),
    apres: ["resultat", "charges"],
    question: (a, m) => `${a.sujets[0] === "charges" ? "charges" : "resultat"} sans ${m[1]} ${a.quand}`.trim(),
  },
];

/** Un chiffre nommé tout seul après une réponse : « ticket moyen » après « combien de couverts dimanche ». */
const CHIFFRE_SEUL =
  /^(?:(?:le |la |les |mon |ma |mes )?(?:ticket moyen|panier moyen|ca|chiffre d affaires|marge(?: brute)?|resultat|benefice|masse salariale|food cost|cout matiere|couverts|charges|achats))$/;

/** La question complète, ou `null` si la suite se comprend déjà ou si rien ne la relie à la réponse d'avant. */
export function relireSuite(texte: string, avant: Avant): string | null {
  if (!avant.sujets.length) return null;
  if (avant.quand && CHIFFRE_SEUL.test(texte)) return `et ${texte}`;
  for (const s of SUITES) {
    if (s.apres && !s.apres.includes(avant.sujets[0]!)) continue;
    if (s.dite && !s.dite.test(avant.question)) continue;
    const m = s.mots.exec(texte);
    const q = m && s.question(avant, m);
    if (q) return q;
  }
  return null;
}
