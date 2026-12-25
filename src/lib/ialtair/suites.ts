/**
 * Une question courte posée après une réponse, réécrite en question complète (IA.LTAIR, audit 360°, C15-231) : « et le
 * pire ? » après le meilleur jour, « ticket moyen » après des couverts, « il me restera combien ? » après les sorties
 * d'argent. Lue seule, elle partait vers un autre sujet ou perdait la période.
 */
import { addDaysIso } from "@/lib/reports/period";
import type { IntentionId } from "./intentions";

export type Avant = {
  sujets: readonly IntentionId[];
  /** La question d'avant, déjà normalisée. */
  question: string;
  /** Les mots de sa période : « novembre », « samedi prochain ». Vide si elle n'en avait pas. */
  quand: string;
  /** Le produit de la question d'avant, quand elle en nommait un. */
  produit: string | null;
  /** La question d'avant nommait un jour de la semaine ou une date. */
  nommeUnJour?: boolean;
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

const JOURS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
/** « le 19/12/2026 » : samedi. */
const jourDeLaDate = (quand: string) => {
  const m = /^le (\d{2})\/(\d{2})\/(\d{4})$/.exec(quand);
  return m ? JOURS[new Date(`${m[3]}-${m[2]}-${m[1]}T12:00:00Z`).getUTCDay()] : undefined;
};

/** « le 17/12/2026 » : « le 10/12/2026 ». */
const septJoursAvant = (quand: string) => {
  const m = /^le (\d{2})\/(\d{2})\/(\d{4})$/.exec(quand);
  return m ? `le ${addDaysIso(`${m[3]}-${m[2]}-${m[1]}`, -7).split("-").reverse().join("/")}` : null;
};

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
  // « Heures de Lou en décembre », puis « et en tout ? » : toute l'équipe.
  {
    mots: seule("(?:pour )?(?:en tout|au total|(?:pour )?(?:toute )?l equipe|tout le monde|tous)"),
    apres: ["absences", "personnel"],
    dite: /(?<= |^)heures?(?= |$)/,
    question: avec("combien d heures travaillees"),
  },
  // « Classe les établissements », puis « par ticket moyen » : chacun encore.
  {
    mots: seule(
      "(?:par |en |selon |sur )(?:le |la |les |l )?(ticket moyen|panier moyen|couverts|marge|resultat|benefice|masse salariale)",
    ),
    apres: [...VENTES, "couverts", "marge", "resultat", "personnel"],
    dite: /(?<= |^)(?:restaurants?|etablissements?|sites?|adresses?)(?= |$)/,
    question: (a, m) => `${m[1]} par restaurant ${a.quand}`.trim(),
  },
  // « Heures de Lou en décembre », puis « ça m'a coûté combien ? » : son salaire ne se dit pas ici (CA15-35).
  {
    mots: seule(
      "(?:ca |cela |il |elle )?(?:m |me |nous |on )?(?:a |ont )?coute(?:nt)? combien|combien (?:ca |cela |il |elle )?(?:m |me |nous )?(?:a |ont )?coute",
    ),
    apres: ["absences", "personnel", "equipe_jour"],
    dite: /(?<= |^)heures? (?:de |d )(?!travail|service|cuisine|salle|l |la |mes |ouverture)[a-z]{3,}/,
    question: (a) => `salaire de ${/(?<= |^)heures? (?:de |d )([a-z]{3,})/.exec(a.question)![1]}`,
  },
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
  // « Qui a fait le plus d'heures en novembre ? », puis « combien d'heures ? », « et le moins ? ».
  {
    mots: seule(
      "(?:de )?combien(?: d heures)?(?: en tout| au total)?|(?:a fait )?(?:le |qui (?:a fait )?le )?(plus|moins)",
    ),
    apres: ["absences", "personnel"],
    dite: /(?<= |^)(?:plus|moins) d heures(?= |$)/,
    question: (a, m) => (m[1] ? `qui a fait le ${m[1]} d heures ${a.quand}`.trim() : a.question),
  },
  // « Qui est de repos demain ? », puis « et samedi ? ».
  {
    mots: seule("((?:lun|mar|mercre|jeu|vendre|same)di|dimanche|demain|apres demain|aujourd hui)"),
    apres: ["absences"],
    dite: /^(?:qui |quel).*(?<= )(?:repos|travaille pas|off)(?= |$)/,
    question: (_, m) => `qui est de repos ${m[1]}`,
  },
  // « Combien de factures en retard ? », puis « pour quel montant ? ».
  {
    mots: seule(
      "(?:(?:pour|de|c est) )?(?:quel |combien (?:d argent|en tout|au total)|le )(?:montant)?(?: total)?|pour combien",
    ),
    apres: ["a_payer", "achats"],
    dite: /(?<= |^)factures?(?= |$)/,
    question: pareil,
  },
  // « Où est-ce que je perds de l'argent ? », puis « comment corriger ça ? ».
  {
    mots: seule(
      "(?:comment|qu est ce que|que|quoi)(?: est ce que)? ?(?:je |on |j )?(?:peux |peut |dois |pourrais )?(?:faire|corriger|ameliorer|changer|arranger|regler|redresser)(?: (?:ca|cela|la situation|pour (?:ca|corriger|ameliorer)))?",
    ),
    apres: ["rentabilite", "resultat", "marge", "matiere"],
    question: avec("comment etre plus rentable"),
  },
  // « Fais-moi le point de la semaine », puis « et par rapport à la semaine d'avant ? ».
  {
    mots: seule("(?:compare |compare a |par rapport )(?:a |au |aux )?((?:la |le |l |mois |semaine |annee |an ).+)"),
    apres: ["compte_rendu"],
    question: (a, m) => (a.quand ? `ca ${a.quand} par rapport a ${m[1]}` : null),
  },
  // « Combien de clients le samedi ? », puis « et en moyenne ? ».
  {
    mots: seule("(?:en )?moyenne"),
    apres: ["couverts"],
    question: (a) => {
      const jour =
        /(?<= |^)(?:(?:lun|mar|mercre|jeu|vendre|same)di|dimanche)(?= |$)/.exec(a.question)?.[0] ??
        jourDeLaDate(a.quand);
      return jour ? `combien de couverts le ${jour} en moyenne` : `combien de couverts par jour ${a.quand}`.trim();
    },
  },
  // « Est-ce que je vais atteindre mon objectif ? », puis « par jour ? ».
  { mots: seule("(?:ca fait )?(?:combien )?par jour"), apres: ["objectif"], question: pareil },
  // « Combien de TVA je dois payer ? », puis « quand ? ».
  {
    mots: seule("(?:pour |c est )?(?:quand|quelle date|a quelle date|avant quand)"),
    apres: ["tva"],
    question: () => "quand payer la tva",
  },
  // « Mon seuil de rentabilité », puis « je l'atteins quel jour ? », « et si le loyer augmente de 200 € ? ».
  {
    mots: seule(
      "(?:je |on )?l (?:atteins|atteint|ai atteint|a atteint|atteindrai) (?:quel jour|quand|a quelle date)|quand (?:est ce que )?(?:je |on )l (?:atteins|atteint)",
    ),
    apres: ["seuil"],
    question: avec("seuil de rentabilite"),
  },
  {
    mots: seule(
      "si (?:le |mon |mes |les )?(loyer|charges|salaires|assurances?|electricite) (?:augmentent|augmente|montent|monte) de (\\d{2,6}) ?(?:€|euros?)?",
    ),
    apres: ["seuil", "charges", "resultat"],
    question: (_, m) => `si mon ${m[1]} augmente de ${m[2]} euros`,
  },
  // « Est-ce que décembre est bon ? », puis « mieux que l'an dernier ? », « de combien en pourcentage ? ».
  {
    mots: seule(
      "(?:c est |on fait |je fais )?(?:mieux|plus|moins|moins bien|pire|meilleur) (?:que|qu) ((?:l an|l annee|le mois|la semaine) (?:dernier|derniere|passee?|d avant))",
    ),
    apres: ["compte_rendu", "ca"],
    question: (a, m) => (a.quand ? `ca ${a.quand} par rapport a ${m[1]}` : null),
  },
  {
    mots: seule("(?:de )?combien (?:en )?(?:pourcentage|pour cent|%)|(?:en )?pourcentage"),
    apres: ["ca"],
    question: pareil,
  },
  // « Et si j'augmente mes prix de 3 % ? », puis « et de 5 % ? », « je gagne combien en plus ? ».
  {
    mots: seule("(?:si c est |avec |de )?(\\d{1,2}(?:,\\d+)?) ?%"),
    dite: /^(?:et )?si .*\d ?%/,
    question: (a, m) => a.question.replace(/\d{1,2}(?:,\d+)?(?= ?%)/, m[1]!),
  },
  {
    mots: seule(
      "(?:ca (?:fait|rapporte|donne) |je gagne(?:rais)? )combien(?: (?:en|de) plus)?(?: par (?:an|mois|semaine))?",
    ),
    apres: ["ca"],
    dite: /^(?:et )?si .*\d ?%/,
    question: pareil,
  },
  // « Quel jour je peux fermer ? », puis « ça me ferait perdre combien ? ».
  {
    mots: seule(
      "(?:ca |cela |je )?(?:me |nous )?(?:ferait |fera |fait )?(?:perdre|perdrais|perds) combien|combien (?:je |ca me )?(?:perds|perdrais|coute|couterait)",
    ),
    dite: /(?<= |^)quel jour .*fermer(?= |$)/,
    question: () => "quel jour je gagne le moins d argent",
  },
  // « Combien j'ai en banque ? », puis « c'est suffisant pour payer les salaires ? » : le solde prévu les compte.
  {
    mots: seule("(?:est ce que )?(?:c est |ca |ce sera )?(?:suffisant|suffit|suffira|assez)(?: pour .+)?"),
    apres: ["tresorerie"],
    question: pareil,
  },
  { mots: seule("chez (?:quels? fournisseurs?|qui)|a qui"), apres: ["a_payer"], question: pareil },
  // « Température du frigo 1 », puis « hier soir ? ».
  {
    mots: seule("(hier|avant hier|aujourd hui)(?: (?:soir|matin|midi))?"),
    apres: ["haccp"],
    dite: /(?<= |^)temperatures?(?= |$)/,
    question: (a, m) => `${a.question.replace(a.quand, "").trim()} ${m[1]}`,
  },
  // « Jeudi 17 au soir », puis « et le même soir la semaine d'avant ? » ; « samedi dernier », puis « et celui d'avant ? ».
  {
    mots: seule(
      "(?:(?:le |la )?meme (?:jour|soir|midi|service) )?(?:de )?la semaine (?:d avant|precedente|derniere)|(?:celui|celle) d avant|(?:le |la )(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche) d avant",
    ),
    apres: ["ca", "couverts", "resultat", "meilleures_ventes", "paiements"],
    dite: /(?<= |^)le \d{2}\/\d{2}\/\d{4}/,
    question: (a) => {
      const avant = septJoursAvant(a.quand);
      return avant && (a.nommeUnJour ? a.question.replace(a.quand, avant) : null);
    },
  },
  // « Top 5 des plats », puis « en quantité ? ».
  {
    mots: seule("(?:en |par )(?:quantites?|nombre|volume|unites?)"),
    apres: ["meilleures_ventes"],
    question: avec("produits les plus vendus en quantite"),
  },
  // « Ventes de tiramisu », puis « ça fait combien en euros ? » : la même réponse, même si le produit est introuvable.
  {
    mots: seule("(?:(?:ca|cela) (?:fait|represente) )?combien en (?:euros|argent)|en euros"),
    apres: VENTES,
    question: pareil,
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
