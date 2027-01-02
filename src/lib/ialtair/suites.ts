/**
 * Une question courte posée après une réponse, réécrite en question complète (IA.LTAIR, audit 360°, C15-231) : « et le
 * pire ? » après le meilleur jour, « ticket moyen » après des couverts, « il me restera combien ? » après les sorties
 * d'argent. Lue seule, elle partait vers un autre sujet ou perdait la période.
 */
import { pasDeLaMoyenne, posteNomme } from "./precision";
import { toDecimal } from "@/lib/finance";
import { addDaysIso } from "@/lib/reports/period";
import type { IntentionId } from "./intentions";
import { seulementPeriode } from "./periode";
import { dangerDit, petitAccident } from "./urgences";

export type Avant = {
  sujets: readonly IntentionId[];
  /** La question d'avant, déjà normalisée. */
  question: string;
  /** Cette question telle qu'elle a été écrite, même quand sa réponse n'en garde que le sujet. */
  derniere?: string;
  /** Les mots de sa période : « novembre », « samedi prochain ». Vide si elle n'en avait pas. */
  quand: string;
  /** Le produit de la question d'avant, quand elle en nommait un. */
  produit: string | null;
  /** La question d'avant nommait un jour de la semaine ou une date. */
  nommeUnJour?: boolean;
  /** La période à laquelle la réponse d'avant était comparée : « octobre ». */
  contre?: string | null;
  /** La période de la réponse encore d'avant : « novembre », puis « et octobre ? ». */
  avantCelle?: string | null;
  /** Les mêmes jours, un an plus tôt : « du 01/01/2025 au 23/12/2025 ». */
  unAnAvant?: string | null;
};

type Suite = {
  mots: RegExp;
  /** Vide : après n'importe quelle réponse. */
  apres?: readonly IntentionId[];
  /** La question d'avant doit aussi dire cela. */
  dite?: RegExp;
  /** `dite` se lit aussi dans la question telle qu'elle vient d'être écrite. */
  ecrite?: true;
  question: (a: Avant, m: RegExpExecArray) => string | null;
};

/** « La première semaine de décembre », « 2e quinzaine de mai ». */
const SEMAINE_DU_MOIS =
  /(^| )(?:premiere|1ere|deuxieme|seconde|2e|2eme|troisieme|3e|3eme|quatrieme|4e|4eme|derniere) (semaine|quinzaine)(?= (?:de |d |du |des )?(?:mois|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre))/;

const QUINZAINE = /^(.*?)(?:premiere|1ere) quinzaine (.+)$/;

const seule = (re: string) => new RegExp(`^(?:(?:et|ok|oui|mais|donc|alors) )*(?:${re})$`);
/** « pire jour de décembre », et non « pire jour décembre ». */
const duMois = (quand: string) => (/^(?:ce|cette|la|le|l|du|de|des|en|\d+) |^$/.test(quand) ? quand : `de ${quand}`);
const avec = (question: string) => (a: Avant) => `${question} ${a.quand}`.trim();
const pareil = (a: Avant) => a.question;
/** « Depuis l'an passé », puis « laquelle a le plus monté ? » : la même comparaison, donc les mêmes écarts (CA15-73). */
const memeContre = (a: Avant) => (a.contre ? ` par rapport a ${a.contre}` : "");

/** La question d'avant montrait un tableau, une ligne par mois, par trimestre ou par semestre. */
const DECOUPE = /(?<= |^)(?:(?:par|chaque) (?:mois|trimestre|semestre)|mois par mois)(?= |$)/;
/** « 2025 », « trimestre en 2025 » : une année seule, et non « novembre 2025 ». */
const anDit = (quand: string) => /^(?:en |l |annee |mois |(?:tri|se)mestre )*(20\d\d)$/.exec(quand)?.[1];
/** Le montant de la question d'avant, à redire avec « par couvert » ou « par rapport à » : ce poste de charges s'il est nommé. */
const montantDit = (a: Avant): string | null => {
  switch (a.sujets[0]) {
    case "resultat":
      return "resultat";
    case "marge":
      return "marge brute";
    case "matiere":
      return "cout matiere";
    case "prime_cost":
      return "prime cost";
    case "tva":
      // « TVA à 10 % » garde son taux.
      return /(?<= |^)tva (?:a |de )?\d{1,2}(?:,\d)? ?(?:%|pour ?cent)/.exec(a.question)?.[0] ?? "tva";
    case "seuil":
      return "seuil de rentabilite";
    case "paiements":
      return (
        /(?<= |^)(?:especes|carte(?: bancaire)?|cb|cheques?|tickets? restaurants?|titres? restaurants?|virements?|liquide)(?= |$)/.exec(
          a.question,
        )?.[0] ?? null
      );
    case "personnel":
      // Un métier nommé garde sa réponse : toute la masse salariale répondrait à autre chose.
      return posteNomme(a.question) ? null : "masse salariale";
    case "charges":
      return (
        /(?<= |^)(?:loyers?|electricite|energie|gaz|eau|assurances?|telephone|internet|publicite|entretien|charges (?:fixes|variables))(?= |$)/.exec(
          a.question,
        )?.[0] ?? "charges"
      );
    default:
      return null;
  }
};

const JOURS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
const sujetDesJours = (a: Avant) =>
  a.sujets[0] === "couverts"
    ? /ticket|panier|addition/.test(a.question)
      ? "ticket moyen"
      : "couverts"
    : a.sujets[0] === "personnel"
      ? "masse salariale"
      : a.sujets[0] === "resultat"
        ? "benefice"
        : "ca";
/** Des jours au-dessus d'un montant ou une fermeture à chiffrer : « et les samedis ? » continue ce calcul-là. */
const AUTRE_COMPTE =
  /(?<= |^)(?:ferm\w*|depasse\w*|entre|au dessus|en dessous|(?:plus|moins) de(?! monde)|(?!20\d\d)\d{3,})(?= |$)/;
const JOURS_DE_CE_SERVICE = new RegExp(
  `(?<= |^)(?:(?:le |les |des |du |un |chaque )(?:${JOURS.join("|")}|week end)s?|en semaine)(?= |$)`,
  "g",
);
/** « Le samedi soir », « le midi en semaine » : une habitude, et non le dernier samedi. */
const UN_SERVICE_CES_JOURS = new RegExp(
  `(?<= |^)(?:(?:le|les|des|chaque|un) (?:${JOURS.join("|")}|week end)s? (?:le |au )?(?:midi|soir)s?|du (?:${JOURS.join("|")}|week end) (?:midi|soir)(?= .*(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|mois|annee|trimestre))|(?:midi|soir)s? (?:en semaine|(?:le|les|du) (?:${JOURS.join("|")}|week end)))(?= |$)`,
);
/** Une période assez longue pour y compter plusieurs samedis. */
const UN_MOIS_OU_PLUS =
  /(?<= |^)(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|mois|annee|an dernier|trimestre|semestre|20\d\d)$/;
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

const SEMAINE = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
/** Le dernier dimanche avant un jour écrit « le 19/12/2026 ». */
const jourAvant = (quand: string, nom: string) => {
  const m = /^le (\d{2})\/(\d{2})\/(\d{4})$/.exec(quand);
  if (!m) return null;
  let jour = addDaysIso(`${m[3]}-${m[2]}-${m[1]}`, -1);
  while (SEMAINE[new Date(`${jour}T12:00:00Z`).getUTCDay()] !== nom) jour = addDaysIso(jour, -1);
  return `le ${jour.split("-").reverse().join("/")}`;
};

const MOIS =
  /(?<= |^)(?:mois|annee|an|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?= |$)/;
/** « Ça coûte combien ? », « ça représente quel coût ? » après des heures ou un planning. */
const CA_COUTE = seule(
  "(?:ca |cela |il |elle )?(?:m |me |nous |on )?(?:a |ont )?coute(?:nt)? combien|combien (?:ca |cela |il |elle )?(?:m |me |nous )?(?:a |ont )?coute|(?:(?:ca|cela) (?:me |nous )?(?:fait|represente|donne) |pour )?(?:quel (?:cout|montant|budget)|combien (?:d euros|d argent|en euros))",
);
/** Des heures demandées pour une seule personne : « heures de Lou », « combien a travaillé Lou », « Lou a travaillé combien ». */
const HEURES_DE =
  /(?<= |^)(?:heures? (?:de |d )|(?:a|aura) (?:travaille|bosse) |horaires? (?:de |d ))(?!travail|service|cuisine|salle|l |la |le |les |mes |mon |ouverture|combien|hier|cette|ce |en |plus|moins|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)([a-z]{3,})|^([a-z]{3,}) (?<!(?:qui|equipe|personne|salarie|serveur) )a (?:travaille|bosse) combien/;

const MOIS_ECRIT = "janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre";
/** « Samedi soir », « jeudi midi ». */
const UN_SERVICE = /(?<= |^)(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche) (midi|soir)(?= |$)/;
/** « Combien d'œufs j'ai achetés », « prix du beurre » : le produit nommé. */
const ACHETE =
  /achet\w* (?:de |d |des |du )?([a-z]{3,})|(?:combien (?:de |d )|prix (?:de |d |du |des |: )?(?:l |la |le )?)([a-z]{3,})/;
/** Ce qu'un fournisseur livre : un rayon, jamais un jour ou une personne. */
const LIVRABLE =
  /^(?:poissons?|viandes?|legumes?|fruits?|pains?|vins?|bieres?|boissons?|fromages?|volailles?|laits?|oeufs?|epicerie|surgeles?|cafe|farine|beurre|glaces?)$/;
const VENTES: readonly IntentionId[] = ["ca", "meilleures_ventes", "ventes_detail"];
const JOUR_CLASSE = /(?<= |^)(meilleure?|pire|plus (?:grosse?|forte?|faible|calme)) (jour|journee|semaine|mois)(?= |$)/;
const ENVERS = seule(
  "(?:quel(?:le)? (?:est |etait )?)?(?:le |la )?(pire|moins bonne?|plus (?:faible|calme|mauvaise?)|meilleure?|plus (?:forte?|grosse?))",
);

/** « Prix du beurre », « le beurre coûte combien » : le beurre. */
const achete = (a: Avant) =>
  /(?<= |^)(?:prix (?:du |de la |de l |des |de |d )|combien coute (?:le |la |les |l )?|combien vaut (?:le |la |les |l )?)([a-z]{3,})/.exec(
    a.question,
  )?.[1] ??
  /^(?:le |la |les |l )([a-z]{3,}) (?:coute|vaut|est a) combien/.exec(a.question)?.[1] ??
  /(?<= |^)(?:kilo|kg|litre) (?:de |d |du )([a-z]{3,})(?= |$)/.exec(a.derniere ?? a.question)?.[1] ??
  (a.sujets[0] === "stock" ? a.produit : null);
const surAchat = (dire: (x: string, reste: string) => string) => (a: Avant, m: RegExpExecArray) => {
  const x = achete(a);
  return x ? dire(x, m[1] ?? "") : null;
};

/** « Lundi et mardi dernier », « novembre et octobre » : deux jours ou deux mois, à la fin de la question. */
const UN_MOIS = "janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre";
const DEUX_DITS = new RegExp(
  `(?<= |^)(${JOURS.join("|")}|${UN_MOIS})( derniers?)? et (?:de |du |d |le )?(${JOURS.join("|")}|${UN_MOIS})( derniers?)?$`,
);

/** Les sujets qu'un « et octobre, c'était mieux ? » compare avec les mots de la question d'avant. */
const NOMS_COMPARES: Partial<Record<IntentionId, string>> = {
  ca: "ca",
  resultat: "resultat",
  marge: "marge brute",
  personnel: "masse salariale",
  matiere: "cout matiere",
  charges: "charges",
};

const sansDe = (quand: string) => quand.replace(/^(?:de |du |en |d )(?!\d)/, "");
/** « Yanis est en congé quand ? », « congés de Yanis », « solde de congés de Yanis ». */
const CONGE_DE =
  /^(?:est ce que |quand (?:est ce que )?)?([a-z]{3,}) (?:est|part|sera|a|prend|n est pas) (?:\w+ ){0,2}(?:conges?|vacances)(?= |$)|(?<= |^)conges? (?:de |d )([a-z]{3,})$/;
const TON_ESTIMATION = seule(
  "(?:quelle est |c est quoi )?(?:ton|votre|l|une) estimation(?: (?:d |de )?altair)?|(?:selon|d apres|pour) (?:toi|vous|altair)",
);
/** La réponse du comptable ne garde pas de sujet, seulement sa question : « et ton estimation ? » la reprend (C19-312). */
export const estimationDemandee = (texte: string, precision: string | null | undefined) =>
  TON_ESTIMATION.test(texte) && /(?<= |^)(?:resultat|benefice)(?= |$).* comptable(?= |$)/.test(precision ?? "");

/** « Hier », « samedi », « le 12 décembre » : une seule journée. */
const UN_SEUL_JOUR = new RegExp(
  `^(?:et )?(?:le )?(?:avant )?(?:hier|aujourd hui|(?:${JOURS.join("|")})(?: dernier)?(?: \\d{1,2}.*)?|\\d{1,2}(?:er)? [a-z]+(?: 20\\d\\d)?|\\d{1,2}/\\d{1,2}(?:/\\d{2,4})?)(?: (?:midi|soir))?$`,
);
/** Les produits proches de leur date, dans la question d'avant. */
const PERIME = /(?<= |^)(?:perim\w*|dlc|dates? limites?|dates? courtes?)(?= |$)/;

const SUITES: readonly Suite[] = [
  // Tour 194. « Je gagne de l'argent ? », puis « et si on enlève le loyer ? » : la même période.
  {
    mots: seule(
      "(?:et )?(?:si )?(?:on |j |je )?(?:enleve|retire|sans|hors|sauf)(?: compter)? (?:le |les |la )(loyer|salaires|charges de personnel|impots)",
    ),
    apres: ["resultat"],
    question: (a, m) =>
      m[1] === "loyer"
        ? `resultat ${!a.quand || /en ce moment/.test(a.question) ? "du mois" : a.quand} sans le loyer`
        : null,
  },
  // « Combien d'heures cette semaine ? », puis « c'est trop par rapport au chiffre ? », « j'enlève qui ? ».
  {
    mots: seule(
      "(?:et )?(?:c est |ca fait )?(?:trop|beaucoup|normal|correct) (?:par rapport (?:au|a mon) (?:chiffre|ca)|pour (?:le|mon) (?:chiffre|ca)|par rapport aux ventes)",
    ),
    apres: ["absences", "equipe_jour", "personnel", "planning_propose"],
    question: (a) => `ma masse salariale est dans les clous ${a.quand}`.trim(),
  },
  // « J'enlève qui ? » : qui a le plus d'heures.
  {
    mots: seule("(?:et )?(?:du coup )?(?:je |j |on )(?:enleve|retire|libere) (?:qui|quelqu un)"),
    apres: ["absences", "personnel"],
    question: (a) => `qui a le plus d heures ${a.quand}`.trim(),
  },
  // « On est combien demain soir ? », puis « qui peut venir ? » : le même jour.
  {
    mots: seule("(?:et )?qui (?:peut|pourrait) (?:venir|aider|faire l extra)(?: en plus)?"),
    apres: ["equipe_jour", "absences"],
    question: (a) => (a.quand ? `qui est disponible ${a.quand}` : null),
  },
  // « Janvier va être bon ? », puis « je prévois combien de monde en salle ? » : des clients, et non l'équipe.
  {
    mots: seule(
      "(?:et )?(?:je |on )(?:prevois|prevoit|attends|attend|aura|vais avoir) combien de (?:monde|clients?|couverts?)(?: en salle)?",
    ),
    apres: ["prevision_ca"],
    question: (a) => (a.quand ? `couverts prevus ${a.quand}` : null),
  },
  // « Le plus urgent ? », puis « c'est fait, et après ? ».
  {
    mots: seule("(?:c est fait|c est bon|fait|ok)(?: et)? (?:apres|ensuite|la suite|quoi d autre|maintenant)"),
    apres: ["a_faire"],
    question: () => "que faire en premier",
  },
  // « Mon food cost a grimpé », puis « je redescends comment ? ».
  {
    mots: seule(
      "(?:et )?(?:comment )?(?:je |on )(?:le |la )?(?:redescends?|fais redescendre|fait redescendre|baisse|fais baisser)(?: comment| ca)*",
    ),
    apres: ["matiere"],
    question: () => "comment baisser mon cout matiere",
  },
  // « Ventes de samedi », puis « et la semaine dernière au même jour ? » : le samedi d'avant, et non celui d'aujourd'hui (CA15-270).
  {
    mots: seule("ca il y a 7 jours"),
    question: (a) => {
      const jour = /^(?:le )?(\d\d)\/(\d\d)\/(\d{4})$/.exec(a.quand ?? "");
      // Hier, une semaine plus tôt.
      // « Samedi midi » reste un midi (deuxième relecture de la PR 3117).
      const service = / (midi|soir)(?= |$)/.exec(a.question)?.[0] ?? "";
      const chiffre = a.sujets[0] === "couverts" ? "couverts" : "ca";
      if (!jour)
        return a.quand === "hier" || / hier(?: |$)/.test(a.question) ? `${chiffre} il y a 8 jours${service}` : null;
      const avant = addDaysIso(`${jour[3]}-${jour[2]}-${jour[1]}`, -7).split("-").reverse().join("/");
      return `${chiffre} le ${avant}${service}`;
    },
  },
  // Tour 200. « Les gens commandent plus de dessert », « pourquoi ? », puis « je fais quoi pour en vendre ? ».
  {
    mots: seule(
      "(?:et )?(?:(?:je |on )(?:fais|fait) (?:quoi|comment) pour en vendre(?: plus)?|comment en vendre(?: plus)?)",
    ),
    apres: ["ca", "meilleures_ventes"],
    question: () => "vendre plus de desserts",
  },
  // Tour 197. « Qui a le plus d'absences ? », « c'est justifié ? », puis « je peux faire quoi ? ».
  {
    mots: seule("(?:et )?(?:je |on )(?:peux |peut |dois )?(?:faire|fais|fait) quoi(?: contre ca)?"),
    apres: ["absences"],
    dite: /(?<= |^)absen\w+(?= |$)/,
    question: () => "un salarie toujours absent",
  },
  // Tour 196. « Combien je paie d'électricité ? », « ça augmente ? », puis « comment en consommer moins ? ».
  {
    mots: seule(
      "(?:et )?(?:comment )?(?:(?:je |on )(?:fais|fait) (?:comment )?pour )?(?:en )?(?:consommer moins|baisser|reduire|economiser)(?: (?:ca|la facture|la note))?(?: comment)?",
    ),
    apres: ["charges"],
    dite: /(?<= |^)(?:electricite|energie|gaz|courant)(?= |$)/,
    question: () => "comment baisser ma facture d electricite",
  },
  // « C'était comment samedi soir ? », puis « pourquoi c'était moins bien ? » : la baisse de ce jour-là.
  {
    mots: seule("(?:et )?pourquoi (?:c etait|ca a ete) (?:moins bien|moins bon|pire|nul|mauvais|calme)"),
    apres: ["ca"],
    question: (a) =>
      a.quand ? `pourquoi mes ventes ont baisse ${a.quand}${/ (?:midi|soir)$/.exec(a.question)?.[0] ?? ""}` : null,
  },
  // Tour 193. « Je prépare quoi pour demain ? », puis « y aura du monde ? » : le même jour, et non la semaine suivante.
  {
    mots: seule("(?:et )?(?:il )?(?:y )?(?:aura|va y avoir|y aura t il) (?:du|beaucoup de) (?:monde|clients)"),
    apres: ["stock", "equipe_jour", "reservations"],
    ecrite: true,
    dite: /(?<= |^)demain(?= |$)/,
    question: () => "couverts prevus demain",
  },
  // Tour 192. « Mon plus gros problème ? », puis « je règle ça comment ? » : la suite des points à regarder.
  {
    mots: seule("(?:et )?(?:comment )?(?:je |on )?(?:regle|corrige|resous|arrange) (?:ca|cela)(?: comment)?"),
    apres: ["anomalies"],
    question: () => "que faire en premier",
  },
  // « Qui est malade ? », puis « faut que je le remplace ? ».
  {
    mots: seule("(?:et )?(?:il )?(?:faut|je dois|on doit)(?: que)? (?:je |on )?(?:le |la |les )(?:remplace|remplacer)"),
    apres: ["absences"],
    question: () => "un salarie est absent comment faire",
  },
  // « Combien d'annulations ? », puis « ça m'a coûté combien ? » : les mêmes annulations, et non les ventes.
  {
    mots: seule("(?:et )?(?:ca |cela )(?:m |nous )?(?:a )?coute combien"),
    apres: ["caisse"],
    dite: /(?<= |^)annul\w*(?= |$)/,
    question: (a) => `annulations en caisse ${a.quand}`.trim(),
  },
  // « Combien de couverts dimanche ? », « et le dimanche d'avant ? », puis « c'est mieux ou pas ? ».
  {
    mots: seule(
      "(?:et )?(?:du coup )?(?:c est |c etait )(?:mieux|moins bien|bien|en hausse|en baisse) ou (?:pas|non|pire|moins bien|mieux)",
    ),
    apres: ["couverts"],
    question: (a) => (a.quand ? `les couverts ${a.quand} par rapport a la semaine d avant` : null),
  },
  // Tour 191. « Niveau personnel hier ? », puis « on était trop » : le coût face au repère, et non les couverts.
  {
    mots: seule(
      "(?:je crois qu |du coup )?(?:on |j )(?:etait|est|etaient|avait|a) trop(?: nombreux| de monde| de personnel)?",
    ),
    apres: ["personnel"],
    question: (a) => `ma masse salariale est trop haute ${a.quand}`.trim(),
  },
  // « Combien de réservations ce week-end ? », puis « tu penses qu'on sera plein ? », « je rappelle les gens ? ».
  {
    mots: seule(
      "(?:tu penses |tu crois |a ton avis |vous pensez )(?:qu )?(?:on |ce )(?:sera|va etre) (?:complet|plein|blinde)",
    ),
    apres: ["reservations"],
    question: (a) => (a.quand ? `on est complet ${a.quand}` : null),
  },
  {
    mots: seule(
      "(?:il )?(?:faut|je dois|on doit)(?: que)? (?:je |on )?(?:les )?(?:rappelle|rappeler|confirmer?|appelle|appeler)(?: (?:les gens|les clients|tout le monde|avant))*",
    ),
    apres: ["reservations"],
    question: () => "comment eviter les no show",
  },
  // « Qui est en congé la semaine prochaine ? », puis « il reste qui ? » : la même période, et non aujourd'hui.
  {
    mots: seule("(?:il |du coup il )?reste qui(?: (?:en |au |a la )(salle|cuisine|bar|plonge))?"),
    apres: ["absences"],
    question: (a, m) =>
      a.quand
        ? `qui travaille ${m[1] && UN_SEUL_JOUR.test(a.quand) ? `${m[1] === "bar" ? "au" : m[1] === "plonge" ? "a la" : "en"} ${m[1]} ` : ""}${a.quand}`
        : null,
  },
  // « Ma TVA, c'est pour quand ? », puis « j'ai assez de côté ? ».
  {
    mots: seule(
      "(?:est ce que )?(?:j |on )(?:ai |a )(?:assez|de quoi|ce qu il faut)(?: (?:de cote|pour payer|pour la payer))?",
    ),
    apres: ["tva", "echeances"],
    question: () => "on a assez pour payer la tva",
  },
  // « Mon coût matière ? », « comment je le baisse ? », puis « ça me ferait gagner combien ? ».
  {
    mots: seule("(?:et )?(?:ca |cela )(?:me |nous )?(?:ferait|fera|fait) (?:gagner|economiser) combien"),
    apres: ["matiere", "rentabilite"],
    ecrite: true,
    dite: /(?<= |^)(?:matieres?|food cost|marchandises?|baisse[rz]?)(?= |$)/,
    question: () => "combien je gagne si je baisse mon cout matiere d un point",
  },
  // Tour 190. « Combien de couverts à midi ? », puis « et hier midi ? » : les couverts, et non les ventes.
  {
    mots: seule(
      "(?:et )?(?:celui de |ceux de )?((?:avant )?hier|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: dernier)? (?:a |le |au )?(midi|soir)",
    ),
    apres: ["couverts"],
    dite: /^(?!.*(?:ticket|panier|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|moyenne)).*(?<= |^)(?:couverts?|clients?|monde)(?= |$)/,
    question: (_, m) => `combien de couverts ${m[1]} ${m[2]}`,
  },
  // « Combien il reste sur le compte ? », puis « ça suffit pour payer tout le monde ? ».
  {
    mots: seule(
      "(?:est ce que )?(?:ca |c est )(?:suffit|assez|suffisant|passe) pour (?:payer )?(?:tout le monde|l equipe|les gars|les employes)",
    ),
    apres: ["tresorerie"],
    question: () => "on a assez pour payer les salaires",
  },
  // « Combien j'ai vendu de cafés hier ? », puis « ça rapporte combien ? » : ce produit.
  {
    mots: seule(
      "(?:ca|cela|il|elle) (?:me |nous )?(?:a )?(?:rapporte|fait gagner) combien|combien (?:ca|cela) (?:me |nous )?(?:a )?rapporte",
    ),
    apres: ["ca", "meilleures_ventes"],
    dite: /(?<= |^)(?:ventes? d\w* |vendu\w* )/,
    question: pareil,
  },
  // Tour 186. « On a fait combien hier soir ? », puis « combien de clients ? » : ceux du soir, et non de la journée.
  {
    mots: seule(
      "(?:(?:il y (?:avait|a eu)|(?:on |j )?(?:a|ai|avait|avais) (?:eu |fait |servi )?) ?)?combien (?:de |d )(?:clients?|couverts?|monde|personnes a table)(?: (?:on |j )?(?:a|ai) (?:eu|fait|servis?))?(?: du coup)?|(?:le |quel |quel est le |c etait quoi le )?ticket moyen(?: du coup)?|(?:les |mes )?couverts",
    ),
    apres: ["ca", "couverts"],
    dite: /(?<= |^)(?:midi|soir)(?= |$)/,
    ecrite: true,
    question: (a) => {
      const dit = /(?<= |^)(?:midi|soir)(?= |$)/.test(a.question) ? a.question : (a.derniere ?? "");
      const service = [...dit.matchAll(/(?<= |^)(midi|soir)(?= |$)/g)].at(-1)![1]!;
      const jour = a.quand.replace(/ ?(?<= |^)(?:a |le |au |ce |du )?(?:midi|soir)(?= |$)/g, "").trim();
      return UN_SEUL_JOUR.test(jour) ? `combien de couverts ${jour} ${service}` : null;
    },
  },
  // « Combien on fera samedi ? », puis « combien de clients ? » : ceux qui sont attendus, et non ceux du mois.
  {
    mots: seule(
      "(?:(?:on |j )(?:aura|aurai|attend|attends|fera|ferai) )?combien (?:de |d )(?:clients?|couverts?|monde|personnes)(?: (?:on |j )(?:aura|aurai|attend|attends|fera|ferai))?",
    ),
    apres: ["prevision_ca"],
    question: (a) => (a.quand ? `combien de clients attendus ${a.quand}` : null),
  },
  // « Combien de clients hier soir ? », puis « et à midi ? ».
  {
    mots: seule("(?:a |le |au |ce )?(midi|soir)"),
    apres: ["couverts"],
    // Le ticket moyen d'un service a déjà sa comparaison entre midi et soir.
    dite: /^(?!.*(?:ticket|panier)).*(?<= |^)(?:midi|soir)(?= |$)/,
    question: (a, m) => {
      const jour = a.quand.replace(/ ?(?<= |^)(?:a |le |au |ce |du )?(?:midi|soir)(?= |$)/g, "").trim();
      return UN_SEUL_JOUR.test(jour) ? `combien de couverts ${jour} ${m[1]}` : null;
    },
  },
  // « Combien j'ai sur le compte ? », puis « c'est assez pour les salaires ? », « et pour la TVA ? ».
  {
    mots: seule(
      "(?:(?:c est |ca |ce sera )?(?:assez|suffisant|suffit|suffira) )?pour (?:payer )?(les salaires|les payes|la tva|le loyer|les fournisseurs|les charges)",
    ),
    apres: ["tresorerie"],
    question: (_, m) => `j ai assez pour payer ${m[1]}`,
  },
  // « On a fait combien mardi ? », puis « il est resté combien ? » : le résultat de ce jour, et non les choses à faire.
  {
    mots: seule(
      "(?:il (?:est reste|restait|reste|nous (?:est reste|restait|reste)|m (?:est reste|restait)|me restait)|(?:on |j )(?:a|ai|avait|avais) garde) (?:combien|quoi)(?: a la fin| au final| apres tout ca)?|il reste quoi(?: a la fin| au final| apres tout ca)?",
    ),
    apres: ["ca", "personnel", "achats", "charges", "couverts", "matiere"],
    question: (a) => (a.quand ? `resultat ${a.quand}` : null),
  },
  // « Quel est mon meilleur jour ? », puis « on fait combien ce jour-là ? » : la moyenne de ce jour, et non aujourd'hui.
  {
    mots: seule(
      "(?:on |je |j y )?(?:fait|fais|vend|vends) combien ce jour la|combien (?:on |je )(?:fait|fais) ce jour la",
    ),
    apres: ["ventes_detail"],
    dite: /(?<= |^)(?:(?:meilleur|pire|plus mauvais) jour|quel jour)(?= |$)/,
    question: pareil,
  },
  {
    mots: seule("(?:est ce que )?(?:je |on )(?:ferme|devrais fermer|devrait fermer|dois fermer)"),
    apres: ["ventes_detail", "planning_propose"],
    dite: /(?<= |^)(?:meilleur|pire|quel) jour(?= |$)|(?<= |^)combien de personnes(?= |$)/,
    question: () => "faut il fermer le jour le plus calme",
  },
  // « Combien j'ai perdu en gaspillage ? », puis « surtout quoi ? », « ça fait combien par an ? », « comment on réduit ? ».
  {
    mots: seule("surtout quoi|quoi surtout|quels produits|c est quoi surtout"),
    apres: ["stock"],
    dite: /(?<= |^)(?:pertes?|gaspill\w*|perdu|jete\w*)(?= |$)/,
    question: pareil,
  },
  {
    mots: seule("(?:ca |cela )?(?:fait|represente|donne) combien (?:par an|sur un an|a l annee|dans l annee)"),
    apres: ["stock"],
    dite: /(?<= |^)(?:pertes?|gaspill\w*|perdu|jete\w*)(?= |$)/,
    question: () => "pertes des 12 derniers mois",
  },
  {
    mots: seule(
      "comment (?:on |je )?(?:reduit|reduis|reduire|baisse|baisser|evite|eviter|limite|limiter)(?: ca| le gaspillage)?",
    ),
    apres: ["stock"],
    dite: /(?<= |^)(?:pertes?|gaspill\w*|perdu|jete\w*)(?= |$)/,
    question: () => "comment reduire le gaspillage",
  },
  // « Mes avis sont comment ? », puis « les gens se plaignent de quoi ? ».
  {
    mots: seule(
      "(?:les gens |les clients |ils |elles )(?:se plaignent|ralent) de quoi|de quoi (?:ils |elles )se plaignent",
    ),
    apres: ["avis"],
    question: (a) => `mauvais avis ${a.quand}`.trim(),
  },
  // « Combien de réservations ce soir ? », puis « on est assez en salle ? », « et en cuisine ? » : ce soir encore.
  {
    mots: seule(
      "(?:est ce qu |est ce que )?(?:on est|on sera|nous sommes|il y a|y a) assez(?: nombreux| de monde)?( en salle| en cuisine| au bar)?",
    ),
    apres: ["reservations"],
    question: (a, m) => `on est assez${m[1] ?? ""} ${a.quand || "aujourd hui"}`,
  },
  {
    mots: seule("(en salle|en cuisine|au bar)"),
    apres: ["planning_propose"],
    dite: /(?<= |^)assez(?= |$).*(?<= )(?:en salle|en cuisine|au bar)(?= |$)/,
    question: (a, m) => (a.derniere ?? a.question).replace(/(?<= )(?:en salle|en cuisine|au bar)(?= |$)/, m[1]!),
  },
  {
    mots: seule(
      "(?:est ce qu )?(?:il y a|y a|ils ont|on a) (?:t il )?des (?:allergies?|allergiques?|allergenes?)|des allergies?",
    ),
    apres: ["reservations"],
    question: () => "allergies notees dans les reservations",
  },
  // « On est en retard sur l'objectif ? », puis « on fait comment ? ».
  {
    mots: seule(
      "(?:on |je )fai[ts] (?:comment|quoi)(?: alors| pour y arriver)?|comment (?:on |je )?(?:fait|fais|faire|y arrive\\w*)(?: pour y arriver)?",
    ),
    apres: ["objectif"],
    question: () => "comment vendre plus",
  },
  // « Quels plats se vendent le moins ? », puis « je peux l'augmenter de combien ? », « et si je le passe à 19 € ? ».
  {
    mots: seule(
      "(?:je |on )(?:peux|peut|pourrais|pourrait) (?:l |les )augmenter de combien|de combien (?:je |on )(?:peux|peut) (?:l |les )augmenter",
    ),
    apres: ["meilleures_ventes", "plats"],
    question: () => "de combien je peux augmenter mes prix",
  },
  {
    mots: seule(
      "(?:et )?si (?:je |on )(?:le |la |les )(?:passe|mets|met|vends|vend|monte|baisse) a \\d{1,3}(?:[,.]\\d{1,2})? ?(?:€|euros?)?",
    ),
    apres: ["meilleures_ventes", "plats"],
    question: () => "changer le prix d un plat sans dire lequel",
  },
  // « Qui est en repos demain ? », puis « on peut en appeler un ? ».
  {
    mots: seule(
      "(?:est ce que )?(?:on |je )(?:peut|peux) (?:en (?:r)?appeler un|l (?:r)?appeler|(?:le |la |les )(?:r)?appeler|en faire venir un|(?:le |la )faire venir)",
    ),
    apres: ["absences"],
    dite: /(?<= |^)(?:repos|travaille pas|conges?)(?= |$)/,
    ecrite: true,
    question: () => "je peux rappeler un salarie en repos",
  },
  // « Il a fait combien d'heures cette semaine ? », puis « il va dépasser ? » : les alertes du planning, pas la météo.
  {
    mots: seule("(?:il |elle |ils |elles |ca |on |quelqu un |qui )(?:va |vont )?(?:depasse(?:r|nt)?)(?: les heures)?"),
    apres: ["absences", "personnel", "equipe_jour"],
    dite: /(?<= |^)(?:heures?|planning|horaires?)(?= |$)/,
    ecrite: true,
    question: () => "qui va depasser 48 heures cette semaine",
  },
  // « Quel fournisseur me coûte le plus cher ? », puis « j'ai des factures de chez lui pas payées ? ».
  {
    mots: seule(
      "(?:j ai |on a |il y a )?(?:encore )?des factures? (?:de chez |chez |a |de )(?:lui|eux) (?:pas (?:encore )?payees?|impayees?|a payer|en retard)|(?:je |on )(?:lui |leur )doi[st] (?:encore )?(?:combien|de l argent)",
    ),
    apres: ["achats", "livraisons"],
    question: () => "factures a payer",
  },
  // Tour 185 : les longues conversations. « CA de samedi », puis « on avait combien de personnel ? » : ce jour-là.
  {
    mots: seule(
      "(?:et )?(?:(?:on |j )(?:avait|avais|etait|etions) )?combien (?:de |d )(?:personnel|monde en salle|personnes au travail|employes?|salaries?)(?: ce jour la)?|(?:et )?(?:on |nous )etait combien(?: a travailler| au travail| en service| a bosser)?|(?:et )?(?:c est |c etait )?qui (?:travaillait|bossait|etait la|a travaille|a bosse)(?: ce jour la)?",
    ),
    apres: ["ca", "couverts", "resultat", "personnel"],
    question: (a) =>
      UN_SEUL_JOUR.test(a.quand)
        ? `combien de personnes ont travaille ${a.quand}`
        : a.quand
          ? `masse salariale ${a.quand}`
          : null,
  },
  // « Qui travaillait samedi ? », puis « ça a coûté combien ? » : l'équipe de ce jour, et non les ventes.
  {
    mots: seule(
      "(?:et )?(?:ca |cela |ils |elles )?(?:m |nous )?(?:a coute|ont coute|coutait|coutaient)(?: ce jour la)? combien|(?:et )?combien (?:ca |cela )(?:m |nous )?a coute",
    ),
    apres: ["equipe_jour"],
    question: (a) => (a.quand ? `masse salariale ${a.quand}` : null),
  },
  // « Qui travaille demain ? », puis « et pour la fermeture ? », « il finit à quelle heure ? ».
  {
    mots: seule(
      "(?:et )?(?:pour )?(?:la |a la )?fermeture|(?:et )?qui (?:ferme|fait la fermeture|finit (?:en dernier|le dernier|le plus tard))",
    ),
    apres: ["equipe_jour", "planning_propose", "absences"],
    question: (a) => (a.quand ? `qui ferme ${a.quand}` : null),
  },
  {
    mots: seule(
      "(?:et )?(?:il |elle |ils |elles |on )(?:finit|finissent|termine|terminent) (?:a quelle heure|quand)|(?:et )?(?:ca |le service )?(?:finit|termine) (?:a quelle heure|quand)",
    ),
    apres: ["equipe_jour", "planning_propose"],
    question: (a) =>
      a.quand &&
      /^(?:qui (?:travaille|bosse|est la|ferme)|(?:est ce qu )?(?:on est|nous sommes|c est) assez|assez|combien (?:on est|de personnes))(?= |$)/.test(
        a.question,
      )
        ? `qui ferme ${a.quand}`
        : null,
  },
  // « Et si la banque me prend 2 000 € de plus ? » : le solde, cette somme en moins.
  {
    mots: seule(
      "(?:et )?si (?:la banque |on |le fournisseur |l urssaf |les impots |je |j )?(?:me |nous |m |lui )?(?:prend|prenait|preleve|debite|retire|paie|paye|depense|sors) (\\d[\\d ]*(?:,\\d+)?) ?(?:euros?|€)(?: (?:de|en) (?:plus|moins))?",
    ),
    apres: ["tresorerie", "a_payer"],
    question: (_, m) => `je peux depenser ${m[1]!.trim()} euros`,
  },
  // « Food cost », « quel fournisseur a augmenté ? », puis « je fais quoi ? » : les pistes, et non la liste du jour.
  {
    mots: seule("(?:et )?(?:alors |donc |du coup )?(?:(?:je |on )(?:fais|fait|dois faire) quoi|(?:que|quoi) faire)"),
    apres: ["matiere", "hausses"],
    question: () => "comment reduire mon cout matiere",
  },
  {
    mots: seule(
      "(?:et )?(?:ca |cela )(?:me |nous )?(?:ferait|fait|ferais|fera) (?:gagner|economiser) combien|(?:et )?(?:je |on )(?:gagnerait|gagnerais|economiserais?|economiserait) combien",
    ),
    apres: ["rentabilite"],
    question: () => "pistes de rentabilite",
  },
  // Les couverts ou les ventes d'une semaine, puis « on progresse ? » : la même mesure, face à la période d'avant.
  {
    mots: seule(
      "(?:et )?(?:est ce qu |est ce que )?(?:on |ca |c est )(?:progresse|avance|s ameliore|monte|grimpe|en progres|en hausse|en baisse|recule)",
    ),
    apres: ["ca", "couverts"],
    question: (a) => {
      const mesure = a.sujets[0] === "couverts" ? "couverts" : "ca";
      if (/semaine (?:derniere|passee)$/.test(a.quand))
        return `${mesure} la semaine derniere par rapport a la semaine d avant`;
      if (/cette semaine$/.test(a.quand)) return `${mesure} cette semaine par rapport a la semaine derniere`;
      if (/(?:mois dernier|mois passe)$/.test(a.quand)) return `${mesure} le mois dernier par rapport au mois d avant`;
      return !a.quand || /ce mois(?: ci)?$/.test(a.quand) ? `${mesure} ce mois ci par rapport au mois dernier` : null;
    },
  },
  {
    mots: seule(
      "(?:et )?(?:on |je |ca )(?:va |vais )?(?:finir|terminer|fini|termine)(?: le mois| la semaine)? (?:a |sur )?combien|(?:et )?(?:a )?combien (?:on |je )(?:va |vais )(?:finir|terminer)",
    ),
    apres: ["ca", "couverts", "objectif", "compte_rendu"],
    question: (a) => (/semaine/.test(a.quand) ? "prevision du ca cette semaine" : "prevision du ca ce mois ci"),
  },
  // « Qu'est-ce qui périme bientôt ? » : la suite parle de ces produits, jamais des ventes.
  {
    mots: seule(
      "(?:et )?(?:on |j )?(?:en )?(?:a |ai |reste |il en reste )?combien(?: (?:on |j )?en (?:a|ai|reste))?|(?:et )?(?:il |y )?en (?:reste|a) combien|(?:et )?(?:on |j )en (?:a|ai) combien",
    ),
    dite: PERIME,
    ecrite: true,
    question: () => "quels produits periment",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )(?:peux |peut |en )?(?:en )?(?:faire|fais|fait|mettre|cuisiner|servir|utiliser|congeler)(?: (?:quoi|un plat du jour|en plat du jour|au menu|une soupe|ca|les|avec))?|(?:et )?(?:que|quoi) (?:en )?faire",
    ),
    dite: PERIME,
    ecrite: true,
    question: () => "que faire des produits qui periment bientot",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )(?:le |la |les |l |note )?(?:note|marque|ecris|jette|declare)?(?: ca)? ?(?:ou|comment)",
    ),
    dite: PERIME,
    ecrite: true,
    question: () => "noter une perte",
  },
  // « J'ai des avis à répondre ? », puis « le plus mauvais dit quoi ? », « elle a baissé ? ».
  {
    mots: seule(
      "(?:et )?(?:le |l )(plus mauvais|pire|moins bon|meilleur|dernier|plus recent)(?: avis)?(?: (?:dit|disait|raconte|parle de) quoi)?",
    ),
    apres: ["avis"],
    question: (_, m) =>
      `mon ${/meilleur/.test(m[1]!) ? "meilleur" : /dernier|recent/.test(m[1]!) ? "dernier" : "pire"} avis dit quoi`,
  },
  {
    mots: seule(
      "(?:et )?(?:est ce qu )?(?:elle |ca |ma note |la note )(?:a |est en )?(baisse|monte|augmente|progresse|hausse|diminue)(?: recemment| ce mois ci)?",
    ),
    apres: ["avis"],
    question: (_, m) => `ma note google a ${/^(?:baisse|diminue)/.test(m[1]!) ? "baisse" : "augmente"}`,
  },
  // Un plat, puis « je gagne combien dessus ? », sans que son nom soit resté : les plats, et non le bénéfice du mois.
  {
    mots: seule("(?:et )?(?:je |on |il |ca )(?:me )?(?:gagne|rapporte|marge) combien dessus"),
    apres: ["plats"],
    question: (a) => (a.produit ? `marge du ${a.produit}` : "rentabilite des plats"),
  },
  // « Combien de plats vendus hier ? », puis « le plus vendu ? » : encore hier.
  {
    mots: seule("(?:et )?(?:c est quoi |quel est )?(?:le |la )(plus|moins) (?:vendue?|demandee?|commandee?)"),
    apres: ["meilleures_ventes"],
    question: (a, m) => (a.quand ? `produit le ${m[1]} vendu ${a.quand}` : null),
  },
  // « Combien me rapporte un client ? », puis « et si j'en ai 10 de plus par jour ? ».
  {
    mots: seule(
      "(?:et )?(?:si |avec )(?:j en ai |j en fais |on en a |on en fait |j en avais )?(\\d{1,3})(?: clients?| couverts?)? (?:de |en )plus(?: (?:par jour|chaque jour|tous les jours))?",
    ),
    dite: /(?<= |^)(?:clients?|couverts?|ticket moyen)(?= |$)/,
    ecrite: true,
    question: (_, m) => `combien rapportent ${m[1]} couverts de plus par jour`,
  },
  // « Combien je dépense en viande par mois ? », puis « ça fait combien par an ? » : les achats, pas les ventes.
  {
    mots: seule(
      "(?:et )?(?:(?:ca |cela )?(?:me |nous )?(?:fait|coute|donne)(?: combien)? )?(?:combien )?(?:par an|a l annee)",
    ),
    apres: ["achats"],
    question: (a) => {
      // « Viande », « fromages » : la famille n'est pas un produit du catalogue, elle est lue dans la question.
      const famille =
        /(?<= )(?:en|de|d) (?!tout |achats? )([a-z]{3,})(?= (?:par|chaque|ce|cette|en|le|j ai|on a) |$)/.exec(
          `${a.question} ${a.derniere ?? ""}`,
        )?.[1];
      const quoi = a.produit ?? famille;
      if (quoi) return `achats ${quoi} cette annee`;
      return /^(?:mes |nos |les )?achats?(?: (?:ce|cette|en|du mois|le mois) ?.*)?$/.test(a.question)
        ? "achats cette annee"
        : null;
    },
  },
  // « Mes deux restaurants ont fait combien en novembre ? », puis « chacun ? ».
  {
    mots: seule("(?:pour )?(?:chacun|chacune)(?: d eux| des deux)?|(?:l )?un par un|separement"),
    apres: ["ca"],
    dite: /(?<= |^)(?:restaurants?|etablissements?|adresses?)(?= |$)/,
    ecrite: true,
    question: (a) => `ca par restaurant ${a.quand}`.trim(),
  },
  // « Combien d'heures l'équipe a faites la semaine dernière ? », puis « ça fait combien par personne ? ».
  {
    mots: seule(
      "(?:et )?(?:(?:ca |cela )?(?:fait|donne) )?(?:combien )?(?:d heures )?par (?:personne|salarie|employe|tete)|(?:et )?en moyenne par (?:personne|salarie|employe|tete)",
    ),
    dite: /^(?:combien|nombre) d heures (?!sup)(?:.*)(?:equipe|on a|ont|travaill)/,
    ecrite: true,
    question: (a) => (a.quand ? `combien d heures par personne ${a.quand}` : null),
  },
  // « CA de novembre », « et en octobre ? », puis « et les deux ensemble ? » : la somme des deux.
  {
    mots: seule(
      "(?:et )?(?:(?:ca |cela )?(?:fait|donne) combien )?(?:pour )?(?:les (?:deux|2)(?: mois| semaines| jours)? (?:ensemble|reunis|cumules|additionnes)|(?:au |le |en )?(?:total|cumul) des (?:deux|2)|ensemble)",
    ),
    apres: ["ca"],
    question: (a) =>
      a.quand && a.avantCelle
        ? `ca de ${a.quand.replace(/^(?:et |de |d |en )+/, "")} par rapport a ${a.avantCelle.replace(/^(?:et |de |d |en )+/, "")} ensemble`
        : null,
  },
  // « CA du troisième trimestre », puis « par rapport au deuxième ? » : un trimestre face à un trimestre.
  {
    mots: /^(?:et )?(?:compare a|par rapport a|contre|vs|face a) ?(?:u |l |le |au )?(premier|deuxieme|second|troisieme|quatrieme|[1-4]e)(?: trimestre)?$|^(?:et )?par rapport au (premier|deuxieme|second|troisieme|quatrieme|[1-4]e)(?: trimestre)?$/,
    dite: /(?<= |^)(?:premier|deuxieme|second|troisieme|quatrieme|[1-4]e) trimestre$/,
    ecrite: true,
    question: (a, m) => `${a.derniere ?? a.question} par rapport au ${m[1] ?? m[2]} trimestre`,
  },
  // « Les cinq derniers samedis », puis « la moyenne ? » : la moyenne de ces jours-là.
  {
    mots: /^(?:et )?(?:la |en )?moyenne$/,
    dite: /^(?:ca des |les |mes )?(?:deux|trois|quatre|cinq|six|\d{1,2}) derniers (?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s$/,
    ecrite: true,
    question: (a) => `ca moyen des ${(a.derniere ?? "").replace(/^(?:ca des |les |mes )/, "")}`,
  },
  // Tour 177. « Combien de couverts un samedi en moyenne ? », puis « et en décembre ? » : ce jour-là, pendant ce mois.
  {
    mots: /^(?:et )?en (janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)$/,
    dite: /(?<= |^)couverts?(?= |$).*(?<= )(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s?(?= |$)/,
    ecrite: true,
    question: (a, m) => {
      const jour = /(?<= )(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: (midi|soir))?/.exec(
        a.derniere ?? "",
      );
      return jour ? `couverts le ${jour[0]} en ${m[1]}` : null;
    },
  },
  // « Combien de jours au-dessus de 9 000 € ce mois-ci ? », puis « lesquels ? » : la même liste, sans autre chiffre.
  {
    mots: /^(?:et )?(?:lesquels|quels jours|quelles dates|donne moi les (?:dates|jours)|c etait (?:quand|quels jours))$/,
    dite: /^combien de jours (?:.* )?\d/,
    ecrite: true,
    question: (a) => a.derniere ?? a.question,
  },
  // « CA de la première semaine de décembre », puis « comparé à la première de novembre » : une semaine face à une semaine.
  {
    mots: /^(?:et )?(?:compare(?:e)? a|par rapport a|contre|vs|face a) (?:la |celle )?(?:(premiere|deuxieme|troisieme|derniere) )?(?:semaine )?(?:de |d )(janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)$/,
    dite: /(?<= |^)(?:premiere|deuxieme|troisieme|derniere) semaine (?:de |d )(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?= |$)/,
    ecrite: true,
    question: (a, m) => {
      const semaine =
        /(premiere|deuxieme|troisieme|derniere) semaine (?:de |d )(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)/.exec(
          a.derniere ?? a.question,
        );
      return semaine ? `ca de la ${semaine[0]} par rapport a la ${m[1] ?? semaine[1]} semaine de ${m[2]}` : null;
    },
  },
  // « CA cumulé depuis janvier », puis « il m'en manque combien pour 2,5 millions ? » : sur l'année, et non le mois.
  {
    mots: /^(?:et )?(?:il )?(?:m en |en |me )?manque (?:encore )?combien pour (?:faire |atteindre |arriver a )?(.*\d.*)$|^(?:et )?combien (?:il )?(?:m en |en |me )?manque(?: t il)? pour (?:faire |atteindre |arriver a )?(.*\d.*)$/,
    dite: /(?<= |^)(?:depuis (?:janvier|le (?:1er|debut (?:de l annee|d annee)))|cette annee|de l annee|annee)(?= |$)/,
    ecrite: true,
    question: (_a, m) => `il me manque combien pour faire ${m[1] ?? m[2]} cette annee`,
  },
  // « La moyenne des trois derniers mois », puis « c'est mieux que l'an dernier ? » : ces mois-là.
  {
    mots: /^(?:et )?(?:c est |c etait )?(?:mieux|plus|moins(?: bien)?|en hausse) (?:que|par rapport a) (?:l an dernier|l annee derniere)$/,
    dite: /(?<= |^)(?:deux|trois|quatre|six|\d{1,2}) derniers mois$/,
    ecrite: true,
    question: (a) =>
      `ca des ${/((?:deux|trois|quatre|six|\d{1,2}) derniers mois)$/.exec(a.derniere ?? a.question)?.[1] ?? "trois derniers mois"} par rapport a l an dernier`,
  },
  // « Ça vient d'où ? », « tu trouves ça où ? » : la source du chiffre donné, et non un autre chiffre.
  {
    mots: seule(
      "(?:et |mais )*(?:(?:ca|ce chiffre|il|cela) (?:vient|sort) d ou|tu (?:trouves?|prends?|sors|lis) (?:ca|ce chiffre) (?:d )?ou)",
    ),
    question: () => "d ou vient ce chiffre",
  },
  {
    mots: seule(
      "(?:et |mais |attends |non )*(?:t es|es tu|vous etes) (?:bien |vraiment )?sure?(?: de (?:toi|ca|ce chiffre))?",
    ),
    question: () => "tu es sur",
  },
  // « CA d'hier », puis « et sans la TVA ? » : les mêmes ventes, hors taxe.
  {
    mots: seule(
      "(?:et |mais )?(?:(?:sans|hors) (?:la )?(?:tva|taxes?)|(?:en |le )?(?:hors taxes?|ht|ttc)|avec (?:la )?(?:tva|taxes?))",
    ),
    apres: ["ca"],
    question: (a) => a.question,
  },
  // « Les salaires me coûtent combien ? », puis « c'est trop ? » : le verdict, sur la même période.
  {
    mots: seule("(?:c est |ca fait )?(?:trop|trop cher|trop haut|trop eleve|beaucoup trop)"),
    apres: ["personnel"],
    question: (a) =>
      /salaires?|masse salariale|personnel/.test(a.derniere ?? "") && !/week end|prochain|demain/.test(a.quand)
        ? // « Par mois » donnait le dernier mois fini : le verdict porte sur le même.
          `ma masse salariale est trop haute ${/par mois$/.test(a.derniere ?? "") ? "le mois dernier" : a.quand}`.trim()
        : null,
  },
  // Tours 161 et 162. « Est-ce que je gagne de l'argent le lundi ? », puis « je veux augmenter… » : voir aussi `APRES_UNE_REGLE`.
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )(?:vais|va|peux|peut) (?:l |y )(?:atteindre|arriver|tenir)|(?:et )?(?:ca |c est )(?:va le faire|passe|jouable|faisable|realiste|possible)",
    ),
    apres: ["objectif"],
    question: () => "est ce que je vais atteindre mon objectif",
  },
  // Tour 164. « Mes ventes par heure hier », puis « à quelle heure c'était le plus calme ? » : toujours hier.
  {
    mots: seule(
      "(?:et )?(?:a )?quelle heure (?:c etait |c est |a ete |est |etait )?(?:la |le )?(plus calme|moins bonne|plus faible|plus forte|meilleure|plus chargee?)|(?:et )?(?:l heure )(?:la |le )?(plus calme|plus faible|plus forte|meilleure)",
    ),
    apres: ["ventes_detail"],
    question: (a, m) =>
      a.quand && /(?<= |^)heures?(?= |$)/.test(a.derniere ?? "")
        ? `a quelle heure c etait le ${/calme|faible|moins/.test(m[1] ?? m[2]!) ? "plus calme" : "plus charge"} ${a.quand}`
        : null,
  },
  // « Mon meilleur produit de la semaine dernière ? », puis « combien il a rapporté ? » : ce produit.
  {
    mots: seule("(?:et )?(?:combien )?(?:il |elle |ca |ils )(?:m )?(?:a |ont )(?:rapporte|fait|genere)(?: combien)?"),
    apres: ["meilleures_ventes"],
    question: pareil,
  },
  // « Les légumes ont augmenté ? », puis « lesquels ? » : les produits de cette famille en hausse.
  {
    mots: seule("(?:et )?(?:lesquels|lesquelles|le ?quel|laquelle)(?: (?:ont|a) (?:le plus )?(?:augmente|monte))?"),
    apres: ["hausses", "prix_produit"],
    question: (a) => (/(?<= |^)(?:augmente|monte)/.test(a.derniere ?? "") ? (a.derniere ?? null) : null),
  },
  // « Je veux augmenter mes serveurs de 5 % », puis « ça me coûte combien par an ? » : cette hausse, et non toute la paie.
  {
    mots: seule(
      "(?:et )?(?:ca |cela )?(?:me |nous )?(?:coute|couterait|coutera|fait|ferait|represente)?(?: combien)? ?(?:par an|sur un an|a l annee|par mois)|(?:ca |cela )(?:me |nous )?(?:coute|couterait|coutera|fait|ferait) combien",
    ),
    apres: ["personnel"],
    question: (a) => (/^masse salariale du mois dernier augmentee de/.test(a.derniere ?? "") ? a.derniere! : null),
  },
  // Tour 159. « Mon dessert le plus vendu », puis « et le moins vendu ? » : toujours les desserts.
  {
    mots: seule(
      "(?:le |la |les |celui )(?:qui se vend )?(?:le )?moins (?:bien )?(?:vendue?s?|demandee?s?|commandee?s?)",
    ),
    apres: ["ca", "meilleures_ventes"],
    question: (a) =>
      a.produit && !/^boissons?$/.test(a.produit) ? `${a.produit} le moins vendu ${a.quand}`.trim() : null,
  },
  // Tour 158. « Mon record de ventes », puis « et en couverts ? » : la meilleure journée en couverts.
  {
    mots: seule("en (?:nombre de )?(?:couverts|clients)"),
    apres: ["ventes_detail"],
    question: (a) =>
      /record|meilleure? jour/.test(a.derniere ?? "")
        ? `quel jour j ai eu le plus de couverts ${a.quand || "cette annee"}`
        : null,
  },
  // « C'est quand la prochaine TVA ? », puis « combien je vais payer ? ».
  {
    mots: seule(
      "(?:ca fait |ce sera )?combien (?:je |on )?(?:vais |va |dois |doit )?(?:payer|paye|paie|a payer)?|(?:je |on )(?:vais |va |dois )?(?:payer|paye|paie) combien",
    ),
    apres: ["echeances", "tva"],
    question: (a) => (/(?<= |^)tva(?= |$)/.test(a.derniere ?? "") ? "tva a payer" : null),
  },
  // Tour 157. « Mes ventes de vin ce mois-ci », puis « et par rapport à l'an dernier ? » : le même mois, pour ce produit.
  {
    mots: seule("(?:compare a |compare |par rapport a )(?:l an dernier|l annee derniere|l an passe|un an avant)"),
    apres: ["ca"],
    question: (a) =>
      a.produit && a.quand && !/annee|(?<= |^)an(?= |$)/.test(a.quand)
        ? `ventes de ${a.produit} ${a.quand} par rapport a l an dernier`
        : null,
  },
  // Tour 155. « Combien me rapporte un couvert ? », puis « une fois tout payé ? » : ce qui reste par couvert.
  {
    mots: seule(
      "(?:une fois |quand |apres )?(?:que )?(?:j ai )?tout (?:est )?(?:paye|deduit|enleve|retire)|(?:il me )?reste combien|net|de benefice",
    ),
    apres: ["couverts"],
    question: (a) =>
      /(?<= |^)(?:un|par) couvert(?= |$)/.test(`${a.question} ${a.derniere ?? ""}`)
        ? `combien il me reste par couvert ${a.quand}`.trim()
        : null,
  },
  // Tour 154. « Quel jour je fais le moins de couverts ? », puis « et le midi ? » : le classement, pour ce service.
  {
    mots: seule("(?:le |au |pour le )?(midi|soir)(?: seulement| uniquement)?"),
    apres: ["couverts", "ventes_detail"],
    question: (a, m) =>
      /^(?!.*(?<= |^)(?:midi|soir)(?= |$)).*(?<= |^)quel jour(?= |$)/.test(a.question)
        ? `${a.question} le ${m[1]}`
        : null,
  },
  // Tour 153. « Mon loyer représente combien ? », puis « c'est trop ? » : ce loyer face au repère.
  {
    mots: seule("(?:c est |est ce )?(?:trop|normal|trop cher|beaucoup|eleve|correct|raisonnable|bien)"),
    apres: ["charges"],
    question: (a) =>
      /(?<= |^)loyer(?= |$)/.test(a.question) ? `loyer trop cher en part du ca ${a.quand}`.trim() : null,
  },
  // « TVA de décembre », « loyer », puis « quand je la paie ? » : cette échéance, et non la date des salaires (C19-502).
  {
    mots: seule(
      "quand (?:est ce que )?(?:je |on )(?:dois |doit )?(?:la |le |les )(?:paie|paye|payer)|(?:je |on )(?:dois |doit )?(?:la |le |les )(?:paie|paye|payer) (?:quand|a quelle date)|quand (?:est ce que )?(?:je |on )(?:la |le |les )?(?:dois|doit) (?:la |le |les )?payer",
    ),
    apres: ["tva", "charges", "resultat"],
    question: (a) =>
      /(?<= |^)tva(?= |$)/.test(a.question)
        ? "quand je paie la tva"
        : /(?<= |^)impots?(?= |$)/.test(a.question)
          ? "c est quand les impots"
          : /(?<= |^)(?:loyer|electricite|gaz|energie|eau|assurances?|telephone|internet|abonnements?)(?= |$)/.test(
                a.question,
              )
            ? "quelles sont mes prochaines depenses"
            : null,
  },
  // « Masse salariale de décembre », puis « combien par heure ? » : le coût d'une heure (C19-503).
  {
    mots: seule("(?:ca fait |c est )?combien (?:par|de l|l) heure(?: (?:travaillee?|de travail))?"),
    apres: ["personnel"],
    question: avec("combien coute une heure de travail"),
  },
  // « Les impôts », puis « c'est quand ? » : la date à payer, et non les ventes par service (CA15-256).
  {
    mots: seule(
      "(?:c est |a payer |je (?:les |le )?(?:paie|paye|dois payer) )?(?:pour )?(?:quand|quelle date|a quelle date)(?: a payer)?",
    ),
    apres: ["resultat", "charges", "echeances"],
    question: (a) =>
      /(?<= |^)(?:impots?|impot sur les (?:societes|benefices))(?= |$)/.test(a.question)
        ? "c est quand les impots"
        : null,
  },
  // Tour 152. « Le CA d'hier ? », puis « et par rapport à d'habitude ? ».
  {
    mots: seule(
      "(?:c est |c etait )?(?:(?:par rapport|compare) (?:a |aux? )|contre )(?:d |l )?(?:habitudes?|habituel|la normale)|c est (?:comme d habitude|normal|bien d habitude)",
    ),
    apres: ["ca"],
    question: (a) => (/ d hier$/.test(a.question) ? "le ca d hier est il normal" : null),
  },
  // « Mon meilleur mois ? », « et le pire ? », puis « quel écart entre les deux ? ».
  {
    mots: seule(
      "(?:quel(?:le)? (?:est l |est la )?|l |la |combien d )?(?:ecart|difference)(?: (?:entre|des) (?:les )?deux)?",
    ),
    apres: ["ventes_detail"],
    question: (a) =>
      /(?<= |^)mois(?= |$)/.test(`${a.question} ${a.derniere ?? ""}`)
        ? "ecart entre mon meilleur mois et mon pire mois"
        : null,
  },
  // « Qui est en vacances la semaine prochaine ? », puis « ça va aller niveau équipe ? ».
  {
    mots: seule(
      "(?:est ce que )?(?:ca |on )(?:va |vont )?(?:aller|passer|passe|tient|tenir|ira|suffit|suffire|est assez)(?: (?:niveau |cote |pour )?(?:l )?(?:equipe|planning|effectif))?|(?:on |il y )?(?:est|a|aura|sera) assez(?: nombreux| de monde)?",
    ),
    apres: ["absences"],
    question: (a) => `assez de monde ${a.quand}`.trim(),
  },
  {
    mots: seule("depuis (?:quand|combien de temps)"),
    apres: ["resultat"],
    question: () => "resultat mois par mois",
  },
  // Tour 151. « Ma pire journée de novembre ? », puis « qu'est-ce qui s'est passé ? » : le compte rendu de ce jour-là.
  {
    mots: seule(
      "(?:qu est ce qui |que |il )?(?:s est|c est) (?:il )?passe(?: quoi)?(?: ce jour la)?|pourquoi(?: (?:ca|c etait|ce jour la).*)?|raconte|detaille(?: ce jour)?|(?:et )?ce jour la",
    ),
    apres: ["ventes_detail"],
    question: (a) => {
      const m =
        /(?<= |^)(pires?|plus mauvaise|moins bonne|plus faible|meilleure|plus grosse) (?:journee|jour|date)(?= |$)|(?<= |^)(?:journee|jour) (?:la |le )(plus faible|plus forte|plus mauvaise)(?= |$)/.exec(
          `${a.question} ${a.derniere ?? ""}`,
        );
      // « Mon pire jour » compare des lundis et des mardis, et non des dates, sauf sur une seule semaine.
      if (!m || (!/journee|date/.test(m[0]) && !/semaine (?:derniere|passee)|cette semaine/.test(a.quand))) return null;
      const bon = /meilleure|grosse|forte/.test(m[1] ?? m[2]!);
      return `compte rendu de ma ${bon ? "meilleure" : "pire"} journee ${duMois(a.quand)}`.trim();
    },
  },
  {
    mots: seule("(?:et )?(?:le |la |les )?(\\d+) (?:derniers?|dernieres?|moins vendus?|pires?)"),
    apres: ["meilleures_ventes"],
    question: (a, m) => `les ${m[1]} plats les moins vendus ${a.quand}`.trim(),
  },
  // « Il reste combien de farine ? », puis « j'en commande ? » : le même produit.
  {
    mots: seule("(?:est ce que |il faut |faut il )?(?:je |j |on )?(?:dois |doit )?(?:en )?(?:re)?commander?(?: je)?"),
    apres: ["stock"],
    question: (a) => {
      const nom = /(?:reste combien|combien (?:il )?(?:me )?reste(?: t il)?|stock) (?:de |d )([a-z ]+)$/.exec(
        a.question,
      )?.[1];
      return nom ? `il reste combien de ${nom}, j en commande` : null;
    },
  },
  {
    mots: seule("(?:c est )?qui (?:en a fait |a fait |en fait )?(?:le plus|surtout)"),
    apres: ["absences", "personnel"],
    dite: /(?<= |^)heures? sup/,
    question: (a) => `qui a fait le plus d heures supplementaires ${a.quand}`.trim(),
  },
  // « C'est rentable d'ouvrir à midi ? », puis « et le dimanche ? ».
  {
    mots: seule("(?:et )?(?:le |les )?(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s?"),
    dite: /(?<= |^)(?:rentable|vaut le coup|interet|utile) (?:d |de )?(?:ouvrir|ouvert)/,
    ecrite: true,
    question: (_a, m) => `c est rentable d ouvrir le ${m[1]}`,
  },
  // Tour 150. « Combien d'heures Yanis a fait ? », puis « c'est plus que son contrat ? » : ses heures supplémentaires.
  {
    mots: seule(
      "(?:est ce que )?(?:c est |ca fait |il est |elle est |il a fait |elle a fait )?(?:plus|au dessus|en plus|conforme|bien) (?:que |de |a |dans )(?:son |le )contrat|(?:il |elle )(?:a )?depasse(?: son contrat)?",
    ),
    apres: ["absences", "personnel"],
    question: (a) => {
      const q = `${a.question} ${a.derniere ?? ""}`;
      const nom =
        /(?<= |^)heures (?:de |d |qu a fait |a fait )?(?!(?:sup|de|du|des|par|a|ce|cette)(?= |$))([a-z]{3,})(?= |$)/.exec(
          q,
        )?.[1];
      return nom ? `heures supplementaires de ${nom} ${a.quand}`.trim() : null;
    },
  },
  // Tour 148. « Combien je perds avec les pertes ? », puis « sur quel produit ? » : ce qui a été jeté.
  {
    mots: seule("(?:et )?(?:sur |de |d )?(?:quels?|lesquels?|quoi)(?: produits?| aliments?)?(?: surtout| le plus)?"),
    apres: ["stock"],
    question: (a) =>
      /(?<= |^)(?:pertes?|jete\w*|gaspill\w*)(?= |$)/.test(a.question)
        ? `quel produit j ai le plus jete ${a.quand}`.trim()
        : null,
  },
  {
    mots: seule(
      "(?:et )?(?:elle |il |ca |c est |elles )?(?:vient|viennent|arrive|est)? ?(?:de |d |chez )(?:qui|quel fournisseur|ou)",
    ),
    apres: ["livraisons"],
    question: () => "livraisons attendues",
  },
  // Tour 147. « Mes ventes du 25 décembre ? », puis « j'étais ouvert ? » : les ventes de ce jour-là le disent.
  {
    mots: seule("(?:et )?(?:est ce que )?(?:j |on )?(?:etais|etait|avais|avait) (?:ouvert|ferme)(?: ce jour la)?"),
    apres: ["ca"],
    question: (a) => (a.quand ? `ventes ${a.quand}` : null),
  },
  {
    mots: seule("(?:et )?(?:par (?:quoi|ou) )(?:je |on )?(?:commence|commencer|dois commencer)"),
    apres: ["rentabilite", "charges"],
    question: () => "comment reduire mes charges",
  },
  {
    mots: seule("(?:et )?(?:chez qui|c etait quoi|c est quoi|quoi exactement|quel produit|a qui)"),
    apres: ["achats"],
    question: (a) =>
      /(?<= |^)plus gros(?:se)? (?:achat|facture)(?= |$)/.test(`${a.question} ${a.derniere ?? ""}`)
        ? `ma plus grosse facture d achat ${a.quand}`.trim()
        : null,
  },
  // Tour 146. « Lou est arrivée en retard hier ? », puis « combien de fois ce mois-ci ? » : ses retards, sur cette période.
  {
    mots: seule("(?:et )?combien de fois( (?:ce|cette|le|la|l|en|depuis)(?: \\w+){1,3})"),
    apres: ["retards"],
    question: (a, m) => {
      const qui = /^(?:est ce que )?([a-z]{3,}) (?:est|etait|a ete|arrive)(?= )/.exec(a.derniere ?? a.question)?.[1];
      return `retards${qui && !/^(?:qui|combien|quel\w*)$/.test(qui) ? ` de ${qui}` : ""}${m[1]}`;
    },
  },
  // « À emporter ? », « et en livraison ? », puis « laquelle me rapporte le plus ? » : les ventes par canal.
  {
    mots: seule(
      "(?:et )?(?:lequel|laquelle|qu est ce qui) (?:me |nous )?(?:rapporte|marche|fait|vend) le (?:plus|mieux)",
    ),
    apres: ["ventes_detail"],
    question: (a) =>
      /(?<= |^)(?:emporter|livraisons?|sur place)(?= |$)/.test(`${a.question} ${a.derniere ?? ""}`)
        ? `ventes par canal ${a.quand}`.trim()
        : null,
  },
  // Tour 145. « Qui a fait le plus d'heures ? », puis « il a dépassé ? » : les heures supplémentaires, puis leur prix.
  {
    mots: seule(
      "(?:et )?(?:est ce qu )?(?:il |elle |ils )(?:a |ont )?(?:depasse|trop travaille|fait trop d heures)(?: les 35 heures| ses heures)?",
    ),
    apres: ["absences", "personnel"],
    question: (a) =>
      /^qui .*(?<= )heures?(?= |$)/.test(a.question) ? `heures supplementaires ${a.quand}`.trim() : null,
  },
  {
    mots: seule("(?:et )?(?:je |on )(?:lui |leur )?(?:paie|paye|dois) (?:quoi|combien|comment)"),
    apres: ["absences", "personnel"],
    question: (a) =>
      /^qui .*(?<= )heures?(?= |$)/.test(a.question) ? "comment payer les heures supplementaires" : null,
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:ca |c est |il y en a |j en ai )(?:suffit|suffira|suffisant|assez|tient|tiendra|va durer|dure)(?: .+)?",
    ),
    apres: ["stock"],
    question: (a) => {
      const produit = /(?<= )de ([a-z]{3,}(?: [a-z]{3,})?)$/.exec(a.question)?.[1];
      return produit ? `combien de jours de stock de ${produit}` : null;
    },
  },
  {
    mots: seule("(?:et )?(?:lesquels? |quels? plats? )?(?:je )?(?:mettre|mets|pousser|garder) (?:en avant|le plus)"),
    apres: ["plats"],
    question: () => "quels plats mettre en avant",
  },
  {
    mots: seule("(?:et )?qui (?:devait|doit|aurait du) (?:les |le |la )(?:faire|noter|relever)"),
    apres: ["haccp"],
    question: (a) =>
      /(?<= )temperatures?(?= |$)/.test(a.question) ? "qui a fait les releves de temperature aujourd hui" : null,
  },
  // « Mes assiettes coûtent trop cher », puis « il a raison ? » : le même coût, avec son repère.
  {
    mots: seule("(?:et )?(?:est ce qu )?(?:il |elle )(?:a |aurait )raison"),
    apres: ["matiere"],
    question: () => "mon cout matiere est trop eleve",
  },
  // Tour 144. « Combien de clients hier soir ? », puis « c'est mieux que d'habitude ? » : la même mesure, comparée.
  {
    mots: seule(
      "(?:et )?(?:est ce que )?c est (?:mieux|plus|moins|pire|bien) (?:que|qu|par rapport a) (?:d habitude|d ordinaire|la normale)",
    ),
    apres: ["couverts"],
    question: (a) =>
      /(?<= |^)hier (?:soir|midi)(?= |$)/.test(a.question) && a.quand
        ? `couverts ${a.quand} par rapport a la semaine derniere`
        : null,
  },
  // « Il manque quelqu'un samedi ? », puis « qui je peux appeler ? » : ceux qui n'ont aucun horaire ce jour-là.
  {
    mots: seule(
      "(?:et )?(?:qui (?:est ce que )?(?:je |on )(?:peux |peut |dois |pourrais )?(?:appeler?|contacter|demander|prendre|mettre)|(?:je |j )(?:appelle|demande a) qui|qui (?:est |serait )?(?:disponible|libre|dispo))",
    ),
    apres: ["planning_propose"],
    question: (a) => `qui ne travaille pas ${a.quand || "aujourd hui"}`,
  },
  // Tour 141. « Mon plus gros fournisseur ? », puis « j'ai dépensé combien chez lui ? » : la réponse d'avant donne le montant.
  {
    mots: seule(
      "(?:et )?(?:(?:je |j |on )?(?:ai |a )?(?:depense|achete|paye) (?:pour )?combien (?:chez |a )(?:lui|eux)|combien (?:je |j |on )(?:ai |a )?(?:depense|achete|paye)(?: chez| a)? (?:chez |a )?(?:lui|eux)|(?:ca fait )?combien chez (?:lui|eux))",
    ),
    apres: ["achats"],
    question: (a) =>
      /(?<= |^)(?:plus gros|premier|principal) fournisseur(?= |$)/.test(a.question)
        ? `mon plus gros fournisseur ${a.quand}`.trim()
        : null,
  },
  // Tour 140. « Quel jour je fais le moins de couverts ? », puis « et le plus ? » : la même question, à l'envers.
  {
    mots: seule("(?:et )?(?:le jour )?(?:ou j en fais )?(?:le |celui ou j en fais le )(plus|moins)"),
    apres: ["couverts"],
    question: (a, m) =>
      /(?<= |^)quel jour .*(?<= )(?:plus|moins)(?= |$)/.test(a.question)
        ? a.question.replace(/(?<= )(?:plus|moins)(?= |$)/, m[1]!)
        : null,
  },
  // Tour 139. « Qui commence demain ? », puis « ils sont combien l'après-midi ? » : ce moment-là, le même jour.
  {
    mots: seule(
      "(?:et )?(?:ils |elles |on |vous )?(?:sont |est |sera |seront )?combien (?:le |l |ce |cet )?(matin|midi|apres midi|soir)|(?:et )?combien (?:sont ils |de monde |de personnes )(?:le |l |ce |cet )?(matin|midi|apres midi|soir)",
    ),
    apres: ["equipe_jour"],
    question: (a, m) => `qui travaille ${a.quand || "aujourd hui"} ${m[1] ?? m[2]}`,
  },
  // « Mes ventes de vin ? », puis « par rapport à novembre ? » : le même produit, comparé à ce mois-là.
  {
    mots: seule("(?:et )?(?:par rapport a|compare a|contre) (.+)"),
    apres: ["ca"],
    question: (a, m) => (a.produit && seulementPeriode(m[1]!) ? `ventes de ${a.produit} par rapport a ${m[1]}` : null),
  },
  // Tour 136. « Combien de réservations annulées ? », puis « ça m'a fait perdre combien ? » : ces annulations, et non les ventes.
  {
    mots: seule(
      "(?:et )?(?:ca |cela )?(?:m a |nous a |me |nous )?(?:fait |ferait )?(?:perdre|perdu|coute) combien|(?:et )?combien (?:j ai |on a |ca m a fait )?(?:perdu|perdre|coute)",
    ),
    apres: ["reservations"],
    question: (a) => `reservations annulees ${a.quand}`.trim(),
  },
  // Tour 135. « Combien de clients dimanche ? », puis « et combien ils ont dépensé chacun ? » : le ticket moyen de ce jour.
  {
    mots: seule(
      "(?:et )?combien (?:ils |elles |on |les clients )?(?:ont |a |t ils )?(?:depense(?:nt)?|laisse|paye) (?:chacun|par personne|en moyenne|par tete)|(?:et )?(?:ils |elles )(?:ont |depensent |laissent )?(?:depense |laisse |paye )?combien (?:chacun|par personne|en moyenne|par tete)",
    ),
    apres: ["ca", "couverts"],
    question: avec("ticket moyen"),
  },
  // Tour 134. « Assez de monde samedi ? », puis « qui est disponible ? » : ce jour-là, et non aujourd'hui.
  {
    mots: seule(
      "(?:et )?qui (?:est (?:disponible|libre|dispo)|peut (?:venir|travailler|aider))(?: ce jour la| en plus| en renfort)?",
    ),
    apres: ["planning_propose", "equipe_jour"],
    question: (a) => (a.quand ? `qui est disponible ${a.quand}` : null),
  },
  // « Qui a le plus d'heures cette semaine ? », puis « il dépasse la limite ? » : les alertes de la même période.
  {
    mots: seule(
      "(?:et )?(?:est ce qu )?(?:il |elle |ils |elles |quelqu un |on )(?:depasse(?:nt)?|est au dessus de|sont au dessus de) (?:la |les |le )?(?:limites?|maximum|duree|48 ?h(?:eures)?)(?: legales?| autorisees?)?",
    ),
    dite: /(?<= |^)(?:le plus|combien) (?:d |\w+ )?heures?(?= |$)/,
    ecrite: true,
    question: (a) => `qui fait trop d heures ${a.quand || "cette semaine"}`,
  },
  // Tour 133. « Qui travaille le 31 ? », puis « et le 1er ? » : le mois d'après, un planning se lit vers l'avant.
  {
    mots: seule("(?:et )?(?:pour )?le (1er|\\d{1,2})"),
    apres: ["equipe_jour"],
    question: (a, m) => {
      const avant = /(?<= )le (1er|\d{1,2})$/.exec(a.derniere ?? "");
      return avant && parseInt(m[1]!) < parseInt(avant[1]!) ? `qui travaille le ${m[1]} du mois prochain` : null;
    },
  },
  // « Combien on a fait samedi soir ? », puis « et par personne ? » : le ticket moyen de la même période.
  {
    mots: seule("(?:et )?(?:ca fait )?(?:combien )?par (?:personne|client|tete|couvert)"),
    apres: ["ca", "couverts"],
    question: avec("ticket moyen"),
  },
  // « Mon chiffre d'hier soir », « et à midi ? », puis « total de la journée ? » : ce jour-là (tour 112).
  {
    mots: seule(
      "(?:et )?(?:le |ca fait combien |combien )?(?:au |en )?(?:total(?: (?:de |pour |sur )?(?:la journee|le jour|du jour))?|(?:pour |sur )?toute la journee|la journee entiere)",
    ),
    apres: ["ca", "couverts"],
    question: (a) =>
      a.quand
        ? `${a.sujets[0] === "ca" ? "chiffre d affaires" : "couverts"} ${a.quand.replace(/ ?(?<= |^)(?:a |le |au |ce )?(?:midi|soir)(?= |$)/g, "").trim() || "aujourd hui"}`
        : null,
  },
  // « Mes ventes de la semaine ? », puis « qu'est-ce qui a le mieux marché ? » : les produits de cette période.
  {
    mots: seule(
      "(?:et )?(?:qu est ce qui |quoi |ce qui )?(?:s est |s |a |se )?(?:le |la )?(mieux|moins bien|plus|moins) (?:marche|vendu|vend|parti|plu)|(?:et )?(?:le |ce qui )(moins bien|moins)(?: vendu| marche)?",
    ),
    apres: ["ca", "meilleures_ventes"],
    question: (a, m) => {
      const d = a.derniere ?? "";
      if (
        /(?<= |^)(?:vins?|desserts?|plats?|cafes?|boissons?|bieres?|jours?|service|adresses?|restaurants?|etablissements?|sites?|serveu\w*|ou|lequel|laquelle|qui)(?= |$)/.test(
          d,
        )
      )
        return null;
      if (!m[1] && !/(?<= |^)(?:marche|vendus?|vend|plu)(?= |$)/.test(d)) return null;
      return `produits les ${/moins/.test(m[1] ?? m[2]!) ? "moins" : "plus"} vendus ${a.quand ?? ""}`.trim();
    },
  },
  // « Et la marge ? », « et le mois d'avant ? », puis « pourquoi ça a baissé ? » : la marge de ce mois-là (tour 111).
  {
    mots: seule("(?:et )?pourquoi (?:ca |c |elle |il )?(?:a |est )?(?:baisse|monte|augmente|diminue|change|bouge)e?"),
    apres: ["marge"],
    question: (a) =>
      a.quand &&
      /^(?:et )?(?:le |la |l )?(?:mois|semaine|annee) (?:d avant|derniere?|precedente?)$/.test(a.derniere ?? "")
        ? `pourquoi ma marge a baisse ${a.quand}`
        : null,
  },
  // « Mon CA de la semaine dernière ? », puis « quel jour a été le plus faible ? » : les jours de cette semaine-là (tour 110).
  {
    mots: seule(
      "(?:et )?quel (?:jour|soir) (?:a ete |est |etait |j ai fait )?(?:le |la )?(plus faible|moins bon|plus mauvais|pire|plus calme|meilleur|plus fort)(?: jour)?",
    ),
    apres: ["ca"],
    question: (a, m) =>
      a.quand ? `quel jour le ${/fort|meilleur/.test(m[1]!) ? "plus fort" : "plus faible"} ${a.quand}` : null,
  },
  // « Je suis à combien de coût matière ? », puis « comment je fais pour descendre à 28 % ? » (tour 109).
  {
    mots: seule(
      "(?:et )?comment (?:je fais |on fait |faire )?(?:pour )?(?:le )?(?:descendre|baisser|passer|arriver|tomber|revenir)(?: (?:a|sous|vers) .{1,12})?",
    ),
    apres: ["matiere"],
    question: () => "mon cout matiere est trop haut que faire",
  },
  // « Ma marge baisse », puis « je monte mes prix ? », « de combien ? » (C15-1529).
  {
    mots: seule(
      "(?:est ce que )?(?:je |on |faut il |il faut )?(?:dois |peux |doit )?(?:monter?|augmenter?) (?:mes |les )prix|(?:est ce que )?(?:je |on )(?:monte|augmente) les prix",
    ),
    apres: ["marge", "resultat", "plats"],
    question: () => "je dois augmenter mes prix",
  },
  // « Combien je dois à mes fournisseurs ? », puis « et si j'attends janvier ? » (C15-1530).
  {
    mots: seule(
      "(?:et )?(?:si )?(?:je |j |on )(?:attends?|paie plus tard|paye plus tard|paie en retard|paye en retard|peux attendre|repousse|decale)(?: (?:un peu|janvier|fevrier|le mois prochain|la semaine prochaine|plus tard|un mois))?",
    ),
    apres: ["a_payer"],
    question: () => "si je paie une facture en retard je risque quoi",
  },
  // « Combien de personnes travaillent samedi ? », puis « qui est en cuisine ? » : ce jour-là (C15-1513).
  {
    mots: seule(
      "(?:et )?(?:qui (?:est |sera |travaille )?|combien )(?:en |dans la |a la |au |de )(cuisine|salle|bar|plonge)",
    ),
    apres: ["equipe_jour", "planning_propose"],
    question: (a, m) => (a.quand ? `qui travaille en ${m[1]} ${a.quand}` : null),
  },
  // « Le ticket moyen baisse ? », puis « comment je le remonte ? » (C15-1515).
  {
    mots: seule(
      "comment (?:je |on |faire pour )?(?:le |la )?(?:re)?(?:monter?|augmenter?|ameliorer?|faire (?:re)?monter)|(?:je |on )(?:fais |peux )?(?:faire )?comment (?:pour )?(?:le |la )?(?:re)?(?:monter|augmenter|ameliorer)",
    ),
    apres: ["couverts"],
    question: () => "comment augmenter mon ticket moyen",
  },
  // « Une facture d'électricité de 3 000 € », puis « l'an dernier c'était combien ? » : cette charge (C15-1516).
  {
    mots: seule(
      "(?:et )?(?:c etait combien |combien )?(?:l an dernier|l annee derniere|l an passe)(?: c etait(?: combien)?| combien)?",
    ),
    apres: ["charges"],
    ecrite: true,
    dite: /(?<= |^)(electricite|gaz|energie|eau|loyer|assurances?|telephone|entretien)(?= |$)/,
    question: () => "et l annee derniere",
  },
  // « Ça va mieux que l'année dernière ? », puis « grâce à quoi ? ».
  {
    mots: seule("(?:c est )?(?:grace a|a cause de|du a) quoi|ca vient de quoi"),
    question: () => "pourquoi",
  },
  // Tour 104. « Combien je dépense en viande ? », puis « c'est plus que le poisson ? » : l'autre rayon, à comparer.
  {
    mots: seule(
      "(?:c est )?(?:plus|moins|autant) (?:que |qu )(?:le |la |les |l |en )?(poissons?|viandes?|legumes?|fruits?|boissons?|vins?|pain|epicerie|volailles?)",
    ),
    apres: ["achats"],
    question: (a, m) => `achats de ${m[1]} ${a.quand}`.trim(),
  },
  // « Et de desserts ? », puis « c'est peu, non ? » : la même réponse, à juger.
  {
    mots: seule(
      "(?:c est )?(?:(?:trop |tres |vraiment |si )?(?:peu|pas beaucoup|pas terrible|pas top|nul|faible|bas))(?: non| hein)?",
    ),
    question: () => "c est normal",
  },
  // Tour 103. « Je gagne plus le midi ou le soir ? », puis « le week-end aussi ? ».
  {
    mots: seule("(?:et )?(?:(?:c est )?(?:pareil |la meme chose )?)?(?:le |les )?week ends?(?: aussi| egalement)?"),
    apres: ["ventes_detail"],
    dite: /(?<= |^)midi(?= |$).*(?<= )soir(?= |$)|(?<= |^)soir(?= |$).*(?<= )midi(?= |$)/,
    ecrite: true,
    question: () => "le midi ou le soir le week end",
  },
  {
    mots: seule(
      "(?:c est )?qui (?:en )?(?:a |a en )?(?:en )?(?:fait|travaille|bosse) le plus(?: d heures)?|le plus c est qui",
    ),
    apres: ["absences", "personnel"],
    dite: /(?<= |^)heures?(?= |$)/,
    question: (a) => `qui a fait le plus d heures ${a.quand}`.trim(),
  },
  {
    mots: seule(
      "(?:qu est ce qui |quoi |quel(?:s)? produits? )(?:a |ont )?(?:le plus )?(?:baisse|chute|diminue)(?: le plus)?",
    ),
    apres: ["ca"],
    question: () => "quels plats ont baisse",
  },
  // Tour 102. « Combien d'argent est rentré cette semaine ? », puis « et sorti ? ».
  {
    mots: seule(
      "(?:combien (?:est |a ete |d argent est )?)?(?:sorti|depense)|(?:les |mes )?(?:sorties|depenses)|(?:il est |c est )?sorti combien|combien (?:est |il est )?sorti",
    ),
    apres: ["tresorerie"],
    dite: /(?<= |^)(?:rentree?s?|entree?s?|recue?s?|encaissee?s?)(?= |$)/,
    ecrite: true,
    question: avec("argent sorti de la banque"),
  },
  // Tour 101. « Qui est absent demain ? », puis « qui peut le remplacer ? » : demain, et non aujourd'hui.
  {
    mots: seule(
      "(?:et )?(?:par )?qui (?:peut |pourrait |pour )?(?:le |la |les |l )?remplacer?|(?:et )?(?:je |on )(?:le |la |les )?remplace par qui",
    ),
    apres: ["absences"],
    dite: /(?<= |^)(?:absente?s?|absences?|conges?|malades?|arrets?)(?= |$)/,
    question: (a) => `qui est disponible ${a.quand || "aujourd hui"}`,
  },
  // « Mon ticket moyen le midi », puis « comment je l'augmente ? » : des gestes, et non les prix d'achat.
  {
    mots: seule(
      "(?:comment|que faire pour) (?:je |on |faire (?:pour )?)?(?:l |le |la )?(?:augmenter?|monter?|faire monter|ameliorer?|booster?)|(?:je |on )(?:l |le |la )?(?:augmente|monte|ameliore) comment|(?:je |on )(?:le |la )?fais monter comment|comment (?:je |on )?(?:le |la )?fai(?:s|t|re) monter",
    ),
    dite: /(?<= |^)(?:ticket|panier)(?= |$)/,
    ecrite: true,
    question: () => "comment augmenter mon ticket moyen",
  },
  // « Mes ventes baissent », puis « qu'est-ce que je peux faire ? » : des pistes, et non la liste des tâches du jour.
  {
    mots: seule(
      "(?:qu est ce que |que |quoi )?(?:je |on )(?:peux|peut|dois|doit) (?:y )?faire(?: quoi)?(?: pour (?:ca|remonter))?|(?:je |on )(?:fais|fait) quoi|que faire|comment (?:je |on )?(?:les |la |le )?(?:remonter?|redresser?|remonte)",
    ),
    apres: ["ca", "resultat"],
    dite: /(?<= |^)(?:baiss\w*|chut\w*|recul\w*|diminu\w*|perds|moins|mauvais\w*|en dessous)(?= |$)/,
    ecrite: true,
    question: () => "comment vendre plus",
  },
  // « Si j'augmente mes prix de 3 % », puis « ça rapporterait combien ? » : le même calcul le dit déjà.
  {
    mots: seule(
      "(?:ca |cela )?(?:me |nous )?(?:rapporterait|rapporte|ferait|fait|donnerait) combien(?: (?:en plus|de plus))?(?: (?:par|en un|sur un) mois)?|combien (?:ca |cela )?(?:me |nous )?(?:rapporterait|rapporte|ferait)(?: (?:en plus|de plus))?(?: (?:par|en un|sur un) mois)?",
    ),
    dite: /(?<= |^)(?:augment\w+|baiss\w+|mont\w+) (?:tous )?(?:mes|les|nos) prix de \d/,
    ecrite: true,
    question: (a) => a.derniere ?? a.question,
  },
  // « Quels contrats finissent bientôt ? », puis « je dois les prévenir quand ? ».
  {
    mots: seule(
      "(?:je |on |il faut )(?:dois |doit )?(?:le |la |les )?(?:prevenir|previens|avertir)(?: (?:quand|combien de temps avant|comment))?|(?:quand|combien de temps avant) (?:je |on |il faut |dois je )?(?:dois |doit )?(?:le |la |les )?(?:prevenir|previens|avertir)|il y a un (?:preavis|delai)",
    ),
    dite: /(?<= |^)(?:contrats?|cdd)(?= |$)/,
    ecrite: true,
    question: () => "quand prevenir de la fin d un cdd",
  },
  // « J'ai fait combien hier soir ? », « et avant-hier ? », puis « lequel était le meilleur ? » : les deux, face à face.
  {
    mots: seule(
      "(?:c est |c etait )?(?:lequel|laquelle|quel jour|qui)(?: des deux)? (?:est |etait |a ete |c est |c etait )?(?:le |la )?(?:meilleure?|mieux|plus fort|plus haut)|(?:le |la )?(?:meilleure?|mieux) des deux|(?:lequel|laquelle|quel jour) a (?:le mieux |mieux |le plus |fait le plus )?(?:marche|rapporte)?",
    ),
    apres: ["ca", "couverts", "resultat"],
    question: (a) => {
      const dit = `${a.question} ${a.derniere ?? ""}`;
      if (!a.quand || !a.avantCelle || a.contre || a.produit) return null;
      // Le midi face au soir, deux trimestres ou deux mois : la comparaison d'avant a déjà sa règle.
      if (/(?<= |^)midi(?= |$)/.test(dit) && /(?<= |^)soir(?= |$)/.test(dit)) return null;
      if (![a.quand, sansDe(a.avantCelle)].every((x) => UN_SEUL_JOUR.test(x))) return null;
      // Le même jour deux fois : ce sont deux services que la personne compare.
      const jour = (x: string) => x.replace(/^et /, "").replace(/ (?:midi|soir)$/, "");
      if (jour(a.quand) === jour(sansDe(a.avantCelle))) return null;
      if (/(?<= |^)(?:matin|terrasse|emporter|livraison|salle|bar)(?= |$)/.test(dit)) return null;
      // « Hier soir » : le service dit au départ reste celui des deux jours, jamais la journée entière.
      const service = /(?<= |^)(midi|soir)(?= |$)/.exec(dit)?.[1];
      const plus = service ? ` ${service}` : "";
      return `${a.sujets[0]!} ${a.quand.replace(/^et /, "")}${plus} par rapport a ${sansDe(a.avantCelle)}${plus}`;
    },
  },
  // « Il me manque combien pour faire 250 000 ? », puis « par jour ça fait combien ? » : la réponse le dit déjà.
  {
    mots: seule("(?:(?:ca|cela) fait )?(?:combien )?par jour(?: (?:ca|cela) fait combien| combien)?"),
    apres: ["ca", "objectif"],
    dite: /(?<= |^)(?:manque|reste a faire|pour (?:faire|atteindre|arriver a))(?= |$)/,
    ecrite: true,
    question: (a) => a.derniere ?? a.question,
  },
  // « Ma masse salariale est trop haute ? », puis « combien je dois enlever d'heures ? » : le repère décide s'il faut en enlever.
  {
    mots: seule(
      "combien (?:d heures )?(?:je |on |il faut |faut il )?(?:dois |doit )?(?:que j |que je )?(?:enlever?|retirer?|supprimer?|baisser?|reduire) (?:d heures|des heures)|combien d heures (?:je |on |il faut |faut il )?(?:dois |doit )?(?:enlever?|retirer?|supprimer?|baisser?|reduire)",
    ),
    apres: ["personnel"],
    question: avec("ma masse salariale est trop haute"),
  },
  // « Combien je dois à mes fournisseurs ? », puis « lequel je paie en premier ? » : les factures, et non les salaires.
  {
    mots: seule(
      "(?:lequel|laquelle|lesquels|lesquelles|qui|par (?:lequel|laquelle|qui)) (?:est ce que )?(?:je |on |il faut |faut il |dois je )?(?:dois |doit |commence )?(?:a |par )?(?:payer?|paie|regler?) (?:en premier|d abord|en priorite|avant)",
    ),
    apres: ["a_payer"],
    question: () => "quelles factures payer en premier",
  },
  // « J'ai combien sur le compte ? », puis « ça tient combien de temps ? » : la réserve, et non le chiffre d'affaires.
  {
    mots: seule(
      "(?:ca |cela |je |on )(?:tient|tiens|dure|peut durer|peut tenir|peux tenir|va durer|va tenir) (?:combien(?: de (?:temps|jours|mois))?|jusqu a quand|longtemps)|combien de (?:temps|jours|mois) (?:ca |cela |je |on )(?:tient|tiens|dure|peux tenir|peut tenir)",
    ),
    apres: ["tresorerie"],
    question: () => "combien de jours de tresorerie",
  },
  // « Quand payer la TVA ? », puis « combien environ ? ».
  {
    mots: seule("(?:ca fait |c est |ce sera )?(?:a peu pres |environ )?combien(?: environ| a peu pres| a payer)?"),
    apres: ["echeances"],
    dite: /(?<= |^)tva(?= |$)/,
    ecrite: true,
    // « TVA du trimestre », « je la paie quand », « combien » : encore ce trimestre (C19-398).
    question: (a) => `combien de tva a payer ${a.avantCelle ?? ""}`.trim(),
  },
  // « Mon chiffre d'hier sans la TVA », puis « et avec ? » : la réponse donne les deux.
  {
    mots: seule("(?:avec|sans|hors)(?: la)?(?: tva| taxes?)?"),
    apres: ["ca"],
    dite: /(?<= |^)(?:tva|taxes?|ht|ttc)(?= |$)/,
    ecrite: true,
    question: pareil,
  },
  // « Les ventes du mois dernier jour par jour », puis « le plus faible, c'était lequel ? » : une journée, et non un service.
  {
    mots: seule(
      "(?:c est |c etait )?(?:quel est |quel etait )?(?:le |la )?(plus (?:faible|calme|mauvais|bas|petit)|pire|moins bon|plus fort|plus gros|meilleur|plus haut)(?: jour)?(?: (?:c est|c etait|est|etait)(?: ce)? (?:lequel|quand|quel jour))?",
    ),
    dite: /(?<= |^)jour par jour(?= |$)/,
    ecrite: true,
    apres: ["ventes_detail", "ca"],
    question: (a, m) =>
      `ma ${/fort|gros|meilleur|haut/.test(m[1]!) ? "meilleure" : "pire"} journee ${duMois(a.quand)}`.trim(),
  },
  // « Combien rapporte un samedi ? », « et un mardi ? », puis « et le dimanche ? » : chaque fois le dernier jour nommé.
  {
    mots: seule(`(?:pour )?(?:un |le |les )(${JOURS.join("|")})s?`),
    apres: ["ca"],
    // La question gardée porte la date du dernier jour lu : « ca moyen le 19/12/2026 ».
    dite: /^ca moyen le /,
    question: (_, m) => `ca moyen le ${m[1]}`,
  },
  // « Combien me coûte l'électricité ? », puis « par rapport à l'an dernier ? » : ce poste, et non toutes les charges.
  {
    mots: seule(
      "(?:c est )?(?:plus |moins |mieux )?(?:compare a |compare |par rapport a |que |qu )(?:l an dernier|l annee derniere|l an passe)",
    ),
    apres: ["charges"],
    dite: /(?<= |^)(?:electricite|gaz|energie|loyer|assurances?|telephone|entretien|eau|publicite)(?= |$)/,
    ecrite: true,
    question: (a) => {
      const poste = /(?<= |^)(electricite|gaz|energie|loyer|assurances?|telephone|entretien|eau|publicite)(?= |$)/.exec(
        `${a.derniere ?? ""} ${a.question}`,
      )![1]!;
      return `charges ${/^[aeiou]/.test(poste) ? "d" : "de"} ${poste} ${a.quand ? duMois(a.quand) : "du mois dernier"} par rapport a l an dernier`;
    },
  },
  // « Combien de serveurs samedi soir ? », puis « et si on a 80 couverts ? » : l'équipe, et non les réservations.
  {
    mots: seule(
      "(?:et )?(?:si |pour )(?:on (?:a|fait|attend|est) |j ai |je fais |il y a )?(\\d{2,3}) (?:couverts?|clients?|personnes)",
    ),
    apres: ["planning_propose", "equipe_jour"],
    question: (_, m) => `combien de personnes pour ${m[1]} couverts`,
  },
  // « Quel jour il y a le plus de monde ? », puis « à quelle heure ? ».
  {
    mots: seule("(?:et )?(?:a )?quelles? heures?(?: surtout| en general)?|(?:et )?vers quelle heure"),
    apres: ["couverts", "ventes_detail"],
    dite: /(?<= |^)(?:monde|jours?|chargee?|clients?)(?= |$)/,
    question: () => "quelles sont mes heures les plus fortes",
  },
  // « Quel vin se vend le mieux ? », puis « et le moins bien ? » : dans la même famille.
  {
    mots: seule("(?:et )?(?:le |la )?(?:moins bien|moins vendue?|pire)"),
    apres: ["ca", "meilleures_ventes"],
    ecrite: true,
    dite: /^quel(?:le)?s? (?!jour|mois|semaine|service|heure|restaurant|serveu|annee|produit|plat|creneau)\w+ (?:se vend|marche|part)\w* (?:le )?(?:mieux|plus)/,
    question: (a) => {
      const quoi =
        /^quel(?:le)?s? (\w+) (?:se vend|marche|part)/.exec(a.derniere ?? "") ??
        /^quel(?:le)?s? (\w+)/.exec(a.question);
      return quoi ? `quel ${quoi[1]} se vend le moins ${a.quand}`.trim() : null;
    },
  },
  // Tour 89. « Combien de retards de Lou ? », puis « c'est plus que Yanis ? ».
  {
    mots: seule("(?:c est |il en a |elle en a )?(?:plus|moins|autant|pire|mieux) (?:que |qu )([a-z]{3,})"),
    apres: ["retards"],
    question: (a, m) => `combien de retards de ${m[1]} ${a.quand}`.trim(),
  },
  // « La température de la chambre froide ? », puis « elle est bonne ? » : le relevé, qui dit s'il est dans les limites.
  {
    mots: seule(
      "(?:est ce qu )?(?:elle|il|c|ca|tout) (?:est|va) (?:bonne?|normale?|correcte?|ok|bien|dans les (?:limites|normes|clous))",
    ),
    apres: ["haccp"],
    dite: /(?<= |^)(?:temperatures?|frigos?|chambres?|congelateurs?|vitrines?)(?= |$)/,
    question: (a) => a.question.replace(a.quand, "").trim(),
  },
  // « Combien de contrôles oubliés cette semaine ? », puis « lesquels ? ».
  {
    mots: seule("(?:c est )?(?:lesquels|quoi|quels controles|lesquelles)(?: exactement)?"),
    apres: ["haccp"],
    dite: /(?<= |^)(?:oublie\w*|rate\w*|manque\w*)(?= |$)/,
    question: pareil,
  },
  // « Combien on fait sur Uber Eats ? », puis « et combien ils me prennent ? ».
  {
    mots: seule(
      "(?:combien )?(?:ils |elle |il |ca )?(?:me |nous )?(?:prennent|prend|coutent|coute|facturent|facture)(?: combien)?(?: de commissions?)?",
    ),
    apres: VENTES,
    dite: /(?<= |^)(?:uber\w*|deliveroo|just eat|livraisons?|plateformes?)(?= |$)/,
    ecrite: true,
    question: () => "commission uber eats",
  },
  // « Mon food cost ? », puis « et l'objectif, c'est quoi ? » : son repère, et non l'objectif de ventes.
  {
    mots: seule(
      "(?:c est quoi |quel est )(?:l |le |un )?(?:objectif|repere|norme|bon (?:chiffre|taux|niveau))|(?:l |le )?(?:objectif|repere|norme|bon (?:chiffre|taux|niveau)) c est (?:quoi|combien)|(?:il faut|je dois) (?:etre|viser) (?:a )?combien|(?:combien il faudrait|il faudrait combien|ca devrait (?:etre|faire) combien|combien ca devrait (?:etre|faire))",
    ),
    apres: ["matiere", "personnel"],
    question: (a) =>
      a.sujets[0] === "matiere" ? "c est quoi le food cost ideal" : "part habituelle des salaires en restauration",
  },
  // « Mes plus grosses charges », puis « et les 3 plus petites ? » (C19-402).
  {
    mots: seule("(?:les |mes )?(\\d |deux |trois |quatre |cinq )?(?:plus )(petites?|faibles?|grosses?)"),
    apres: ["charges"],
    question: (a, m) =>
      `les ${m[1] ?? ""}plus ${/^gros/.test(m[2]!) ? "grosses" : "petites"} charges ${a.quand}`.trim(),
  },
  // Tour 88. « Quels plats se vendent le midi ? », puis « et le soir ? ».
  {
    mots: seule("(?:le |au )?(midi|soir)s?"),
    apres: ["meilleures_ventes"],
    question: (a, m) => `produits les plus vendus le ${m[1]} ${a.quand}`.trim(),
  },
  // « Combien d'additions hier ? », puis « la plus grosse ? ».
  {
    mots: seule(
      "(?:quelle est )?(?:la )?plus (?:grosse|petite|grande|elevee)(?: addition)?|(?:quel est )?le plus (?:gros|petit)(?: ticket)?",
    ),
    apres: ["caisse"],
    dite: /(?<= |^)(?:additions?|tickets?|tables?)(?= |$)/,
    ecrite: true,
    question: (a) => `la plus grosse addition ${a.quand}`.trim(),
  },
  // « Je perds de l'argent où ? », puis « lequel je règle en premier ? » : les pistes, de la plus lourde à la plus légère.
  {
    mots: seule(
      "(?:je |on )?(?:regle |corrige |commence par |attaque )?(?:lequel|laquelle|quoi|par quoi|par laquelle|par lequel)(?: (?:je |on )?(?:regle|corrige|commence|attaque|fais|traite))?(?: (?:en premier|d abord|en priorite))",
    ),
    apres: ["rentabilite"],
    question: pareil,
  },
  // « Bilan de novembre », puis « par rapport à octobre ».
  {
    mots: seule(
      `(?:c est (?:mieux|moins bien) (?:que |qu )|par rapport (?:a |au )|compare (?:a |au )|contre |face a )(?:en |le )?(${MOIS_ECRIT}|mois d avant|mois dernier)`,
    ),
    apres: ["compte_rendu"],
    question: (a, m) =>
      MOIS.test(a.quand) ? `ca ${duMois(a.quand)} par rapport ${/^mois/.test(m[1]!) ? "au" : "a"} ${m[1]}` : null,
  },
  // « Mes charges fixes », puis « et les variables ? ».
  {
    mots: seule("(?:les |mes )?(?:charges )?(fixes|variables)"),
    apres: ["charges"],
    dite: /(?<= |^)(?:fixes?|variables?)(?= |$)/,
    ecrite: true,
    // Sans mois dans la question, les charges fixes sont celles du dernier mois fini : les variables aussi.
    question: (a, m) => `mes charges ${m[1]} ${a.quand || "le mois dernier"}`,
  },
  // « Prévision pour la semaine prochaine », puis « c'est mieux que cette semaine ? ».
  {
    mots: seule(
      "(?:c est |ce sera |on fera |je ferai )?(?:mieux|plus|moins|moins bien|pareil|autant) que (cette semaine|la semaine derniere|ce mois(?: ci)?|le mois dernier)",
    ),
    apres: ["prevision_ca"],
    question: (a, m) =>
      a.quand
        ? `prevision ${sansDe(a.quand).replace(/^/, "de ")} par rapport a ${m[1]}`.replace(/ a le /, " au ")
        : null,
  },
  // « Je vais finir le mois à combien ? », puis « et avec 5 % de plus ? ».
  {
    mots: seule(
      "(?:si je fais |avec |a )(\\d{1,2}(?:,\\d)?) ?(?:%|pour ?cent) (?:de )?(?:ventes? )?(?:(?:de |en )?(plus|moins))",
    ),
    apres: ["prevision_ca", "ca"],
    question: (_, m) => `si je fais ${m[1]} % de ${m[2]}`,
  },
  // « Qui travaille en cuisine demain ? », puis « à quelle heure ils arrivent ? » : leurs horaires.
  {
    mots: seule(
      "(?:a quelle heure|quand)(?: est ce qu)? (?:ils|elles|il|elle)? ?(?:arrivent|arrive|commencent|commence|finissent|finit|viennent|vient|partent|part)|(?:ils|elles) (?:arrivent|commencent|finissent|viennent|partent) (?:a quelle heure|quand)|(?:avec )?(?:les |leurs )horaires",
    ),
    apres: ["equipe_jour"],
    dite: /^(?:qui|quel(?:le)?s?|combien|equipe|planning|horaires)(?= |$)/,
    ecrite: true,
    question: (a) => (a.quand ? a.question : null),
  },
  // « Combien il me reste à la fin du mois ? », puis « après avoir payé tout le monde ? » : le résultat compte déjà tout.
  {
    mots: seule(
      "(?:une fois |apres )(?:avoir )?(?:tout |que tout est )?paye(?: (?:tout|tout le monde|les salaires|les charges|l equipe|mes factures|les fournisseurs))*|(?:tout|toutes charges) (?:paye|payees|compris)",
    ),
    apres: ["resultat"],
    question: (a) => `resultat ${/fin (?:du|de) (?:mois|l)|^il /.test(a.quand) ? "de ce mois" : a.quand}`.trim(),
  },
  // « Combien de clients hier midi ? », « et le soir ? », puis « total ? » : toute la journée.
  {
    mots: seule(
      "(?:le |au |en )?(?:total|tout)|(?:sur |pour )?(?:toute )?la journee(?: entiere)?|les deux(?: ensemble)?",
    ),
    apres: ["couverts"],
    dite: /(?<= |^)(?:midi|soir)(?= |$)/,
    question: (a) => (a.quand ? `combien de couverts ${a.quand.replace(/ (?:midi|soir)$/, "")}` : null),
  },
  // « Combien m'a coûté Metro cette année ? », puis « c'est plus que Transgourmet ? » : l'autre fournisseur.
  {
    mots: seule(
      "(?:c est )?(?:plus|moins|mieux|autant) que (?:chez )?(?:(?:la |le |l |mon |ma )(?=bouch|cave|crem|poisson|primeur|boulang|grossist|epicer|brasser|fromag|blanchiss))?(?!(?:l |le |la |les |en |ce |cette |avant|d habitude|prevu))([a-z]{3,}(?: [a-z]{3,})?)",
    ),
    apres: ["achats"],
    dite: /(?<= |^)combien .*(?:coute|paye|achete|depense)\w*(?= )/,
    question: (a, m) => `achats chez ${m[1]} ${a.quand}`.trim(),
  },
  // « Tous mes salariés ont un contrat ? », puis « qui n'en a pas ? ».
  {
    mots: seule(
      "(?:c est )?qui (?:(?:ne )?n en a pas|n a pas|manque|(?:ne )?l a pas)(?: (?:de contrat|encore|signe))*|(?:lesquels|lequel)(?: n en ont pas| n en a pas)?",
    ),
    apres: ["documents", "equipe_jour"],
    dite: /^(?!.*(?<= |^)(?:termin\w*|fini\w*|echeances?|bientot|expir\w*)(?= |$)).*(?<= |^)contrats?(?= |$)/,
    ecrite: true,
    question: () => "qui n a pas de contrat",
  },
  // Tour 87. « Combien j'ai de salariés ? », puis « et ça me coûte combien par mois ? » : la masse salariale.
  {
    mots: seule(
      "(?:(?:ca|cela|ils|elles|l equipe) (?:me |nous )?coute(?:nt)?|combien (?:ca|cela|ils|elles) (?:me |nous )?coute(?:nt)?)(?: combien)? (?:par mois|au mois|chaque mois|en tout)",
    ),
    apres: ["equipe_jour"],
    question: () => "combien coute mon equipe par mois",
  },
  // « Combien de factures j'ai reçues ? », puis « pour quel total ? » : leur total, et non les ventes (C19-368).
  {
    mots: seule("(?:ca fait )?(?:pour )?(?:quel (?:total|montant)|combien (?:au total|en tout|en euros|d euros))"),
    apres: ["achats", "a_payer"],
    dite: /(?<= |^)factures?(?= |$)/,
    ecrite: true,
    question: pareil,
  },
  // « Combien je dois payer ? », puis « combien par mois ? » : les charges de chaque mois, et non le résultat (C19-379).
  {
    mots: seule("(?:ca fait )?(?:combien )?(?:par|chaque) mois(?: en moyenne)?"),
    apres: ["a_payer"],
    question: () => "mes charges par mois",
  },
  // « Mes 3 plus gros fournisseurs ? », puis « combien ils représentent ? » (C19-377).
  {
    mots: seule(
      "(?:combien |quelle part )?(?:est ce qu )?(?:ils|elles|ca) (?:representent?|pesent?|font|fait|coutent?) ?(?:combien|en tout|au total)?",
    ),
    apres: ["achats"],
    dite: /(?<= |^)fournisseurs(?= |$)/,
    ecrite: true,
    // Le nombre demandé reste : « mes 3 plus gros » donne la somme des trois, et sa part du total.
    question: (a) => {
      const n = /(?<= |^)(\d+|deux|trois|quatre|cinq|dix) (?:plus )?(?:gros|grands?|principaux|premiers)(?= |$)/.exec(
        `${a.derniere ?? ""} ${a.question}`,
      )?.[1];
      return `${n ? `mes ${n} plus gros fournisseurs` : "achats par fournisseur"} ${a.quand}`.trim();
    },
  },
  // « Combien de factures j'ai reçues ? », puis « il en manque ? ».
  {
    mots: seule("(?:est ce qu )?(?:il |y )?(?:en |m en |nous en )manque(?: t il| des| une)?|lesquelles manquent"),
    apres: ["achats"],
    dite: /(?<= |^)factures?(?= |$)/,
    ecrite: true,
    question: () => "quelles factures manquent",
  },
  // « Qui est disponible dimanche ? », puis « Lou peut venir ? ».
  {
    mots: seule(
      "(?:est ce que )?(?!(?:on|il|elle|je|qui|quelqu|un|une|tu|ca) )([a-z]{3,}) (?:peut|pourrait|pourra) (?:venir|travailler|remplacer|faire (?:le |l )?(?:service|extra))|(?:est ce que )?(?!(?:on|il|elle|je|qui|quelqu|un|une|tu|ca) )([a-z]{3,}) (?:est|sera) (?:libre|disponible|dispo)",
    ),
    apres: ["absences", "equipe_jour"],
    question: (a, m) => (a.quand ? `est ce que ${m[1] ?? m[2]} est libre ${a.quand}` : null),
  },
  // « Combien d'heures a fait Lou ? », puis « elle a droit à des heures sup ? » : les siennes, et non le barème.
  {
    mots: seule(
      "(?:est ce qu(?:e)? )?(?:il |elle |(?!on |qui )[a-z]{3,} )?(?:a (?:t il |t elle )?(?:droit a |fait )?(?:des |ses |combien d )?heures? sup\\w*|(?:il |elle )?y a des heures? sup\\w*|combien d heures? sup\\w*)",
    ),
    apres: ["absences", "personnel"],
    question: (a) => {
      const qui = /(?<= )(?:fait|travaille|bosse|heures de|heures d) ([a-z]{3,})(?= |$)/.exec(
        a.derniere || a.question,
      )?.[1];
      return qui && !/^(?:la|le|les|mon|notre|hier|cette|equipe|travail|heures?|sup|des|combien)$/.test(qui)
        ? `combien d heures sup a fait ${qui} ${a.quand}`.trim()
        : null;
    },
  },
  // « Résumé de la semaine », puis « plus court ».
  {
    mots: seule(
      "(?:en |fais |c est )?(?:plus court|trop long|en une phrase|en bref|resume(?: moi)?(?: ca)?|raccourcis|l essentiel)(?: s il te plait)?",
    ),
    apres: ["compte_rendu"],
    question: (a) => `resume en une phrase ${a.quand}`.trim(),
  },
  // « Compare mes deux restaurants », puis « lequel a la meilleure marge ? ».
  {
    mots: seule(
      "(?:lequel|qui|quel restaurant) (?:a|fait|gagne) (?:la |le |les )?(meilleure?s?|plus (?:grosse?|haute?|forte?)|moins bonne?|plus (?:faible|petite?|basse?)|pire) (marge|masse salariale|ticket moyen|resultat|benefice|cout matiere)",
    ),
    dite: /(?<= |^)(?:restaurants?|etablissements?|restos?|adresses|sites)(?= |$)/,
    ecrite: true,
    question: (a, m) =>
      `quel restaurant a ${/marge|masse/.test(m[2]!) ? "la" : "le"} ${m[1]} ${m[2]} ${a.quand}`.trim(),
  },
  // « J'ai combien d'avis à répondre ? », puis « tu peux y répondre ? » : rien ne part d'ici.
  {
    mots: seule(
      "(?:est ce que )?(?:tu peux |peux tu |tu pourrais )(?:y |leur |les |lui )?(?:repondre|repond\\w*)(?: (?:a ma place|pour moi|toi meme))?",
    ),
    apres: ["avis"],
    question: () => "reponds a mes avis",
  },
  // « Combien de réservations pour le réveillon ? », puis « c'est plus que l'an dernier ? ».
  {
    mots: seule(
      "(?:c est |il y en a |j en ai )?(?:(?:plus|moins|mieux|autant) (?:que |qu )|par rapport a |et )?(?:l an dernier|l annee derniere|l an passe)",
    ),
    apres: ["reservations"],
    question: (a) => (a.unAnAvant ? `combien de reservations ${a.unAnAvant}` : null),
  },
  // « Combien de remises ce mois-ci ? », puis « qui en fait le plus ? ».
  {
    mots: seule(
      "(?:c est )?(?:qui|quel serveur|lequel) (?:qui )?(?:en )?(?:fait|a fait|donne|offre|met)(?: le plus)?|par serveur",
    ),
    apres: ["caisse"],
    dite: /(?<= |^)(?:remises?|offerts?|annulations?|gestes?)(?= |$)/,
    ecrite: true,
    question: () => "remises par serveur",
  },
  // « Quand payer l'URSSAF ? », puis « et combien ? » : le montant, ou pourquoi il n'est pas connu (C15-995).
  {
    mots: seule("(?:de |c est |ca fait )?combien|quel montant|(?:c est |ca fait )combien"),
    apres: ["echeances"],
    dite: /(?<= |^)(?:urssaf|cotisations?|dsn)(?= |$)/,
    question: () => "mes cotisations",
  },
  // « Je peux acheter un four à 5 000 € ? », puis « et en trois fois ? » (C15-1009).
  {
    mots: seule(
      "(?:si |et si )?(?:je |on )?(?:le |la |l |les )?(?:paie |paye |payer |achete |regle )?(?:le |la )?en (\\d{1,2}|deux|trois|quatre|dix|douze) fois(?: sans frais)?",
    ),
    apres: ["tresorerie", "resultat"],
    question: (a, m) => {
      const prix = /(?<= )(\d{3,6})(?= ?(?:€|euros?)?(?: |$))/.exec(a.derniere ?? a.question)?.[1];
      return prix ? `payer ${prix} euros en ${m[1]} fois` : null;
    },
  },
  // « Tous les relevés sont faits ? », puis « lesquels manquent ? » (C15-1015).
  {
    mots: seule(
      "(?:c est )?(?:lesquels|lesquelles|lequel|laquelle|quoi|qu est ce qui)(?: (?:manque|manquent|reste|restent|sont en retard|ne sont pas faits))?(?: a faire)?|il manque quoi|ce qui manque",
    ),
    apres: ["haccp"],
    dite: /^(?!.*(?<= |^)(?:frigos?|temperatures?|chambres? froides?|congel\w*)(?= |$)).*(?<= |^)(?:releves?|controles?|taches?|haccp)(?= |$)/,
    ecrite: true,
    question: () => "quels controles haccp restent a faire aujourd hui",
  },
  // « Combien je paie le kilo de tomates ? », puis « c'est cher ? » : face au prix d'avant (C15-1017).
  {
    mots: seule("(?:est ce que )?c est (?:trop |plus )?cher(?: qu avant| que d habitude)?|(?:ca|il|elle) a augmente"),
    apres: ["prix_produit", "hausses"],
    question: surAchat((x) => `le prix ${/^[aeiouh]/.test(x) ? "de l " : "de "}${x} a augmente`),
  },
  // « Mon pire mois », puis « et le deuxième ? » : le deuxième plus faible (C15-998).
  {
    mots: seule("(?:c est (?:quoi |lequel )?)?(?:le |la )?(deuxieme|second|troisieme)(?: mois)?"),
    apres: ["ventes_detail"],
    dite: /(?<= |^)(?:pire|plus (?:mauvais|faible|calme)) mois(?= |$)/,
    ecrite: true,
    question: (a, m) => `mon ${m[1]} pire mois ${a.quand}`.trim(),
  },
  // « Quel plat enlever de la carte ? », puis « et lequel je mets en avant ? » (C15-1007).
  {
    mots: seule(
      "(?:lequel|lesquels|quoi|quel plat)(?: est ce que)? (?:je |on )?(?:mets?|mettre|pousser?|garder?)(?: en avant)?",
    ),
    apres: ["plats"],
    question: () => "quel plat mettre en avant",
  },
  // « Mon food cost est bon ? », puis « il était à combien le mois dernier ? » (C15-1008).
  {
    mots: seule("(?:il |elle |c |ca )(?:etait|faisait|valait)(?: a)? (?:de )?combien (.+)"),
    apres: ["matiere", "marge", "personnel", "charges", "resultat", "couverts", "rentabilite", "seuil"],
    question: (_, m) => `et ${m[1]}`,
  },
  // « J'ai fait une bonne journée hier ? », puis « meilleure que la semaine d'avant ? » (C15-969).
  {
    mots: seule(
      "(?:c est |c etait )?(?:meilleure?|mieux|pire|moins bien|plus|moins) (?:que|qu) (?:la semaine d avant|la semaine derniere|la semaine precedente|il y a une semaine)",
    ),
    apres: ["ca"],
    question: (a) => {
      const avant = septJoursAvant(a.quand);
      if (avant) return `ca ${a.quand} par rapport ${avant.replace(/^le /, "au ")}`;
      const hier = /^(?:d )?((?:avant )?hier)$/.exec(a.quand)?.[1];
      return hier ? `ca d ${hier} par rapport a la semaine d avant` : null;
    },
  },
  // « Le CA de samedi », puis « c'est mieux que d'habitude ? », « c'est un bon samedi ? » : ce jour face aux mêmes jours.
  {
    mots: seule(
      "(?:est ce que )?(?:c est|c etait|ca fait) (?:(?:mieux|moins bien|plus|moins|pareil) que d habitude|(?:un |une )?(?:bon(?:ne)?|mauvaise?|gros(?:se)?|petite?) (?:journee|jour|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche))",
    ),
    apres: ["ca"],
    question: (a) =>
      /^le \d{2}\/\d{2}\/\d{4}$/.test(a.quand) ? `ventes du ${a.quand.slice(3)} par rapport a d habitude` : null,
  },
  // « Je suis au-dessus du point mort ? », puis « depuis quel jour ? » (C15-959).
  {
    mots: seule("(?:depuis|a partir de|c etait|c est) (?:quel jour|quelle date|quand)"),
    apres: ["seuil"],
    question: avec("seuil de rentabilite"),
  },
  // « Ma masse salariale est trop haute ? », puis « de combien faut-il la baisser ? » (C15-960).
  {
    mots: seule(
      "(?:de )?combien (?:est ce qu )?(?:il )?(?:faut|faudrait|je dois|dois je)(?: il)?(?: la| le)? (?:la |le )?(?:baisser|reduire|diminuer|descendre|en moins)|(?:elle est |c est )?trop (?:haute?|elevee?)|elle est (?:bonne|correcte|normale)",
    ),
    apres: ["personnel"],
    question: avec("ma masse salariale est trop haute"),
  },
  // « Mon plus gros fournisseur ? », puis « je lui ai acheté pour combien cette année ? » (C15-956).
  {
    mots: seule(
      "(?:je |j |on |nous )?(?:lui |leur )(?:ai |a |avons )?(?:achete|commande|paye|pris|verse)(?: (?:pour )?combien)?( .+)?|combien (?:est ce que )?(?:je |on |nous )(?:lui |leur )(?:ai |a |avons )?(?:achete|commande|paye|pris|verse)( .+)?",
    ),
    apres: ["achats"],
    dite: /(?<= |^)(?:plus gros|premier|principal|plus grand) fournisseur(?= |$)/,
    ecrite: true,
    question: (a, m) => `quel est mon plus gros fournisseur ${(m[1] ?? m[2] ?? a.quand).trim()}`.trim(),
  },
  // « Midi ou soir ? », puis « et le week-end ? » : les deux services encore (C15-961).
  {
    mots: seule(
      "(?:pour |pendant )?(?:le |les |en )(week ends?|semaine|lundis?|mardis?|mercredis?|jeudis?|vendredis?|samedis?|dimanches?)",
    ),
    apres: ["ventes_detail", "ca"],
    dite: /(?<= |^)(?:midi ou (?:le )?soir|soir ou (?:le )?midi|midi et (?:le )?soir|quel service)(?= |$)/,
    ecrite: true,
    question: (_, m) => (m[1] === "semaine" ? "midi ou soir en semaine" : `midi ou soir le ${m[1]!.replace(/s$/, "")}`),
  },
  // « Compare novembre et décembre », puis « et la masse salariale ? » : les deux mêmes mois (C15-965).
  {
    mots: seule(
      "(?:la |le |les |ma |mon |mes )?(masse salariale|charges|resultat|benefice|marge|cout matiere|couverts|ticket moyen)",
    ),
    apres: ["ca", "couverts", "personnel", "resultat", "marge", "matiere", "charges"],
    dite: /(?<= |^)(?:compare\w*|par rapport|contre|face)(?= |$)/,
    ecrite: true,
    question: (a, m) => (a.quand && a.contre ? `${m[1]} ${duMois(a.quand)} par rapport a ${sansDe(a.contre)}` : null),
  },
  // « Lequel de mes restaurants marche le mieux ? », puis « et le moins bien ? », « de combien ? ».
  {
    mots: seule(
      "(?:lequel (?:marche |vend |fait |est )?)?(?:le )?(?:(moins (?:bien|bon|fort)?|pire|dernier|plus (?:faible|petit|mauvais))|(?:meilleur|mieux|plus fort|premier)|(?:de )?combien(?: d ecart)?)",
    ),
    apres: ["ca"],
    dite: /(?<= |^)(?:restaurants?|etablissements?)(?= |$)/,
    ecrite: true,
    question: (a, m) =>
      `quel restaurant marche le ${m[1] || (/combien/.test(m[0]) && /moins|pire|dernier/.test(a.derniere ?? a.question)) ? "moins bien" : "mieux"} ${a.quand}`.trim(),
  },
  // « Stock de vin rouge », puis « j'en ai pour combien de temps ? ».
  {
    mots: seule(
      "(?:j en ai|on en a|il y en a|ca (?:va )?(?:dure|durer|tenir|tient)|ca me fait) (?:pour )?(?:combien de (?:temps|jours)|jusqu a quand)|(?:pour )?combien de (?:temps|jours)",
    ),
    apres: ["stock"],
    question: (a) => (a.produit ? `il me reste combien de jours de stock de ${a.produit}` : null),
  },
  // « Yanis est en congé quand ? », puis « il lui reste combien de jours ? », « et Lou ? ».
  {
    mots: seule(
      "(?:il |elle )?(?:lui |en )?(?:en )?reste combien(?: de (?:jours|conges?))?(?: a prendre)?|(?:il |elle )(?:a|a droit a) (?:encore )?combien de (?:jours|conges?)(?: restants?)?|(?:il |elle )?(?:a|lui reste) (?:encore )?combien",
    ),
    apres: ["absences"],
    dite: CONGE_DE,
    ecrite: true,
    question: (a) => {
      const m = CONGE_DE.exec(a.question) ?? CONGE_DE.exec(a.derniere ?? "");
      return m ? `solde de conges de ${m[1] ?? m[2]}` : null;
    },
  },
  // « Mes avis », puis « le dernier dit quoi ? ».
  {
    mots: seule(
      "(?:que dit |il dit quoi |qu est ce que dit )?(?:le )?dernier(?: avis)?(?: (?:dit|raconte|parle de|c est) quoi)?",
    ),
    apres: ["avis"],
    question: () => "dernier avis recu",
  },
  // « Le planning de samedi », puis « qui ferme ? » : ce jour-là, et non aujourd'hui (C15-907).
  {
    mots: seule(
      "qui (?:est ce qui )?(?:ouvre|ferme|commence|finit|termine|fait la (?:fermeture|ouverture)|arrive)(?: .+)?",
    ),
    apres: ["equipe_jour"],
    question: (a, m) =>
      a.quand &&
      !/(?<= )(?:ce soir|demain|aujourd|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|hier|le \d)/.test(m[0])
        ? `${m[0].replace(/^(?:(?:et|ok|oui|mais|donc|alors) )+/, "")} ${a.quand}`
        : null,
  },
  // « La semaine a été bonne ? », puis « et celle d'avant ? ».
  {
    mots: seule("(celle|celui|la semaine|le mois) (d avant|precedente?|d apres)"),
    apres: ["compte_rendu"],
    dite: /(?<= |^)(?:semaine|mois)(?= |$)/,
    ecrite: true,
    // Après une période finie, le recul part d'elle, comme pour les ventes : novembre après décembre (C19-501).
    question: (a, m) =>
      /(?<= |^)(?:derniere?|passee?|d avant|precedente?|20\d\d|\d\d\/\d\d)(?= |$|\/)/.test(a.quand)
        ? /^cel/.test(m[1]!)
          ? `et ${/semaine/.test(`${a.question} ${a.derniere ?? ""}`) ? "la semaine" : "le mois"} ${m[2]}`
          : null
        : /semaine/.test(`${a.question} ${a.derniere ?? ""}`)
          ? "compte rendu de la semaine derniere"
          : "compte rendu du mois dernier",
  },
  // « Combien de couverts hier ? », puis « et en euros ? » : les ventes.
  {
    mots: seule(
      "(?:ca fait combien |combien )?en (?:euros?|argent|ca|chiffre(?: d affaires)?|ventes)|(?:ca|cela) (?:fait|donne) combien (?:en euros|d argent|de ca|de chiffre)",
    ),
    apres: ["couverts"],
    question: avec("ca"),
  },
  // « Camille travaille quand ? », puis « elle fait combien d'heures ? » : les siennes, et non celles de l'équipe.
  {
    mots: seule(
      "(?:ca (?:lui )?fait |elle fait |il fait |elle a |il a )?combien (?:d |de )?heures?(?: (?:elle|il) (?:fait|a|travaille))?",
    ),
    apres: ["equipe_jour"],
    dite: /^(?:quand (?:est ce que )?)?(?!(?:on|je|tu|qui|equipe|tout|combien)(?= ))([a-z]{3,}) (?:travaille|bosse|est de service|commence|vient)(?= |$)/,
    ecrite: true,
    question: (a) => {
      const nom = /(?<= |^)([a-z]{3,}) (?:travaille|bosse|est de service|commence|vient)(?= |$)/.exec(
        a.derniere ?? a.question,
      )?.[1];
      return nom ? `heures de ${nom} ${a.quand}`.trim() : null;
    },
  },
  // « Combien de couverts à Noël l'an dernier ? », puis « et cette année je prévois combien ? » : ce jour, à venir.
  {
    mots: seule(
      "(?:cette annee|cette fois)(?: ci)? (?:je |on )?(?:prevois?|prevoit|attends?|attend|vais faire|va faire) combien|(?:je |on )(?:prevois|prevoit|attend\\w*) combien(?: cette annee)?",
    ),
    dite: /(?<= |^)(?:noel|reveillon|31 decembre|25 decembre|jour de l an|saint valentin|paques|fete des meres|14 juillet)(?= |$)/,
    ecrite: true,
    question: (a) => {
      const f =
        /(?<= |^)(noel|reveillon|31 decembre|25 decembre|jour de l an|saint valentin|paques|fete des meres|14 juillet)(?= |$)/.exec(
          `${a.question} ${a.derniere}`,
        )?.[1];
      return f ? `prevision du ca pour ${f}` : null;
    },
  },
  // « Quel jour j'ai fait le plus gros chiffre ? », puis « et le plus petit ? ».
  {
    mots: seule(
      "(?:le |la )?(?:plus (?:petite?|faible|basse?|mauvaise?)|pire|moins bonne?)(?: jour| journee| chiffre)?",
    ),
    apres: ["ventes_detail", "ca"],
    dite: /(?<= |^)(?:quel jour|quelle journee)(?= |$).*(?<= |^)(?:ai|a|avons) (?:fait|vendu|eu|encaisse)(?= |$)|(?<= |^)(?:meilleures?|plus grosses?) journees?(?= |$)/,
    ecrite: true,
    question: avec("ma pire journee"),
  },
  // « Quel est mon jour le plus calme ? », puis « je pourrais faire quoi ce jour-là ? ».
  {
    mots: seule(
      "(?:je |on )?(?:peux |peut |pourrais |pourrait |dois )?(?:faire|fais|fait) quoi(?: (?:ce jour la|pour (?:le |l )?(?:remplir|ameliorer)))?|(?:comment )?(?:le |l )?(?:remplir|ameliorer|animer)",
    ),
    apres: ["ventes_detail"],
    dite: /(?<= |^)(?:calme|creux|faible|pire|mort|moins bon)(?= |$)/,
    ecrite: true,
    question: () => "comment remplir un jour calme",
  },
  // « Les charges sans les salaires », puis « et avec ? ».
  {
    mots: seule("avec(?: les salaires| eux| tout)?|(?:et )?(?:salaires )?compris"),
    apres: ["charges"],
    dite: /(?<= |^)(?:sans|hors)(?= |$)/,
    ecrite: true,
    question: avec("total des charges"),
  },
  // « Le trimestre le plus rentable de 2025 », puis « et en 2024 ? » : le même classement (CA15-182).
  {
    mots: seule("(?:en |pour |de )?(20\\d\\d|l an dernier|l annee derniere|cette annee)"),
    apres: ["resultat"],
    dite: /(?<= |^)trimestres?(?= |$).*(?<= |^)(?:plus|moins|meilleur|pire|par)(?= |$)|(?<= |^)(?:meilleur|pire|par) trimestre/,
    ecrite: true,
    question: (_, m) => `le trimestre le plus rentable de ${m[1]}`,
  },
  // « Mon CA de la première quinzaine de décembre » se lit « du 1er au 15 » : « et la deuxième ? » va du 16 à la fin.
  {
    mots: seule("(?:la )?(?:deuxieme|seconde|2e|2eme|derniere)(?: quinzaine| moitie)?"),
    dite: /(?<= |^)quinzaine(?= |$)/,
    ecrite: true,
    question: (a) => {
      const m = QUINZAINE.exec(a.derniere ?? "") ?? QUINZAINE.exec(a.question);
      return m && `${m[1]}deuxieme quinzaine ${m[2]}`;
    },
  },
  // « Combien d'additions hier soir ? », puis « ça fait combien par table ? » : ALTAIR connaît les couverts, pas les tables.
  {
    mots: seule(
      "(?:soit |ca fait |c est )?(?:combien )?(?:par |la )(?:table|tete|client|personne|couvert)(?: en moyenne)?",
    ),
    apres: ["couverts"],
    question: avec("ticket moyen"),
  },
  // « Mes clients dépensent combien ? », puis « c'est mieux que le mois dernier ? ».
  {
    mots: seule(
      "(?:c est |c etait |ca fait )?(?:mieux|plus|moins|pire|pareil|moins bien)(?: que | qu )(?:le |l |la )?(mois dernier|an dernier|annee derniere|semaine derniere|mois d avant)",
    ),
    apres: ["couverts"],
    question: (a, m) =>
      `${/couverts?(?= |$)/.test(a.question) && !/ticket|panier|depens/.test(a.question) ? "couverts" : "ticket moyen"} ${a.quand || "ce mois ci"} par rapport ${/^(?:mois)/.test(m[1]!) ? "au" : /^an/.test(m[1]!) ? "a l" : "a la"} ${m[1]!.replace("mois d avant", "mois dernier")}`,
  },
  // « Prévision pour la Saint-Valentin », puis « il faut combien de serveurs ? » : ce jour-là, et non la semaine prochaine.
  {
    mots: seule(
      "(?:il (?:me |nous )?faut |il faudrait |j ai besoin de |je mets |on met |prevoir )?combien de (?:serveurs?|personnes?|monde|personnel|salaries?|gens)(?: (?:il )?(?:me |nous )?faut(?: il)?| prevoir| je mets)?",
    ),
    apres: ["prevision_ca"],
    question: (a) => (a.quand ? `combien de personnes il faut ${a.quand}` : null),
  },
  // « Quel plat se vend mal ? », puis « je l'enlève de la carte ? ».
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )?(?:dois |peux |devrais )?(?:l |le |la |les )?(?:enleve|enlever|retire|retirer|arrete|arreter|supprime|supprimer|garde|garder)(?: de la carte| du menu)?",
    ),
    apres: ["meilleures_ventes"],
    question: () => "retirer un plat qui se vend mal",
  },
  // « Le contrat de Lou finit quand ? », puis « je peux le renouveler ? » : la règle, et non les documents.
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )?(?:peux |peut |dois |comment )?(?:le |la )?(?:renouveler?|prolonger?|reconduire)",
    ),
    apres: ["equipe_jour"],
    dite: /(?<= |^)(?:contrats?|cdd)(?= |$)/,
    ecrite: true,
    question: () => "je peux renouveler un cdd",
  },
  // « On ouvre le 1er janvier ? », puis « ça me coûte plus cher en personnel ? » : la règle du jour férié.
  {
    mots: seule(
      "(?:est ce que )?(?:ca (?:me |nous )?coute|c est) (?:plus cher|plus|combien de plus)(?: (?:en |de |pour le )?(?:personnel|salaires?|l equipe))?",
    ),
    apres: ["prevision_ca", "equipe_jour"],
    dite: /(?<= |^)(?:noel|25 decembre|1er janvier|jour de l an|14 juillet|15 aout|feries?|8 mai|11 novembre|1er novembre)(?= |$)/,
    ecrite: true,
    question: () => "je dois payer double un jour ferie",
  },
  // « Combien de factures à payer ? », puis « je peux la payer plus tard ? » : ce que coûte un retard.
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )?(?:peux|peut) (?:la |le |les )?(?:payer|regler) (?:plus tard|en retard|apres)",
    ),
    apres: ["a_payer", "tresorerie"],
    question: () => "je risque quoi si je paye une facture en retard",
  },
  // « Combien j'ai gagné samedi ? », « et dimanche ? », puis « la différence ? » : les deux jours comparés (C15-1178).
  {
    mots: seule(
      "(?:et )?(?:(?:c est |ca fait )?(?:quoi |quelle |combien (?:de |d )?)?(?:est )?(?:la |l |une )?(?:difference|ecart))(?: entre les deux)?(?: en (?:pourcentage|pour ?cent|%))?",
    ),
    apres: ["ca", "couverts", "resultat"],
    question: (a) =>
      // Un produit ou un service nommé garde sa réponse : le total des deux jours répondrait à autre chose.
      a.quand &&
      a.avantCelle &&
      !a.contre &&
      !a.produit &&
      !/(?<= |^)(?:midi|soir|matin|terrasse|emporter|livraison|salle|bar)(?= |$)/.test(`${a.question} ${a.derniere}`)
        ? `${a.sujets[0] === "resultat" ? "resultat" : a.sujets[0] === "ca" ? "ca" : "couverts"} ${a.quand} par rapport a ${sansDe(a.avantCelle)}`
        : null,
  },
  // « Mon dernier avis dit quoi ? », puis « et l'avant-dernier ? » : la page les montre tous.
  {
    mots: seule("(?:et )?(?:l |le |celui d )?(?:avant dernier|avant|precedent|deuxieme|suivant)(?: avis)?"),
    apres: ["avis"],
    question: () => "mes derniers avis",
  },
  // « Quelle heure est la plus chargée ? », puis « et la plus vide ? ».
  {
    mots: seule(
      "(?:et )?(?:la |le |l heure |l heure la )?(?:plus|moins) (?:vide|creuse|calme|morte|faible|chargee?|pleine?)",
    ),
    apres: ["ventes_detail"],
    dite: /(?<= |^)heures?(?= |$)/,
    ecrite: true,
    question: (a, m) =>
      `heure la plus ${/moins (?:vide|creuse|calme|morte|faible)|plus (?:chargee?|pleine?)/.test(m[0]) ? "forte" : "calme"} ${a.quand}`.trim(),
  },
  // « Combien de congés reste à Yanis ? », puis « il peut les prendre en janvier ? » : la demande de congé.
  {
    mots: seule(
      "(?:et )?(?:est ce qu )?(?:il|elle|on|je) (?:peut|peux|pourrait|a le droit de) (?:les |en )?(?:prendre|poser|refuser|reporter)(?: .+)?",
    ),
    apres: ["absences"],
    dite: /(?<= |^)conges?(?= |$)/,
    ecrite: true,
    question: () => "comment valider une demande de conge",
  },
  // « Combien d'œufs achetés ? », puis « à quel prix ? », « c'est moins cher ailleurs ? » : le prix de ce produit.
  {
    mots: seule(
      "(?:et )?(?:(?:a )?quel prix|(?:c est |il y a )?moins chere? ailleurs|(?:je (?:les |l )?ai )?payee?s? combien)",
    ),
    apres: ["achats", "prix_produit"],
    question: (a) => {
      const lu = (t: string) => ACHETE.exec(t);
      const x = lu(a.derniere ?? "") ?? lu(a.question);
      const nom = x?.[2] ?? x?.[1];
      return nom && !/^(?:factures?|fournisseurs?|commandes?|mois|semaine)$/.test(nom) ? `prix de ${nom}` : null;
    },
  },
  // « Les ventes de desserts marchent bien ? », puis « comment en vendre plus ? » : ce produit.
  {
    mots: seule("(?:et )?comment (?:je peux |faire pour )?(?:en )?vendre (?:plus|davantage|mieux)"),
    apres: VENTES,
    question: (a) => (a.produit ? `vendre plus de ${a.produit}` : null),
  },
  // « On a trop de réservations », puis « je peux en refuser ? ».
  {
    mots: seule("(?:et )?(?:est ce que )?(?:je peux|on peut|comment) (?:en |les |la )?(?:refuser|bloquer|limiter)"),
    apres: ["reservations"],
    question: () => "refuser une reservation",
  },
  // « Combien chez Metro ? », puis « et chez les autres ? » : tous les fournisseurs.
  {
    mots: seule("(?:et )?(?:chez |pour |avec )?(?:les |mes )?autres(?: fournisseurs)?"),
    apres: ["achats", "a_payer"],
    question: (a) => `achats par fournisseur ${a.quand}`.trim(),
  },
  // « Suis-je dans les clous côté hygiène ? », puis « il manque quoi ? » : les contrôles, et non le stock.
  {
    mots: seule(
      "(?:et )?(?:il (?:me )?manque quoi|qu est ce qu(?:i| il) (?:me )?manque|quoi (?:me )?manque|je dois faire quoi)",
    ),
    apres: ["haccp"],
    question: () => "controles haccp manquants",
  },
  // « Fais-moi un planning », puis « avec moins de monde ».
  {
    mots: seule("(?:et |mais )?(?:avec )?moins (?:de |d )(?:monde|personnes?|heures|gens|salaries)"),
    apres: ["planning_propose"],
    question: () => "alleger le planning",
  },
  // « Mes ventes baissent », puis « que faire ? » : des gestes de vente, et non la liste des tâches.
  {
    mots: seule(
      "(?:et |alors |du coup )?(?:que faire|je fais quoi|on fait quoi|quoi faire|comment (?:faire|remonter|reagir)|tu (?:me )?conseilles quoi)",
    ),
    apres: VENTES,
    dite: /(?<= |^)(?:baiss\w*|chut\w*|diminu\w*|recul\w*|moins|mauvais\w*|faible)(?= |$)/,
    ecrite: true,
    question: () => "comment vendre plus",
  },
  // « Le meilleur jour pour fermer ? », puis « et le moins cher ? » : le jour le plus calme, et non le prix d'un produit.
  {
    mots: seule("(?:et )?(?:le |la )?(?:moins chere?|plus rentable|moins risquee?)"),
    apres: ["ventes_detail"],
    dite: /(?<= |^)jours?(?= |$).*(?<= )ferm\w*(?= |$)/,
    ecrite: true,
    question: () => "quel jour est le plus calme",
  },
  // « Quel jour les livraisons arrivent ? », puis « et le poisson ? » : la même question, sur ce produit.
  {
    mots: seule("(?:et )?(?:pour )?(?:le |la |les |l |du |des )(\\w+)"),
    apres: ["livraisons"],
    dite: /(?<= |^)(?:arriv\w*|livr\w*)(?= |$)/,
    ecrite: true,
    question: (_, m) => (LIVRABLE.test(m[1]!) ? `livraisons de ${m[1]}` : null),
  },
  // « Quel est mon meilleur mois ? », puis « et le pire ? ».
  {
    mots: seule(
      "(?:quel est |c est quoi |c est lequel )?(?:le |la )?(meilleure?|pire|plus (?:forte?|faible|calme|mauvais))(?: mois)?",
    ),
    apres: ["ventes_detail"],
    dite: /(?<= |^)(?:meilleur|pire|plus \w+) mois(?= |$)/,
    ecrite: true,
    question: (a, m) => `quel est mon ${/meilleur|fort/.test(m[1]!) ? "meilleur" : "pire"} mois ${a.quand}`.trim(),
  },
  // « Le CA de lundi et mardi dernier », puis « ça fait combien d'écart ? » : ces deux jours comparés (CA15-135).
  {
    mots: seule(
      "(?:ca |cela )?(?:fait|donne) (?:quel |une? |combien (?:de |d )?)(?:ecart|difference)|(?:quel(?:le)? est )?(?:l |la |quel(?:le)? )?(?:ecart|difference)(?: entre les deux| de combien)?|(?:tu peux )?compare(?:r)? les deux|lequel est le (?:meilleur|mieux)|(?:c est )?lequel (?:le |a ete le )?(?:meilleur|mieux)",
    ),
    apres: ["ca", "couverts"],
    question: (a) => {
      const m = DEUX_DITS.exec(a.derniere ?? "");
      return m
        ? `compare ${/couvert/.test(a.derniere!) ? "les couverts de " : ""}${m[1]}${m[2] ?? m[4] ?? ""} et ${m[3]}${m[4] ?? ""}`
        : null;
    },
  },
  // « Résultat du comptable pour novembre », puis « et ton estimation ? » ; et l'inverse (C19-312).
  {
    mots: TON_ESTIMATION,
    apres: ["resultat"],
    question: avec("resultat estime"),
  },
  {
    mots: seule("(?:(?:selon|d apres|chez|pour|celui (?:de|du)) )?(?:le |mon |du )?comptable|en comptabilite"),
    apres: ["resultat"],
    question: avec("resultat net du comptable"),
  },
  // « Mes charges », « mon résultat », puis « et par rapport à novembre ? » : la même chose, comparée.
  {
    mots: seule("(?:compare\\w* (?:a|au|avec)|par rapport (?:a|au|aux)|contre) (.+)"),
    apres: ["charges", "resultat"],
    question: (a, m) =>
      `${a.sujets[0] === "charges" ? "charges" : "resultat"} ${duMois(a.quand || "ce mois")} par rapport ${/^(?:mois|meme mois)/.test(m[1]!) ? "au" : "a"} ${m[1]}`,
  },
  // « Combien d'heures sup ce mois-ci ? », puis « ça coûte combien ? ».
  {
    mots: seule(
      "(?:et )?(?:ca |elles? |cela )?(?:me |nous )?(?:coute(?:nt)?|a coute|fait) combien(?: d argent| en euros)?|combien (?:ca |elles? )?(?:me |nous )?coute(?:nt)?",
    ),
    apres: ["absences", "personnel"],
    dite: /(?<= |^)(?:heures? sup\w*|supplementaires?)(?= |$)/,
    ecrite: true,
    question: (a) => `combien coutent mes heures sup ${a.quand}`.trim(),
  },
  // « Combien de salariés j'ai ? », puis « combien en CDI ? ».
  {
    mots: seule(
      "(?:et )?(?:combien )?(?:sont |en |au |a |de |d )*(cdi|cdd|extras?|apprentis?|temps partiel|temps plein)",
    ),
    apres: ["equipe_jour"],
    dite: /^combien .*(?<= )(?:salaries|employes|personnes|gens|monde)(?= |$)|effectif/,
    ecrite: true,
    question: (_, m) => `combien de salaries en ${m[1]}`,
  },
  // « Montre-moi mes ventes jour par jour », puis « quelle est la meilleure ? » : la meilleure de ces journées.
  {
    mots: seule(
      "(?:quelle? est |c est quoi |c est quand )?(?:la |le )?(meilleure?|pire|plus (?:forte?|faible|calme))(?: journee| jour)?",
    ),
    apres: ["ventes_detail"],
    dite: /(?<= |^)(?:jour par jour|chaque jour|par jour)(?= |$)/,
    question: (a, m) => `${/pire|faible|calme/.test(m[1]!) ? "pire" : "meilleure"} journee ${a.quand}`.trim(),
  },
  // « L'évolution du chiffre sur 6 mois », puis « quel est le pire ? » : le plus faible de ces mois.
  {
    mots: seule(
      "(?:quel(?:le)? est |c est quoi |c est lequel |lequel est )?(?:le |la )?(?:mois (?:le )?)?(meilleure?|pire|plus (?:forte?|faible|calme|mauvais))(?: mois)?",
    ),
    apres: ["ca", "ventes_detail"],
    dite: /(?<= |^)(?:mois par mois|par mois|(?:sur |des |les )(?:\d+ )?(?:derniers )?mois|\d+ (?:derniers )?mois)(?= |$)/,
    question: (a, m) =>
      a.quand ? `quel mois a ete le ${/meilleur|fort/.test(m[1]!) ? "meilleur" : "plus calme"} ${a.quand}` : null,
  },
  // « Décembre est meilleur que novembre ? », puis « de combien en pourcentage ? » : la comparaison, et non le chiffre seul.
  {
    mots: seule("(?:de )?combien(?: (?:en )?(?:pourcentage|pour cent|%|euros))?|(?:en )?pourcentage"),
    apres: ["ca"],
    question: (a) => (a.quand && a.contre ? `ca ${a.quand} par rapport a ${a.contre}` : null),
  },
  // « Ventes de la semaine dernière jour par jour », puis « quel jour était le meilleur ? » : ces jours-là.
  {
    mots: seule(
      "(?:quel (?:jour )?(?:a ete |etait |est )?|(?:c est |c etait )?)(?:le |la )?(?:jour |journee )?(?:le |la )?(?:plus (?:fort|forte|faible|calme|bas|gros)|meilleure?|pire)(?: jour| journee)?",
    ),
    dite: /(?<= |^)jour par jour(?= |$)/,
    apres: ["ventes_detail"],
    question: pareil,
  },
  // « Le résultat de novembre », puis « et octobre c'était mieux ? » : le même chiffre, comparé.
  {
    mots: seule(
      `(${UN_MOIS}) (?:c est |c etait |etait |est |a ete )(?:mieux|meilleure?|pire|plus (?:haut|bas|fort)|moins (?:bien|bon))`,
    ),
    apres: Object.keys(NOMS_COMPARES) as IntentionId[],
    question: (a, m) => (a.quand ? `${NOMS_COMPARES[a.sujets[0]!]} de ${m[1]} par rapport a ${a.quand}` : null),
  },
  // « Les ventes du 24 décembre l'an dernier », puis « et du 31 ? » : le même mois de la même année.
  {
    mots: seule("(?:le |du |au |celles? du |celui du )(\\d{1,2}|1er)"),
    question: (a, m) => {
      const date = /^le \d{2}(\/\d{2}\/\d{4})$/.exec(a.quand)?.[1];
      const jour = parseInt(m[1]!, 10);
      return date && jour >= 1 && jour <= 31 ? `et le ${String(jour).padStart(2, "0")}${date}` : null;
    },
  },
  // « Chez qui j'achète le plus ? », puis « combien par mois ? » : ces achats, et non le résultat.
  {
    mots: seule("(?:ca fait )?combien par mois|par mois(?: c est combien| ca fait combien)?"),
    apres: ["achats"],
    question: () => "achats des 12 derniers mois",
  },
  // « Ventes du 1er au 15 novembre », puis « et du 16 au 30 ? » : toujours novembre.
  {
    mots: seule("(?:du )?(\\d{1,2}|1er) au (\\d{1,2})"),
    question: (a, m) => {
      const mois = new RegExp(` au \\d{1,2} ((?:${UN_MOIS})(?: 20\\d\\d)?)$`).exec(a.quand)?.[1];
      return mois ? `et du ${m[1]} au ${m[2]} ${mois}` : null;
    },
  },
  // « Mon ticket moyen a baissé ? », puis « de combien ? » : la même réponse, qui donne l'écart.
  {
    mots: seule("(?:de )?combien(?: (?:en )?(?:pourcentage|pour cent|%))?|(?:en )?pourcentage"),
    dite: /(?<= |^)(?:augmente\w*|baisse\w*|monte\w*|grimpe\w*|progresse\w*|recule\w*|diminue\w*|hausse)(?= |$)/,
    ecrite: true,
    apres: ["couverts", "marge", "resultat", "charges", "personnel", "matiere", "achats"],
    question: (a) => a.derniere || a.question,
  },
  // « Combien samedi soir ? », puis « c'était mieux que le samedi d'avant ? » : samedi soir, déjà comparé au précédent.
  {
    mots: seule(
      "(?:c est |c etait |est ce que c etait |on a fait )?(?:mieux|plus|moins bien|moins|pire) (?:que|qu) (?:le |la |l )?(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|semaine|mois) (?:d avant|precedente?)",
    ),
    apres: ["ca", "couverts"],
    question: (a, m) => (new RegExp(`(?<= |^)${m[1]!}(?= |$)`).test(a.derniere ?? a.question) ? a.question : null),
  },
  // « Ventes du 14 juillet », puis « c'était mieux que l'année d'avant ? » : un an plus tôt, et non la semaine d'avant.
  {
    mots: seule(
      "(?:est ce que )?(?:c est |c etait |on a fait |j ai fait )?(?:mieux|plus|moins bien|moins|pire) (?:que|qu) (?:a )?l (?:an|annee) (?:d avant|derniere?|passee?|precedente?)",
    ),
    apres: ["ca", "couverts"],
    question: (a) =>
      / par rapport /.test(a.question) || !a.quand
        ? null
        : `${a.sujets[0] === "couverts" ? "couverts" : a.produit ? `ventes de ${a.produit}` : "ca"} ${duMois(a.quand)} par rapport a l an dernier`,
  },
  // « Combien d'heures a fait le chef ? », puis « et le second ? » : le même compte, pour cet autre poste.
  {
    mots: seule(
      "(?:et )?(?:(?:pour|celles?) )?(?:le |la |les |l |mon |ma |mes |du |de la |des )(\\w+(?: (?:de|d) \\w+)?)",
    ),
    apres: ["absences", "personnel"],
    dite: /(?<= |^)heures?(?= |$)(?! sup)/,
    question: (a, m) => (posteNomme(m[1]!) ? `combien d heures a fait le ${m[1]} ${a.quand}`.trim() : null),
  },
  // « Le planning de demain », puis « qui est en cuisine ? » : ce même jour.
  {
    mots: seule(
      "(?:qui (?:est|sera|bosse|travaille) |c est qui |et )(?:prevue? )?((?:en |au |a la )(?:cuisine|salle|bar|plonge)|le (?:matin|midi|soir))",
    ),
    apres: ["equipe_jour"],
    question: (a, m) => {
      // « Qui était en salle samedi ? », puis « et en cuisine ? » : la suite sur le passé, plus bas.
      if (/^qui (?:etait|etaient|a|ont) /.test(a.question)) return null;
      // « Qui travaille samedi soir ? », puis « et en cuisine ? » : toujours le soir.
      const moment = /(?<= |^)(?:matin|midi|soir)(?= |$)/;
      const avant = moment.test(`${m[1]} ${a.quand}`) ? "" : (moment.exec(a.question)?.[0] ?? "");
      return a.quand ? `qui travaille ${m[1]} ${a.quand} ${avant}`.trim() : null;
    },
  },
  // « Mes charges de novembre », puis « pourquoi ça a augmenté ? » : les charges, et non les ventes.
  {
    mots: seule(
      "pourquoi (?:ca |c |elles? |ils? )?(?:a |ont |est |sont )?(?:augmente\\w*|monte\\w*|plus (?:eleve\\w*|haut\\w*|cher\\w*))",
    ),
    apres: ["charges"],
    question: (a) => `quelles charges ont augmente ${a.quand}`.trim(),
  },
  // « Mes salaires de novembre », « et octobre ? », puis « pourquoi c'est plus haut ? » : ces deux mois l'un contre l'autre.
  {
    mots: seule(
      "pourquoi (?:c |ca |il |elle )?(?:est |a |c est )?(?:plus|moins|augmente\\w*|monte\\w*|baisse\\w*)(?: (?:que ca|haute?s?|eleve\\w*|cher\\w*|bas\\w*|faible))?|(?:c est|ca fait) (?:plus|moins) (?:haut|cher|eleve|bas)?",
    ),
    apres: ["personnel"],
    question: (a) =>
      a.quand && a.avantCelle ? `masse salariale ${duMois(a.quand)} comparee a ${sansDe(a.avantCelle)}` : null,
  },
  // « Combien d'heures en tout la semaine dernière ? », puis « c'est plus que la semaine d'avant ? » : des heures encore.
  {
    mots: seule("(?:c est |on a fait )?(?:plus|moins|mieux|pareil|autant)(?: ou moins)? (?:que |qu )(.+)"),
    apres: ["absences", "personnel"],
    dite: /(?<= |^)heures?(?= |$)(?! (?:d ouverture|de fermeture))(?!.* sup)/,
    ecrite: true,
    question: (a, m) => (a.quand ? `combien d heures en tout ${a.quand} par rapport a ${m[1]}` : null),
  },
  // « J'ai assez de monde pour samedi ? », puis « et dimanche ? ».
  {
    mots: seule(`(?:pour |le )?(${JOURS.join("|")}|demain|ce soir|ce week end)(?: prochain)?`),
    dite: /(?<= |^)assez (?:de |d )(?:monde|personnel|equipe|serveurs?|bras)(?= |$)/,
    ecrite: true,
    question: (_, m) => `est ce que j ai assez de monde pour ${m[1]}`,
  },
  // « Clients le samedi soir en novembre », puis « et le midi ? », « et le vendredi ? », « et le vendredi soir ? ».
  {
    mots: seule(
      `(?:celui |celle |ceux )?(?:pour |sur |de |du |le |les |en |au )*(?:(${JOURS.join("|")}|week end|semaine)s?)?(?: ?(?:le )?(midi|soir))?`,
    ),
    apres: ["ca", "couverts"],
    dite: UN_SERVICE_CES_JOURS,
    ecrite: true,
    question: (a, m) => {
      const ecrite = a.derniere && UN_SERVICE_CES_JOURS.test(a.derniere) ? a.derniere : a.question;
      if ((!m[1] && !m[2]) || AUTRE_COMPTE.test(ecrite)) return null;
      // Deux jours ou deux services déjà nommés : on ne sait pas lequel changer.
      if ((ecrite.match(JOURS_DE_CE_SERVICE) ?? []).length > 1 || /(?<= |^)midi .*soir|soir .*midi/.test(ecrite))
        return null;
      const service = m[2] ? ecrite.replace(/(?<= |^)(?:midi|soir)s?(?= |$)/, m[2]) : ecrite;
      return m[1] ? service.replace(JOURS_DE_CE_SERVICE, m[1] === "semaine" ? "en semaine" : `le ${m[1]}`) : service;
    },
  },
  // « Combien de cafés par jour ? », puis « et en semaine ? », « et le samedi ? » : le même produit, ces jours-là.
  {
    mots: seule(`(?:pour |sur )?(?:(?:le|les) (${JOURS.join("|")}|week end)s?|en semaine)`),
    apres: ["ca", "meilleures_ventes"],
    question: (a, m) =>
      a.produit
        ? `combien de ${a.produit} je vends ${m[1] ? `le ${m[1]}` : "en semaine"} ${UN_MOIS_OU_PLUS.test(a.quand) ? a.quand : ""}`.trim()
        : null,
  },
  // « CA du jeudi soir en novembre », puis « et combien de couverts ? », « et le ticket moyen ? » : les mêmes soirs.
  {
    mots: seule("(?:ca fait )?(?:combien de |le |les |mon |ma )?(couverts|clients|ticket moyen|panier moyen|ca)"),
    apres: ["ca", "couverts"],
    dite: UN_SERVICE_CES_JOURS,
    ecrite: true,
    question: (a, m) => {
      const ecrite = a.derniere && UN_SERVICE_CES_JOURS.test(a.derniere) ? a.derniere : a.question;
      const jours = ecrite.match(JOURS_DE_CE_SERVICE) ?? [],
        service = /(?<= |^)(?:(?:du |le |au )?midi|(?:du |le |au )?soir)s?(?= |$)/.exec(ecrite);
      if (jours.length !== 1 || !service || AUTRE_COMPTE.test(ecrite)) return null;
      // Tout ce qui suit la mesure reste : les jours, le service et la période.
      const reste = ecrite.slice(Math.min(ecrite.indexOf(jours[0]!), service.index)).replace(/^(?:du|des|les) /, "le ");
      return `${m[1]!.replace(/ moyen$/, "")} moyen ${reste.replace(/^(le [a-z]+?)s /, "$1 ")}`;
    },
  },
  // « Ma meilleure semaine de l'année », puis « et la pire ? » : l'autre bout du même classement.
  {
    mots: seule("(?:(?:c est |quelle est )?(?:la |ma |le )?)(pire|moins bonne?|plus (?:faible|calme|mauvaise?))"),
    apres: ["ca", "ventes_detail"],
    dite: /(?<= |^)(?:meilleures?|plus (?:grosses?|fortes?)) semaines?(?= |$)/,
    ecrite: true,
    question: (a) => `ma pire semaine ${duMois(a.quand)}`.trim(),
  },
  // « CA prévu en février », puis « ce sera mieux que cette année ? » : la prévision face aux ventes d'un an avant (CA15-142).
  {
    mots: seule(
      "(?:est ce que )?(?:ce |ca |cela )(?:sera|va etre|fera|serait) (?:mieux|plus|moins|moins bien|meilleur|pire|autant|pareil)(?: (?:que|qu)(?: (?:l |en )?(?:cette annee|an dernier|an passe|annee derniere|annee passee|celui de cette annee|20\\d\\d))?)?",
    ),
    apres: ["prevision_ca"],
    question: (a) => (a.quand ? `ca prevu ${a.quand} par rapport a l an dernier` : null),
  },
  // « Achats de décembre », puis « chez la boucherie ? » : sans « et », la suite est la même.
  {
    mots: /^(chez (?!quel|qui|moi|nous)(?:le |la |l |les )?[a-z]{3,}(?: [a-z]{3,})?)$/,
    apres: ["achats", "a_payer", "livraisons"],
    question: (_, m) => `et ${m[1]}`,
  },
  // « TVA collectée en novembre », puis « et récupérée ? » : celle des achats.
  {
    mots: seule("(?:la |celle )?(?:recuperee?|recuperable|deductible|deduite|(?:de |sur )(?:mes |les )?achats)"),
    apres: ["tva"],
    question: avec("tva recuperable"),
  },
  // « Quel vin se vend le mieux ? », puis « à combien ? » : son prix de vente.
  {
    mots: seule("(?:je le vends |on le vend |il est vendu )?a (?:combien|quel prix)"),
    apres: ["ca", "meilleures_ventes"],
    question: (a) => (a.produit ? `prix de vente du ${a.produit}` : null),
  },
  // « Mon pire dimanche », puis « et mon meilleur ? » : le même jour de la semaine.
  {
    mots: seule("(?:mon |le |la |ma )?(meilleure?|pire)"),
    apres: ["ca", "ventes_detail"],
    dite: new RegExp(`(?<= |^)(?:meilleur|pire|plus (?:gros|faible|fort)) (?:${JOURS.join("|")})(?= |$)`),
    ecrite: true,
    question: (a, m) => {
      const jour = new RegExp(`(?<= |^)(?:${JOURS.join("|")})(?= |$)`).exec(`${a.derniere ?? ""} ${a.question}`)?.[0];
      // « Mon meilleur samedi soir » : encore le soir.
      const service = /(?<= |^)(?:midi|soir)(?= |$)/.exec(`${a.derniere ?? ""} ${a.question}`)?.[0];
      return `mon ${m[1]!.replace(/e$/, (e) => (m[1] === "pire" ? e : ""))} ${jour}${service ? ` ${service}` : ""} ${a.quand}`.trim();
    },
  },
  // « CA depuis le début du mois », puis « et à la même date le mois dernier ? » : la même durée des deux côtés.
  {
    mots: seule(
      "(?:a la meme date|au meme (?:jour|moment|stade)|a la meme (?:periode|epoque)) (?:du |le )?(mois dernier|mois d avant)",
    ),
    apres: ["ca", "couverts", "resultat"],
    question: (a) => `${sujetDesJours(a)} de ce mois par rapport au mois dernier`,
  },
  // « Quelle part du CA vient des boissons ? », puis « et des desserts ? » : encore une part.
  {
    mots: seule("(?:de |des |du |les |la |le )([a-z]{4,}(?: [a-z]{3,})?)"),
    apres: ["ca"],
    dite: /(?<= |^)(?:quelle part|quel pourcentage|quelle proportion) (?:de |du |des )(?:mes |mon )?(?:ca|chiffre|ventes)(?= |$).*(?<= |^)(?:vien\w*|provien\w*|fait|font|represente\w*)(?= |$)/,
    ecrite: true,
    question: (_, m) => (seulementPeriode(m[1]!) ? null : `quelle part du ca vient des ${m[1]}`),
  },
  // « Qui est mon plus gros fournisseur ? », puis « il me coûte combien par mois ? ».
  {
    mots: seule(
      "(?:il |elle |ca |lui )?(?:me |nous )?(?:coute|revient)(?: a)? combien(?: par mois| le mois dernier)?|combien (?:il |elle )(?:me |nous )?coute(?: par mois)?",
    ),
    dite: /(?<= |^)(?:plus gros|principal|premier|meilleur) fournisseur(?= |$)/,
    ecrite: true,
    question: () => "quel fournisseur coute le plus le mois dernier",
  },
  // « Je peux investir 20 000 euros ? », puis « et 50 000 ? ».
  {
    mots: seule("(?:avec |si c est |pour )?(\\d{3,})(?: ?€| euros?)?"),
    apres: ["tresorerie"],
    dite: /(?<= |^)(?:investi\w*|achete\w*|depense\w*|mettre) .*\d{3,}/,
    ecrite: true,
    question: (_, m) => `je peux investir ${m[1]} euros`,
  },
  // « Les avis de la semaine », puis « les mauvais seulement ? ».
  {
    mots: seule("(?:seulement |juste |que )?les (?:mauvais|negatifs)(?: avis)?(?: seulement| uniquement)?"),
    apres: ["avis"],
    question: () => "mes mauvais avis",
  },
  // « Et les samedis ? », puis « contre le dimanche ? » : les deux jours sur la même période.
  {
    mots: seule(`(?:contre|et contre|par rapport a|par rapport au|face a|face au) (?:le |les )?(${JOURS.join("|")})s?`),
    apres: ["ca", "couverts", "personnel", "resultat", "ventes_detail"],
    question: (a, m) => {
      const jour = new RegExp(`(?<= |^)(?:le|les|du|des|un) (${JOURS.join("|")})s?(?= |$)`).exec(
        `${a.derniere ?? ""} ${a.question}`,
      )?.[1];
      return jour && jour !== m[1] ? `${sujetDesJours(a)} le ${jour} contre le ${m[1]} ${a.quand}`.trim() : null;
    },
  },
  // « CA de novembre », puis « et les samedis ? », puis « et le week-end ? » : toujours novembre.
  {
    mots: seule(`(?:pour |sur )?(?:le|les) (${JOURS.join("|")}|week end)s?`),
    apres: ["ca", "couverts", "personnel", "resultat"],
    question: (a, m) =>
      UN_MOIS_OU_PLUS.test(a.quand) && !AUTRE_COMPTE.test(`${a.question} ${a.derniere ?? ""}`)
        ? `${sujetDesJours(a)} moyen le ${m[1]} ${a.quand}`
        : null,
  },
  // « Combien d'heures sup ? », puis « qui en fait le plus ? » : les heures sup, et non toutes les heures.
  {
    mots: seule("(?:c est )?qui (?:en )?(?:a |fait )?(?:en )?(?:fait )?le (plus|moins)"),
    dite: /(?<= |^)heures? sup/,
    ecrite: true,
    question: (a, m) => `qui fait le ${m[1]} d heures sup ${a.quand}`.trim(),
  },
  // « Mes charges fixes », puis « et sans le loyer ? » : encore les charges fixes.
  {
    mots: seule("(?:sans|hors) (?:compter )?(?:le |la |les |l )?(.+)"),
    apres: ["charges"],
    dite: /(?<= |^)(?:charges?|couts?|frais) fixes?(?= |$)/,
    question: (a, m) =>
      `mes charges fixes ${a.quand || (/par mois/.test(`${a.question} ${a.derniere ?? ""}`) ? "par mois" : "")} hors ${m[1]}`.replace(
        / +/g,
        " ",
      ),
  },
  // « Mon CA moyen par jour ce mois-ci », puis « et le mois dernier ? » : la moyenne encore.
  {
    mots: seule("(?:pour |en )?(.+)"),
    apres: ["ca"],
    dite: /(?<= |^)(?:ca|chiffre d affaires) (?:\w+ )?moyen (?:par|a la|de la) (?:jour|journee|semaine|mois)(?= |$)/,
    question: (_, m) => (seulementPeriode(m[1]!) ? `ca moyen par jour ${m[1]}` : null),
  },
  // « Je gagne de l'argent le lundi ? », puis « je devrais fermer ce jour-là ? », « je ferme ce jour-là ? ».
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )(?:ferme|arrete d ouvrir)(?: ce jour(?: la)?)?|(?:est ce que )?(?:je |on |il )?(?:devrais|dois|devrait|doit|faut|peux|vaut mieux)(?: je| t il| on)? (?:le )?fermer(?: ce jour(?: la)?| ce jour ci)?",
    ),
    dite: new RegExp(`(?<= |^)(?:le|du|les|des) (${JOURS.join("|")})s?(?= |$)`),
    ecrite: true,
    question: (a) =>
      `est ce que je dois fermer le ${new RegExp(`(?:le|du|les|des) (${JOURS.join("|")})`).exec(`${a.derniere} ${a.question}`)![1]}`,
  },
  // « Qui n'a pas signé son contrat ? », puis « je risque quoi ? ».
  {
    mots: seule(
      "(?:sinon )?(?:je |on |ca )?(?:risque|risques) quoi|(?:c est )?(?:grave|risque)|quel(?:le)? (?:est le |est la )?(?:risque|amende)",
    ),
    dite: /(?<= |^)sign\w+ (?:\w+ ){0,2}contrats?(?= |$)|(?<= |^)contrats? (?:\w+ ){0,4}(?:sign\w+|signature)(?= |$)/,
    ecrite: true,
    question: () => "un salarie travaille et son contrat n est pas signe",
  },
  // « Comment réduire ma masse salariale ? », puis « et sans virer personne ? ».
  {
    mots: seule("sans (?:virer|licencier|renvoyer)(?: personne| quelqu un)?"),
    dite: /(?<= |^)(?:masse salariale|personnel|salaires?|equipe)(?= |$)/,
    ecrite: true,
    question: () => "reduire la masse salariale sans licencier",
  },
  // « Bilan de mars », « comparé à avril », puis « lequel est le mieux ? » : ces deux mois, départagés.
  {
    mots: seule(
      "(?:lequel|laquelle)(?: des deux)? (?:est|a ete|etait) (?:le |la )?(?:mieux|meilleure?|pire|moins bon(?:ne)?|plus (?:fort|faible)e?)",
    ),
    apres: ["ca", "resultat"],
    question: (a) =>
      a.contre && a.quand ? `${a.sujets[0] === "ca" ? "ca" : "resultat"} ${a.quand} par rapport a ${a.contre}` : null,
  },
  // « Et l'an dernier ? », puis « c'est mieux ? » : les deux périodes comparées, et non le chiffre du mois.
  {
    mots: seule(
      "(?:est ce que )?(?:c est|c etait|on est|je suis) (?:beaucoup |bien )?(?:mieux|meilleur|moins bien|pire|moins bon)(?: qu avant| maintenant)?",
    ),
    apres: ["ca", "resultat"],
    question: (a) => {
      const quoi = a.sujets[0] === "ca" ? "ca" : "resultat";
      // « CA de novembre », « et octobre ? », puis « donc c'est mieux ? » : ces deux mois.
      const anPasse = /an dernier|annee derniere|^(?:en |l )?(?:annee )?20\d\d$/.test(a.quand);
      if (anPasse) return `${quoi} de cette annee par rapport a l an dernier`;
      const autre = a.contre ? null : a.avantCelle?.replace(/^(?:de |du |en )(?!\d)/, "");
      return `${quoi} ${a.quand} par rapport a ${autre && autre !== a.quand ? autre : "la periode d avant"}`;
    },
  },
  // « Mon objectif du mois », puis « j'y suis à combien de pour cent ? ».
  {
    mots: seule(
      "(?:j y suis |on y est |j en suis |on en est |je suis |on est |c est |ca fait )?(?:a )?(?:combien (?:de |en |d )?|quel |en )?(?:pour ?cent|pourcentage|%)",
    ),
    apres: ["objectif"],
    question: () => "objectif du mois en pourcentage",
  },
  // « Je dois combien à mes fournisseurs ? », puis « et lequel en premier ? ».
  {
    mots: seule(
      "(?:lequel|laquelle|qui|je paye (?:qui|lequel|laquelle)|par (?:qui|lequel|laquelle)(?: je commence)?)(?: (?:je (?:paye|regle|dois payer)))?(?: (?:en premier|d abord|en priorite))?",
    ),
    apres: ["a_payer"],
    question: () => "quelle facture payer en premier",
  },
  // « Quelle part vient des boissons ? », puis « et de la nourriture ? » : la même répartition des ventes.
  {
    mots: seule(
      "(?:et )?(?:de |des |du |la |le |les |en |pour )*(?:nourriture|boissons?|solide|liquide|plats|alcools?)",
    ),
    apres: ["ca"],
    dite: /(?<= |^)(?:part|pourcentage|proportion|pour cent|%)(?= |$).*(?<= )(?:boissons?|nourriture|alcools?|plats)(?= |$)/,
    ecrite: true,
    question: (a) => `quelle part de mon ca vient des boissons ${a.quand}`.trim(),
  },
  // « Combien de pertes cette semaine ? », puis « qu'est-ce qu'on a jeté le plus ? » : la même semaine.
  {
    mots: seule(
      "(?:qu est ce qu(?:e | )(?:on|j|je) (?:a|ai) (?:le plus )?(?:jete|perdu|gaspille|casse)(?: le plus)?|(?:on|j) (?:a|ai) (?:jete|perdu) quoi(?: le plus)?|quoi (?:surtout|le plus))",
    ),
    apres: ["stock"],
    dite: /(?<= |^)(?:pertes?|gaspillage|jete\w*|casse)(?= |$)/,
    ecrite: true,
    question: (a) => `pertes ${a.quand}`.trim(),
  },
  // « On est en avance sur l'objectif ? », puis « il faut faire combien par jour ? ».
  {
    mots: seule(
      "(?:il |on |je )?(?:me |nous )?(?:faut|dois|doit|reste) (?:encore )?(?:faire |vendre )?(?:encore )?combien par jour|combien (?:il )?(?:faut |reste )(?:faire |vendre )?par jour",
    ),
    apres: ["objectif"],
    question: () => "objectif du mois",
  },
  // « Quel est mon objectif du mois ? », puis « je suis en retard ? » : l'objectif, et non les retards de l'équipe (C19-365).
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on |j )?(?:suis|est|y suis)(?: je| on)? (?:en retard|en avance|dans les temps|a la bourre)",
    ),
    apres: ["objectif"],
    question: () => "objectif du mois",
  },
  // « Combien de vin en stock ? », puis « ça vaut combien ? » : la valeur du stock, et non les ventes.
  {
    mots: seule(
      "(?:et )?(?:(?:ca|cela|il|tout ca) (?:vaut|represente|fait) combien(?: d argent| en euros)?|combien (?:ca|il) vaut|quelle valeur|pour quel montant)",
    ),
    apres: ["stock", "ca"],
    question: (a) => {
      if (a.sujets[0] === "ca" && !/(?<= |^)stocks?(?= |$)/.test(a.question)) return null;
      const quoi =
        a.produit ||
        /(?<= |^)stocks? (?:de |d |du |des )(?!quoi)(\w{3,}(?: \w{3,})?)$|^combien de (\w{3,}) (?:en|dans)/
          .exec(a.question)
          ?.slice(1)
          .find(Boolean);
      return quoi ? `valeur du stock de ${quoi}` : "combien vaut mon stock";
    },
  },
  // « Le CA de la semaine dernière », « et le nombre de clients ? », puis « ça fait combien par personne ? » : la même semaine.
  {
    mots: seule(
      "(?:et )?(?:ca |cela )?(?:fait |donne )?combien (?:par|pour chaque) (?:personne|client|tete|couvert|table)",
    ),
    apres: ["ca", "couverts"],
    question: avec("ticket moyen"),
  },
  // « Combien me coûte un serveur ? », puis « et par heure ? ».
  {
    mots: seule("(?:et )?(?:ca fait combien )?(?:par heure|de l heure|a l heure)"),
    apres: ["personnel"],
    dite: /(?<= |^)cout\w*(?= |$)/,
    ecrite: true,
    question: () => "combien coute une heure de travail",
  },
  // « Mon fournisseur de viande a augmenté ses prix », puis « de combien ? » : la même question, avec la viande.
  {
    mots: seule("(?:et )?(?:de )?combien"),
    apres: ["hausses"],
    question: (a) => a.derniere || null,
  },
  // « Combien de couverts samedi soir ? », puis « c'est plus que d'habitude ? » : la moyenne de ces services.
  {
    mots: seule(
      "(?:c est |c etait )?(?:plus|moins|mieux|pareil|comme|autant) (?:que |qu )?(?:d habitude|la moyenne|la normale)|et d habitude",
    ),
    apres: ["couverts"],
    dite: UN_SERVICE,
    ecrite: true,
    question: (a) => {
      const m = UN_SERVICE.exec(`${a.derniere} ${a.question}`);
      return m && `combien de couverts en moyenne le ${m[1]} ${m[2]}`;
    },
  },
  // « Mon loyer représente combien ? », puis « je peux le négocier ? ».
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je peux|on peut|comment) (?:le |la )?(?:re)?(?:negocier|faire baisser|baisser)(?: le loyer)?",
    ),
    apres: ["charges"],
    dite: /(?<= |^)(?:loyers?|bail)(?= |$)/,
    ecrite: true,
    question: () => "negocier mon loyer",
  },
  // « Il me reste combien de champagne ? », puis « ça suffit pour le réveillon ? » : le même stock.
  {
    mots: seule("(?:est ce que )?(?:ca|c est) (?:va |sera |est )?(?:suffi\\w*|assez)(?: pour .+)?"),
    apres: ["stock"],
    question: pareil,
  },
  // « Mes ventes augmentent ? », puis « depuis quand ? » : les mois l'un après l'autre.
  {
    mots: seule("depuis (?:quand|combien de temps)"),
    apres: ["ca"],
    dite: /^(?!.*(?<= |^)(?:midi|soir|hier|jour)(?= |$)).*(?<= |^)(?:augment\w*|progress\w*|mont\w*|baiss\w*|diminu\w*|chut\w*|recul\w*|hausse)(?= |$)/,
    question: () => "ca mois par mois",
  },
  // « Le ticket moyen augmente ? », puis « depuis quand ? ».
  {
    mots: seule("depuis (?:quand|combien de temps)"),
    apres: ["couverts"],
    dite: /(?<= |^)(?:augment\w*|progress\w*|mont\w*|baiss\w*|diminu\w*|chut\w*|recul\w*|hausse)(?= |$)/,
    question: (a) => `${/ticket|panier|addition/.test(a.question) ? "ticket moyen" : "couverts"} mois par mois`,
  },
  // « Les chiffres d'hier », puis « et ceux de la semaine ».
  {
    mots: seule("(?:ceux|celui|celle|celles) (?:de (?:la |l )?|du |des |d )(?!avant|apres)(.+)"),
    apres: ["ca", "resultat", "couverts", "charges", "achats", "personnel"],
    question: (_, m) => (seulementPeriode(m[1]!) ? `et ${m[1]}` : null),
  },
  // « J'ai trop de factures à payer », puis « je paie laquelle en premier ? » : ces factures, et non les salaires.
  {
    mots: seule(
      "(?:je |on )?(?:paie|paye|regle|dois payer|commence par)? ?(?:laquelle|lesquelles|a qui) (?:je |on )?(?:paie |paye |regle |dois payer )?(?:en premier|d abord|avant les autres)",
    ),
    apres: ["a_payer"],
    question: () => "quelle facture payer en premier",
  },
  // « Tout le monde a pointé hier ? », puis « qui a oublié ? ».
  {
    mots: seule("(?:c est )?qui (?:a oublie|n a pas pointe|manque|a pas pointe)"),
    dite: /(?<= |^)(?:pointe|pointee?s?|badge|pointages?)(?= |$)/,
    question: (a) => `qui a oublie de pointer ${a.quand}`.trim(),
  },
  // « Combien de fournisseurs j'ai ? », puis « lequel est le plus cher ? ».
  {
    mots: seule("(?:lequel|laquelle)(?: est| me coute| coute| c est)? (?:le |la )?(?:plus (?:cher|gros)|plus)"),
    dite: /(?<= |^)fournisseurs?(?= |$)/,
    question: (a) => `quel fournisseur coute le plus ${a.quand}`.trim(),
  },
  // « Combien je dois à Metro ? », puis « je paie quand ? » : ces factures, et non les salaires.
  {
    mots: seule("(?:je (?:les |la |le )?(?:paie|paye|regle)|c est a payer|il faut payer|a payer) (?:pour )?quand"),
    apres: ["a_payer"],
    question: () => "quand payer mes factures",
  },
  // « Combien de CDD ? », puis « ils finissent quand ? ».
  {
    mots: seule(
      "(?:et )?(?:(?:ils?|elles?|ca|leurs? contrats?) (?:finit|finissent|se terminent?|s arretent?|partent) quand|jusqu a quand|quand (?:est ce qu )?(?:(?:ils?|elles?) )?(?:finissent|finit|se terminent?|s arretent?|partent)(?: (?:ils?|elles?))?|(?:quelle est )?(?:la |leur )?date de fin)",
    ),
    apres: ["equipe_jour", "personnel"],
    dite: /(?<= |^)(?:cdd|contrats?|apprentis?|extras?|stagiaires?)(?= |$)/,
    question: () => "quels contrats se terminent bientot",
  },
  // « Je peux fermer une semaine en janvier ? », puis « ça me coûterait combien ? » : la même fermeture (C15-523).
  {
    mots: seule(
      "(?:ca |cela )(?:me |nous )?(?:coute|couterait|coutera|ferait perdre|fait perdre) combien|combien (?:ca |cela )?(?:me |nous )?(?:coute|couterait|coutera)|(?:je |on )?perd\\w* combien",
    ),
    apres: ["resultat"],
    dite: /(?<= |^)ferme[rs]?(?= |$)/,
    question: pareil,
  },
  // « Est-ce que je paye trop de salaires ? », puis « c'est quoi la moyenne ? » : le repère du métier, et non le ticket.
  {
    mots: seule(
      "(?:c est quoi|quelle est|c est combien) (?:la |le )?(?:moyenne|repere|norme|normale?)(?: (?:du metier|en restauration|des autres))?",
    ),
    apres: ["personnel"],
    question: () => "quelle part de salaires est normale en restauration",
  },
  // « Je veux augmenter mes prix de 3 % », puis « ça rapporte combien par an ? » : la même simulation, et non le CA.
  {
    mots: seule(
      "(?:ca|cela) (?:me |nous )?(?:rapporte|rapporterait|donne|donnerait|ferait) (?:combien|quoi)(?: (?:de plus|en plus|par an|par mois|sur un an))*",
    ),
    apres: ["ca"],
    question: (a) =>
      /si (?:j |je )?(?:augmente|baisse) mes prix de \d+(?:,\d+)? ?(?:%|pour ?cents?)/.exec(a.question)?.[0] ?? null,
  },
  // « Combien vaut mon stock ? », puis « et le mois dernier ? » : je ne garde pas l'ancienne valeur, et je le dis.
  {
    mots: seule("(?:le mois dernier|la semaine derniere|l an dernier|l annee derniere|avant|hier)"),
    apres: ["stock"],
    dite: /(?<= |^)(?:vaut|valeur|valait)(?= |$)/,
    question: () => "combien valait mon stock le mois dernier",
  },
  // « CA depuis le 1er janvier », puis « et sur la même période l'an dernier ? », « ça fait quelle progression ? »
  {
    mots: seule(
      "(?:(?:sur|a|pour|pendant) )?(?:la )?meme (?:periode|date|epoque)(?: (?:de|en))? (?:l an(?:nee)? (?:dernier|derniere|passee?|d avant)|il y a un an|en \\d{4}|un an (?:avant|plus tot))",
    ),
    apres: ["ca", "couverts", "resultat", "personnel", "charges", "achats"],
    question: (a) => {
      if (!a.quand || !a.unAnAvant) return null;
      const dit = a.question.replace(a.quand, a.unAnAvant);
      return dit === a.question ? null : dit;
    },
  },
  {
    mots: seule(
      "(?:ca |cela )?(?:fait|represente|donne) (?:quelle? |une? |combien (?:de |d |en |comme )?)?(?:progression|evolution|hausse|baisse|difference|ecart|pourcentage)(?: de combien)?|quelle (?:progression|evolution|difference)",
    ),
    apres: ["ca"],
    question: (a) => {
      const m = /(?<= |^)du (\d{2}\/\d{2})\/(\d{4}) au (\d{2}\/\d{2})\/(\d{4})$/.exec(a.question);
      return m ? `ca du ${m[1]}/${Number(m[2]) + 1} au ${m[3]}/${Number(m[4]) + 1} par rapport a l an dernier` : null;
    },
  },
  // « Lou est en CDI ? », puis « elle fait combien d'heures ? »
  {
    mots: seule(
      "(?:il |elle )?(?:fait|travaille|a fait) combien d heures?(?: par semaine)?|combien d heures?(?: par semaine)?",
    ),
    apres: ["documents"],
    dite: /(?<= |^)(?:contrat|cdi|cdd|embauche\w*|commence\w*|arrivee?)(?= |$)/,
    question: (a) => a.question,
  },
  // « Quelle est ma marge brute ? », puis « et nette ? »
  { mots: seule("(?:la )?(?:marge )?nette"), apres: ["marge", "plats"], question: avec("marge nette") },
  // « Compare novembre et octobre », puis « en couverts ? » : les deux mêmes mois.
  {
    mots: seule("(?:en |combien (?:en |de ))(?:nombre de )?(?:couverts?|clients?)"),
    apres: ["ca"],
    question: (a) => (a.quand && a.contre ? `couverts ${duMois(a.quand)} par rapport a ${a.contre}` : null),
  },
  // « Quel produit a le plus augmenté ? », puis « et le beurre ? » : son prix, avec le dernier achat.
  {
    mots: /^et (?:(?:pour|sur) )?(?:le |la |les |l |mon |mes )(?!mois|an |annee|semaine|midi|soir|reste|total|plus|moins|pire|matin|jour|week|dernier|prochain|baisse|charges?|loyer|salaires?)([a-z]{4,})$/,
    apres: ["hausses", "prix_produit"],
    question: (a, m) => {
      const depuis = /(?<= )augmente(?= |$)( depuis .+| cette annee)?/.exec(a.question);
      return depuis
        ? `le prix du ${m[1]} a augmente${depuis[1] ?? ""}`
        : `prix ${/s$/.test(m[1]!) ? "des" : "du"} ${m[1]}`;
    },
  },
  // « Plus de chiffre le midi ou le soir ? », puis « et en nombre de couverts ? ».
  {
    mots: seule("(?:en |combien (?:en |de ))(?:nombre de )?(?:couverts?|clients?)"),
    apres: ["ventes_detail", "ca"],
    dite: /(?<= |^)midi(?: .*)? soir(?= |$)|(?<= |^)soir(?: .*)? midi(?= |$)/,
    ecrite: true,
    question: (a) => `couverts du midi contre couverts du soir ${a.quand}`.trim(),
  },
  // « Ma meilleure journée de l'année ? », puis « c'était quand ? » : la même réponse, qui donne le jour et la date.
  {
    mots: seule(
      "(?:c est|c etait|ca tombait) (?:quand|(?:un |le )?quel (?:jour|mois|date)|quelle date)|quel jour(?: c etait)?",
    ),
    apres: ["ventes_detail"],
    dite: /(?<= |^)(?:journee|jour|date|record)(?= |$)/,
    ecrite: true,
    question: (a) => a.derniere ?? null,
  },
  // « Combien de factures reçues ce mois-ci ? », puis « de qui ? » : le détail par fournisseur.
  {
    mots: seule("(?:de |par |chez )(?:qui|quels? fournisseurs?)"),
    apres: ["achats"],
    // « La plus grosse facture ? » nomme déjà son fournisseur, et « mes achats de viande » gardent leur produit.
    dite: /^(?!.*(?<= |^)(?:gros\w*|petite?s?|derniere?s?|chere?s?)(?= |$)).*(?<= |^)factures?(?= |$)/,
    question: avec("achats par fournisseur"),
  },
  // « Le CA du midi et du soir en novembre », puis « lequel progresse ? » : chacun face au mois d'avant.
  {
    mots: seule("(?:lequel|laquelle|qui)(?: des deux)? (?:progresse|augmente|monte|baisse|recule)(?: le plus)?"),
    apres: VENTES,
    dite: /(?<= |^)(?:midi et (?:du |le )?soir|soir et (?:du |le )?midi)(?= |$)/,
    question: (a) => `ventes du midi et du soir ${a.quand} par rapport a la periode d avant`.replace(/ {2,}/g, " "),
  },
  // « Combien je dois à Metro ? », puis « et aux autres ? » : toutes les factures à payer.
  {
    mots: seule("(?:a |aux |les )?(?:tous )?(?:les )?autres(?: fournisseurs?)?"),
    apres: ["a_payer"],
    question: () => "factures a payer",
  },
  // « Combien hier midi », « et hier soir », puis « lequel des deux est le mieux ? ».
  {
    mots: seule(
      "(?:lequel|laquelle|qui)(?: des deux)? (?:est|a ete|marche|fait|a fait|gagne|vend)(?: le| la)? (?:mieux|meilleure?|plus(?: fort)?)",
    ),
    apres: VENTES,
    dite: /(?<= |^)(?:midi|soir)(?= |$)/,
    question: avec("midi et soir"),
  },
  // « Prix du beurre », puis « et pour 12 kilos ? ».
  {
    mots: seule(
      "(?:et )?(?:pour |si j en (?:prends|achete|commande) )?(\\d+(?:,\\d+)? ?(?:kg|kilos?|l|litres?|pieces?|bouteilles?))(?: (?:ca fait|c est) combien)?",
    ),
    apres: ["prix_produit", "hausses"],
    question: surAchat((x, n) => `prix du ${x} pour ${n.replace(/(\d) ?([a-z])/, "$1 $2")}`),
  },
  // « Ma plus grosse charge ? », puis « elle a augmenté ? ».
  {
    mots: seule(
      "(?:est ce qu )?(?:elle|il|ca|c) (?:a |est )?(?:en hausse|augmente\\w*|monte\\w*|baisse\\w*|en baisse)",
    ),
    apres: ["charges"],
    dite: /(?<= |^)plus (?:gros|grosse|grande) (?:depense|charge|poste)(?= |$)/,
    ecrite: true,
    question: (a) => `quelles charges ont augmente ${a.quand}`.trim(),
  },
  // Après un prix d'achat : « qui le vend moins cher ? », « j'en ai encore ? », « combien j'en ai acheté ce mois-ci ? ».
  {
    mots: seule(
      "(?:qui|ou|quel fournisseur|chez qui)(?: est ce que)? (?:le |la |les |l )?(?:vend|trouve|trouver|est)?(?: je| on)? ?(?:le |la )?moins chere?",
    ),
    apres: ["prix_produit", "hausses"],
    question: surAchat((x) => `qui vend le ${x} le moins cher`),
  },
  {
    mots: seule(
      "(?:est ce qu )?(?:il )?(?:j en ai|on en a|il en reste|en reste|il m en reste)(?: t il)?(?: encore| en stock| assez| combien)*",
    ),
    apres: ["prix_produit", "hausses"],
    question: surAchat((x) => `stock de ${x}`),
  },
  {
    mots: seule("(?:combien )?(?:j en ai|on en a) (?:achete|commande|pris)(?: combien)?( .+)?"),
    apres: ["prix_produit", "stock", "hausses"],
    question: surAchat((x, q) => `combien de ${x} j ai achete${q}`),
  },
  // « Mes charges de novembre », puis « laquelle a augmenté ? ».
  {
    mots: seule(
      "(?:laquelle|lesquelles|qu est ce qui|quoi) (?:a|ont|est ce qui a) (?:le plus )?(augmente|baisse|monte|diminue)e?s?",
    ),
    apres: ["charges"],
    question: (a, m) => `quelles charges ont ${m[1]} ${a.quand}`.trim() + memeContre(a),
  },
  // « Et le loyer », puis « combien par mois ? » ou « chaque mois ? ».
  {
    mots: seule("(?:combien )?(?:par|chaque) mois"),
    apres: ["charges"],
    question: (a) => {
      const poste =
        /(?<= |^)(loyers?|assurances?|energie|electricite|gaz|eau|honoraires|entretien|publicite)(?= |$)/.exec(
          a.question,
        )?.[1];
      return `${poste ?? "charges"} mois par mois`;
    },
  },
  // « Alex commence à quelle heure samedi ? », puis « et il finit quand ? » : l'heure est dans ses horaires.
  {
    apres: ["equipe_jour"],
    mots: seule(
      "(?:il |elle |ils |elles )?(?:finit|finissent|termine|terminent|commence|commencent|arrive|arrivent|part|partent) (?:quand|a quelle heure)|(?:quand|a quelle heure) (?:il |elle |ils |elles )?(?:finit|termine|commence|arrive|part)(?: il| elle)?",
    ),
    question: pareil,
  },
  // « Combien de réservations ce soir », puis « à quelle heure la première ? » : l'heure est dans la liste.
  {
    mots: seule(
      "(?:a )?quelle heure (?:est )?(?:la |le )?(?:premiere?|derniere?|prochaine?)(?: table| reservation)?|a quelle heure(?: ils arrivent| arrivent ils)?",
    ),
    apres: ["reservations"],
    question: pareil,
  },
  // « Combien de congés il reste à Lou ? », puis « et pour Alex ? » : son compteur, et non ses absences à venir (CA15-47).
  {
    mots: seule(
      "(?:a |pour |de |d |celui de |celle de )?(?!(?:jan|fev|mars|avr|mai|juin|juil|aout|sept|oct|nov|dec|lun|mar(?:di)|mer(?:credi)|jeu|ven|sam(?:edi)|dim|noel|demain|hier|midi|soir|toute|tous|chacun|equipe|cette|combien|quand|pourquoi|comment))([a-z]{3,}(?: [a-z]{2,})?)",
    ),
    apres: ["absences"],
    dite: /(?<= |^)(?:conges?|vacances)(?= |$).*(?<= )(?:reste|restent|restants?)(?= |$)|(?<= |^)(?:reste|restent|solde|compteurs?)(?= |$).*(?<= )conges?(?= |$)/,
    question: (_, m) => `combien de conges il reste a ${m[1]}`,
  },
  // « Les ventes à emporter ? », puis « et en livraison ? » : le même tableau de ventes, et non les fournisseurs (CA15-48).
  {
    mots: seule("(?:(?:en|la|les|pour la|a|sur) )?(livraisons?|emporter|place)"),
    apres: VENTES,
    dite: /(?<= |^)(?:emporter|sur place|livraisons?|canal|canaux)(?= |$)/,
    question: (a, m) =>
      `ventes ${m[1] === "emporter" ? "a emporter" : m[1] === "place" ? "sur place" : "en livraison"} ${a.quand}`.trim(),
  },
  // « Si je fais 20 couverts de plus par jour ? », puis « et 30 ? » : la même simulation, avec cet autre nombre.
  {
    mots: seule("(?:a |de |avec |pour |si c est )?(\\d{1,7}(?:,\\d{1,2})?) ?(?:€|euros?|%|couverts?)?"),
    apres: ["ca", "couverts", "personnel", "achats", "charges"],
    dite: /^(?:et )?si \D*\d+(?:,\d+)?\D*$/,
    question: (a, m) => a.question.replace(/\d+(?:,\d+)?/, m[1]!),
  },
  // « Le ticket moyen du soir ? », puis « et celui du midi ? ».
  {
    mots: seule("(?:celui |celle |ceux )?(?:du |le |au |pour le )?(midi|soir)"),
    apres: ["couverts"],
    dite: /(?<= |^)(?:ticket|panier)(?: moyen)?(?= |$).*(?<= )(?:midi|soir)(?= |$)/,
    question: (a, m) => `ticket moyen le ${m[1]} ${a.quand}`.trim(),
  },
  // « Des contrats se terminent bientôt ? », puis « lesquels en janvier ? » : les contrats de l'équipe, et non les documents.
  {
    mots: seule(`(?:lesquels |quels contrats |ceux )?(?:en |de |d )(${MOIS_ECRIT})`),
    apres: ["equipe_jour", "documents"],
    dite: /(?<= |^)contrats?(?= |$).*(?<= )(?:termin\w*|fini\w*|fin|expir\w*)(?= |$)/,
    question: (_, m) => `quels contrats se terminent en ${m[1]}`,
  },
  // « Qui était en salle samedi soir ? », puis « et en cuisine ? ».
  {
    mots: seule("(?:en |au |a la )(salle|cuisine|bar|plonge)"),
    apres: ["equipe_jour", "personnel"],
    dite: /(?<= |^)(?:en (?:salle|cuisine)|au bar)(?= |$)/,
    question: (a, m) =>
      a.question.replace(/(?<= |^)(?:en (?:salle|cuisine)|au bar)(?= |$)/, m[1] === "bar" ? "au bar" : `en ${m[1]}`),
  },
  // « Combien de couverts réservés pour le 31 ? », puis « et l'an dernier, on avait fait combien ce soir-là ? ».
  {
    mots: seule(
      "l (?:an|annee) (?:derniere?|passee?) (?:on |j )?(?:avait|avais|a|ai) (?:fait|vendu|encaisse) combien(?: ce (?:soir|jour|midi) la)?|(?:on |j )?(?:avait|avais|a|ai) (?:fait|vendu|encaisse) combien l (?:an|annee) (?:derniere?|passee?)(?: ce (?:soir|jour|midi) la)?",
    ),
    apres: ["reservations", "prevision_ca", "equipe_jour"],
    question: (a, lu) => {
      const m = /^le (\d{2}\/\d{2})\/(\d{4})$/.exec(a.quand);
      const service = /(soir|midi) la$/.exec(lu[0])?.[1];
      return m && m[1] !== "29/02" ? `ca du ${service ? `${service} du ` : ""}${m[1]}/${Number(m[2]) - 1}` : null;
    },
  },
  // « Combien de réservations pour le réveillon ? », puis « combien de couverts ça fait ? ».
  {
    mots: seule("combien de (?:couverts?|personnes?) (?:ca|cela) (?:fait|represente)"),
    apres: ["reservations"],
    question: (a) =>
      `combien de couverts reserves ${a.quand}${/(?<= )(?:soir|midi)(?= |$)/.exec(a.question)?.[0].replace(/^/, " le ") ?? ""}`.trim(),
  },
  // « Combien de couverts pour être rentable ? », puis « et avec un ticket à 45 € ? ».
  {
    mots: seule(
      "(?:avec|si|a) (?:un |le |mon )?(?:ticket|panier)(?: moyen)? (?:(?:est|passe|monte|de|a) )*(\\d{1,4}(?:,\\d{1,2})?) ?(?:€|euros?)",
    ),
    apres: ["seuil"],
    question: (a, m) =>
      `${a.question.replace(/ avec un ticket moyen a .*$/, "")} avec un ticket moyen a ${m[1]} euros`.trim(),
  },
  // « Compare mes deux restaurants », puis « lequel est le plus rentable ? », « et sur les salaires ? ».
  {
    mots: seule("(?:lequel|laquelle|qui) (?:est|gagne|rapporte) (?:le |la )?(?:plus|moins)(?: (?:rentable|d argent))?"),
    apres: ["ca", "resultat", "personnel"],
    dite: /(?<= |^)(?:restaurants?|etablissements?|adresses?)(?= |$)/,
    question: avec("quel restaurant est le plus rentable"),
  },
  {
    mots: seule("(?:sur |pour |et )?(?:les |la )?(?:salaires?|masse salariale|personnel)"),
    apres: ["ca", "resultat"],
    dite: /(?<= |^)(?:restaurants?|etablissements?|adresses?)(?= |$)/,
    question: avec("masse salariale par restaurant"),
  },
  // « J'ai reçu la livraison ? », puis « il manquait quoi ? ».
  {
    mots: seule(
      "(?:il |qu est ce qu il )?(?:manqu(?:e|ait)|a manque)(?: (?:quoi|quelque chose|des (?:produits|articles)))?",
    ),
    apres: ["livraisons"],
    question: () => "livraisons incompletes",
  },
  {
    mots: seule("(?:c est |tout est )(?:complet|arrive|la|livre|recu)"),
    apres: ["livraisons"],
    question: pareil,
  },
  // « Ventes à emporter en novembre », puis « quelle part du total ? » : la part de ce canal, et non les moyens de paiement (C19-414).
  {
    mots: seule(
      "(?:(?:c est|ca fait|ca represente|soit) )?quelle? (?:part|pourcentage)(?: (?:du total|de mes ventes|des ventes|du ca|de mon ca))?|(?:ca (?:fait|represente) )?combien (?:du total|en pourcentage)",
    ),
    apres: ["ventes_detail"],
    question: (a) => {
      const quoi = /(?<= |^)(?:a |en |au )(?:emporter|livraison|terrasse|salle|bar|midi|soir)(?= |$)/.exec(
        a.question,
      )?.[0];
      return quoi ? `part des ventes ${quoi.trim()} ${a.quand}`.trim() : null;
    },
  },
  // « Budget de décembre », puis « on est dedans ? » (C19-414).
  { mots: seule("(?:est ce que )?(?:je |on )(?:suis|est) dedans|on le tient"), apres: ["objectif"], question: pareil },
  // « Mes 3 plus gros fournisseurs », puis « combien le premier ? » : le classement le dit déjà (C19-414).
  {
    mots: seule("(?:c est )?combien (?:pour |chez )?(?:le|la) (?:premiere?|deuxieme|troisieme|dernier)"),
    apres: ["achats"],
    dite: /(?<= |^)fournisseurs(?= |$)/,
    ecrite: true,
    question: pareil,
  },
  // « Bénéfice de novembre », puis « et par couvert ? » : ce bénéfice réparti, et non le ticket moyen (C19-456).
  {
    mots: seule("(?:(?:ca|cela) fait )?(?:combien )?par (?:couvert|client|personne)s?(?: (?:ca|cela) fait combien)?"),
    apres: ["resultat", "marge", "charges", "personnel"],
    question: (a) => {
      const quoi = montantDit(a);
      return quoi ? `${quoi} par couvert ${a.quand}`.trim() : null;
    },
  },
  // « Dépenses de novembre », « et octobre ? », puis « compare les deux » : ces deux mois (C19-457).
  {
    mots: seule(
      "(?:tu peux )?compare(?:r|z)?(?: moi)? (?:les deux|ces deux(?: mois| periodes)?)|(?:c est |ca fait )?(?:quoi |quelle |combien (?:de |d )?)?(?:est )?(?:la |l |une )?(?:difference|ecart)(?: entre les deux)?|(?:est ce que )?(?:c est|c etait) (?:beaucoup |bien )?(?:mieux|meilleur|moins bien|pire|moins bon)(?: qu avant)?",
    ),
    apres: ["charges", "personnel", "marge", "matiere", "prime_cost", "tva", "seuil", "paiements"],
    question: (a, m) => {
      const quoi = montantDit(a);
      if (!quoi || !a.quand || a.contre) return null;
      // « Masse salariale de novembre », puis « c'est mieux ? » : face au mois d'avant, et non les ventes du mois en cours (C19-466).
      const autre = a.avantCelle
        ? sansDe(a.avantCelle)
        : /mieux|meilleur|bon|bien|pire/.test(m[0])
          ? "la periode d avant"
          : null;
      return autre ? `${quoi} ${duMois(a.quand)} par rapport a ${autre}` : null;
    },
  },
  // « Bénéfice de novembre », puis « et par jour ? » : la moyenne du bénéfice, et non les ventes de chaque jour (C19-411).
  {
    mots: seule("(?:(?:ca|cela) fait )?(?:combien )?(?:par jour|en moyenne par jour)"),
    apres: ["resultat"],
    question: avec("benefice par jour"),
  },
  // « Charges par mois », puis « et par trimestre ? » : le même montant, découpé autrement (C19-475).
  {
    mots: seule("(?:combien )?(?:par|chaque) (trimestre|semestre)"),
    apres: ["couverts"],
    question: (a, m) => `${/ticket|panier/.test(a.question) ? "ticket moyen" : "couverts"} par ${m[1]}`,
  },
  {
    mots: seule("(?:combien )?(?:par|chaque) (mois|trimestre|semestre)"),
    apres: ["charges", "personnel", "marge", "matiere", "tva"],
    question: (a, m) => {
      const quoi = montantDit(a);
      if (!quoi) return null;
      const an = anDit(a.quand);
      return `${quoi} par ${m[1]}${an ? ` en ${an}` : ""}`;
    },
  },
  // « Mes achats par mois », puis « et en 2025 ? » : toujours mois par mois (C19-485).
  {
    mots: seule("(?:en |pour )?(20\\d\\d|cette annee|l annee derniere)"),
    apres: ["achats"],
    dite: DECOUPE,
    ecrite: true,
    question: (a, m) =>
      [a.question, a.derniere ?? ""].some((q) => pasDeLaMoyenne(q))
        ? null
        : `achats par mois ${/^2/.test(m[1]!) ? "en " : ""}${m[1]}`,
  },
  // « CA par trimestre », puis « et la masse salariale ? » : le même découpage ; « par mois » aussi (C19-476).
  {
    mots: seule(
      "(?:la |le |les |ma |mon |mes )?(ca|resultat|benefice|charges|masse salariale|marge(?: brute)?|cout matiere|tva|loyer|couverts|ticket moyen|achats)",
    ),
    apres: ["ca", "ventes_detail", "resultat", "charges", "personnel", "marge", "matiere", "tva", "couverts", "achats"],
    dite: DECOUPE,
    ecrite: true,
    question: (a, m) => {
      const an = anDit(a.quand);
      // « Charges moyennes par mois », puis « et la marge ? » : une moyenne, elle a sa règle (C19-424).
      if ([a.question, a.derniere ?? ""].some((q) => pasDeLaMoyenne(q))) return null;
      const pas = /(?<= |^)(?:semestre|trimestre)(?= |$)/.exec(a.question)?.[0] ?? "mois";
      return `${m[1]} par ${pas}${an ? ` en ${an}` : ""}`;
    },
  },
  // « Couverts de novembre », puis « par jour ? », « et le meilleur jour ? ».
  {
    mots: seule("(?:combien )?(?:par|chaque) (jour|semaine|mois)"),
    apres: ["couverts"],
    question: (a, m) => `couverts moyens par ${m[1]} ${m[1] === "mois" ? "" : a.quand}`.trim(),
  },
  {
    mots: seule(
      "(?:le |quel(?:le)? (?:est |etait )?(?:le |la )?)?(meilleure?|pire|plus (?:gros|fort|calme|faible)) jour(?:nee)?",
    ),
    apres: ["couverts"],
    question: (a, m) =>
      `quel jour j ai eu le ${/^(?:pire|plus (?:calme|faible))/.test(m[1]!) ? "moins" : "plus"} de couverts ${duMois(a.quand).replace(/^de /, "en ")}`.trim(),
  },
  // « Combien j'ai en banque ? », puis « et si je paie tout ? » : le solde une fois les factures payées (C19-400).
  {
    mots: seule("(?:et )?si (?:je |on )(?:paie|paye|regle) (?:tout|toutes mes factures|mes factures)"),
    apres: ["tresorerie"],
    question: () => "solde en banque apres toutes mes factures",
  },
  // « Ma trésorerie », puis « et si je perds 10 % de mes ventes ? » : combien de temps elle tient.
  {
    mots: seule(
      "si (?:je |on |nous )?(?:perds?|perd|perdons|fais|fait|mes ventes (?:baissent|chutent)|mon (?:ca|chiffre) (?:baisse|chute))(?: de)? (\\d{1,2}(?:,\\d+)?) ?(?:%|pour ?cents?)(?: (?:de |d |en )?(?:moins|mes ventes|mon (?:ca|chiffre)|ca|clients))*",
    ),
    apres: ["tresorerie"],
    question: (_, m) => `si mes ventes baissent de ${m[1]} % je tiens combien de temps`,
  },
  // « Objectif du mois », puis « on y est ? ».
  {
    mots: seule(
      "(?:est ce qu )?(?:on y est|j y suis|on y arrive|j y arrive|je vais y arriver|on va y arriver|c est bon|c est atteint|(?:je |on |il )?l (?:ai|a|est) (?:deja )?atteint|atteint)(?: presque| deja)?(?: ce mois ci| ou pas)?",
    ),
    apres: ["objectif", "seuil"],
    question: pareil,
  },
  // « TVA de novembre », puis « et sur les achats ? », « donc je paie combien ? », « pour quand ? ».
  {
    mots: seule("(?:sur |pour |celle de |celle des )?(?:les |mes )?achats"),
    apres: ["tva"],
    question: avec("tva sur mes achats"),
  },
  {
    mots: seule(
      "(?:je|on) (?:paie|paye|dois|doit)(?: payer)? combien|combien (?:je|on) (?:paie|paye|dois|doit)(?: payer)?|(?:il )?reste combien a payer",
    ),
    apres: ["tva", "achats"],
    dite: /(?<= |^)tva(?= |$)/,
    question: (a) => `tva a payer ${a.quand}`.trim(),
  },
  {
    mots: seule("(?:pour |c est |a payer |je (?:la )?paie |on (?:la )?paie )*quand|(?:avant|pour) quelle date"),
    apres: ["tva"],
    question: () => "quand payer la tva",
  },
  // « Quels produits se vendent le mieux ? », puis « les 10 premiers ».
  {
    mots: seule(
      "(?:donne moi |montre moi )?(?:les )?(\\d{1,2}) (?:premiers?|meilleurs?|plus vendus?)|(?:le |les )?top (\\d{1,2})",
    ),
    apres: ["meilleures_ventes"],
    question: (a, m) => `top ${m[1] ?? m[2]} des produits les plus vendus ${a.quand}`.trim(),
  },
  // « Mes ventes de novembre », puis « par jour », « le meilleur jour » : une date de ce mois.
  {
    mots: seule(
      "(?:quel(?:le)? (?:est |etait |a ete )?(?:le |la )?|le |la )?(meilleure?|pire|plus (?:gros|fort|calme|faible)) jour(?:nee)?(?: c etait lequel)?|(?:c est |c etait )quoi (?:le )?(meilleur|pire) jour",
    ),
    apres: ["ca", "compte_rendu"],
    question: (a, m) => {
      const faible = /^(?:pire|plus (?:calme|faible))/.test(m[1] ?? m[2]!);
      if (MOIS.test(a.quand) && !/^du \d/.test(a.quand))
        return `${faible ? "pire" : "meilleur"} jour ${duMois(a.quand)}`;
      // « La semaine dernière », puis « le meilleur jour ? » : un jour de cette semaine-là (tour 189).
      return /(?<= |^)semaine(?= |$)|^du \d/.test(a.quand)
        ? faible
          ? `quel a ete le pire jour ${duMois(a.quand).replace(/^(?=la |cette )/, "de ")}`
          : `quel jour on a le plus vendu ${a.quand}`
        : null;
    },
  },
  // « Mes avis », puis « qu'est-ce qu'ils reprochent ? ».
  {
    mots: seule(
      "(?:qu est ce qu(?:e| ils| on nous|e les clients)|que|quoi)(?: ils)? (?:me |nous )?(?:reproch\\w*|critiqu\\w*|dis\\w*)(?: les clients| ils)?|(?:ils|les clients) (?:me |nous )?(?:reproch\\w*|critiqu\\w*|se plaignent de) quoi",
    ),
    apres: ["avis"],
    question: () => "les avis negatifs",
  },
  // « Produit le plus vendu », puis « il représente combien ? », « et le pire ? ».
  {
    mots: seule("(?:il|elle|ca) (?:represente|pese|fait) (?:combien|quel pourcentage|quelle part)"),
    apres: ["meilleures_ventes"],
    question: pareil,
  },
  {
    mots: seule("(?:le |la |les )?(?:pires?|moins vendus?|plus mauvais|moins bons?)"),
    apres: ["meilleures_ventes"],
    question: avec("produits les moins vendus"),
  },
  // « Et le samedi d'avant », puis « quel jour a été le meilleur cette semaine-là ? ».
  {
    mots: /^(?:et )?(.+) (?:de )?cette semaine la$/,
    question: (a, m) => {
      const j = /^le (\d{2}\/\d{2}\/\d{4})$/.exec(a.quand)?.[1];
      return j ? `${m[1]} semaine du ${j}` : null;
    },
  },
  // Masse salariale, coût matière ou charges, puis « et en pourcentage du chiffre ».
  {
    mots: seule(
      "(?:ca fait |c est )?(?:combien )?en (?:pourcentage|%|pour cent)(?: (?:du|de mon|de) (?:chiffre(?: d affaires)?|ca|ventes))?|quel pourcentage(?: (?:du|de mon) (?:chiffre(?: d affaires)?|ca))?",
    ),
    apres: ["personnel"],
    question: avec("salaires en pourcentage du ca"),
  },
  // Pistes de rentabilité ou coût matière, puis « et les boissons ».
  {
    mots: seule("(?:pour |sur )?(?:les |des )?boissons"),
    apres: ["rentabilite", "matiere"],
    question: avec("cout des boissons"),
  },
  // « Prévision pour samedi », puis « combien de serveurs il faut ? » : ce jour-là.
  {
    mots: seule(
      "(?:il (?:me |nous )?faut )?(combien de (?:serveurs|serveuses|cuisiniers|personnes|monde|salaries))(?: (?:il (?:me |nous )?faut|faut il|prevoir))",
    ),
    apres: ["prevision_ca", "reservations"],
    question: (a, m) => `${m[1]} il faut ${a.quand}`.trim(),
  },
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
    mots: seule(
      "(?:c est )?(?:grace a quoi|du a quoi|a cause de quoi)|pourquoi (?:une |cette |la |cet |l |ce )?(?:difference|ecart|hausse|baisse)|(?:d ou vient|qu est ce qui explique) (?:la |cette |l |cet )?(?:difference|ecart|hausse|baisse)",
    ),
    apres: ["compte_rendu", ...VENTES],
    // « Mon CA a baissé de combien depuis l'été ? » : la baisse déjà montrée s'explique elle-même, sans repartir du total.
    question: (a) =>
      /(?<= |^)mois par mois(?= |$)|(?<= |^)(?:baisse|chute|diminue|augmente|monte) de combien(?= |$)/.test(
        `${a.question} ${a.derniere}`,
      ) && a.sujets[0] === "ca"
        ? null
        : `${avec("pourquoi le ca")(a)}${memeContre(a)}`,
  },
  // « Combien j'ai gagné hier ? », « et avant-hier ? », puis « pourquoi cette différence ? » : les ventes des deux jours.
  {
    mots: seule(
      "(?:et )?(?:pourquoi|comment ca se fait)(?: (?:une |cette |la |cet |l |ce )?(?:telle )?(?:difference|ecart|hausse|baisse)|(?: une)? si grosse difference)|(?:d ou vient|qu est ce qui explique) (?:la |cette |l |cet )?(?:difference|ecart|hausse|baisse)",
    ),
    apres: ["resultat"],
    question: (a) =>
      a.quand && a.avantCelle
        ? `ca de ${duMois(a.quand)} par rapport a ${sansDe(a.avantCelle)}`.replace("de de ", "de ")
        : null,
  },
  // « Qui a posé des congés en janvier ? », puis « il reste assez de monde ? » : le planning de ce moment-là (C15-1112).
  {
    mots: seule(
      "(?:et )?(?:est ce qu )?(?:il |on )?(?:me |nous )?(?:reste|y a|a|aura|restera|sera)(?: t il)? (?:toujours |encore )?assez (?:de monde|de personnel|nombreux|d equipe)|(?:et )?assez de monde|(?:et )?(?:est ce qu )?on (?:est|sera) assez(?: nombreux)?",
    ),
    apres: ["absences"],
    question: (a) => (a.quand ? `assez de monde ${duMois(a.quand)}` : null),
  },
  // « Combien d'heures planifiées demain ? », puis « c'est trop ? » : l'équipe qu'il faut ce jour-là.
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:c est|ca fait|ce n est pas|c est pas|j en ai) (?:trop|assez|suffisant|beaucoup)|(?:et )?(?:trop|assez|suffisant)",
    ),
    apres: ["absences", "personnel", "equipe_jour"],
    dite: /^(?=.*(?<= |^)(?:heures?|shifts?|personnes?|monde)(?= |$)).*(?<= |^)(?:planifie\w*|prevue?s?|planning)(?= |$).*(?<= |^)(?:demain|aujourd hui|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?= |$)/,
    ecrite: true,
    question: (a) => {
      const jour =
        /(?<= |^)(demain|aujourd hui|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?= |$)/.exec(
          a.derniere ?? "",
        ) ?? /(?<= |^)(demain|aujourd hui|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?= |$)/.exec(a.question);
      return jour && `il me faut combien de monde ${jour[1]}`;
    },
  },
  // « Mon addition moyenne est trop basse », puis « comment l'augmenter ? ».
  {
    mots: seule(
      "(?:et )?comment (?:je |on )?(?:fais |fait |faire )?(?:pour )?(?:l |la |le )(?:augmenter|ameliorer|monter|remonter|faire monter)",
    ),
    apres: ["couverts"],
    dite: /(?<= |^)(?:ticket|addition|panier|note) moyen(?:ne)?(?= |$)/,
    ecrite: true,
    question: () => "comment augmenter le ticket moyen",
  },
  // « Mes avis sont bons ? », puis « le dernier disait quoi ? ».
  {
    mots: seule(
      "(?:et )?(?:il |que |qu est ce que )?(?:le |la )?(?:tout )?(?:dernier|derniere)(?: avis)? (?:disait|dit|dit il|raconte|etait)(?: quoi| bon| comment)?|(?:et )?(?:que|qu est ce que) (?:dit|disait) le dernier",
    ),
    apres: ["avis"],
    question: () => "dernier avis",
  },
  // « Mes ventes sur Uber Eats », puis « combien de commission ? ».
  {
    mots: seule(
      "(?:et )?(?:combien |quelle )?(?:de |la |quelle )?commissions?(?: (?:ils prennent|je paie|je paye|ca fait))?|(?:et )?(?:ils|elle) (?:prennent|prend) combien",
    ),
    apres: ["ventes_detail"],
    dite: /(?<= |^)(?:uber\w*|deliveroo|just eat|livraison|plateformes?)(?= |$)/,
    ecrite: true,
    question: () => "commission des plateformes",
  },
  // « Mon résultat après impôts ? », puis « et avant ? ».
  {
    mots: seule("(?:et )?(avant|apres)(?: (?:les |l )?impots?)?"),
    apres: ["resultat"],
    dite: /(?<= |^)(?:avant|apres) (?:les |l )?impots?(?= |$)/,
    ecrite: true,
    question: (a, m) => `resultat estime ${m[1]} impot ${a.quand}`.trim(),
  },
  // « Mon food cost ? », puis « il devrait être à combien ? » et « comment y arriver ? ».
  {
    mots: seule(
      "(?:et )?(?:il |ca |elle )?(?:devrait|doit|faudrait|il faudrait)(?: qu il)? (?:etre|soit) (?:a |de )?combien|(?:et )?(?:c est quoi|quel est) (?:le |un )?(?:bon chiffre|bon taux|objectif|repere|normal)|(?:et )?(?:il |ca )?(?:devrait|doit) faire combien",
    ),
    apres: ["matiere"],
    question: () => "c est quoi un bon food cost",
  },
  {
    mots: seule(
      "(?:et )?comment (?:je |on )?(?:fais |fait |faire )?(?:pour )?(?:y arriver|y arrive|l atteindre|atteindre ca|le baisser|l ameliorer)",
    ),
    apres: ["matiere"],
    question: () => "comment faire baisser le cout des marchandises",
  },
  // « Tous les frigos sont contrôlés ? », puis « lequel manque ? ».
  {
    mots: seule(
      "(?:et )?(?:lequel|laquelle|lesquels|lesquelles|quel frigo|quels frigos|qu est ce qui) (?:manque(?:nt)?|reste(?:nt)?|n est pas fait|n a pas ete fait|est en retard)|(?:et )?(?:lequel|lesquels|laquelle)",
    ),
    apres: ["haccp"],
    dite: /(?<= |^)(?:frigos?|temperatures?|chambres? froides?|congel\w*)(?= |$)/,
    question: () => "quels frigos n ont pas ete releves",
  },
  // « Ma commande n'est pas arrivée », puis « je fais quoi pour midi ? ».
  {
    mots: seule(
      "(?:et |alors |du coup )?(?:je |on )?(?:fais|fait|peux faire|faire) quoi(?: pour (?:ce )?(?:midi|soir|le service|ce service)| alors| du coup)?|(?:et |alors )?que faire(?: pour (?:ce )?(?:midi|soir|le service))?",
    ),
    apres: ["livraisons"],
    dite: /(?<= |^)(?:pas (?:recue?|arrivee?|livree?|eu)|n est pas la|en retard)(?= |$)/,
    question: () => "la livraison n est pas arrivee je fais quoi",
  },
  // « Quelle facture payer en premier ? », puis « si je la paye pas ? ».
  {
    mots: seule(
      "(?:et |mais )?(?:il se passe quoi |je risque quoi |que se passe t il )?si (?:je |on )(?:ne |n )?(?:la |le |les )?(?:paye|paie|regle|payons)(?: pas| plus tard| en retard)+(?: (?:il se passe quoi|je risque quoi))?|(?:et )?je risque quoi",
    ),
    apres: ["a_payer"],
    question: () => "je risque quoi si je ne paye pas une facture",
  },
  // « Le bilan de la semaine », puis « et le point noir ? ».
  {
    mots: seule("(?:et )?(?:c est quoi |quel est )?(?:le |les )?(?:points? noirs?|mauvais points?|problemes?)"),
    apres: ["compte_rendu"],
    question: () => "qu est ce qui ne va pas cette semaine",
  },
  // « Mon jour le plus faible ? », puis « qu'est-ce que je peux faire ce jour-là ? ».
  {
    mots: seule(
      "(?:et )?(?:qu est ce que (?:je |on )?(?:peux |peut |dois |doit )?(?:fais |fait |faire )?|(?:je |on )(?:fais|fait|peux faire|peut faire) quoi|que faire|quoi faire|comment (?:le |la |l )?(?:remplir|ameliorer|relancer|booster))(?: ?(?:ce jour la|ce jour|pour (?:ca|ce jour|ce jour la|ameliorer|le remplir)|dans ce cas))*",
    ),
    apres: ["ventes_detail"],
    dite: /(?<= |^)(?:pires?|moins|faibles?|creux|calmes?|bas)(?= |$)/,
    ecrite: true,
    question: () => "comment remplir un jour creux",
  },
  // « Mon stock vaut combien ? », puis « c'était combien le mois dernier ? ».
  {
    mots: seule(
      "(?:et )?(?:c etait |il valait |ca faisait )?(?:combien )?(?:il y a un mois|(?:le |la )(?:mois|semaine|annee) derniere?|l an dernier)",
    ),
    apres: ["stock"],
    dite: /(?<= |^)(?:vaut|valeur|argent|montant)(?= |$)/,
    ecrite: true,
    question: () => "valeur du stock le mois dernier",
  },
  // « Si j'augmente le café de 20 centimes », puis « ça me rapporte combien par an ? » : le même calcul.
  {
    mots: seule(
      "(?:et )?(?:ca |cela )?(?:me |nous )?(?:rapporte|rapporterait|rapportera|ferait|fait|donne|donnerait) combien (?:par|sur|en) (?:un |1 )?an(?:nee)?|(?:et )?(?:par|sur) (?:un |1 )?an(?: (?:ca |cela )?(?:me |nous )?(?:fait|rapporte|donne) combien)?",
    ),
    apres: ["ca"],
    dite: /(?<= |^)(?:si (?:je|j|on) )?(?:augmente|baisse|monte|diminue)r? .*\d.* ?(?:centimes?|cts?|euros?|€)(?= |$)/,
    ecrite: true,
    question: (a) => `${a.question.replace(/ par an$/, "")} par an`,
  },
  // « Le mardi, ça vaut le coup ? », puis « et sans le personnel ? » : le même jour, sans le coût de l'équipe.
  {
    mots: seule(
      "(?:et )?(?:sans|hors|si j enleve|sans compter) (?:le |les |l |la )?(?:personnel|equipe|salaires?|masse salariale)",
    ),
    apres: ["ventes_detail"],
    dite: /(?<= |^)(?:ouvr\w+|ferm\w+|vaut)(?= |$)/,
    question: (a) => {
      const jour = JOURS.find((j) => new RegExp(`(?<= |^)${j}s?(?= |$)`).test(a.derniere ?? a.question));
      return jour ? `ca vaut le coup d ouvrir le ${jour} avant le cout de l equipe` : null;
    },
  },
  // « Qui a le plus d'heures sup ? », puis « je lui paye combien en plus ? » : les majorations.
  {
    mots: seule(
      "(?:et )?(?:je |on )(?:lui |leur |les |la |le )?(?:paye|paie|dois) (?:lui |leur )?(?:payer )?combien(?: (?:en plus|de plus|pour ca))?|(?:et )?(?:c est|elles sont|ils sont) payee?s? combien",
    ),
    apres: ["absences", "personnel"],
    dite: /(?<= |^)(?:heures? sup\w*|supplementaires?)(?= |$)/,
    ecrite: true,
    question: () => "combien sont payees les heures sup",
  },
  // « C'est quand la prochaine livraison ? », puis « elle contient quoi ? ».
  {
    mots: seule(
      "(?:et )?(?:elle |il |elles |ca )?(?:contient|contiennent|comprend) quoi|(?:et )?(?:il )?y a quoi dedans|(?:et )?(?:qu est ce qu |quoi )(?:il )?y a dedans",
    ),
    apres: ["livraisons"],
    question: () => "que contient la livraison attendue",
  },
  // « Le prix du beurre a augmenté ? », puis « chez qui il est moins cher ? ».
  {
    mots: seule(
      "(?:et )?(?:chez|avec) (?:qui|quel fournisseur) (?:est ce que )?(?:c est|il est|elle est|est ce|est il|je le trouve|je l ai) (?:le |la )?moins cher|(?:et )?(?:qui|quel fournisseur) (?:est |le vend )?(?:le )?moins cher",
    ),
    question: (a) => {
      const produit =
        /(?<= |^)prix (?:du|de la|des|de l|de|d) ([a-z]{3,}(?: [a-z]{3,})??)(?= (?:a|ont|est|sont|en|depuis|monte|baisse|augmente)(?= |$)|$)/.exec(
          a.derniere ?? "",
        )?.[1];
      return produit ? `quel fournisseur est le moins cher pour ${produit}` : null;
    },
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
    mots: seule(
      "(?:(?:ca|cela) (?:fait|represente) |c est )?combien d (?:euros|argent)(?: (?:ca|cela) (?:fait|represente))?",
    ),
    apres: VENTES,
    question: pareil,
  },
  {
    mots: seule(
      "(?:(?:ca|cela) (?:fait|represente) |soit |c est )?(?:combien )?par jour(?: en moyenne)?|(?:en )?moyenne par jour",
    ),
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
  // « TVA de novembre », puis « et à 10 % ? » (C19-281).
  {
    mots: seule("(?:celle )?(?:a |au taux de |de )?(\\d{1,2}(?:,\\d{1,2})?) ?%"),
    apres: ["tva"],
    question: (a, m) => `tva a ${m[1]} % ${a.quand}`.trim(),
  },
  // « Combien de remises en novembre ? », puis « et en pourcentage ? » (C19-283).
  {
    mots: seule("(?:en |ca fait quel |quel |le )?(?:pourcentage|pour ?cent|%|taux)(?: du ca| des ventes)?"),
    apres: ["caisse"],
    question: (a) =>
      /(?<= |^)(?:remises?|offerts?)(?= |$)/.test(a.question) ? `taux de remises ${a.quand}`.trim() : null,
  },
  // « Factures à payer », puis « et le total ? » (C19-277), « ça fait combien en tout ? » (C15-973).
  {
    mots: seule(
      "(?:(?:ca|cela) fait )?(?:le |un |au |en )?(?:montant )?totale?(?: de combien)?|(?:(?:ca |cela )(?:fait|represente) )?combien(?: en tout| au total)?|(?:ca|cela) (?:fait|represente) combien(?: en tout| au total)?",
    ),
    apres: ["a_payer"],
    question: pareil,
  },
  // « Sorties d'argent ce mois-ci », puis « et qu'est-ce qui rentre ? », « il me restera combien ? ».
  {
    mots: seule(
      "(?:la |quelle est la |c est quoi la )?plus (?:grosse|grande)(?: (?:sortie|depense))?|(?:c est )?(?:pour |a )?(?:quoi|qui)(?: (?:surtout|le plus|principalement))?|lesquelles",
    ),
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
      "(?:(?:apres|ensuite) )?(?:(?:il )?(?:me |nous )?(?:restera|reste) combien|combien (?:il )?(?:me |nous )?(?:restera|reste)(?: t il)?)(?: (?:apres|ensuite))?",
    ),
    apres: ["tresorerie"],
    // « Je peux payer mes fournisseurs vendredi ? », puis « et après il me reste combien ? » : la même réponse le dit déjà.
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
  // « Le CA de la première semaine de décembre », puis « la deuxième ? » : l'autre semaine du même mois.
  {
    mots: seule(
      "(?:pour |sur )?(?:la )?(premiere|deuxieme|seconde|troisieme|quatrieme|derniere)(?: semaine| quinzaine)?",
    ),
    dite: SEMAINE_DU_MOIS,
    question: (a, m) => a.question.replace(SEMAINE_DU_MOIS, `$1${m[1]} $2`),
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
    mots: CA_COUTE,
    apres: ["absences", "personnel", "equipe_jour"],
    dite: HEURES_DE,
    question: (a) => {
      const m = HEURES_DE.exec(a.question)!;
      return `salaire de ${m[1] ?? m[2]}`;
    },
  },
  // « Combien d'heures samedi ? », puis « ça coûte combien ? ».
  {
    mots: CA_COUTE,
    apres: ["equipe_jour", "absences", "personnel"],
    dite: /(?<= |^)(?:heures?|qui travaill\w*|plannings?)(?= |$)/,
    // Un mois entier n'a pas de coût de planning : il se lit à la semaine.
    question: (a) =>
      /heures? sup/.test(a.question) || MOIS.test(a.quand)
        ? null
        : // Un seul jour a son coût à lui : le planning, lui, se chiffre à la semaine.
          `${/\d{2}\/\d{2}\/\d{4}$/.test(a.quand) && !/ au /.test(a.quand) ? "masse salariale" : "combien coute le planning"} ${a.quand}`.trim(),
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
  // « Combien je dois à mes fournisseurs ? », puis « dont en retard ? ».
  {
    mots: seule(
      "(?:dont |et )*(?:combien |lesquel(?:le)?s |quelles |laquelle )?(?:(?:sont|est|de|d) )?(?:factures? )?(?:en retard|en retards|echues?|depassees?)",
    ),
    apres: ["a_payer"],
    question: avec("factures en retard"),
  },
  // « Mes plus grosses dépenses », « et le mois d'avant ? », puis « qu'est-ce qui a changé ? ».
  {
    mots: seule("(?:qu est ce qui|quoi|ce qui) (?:a |ont )?(?:change|bouge|augmente|monte)(?: le plus)?"),
    apres: ["charges"],
    question: avec("quelles charges ont augmente"),
  },
  // « Où est-ce que je perds de l'argent ? », puis « comment corriger ça ? ».
  {
    mots: seule(
      "(?:comment|qu est ce que|que|quoi)(?: est ce que)? ?(?:je |on |j )?(?:peux |peut |dois |pourrais )?(?:faire|corriger|ameliorer|changer|arranger|regler|redresser)(?: (?:ca|cela|la situation|pour (?:ca|corriger|ameliorer)))?",
    ),
    apres: ["rentabilite", "resultat", "marge", "matiere"],
    question: avec("comment etre plus rentable"),
  },
  // « Mes avis », puis « quel est le dernier ? ».
  {
    mots: seule("(?:c est quoi |quel est |montre moi )?(?:le |l )?(?:dernier|plus recent)(?: avis)?"),
    apres: ["avis"],
    question: () => "dernier avis recu",
  },
  // « Résume mes problèmes », puis « lequel est le plus urgent ? ».
  {
    mots: seule(
      "(?:lequel|laquelle|quel|quelle|qu est ce qui|le|la)(?: est)?(?: le| la)? plus (?:urgente?|important|importante|grave|presse|pressant)|(?:je commence par (?:quoi|lequel|ou)|par (?:quoi|ou) je commence|(?:la |quelle est la )?priorite)",
    ),
    apres: ["compte_rendu", "anomalies", "a_faire"],
    question: () => "que dois je faire en priorite",
  },
  // « Fais le point sur la semaine », puis « et par rapport à celle d'avant ? », « qu'est-ce qui a changé ? ».
  {
    mots: seule(
      "(?:compare |compare a |par rapport )?(?:a )?(?:celle|celui|la|le) (?:d avant|precedente?|derniere?|passee?)|(?:c est mieux |mieux )(?:que|qu) (?:la|le) (?:derniere fois|precedente?)|(?:qu est ce qui|quoi) a change|ce qui a change|qu est ce qui change",
    ),
    apres: ["compte_rendu"],
    question: (a) => {
      const quoi = /(?<= |^)(semaine|mois|annee|trimestre)(?= |$)/.exec(`${a.quand} ${a.derniere ?? ""}`)?.[1];
      const quand =
        a.quand.replace(/^sur /, "") ||
        { semaine: "cette semaine", mois: "ce mois ci", annee: "cette annee" }[quoi ?? ""];
      const article = quoi === "semaine" ? "a la" : quoi === "annee" ? "a l" : "au";
      return quoi && quand ? `ca ${quand} par rapport ${article} ${quoi} d avant` : null;
    },
  },
  // « Fais-moi le point de la semaine », puis « et par rapport à la semaine d'avant ? ».
  {
    mots: seule("(?:compare |compare a |par rapport )(?:a |au |aux )?((?:la |le |l |mois |semaine |annee |an ).+)"),
    apres: ["compte_rendu"],
    question: (a, m) => {
      // « Est-ce que la semaine a été bonne ? » ne dit pas laquelle : celle en cours, déjà résumée.
      const floue = /^(?:le |la |l )?(semaine|mois|annee)(?: (?:a|est|etait|s est)(?= |$).*)?$/.exec(a.quand)?.[1];
      const quand = floue ? { semaine: "cette semaine", mois: "ce mois ci", annee: "cette annee" }[floue]! : a.quand;
      return quand ? `ca ${quand} par rapport a ${m[1]}` : null;
    },
  },
  // « Couverts du week-end », puis « par service ? » : ces jours-là, et non le mois.
  {
    mots: seule("(?:et )?par service|(?:et )?(?:midi et soir|midi ou soir|le midi et le soir)(?: separement)?"),
    apres: ["ca", "couverts"],
    question: (a) => (a.quand ? `service par service ${a.quand}` : null),
  },
  // « Combien de couverts le mardi en moyenne ? », puis « et le mercredi ? » : une moyenne aussi, et non un seul mercredi.
  {
    mots: seule(
      "(?:et )?(?:pour )?(?:le |les )?(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s?(?: en moyenne)?",
    ),
    apres: ["couverts"],
    dite: /(?<= |^)(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: midi| soir)? en moyenne(?= |$)|^pourquoi .*(?<= )(?:couverts|clients|monde) .*(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s?$/,
    ecrite: true,
    question: (_, m) => `combien de couverts le ${m[1]} en moyenne`,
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
  // « Total des achats de novembre », puis « par fournisseur ? » : toujours novembre (C19-287).
  { mots: seule("par fournisseurs?"), apres: ["achats"], question: avec("achats par fournisseur") },
  // « Les charges fixes, c'est combien ? », puis « par jour ça fait combien ? » : ces charges, et non les ventes.
  {
    mots: seule("(?:ca fait )?(?:combien )?par jour|par jour ca fait combien"),
    apres: ["charges"],
    question: (a) =>
      /(?<= |^)(?:charges|frais|couts) fixes(?= |$)/.test(a.question)
        ? `charges fixes par jour ${a.quand}`.trim()
        : `${a.question.replace(/ ?(?<= |^)(?:par (?:mois|semaine|an)|c est combien)(?= |$)/, "")} par jour`,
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
      "(?:je |on )?l (?:atteins|atteint|ai atteint|a atteint|atteindrai) (?:(?:a )?quel jour|quand|a quelle date)(?: du mois)?|(?:quand|quel jour) (?:est ce que )?(?:je |on )l (?:atteins|atteint)",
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
  // « Le CA de la fête des mères », puis « et l'année d'avant ? » : cette fête un an plus tôt, et non la même date.
  {
    mots: seule("(?:pour )?(?:l annee d avant|l an dernier|l annee derniere|l an passe|un an avant)"),
    question: (a) => {
      const an = /\d{4}/.exec(a.quand)?.[0];
      const dite = a.derniere ?? "";
      return an && /(?<= |^)(?:fete des (?:meres|peres)|paques|pentecote|ascension)(?= |$)/.test(dite)
        ? `${dite.replace(/ 20\d\d(?= |$)/, "")} ${Number(an) - 1}`
        : null;
    },
  },
  // « La semaine de Noël l'an dernier », puis « et cette année ? » : la même fête, et non toute l'année.
  {
    mots: seule("cette annee"),
    question: (a) =>
      /(?<= |^)(?:noel|paques|nouvel an|reveillon|saint valentin|fete des \w+|toussaint|ascension|pentecote)(?= |$)/.test(
        a.derniere ?? "",
      ) && /(?<= )(?:de )?l an(?:nee)? (?:dernier|derniere|passee?)$/.test(a.derniere ?? "")
        ? a.derniere!.replace(/ (?:de )?l an(?:nee)? (?:dernier|derniere|passee?)$/, " cette annee")
        : null,
  },
  // « Je peux embaucher un extra ? », puis « ça me coûterait combien ? » : l'extra, et non le CA.
  {
    mots: seule(
      "(?:et )?(?:ca|il|elle) (?:me |nous )?(?:couterait|coutera|coute|revient a|reviendrait a) combien|combien (?:ca|il|elle) (?:me |nous )?(?:couterait|coutera|coute)",
    ),
    dite: /(?<= |^)(?:extras?|embauch\w*|recrut\w*|renforts?|serveu\w*|cuisinier\w*)(?= |$)/,
    question: () => "combien coute un extra",
  },
  // « Combien d'heures Yanis a fait ? », puis « c'est trop ? » : la durée maximale.
  {
    mots: seule("(?:est ce que )?(?:et )?c est (?:trop|legal|beaucoup|autorise|normal)"),
    apres: ["absences", "personnel"],
    question: (a) =>
      /(?<= |^)(?<!par |une |cout |l )heures?(?= |$)/.test(a.derniere ?? "")
        ? "combien d heures maximum par semaine"
        : null,
  },
  // « Combien coûte le gaz par an ? », puis « et le loyer ? » : encore sur un an (C19-369).
  {
    mots: seule(
      "(?:pour |de )?(?:le |la |les |l )(gaz|electricite|energie|eau|loyer|assurances?|telephone|entretien|frais bancaires)",
    ),
    apres: ["charges"],
    dite: /(?<= )(?:par an|a l annee|sur les 12 derniers mois)(?= |$)/,
    ecrite: true,
    question: (_, m) => `${m[1]} sur les 12 derniers mois`,
  },
  // « Combien coûte l'électricité ? », puis « combien ça me coûte par an ? » : ce poste, et non les ventes.
  {
    mots: seule(
      "(?:combien )?(?:est ce que )?(?:ca|cela|il|elle) (?:me |nous |m )?(?:coute|fait|revient a|represente) (?:combien )?(?:par an|sur (?:un an|l annee|une annee)|a l annee)|(?:combien )?(?:par an|a l annee)",
    ),
    apres: ["charges"],
    question: (a) => {
      // « Combien je paie d'abonnements par mois ? », puis « par an ? » : encore les abonnements (C19-362).
      if (/(?<= |^)abonnements(?= |$)/.test(a.derniere ?? a.question)) return "mes abonnements par an";
      const poste =
        /(?<= |^)(gaz|electricite|energie|eau|loyer|assurances?|telephone|entretien|frais bancaires)(?= |$)/;
      const dit = poste.exec(a.question)?.[1] ?? poste.exec(a.derniere ?? "")?.[1];
      return `${dit ?? "charges"} sur les 12 derniers mois`;
    },
  },
  // « Le gaz a augmenté de combien ? », puis « sur un an ».
  {
    mots: seule(
      "(?:sur|depuis|en) (?:un|1) an|(?:par rapport a |compare a )?l an(?:nee)? (?:dernier|derniere|passee?)",
    ),
    apres: ["charges"],
    dite: /(?<= |^)(?:augment\w*|hausse|monte|baisse\w*|evolu\w*)(?= |$)/,
    question: (a) => {
      const poste =
        /(?<= |^)(gaz|electricite|energie|eau|loyer|assurances?|telephone|entretien|frais bancaires)(?= |$)/.exec(
          a.question,
        )?.[1];
      return poste
        ? `${/gaz|electricite|eau/.test(poste) ? "energie" : poste} sur un an par rapport a l an dernier`
        : null;
    },
  },
  // « Mes dépenses d'eau », puis « sur un an ? » : le même sujet sur l'année, et non le chiffre d'affaires (CA15-90).
  { mots: seule("sur (?:un|1) an"), question: () => "et cette annee" },
  // « Le CA du trimestre », puis « hors taxe » : le même chiffre, qui donne déjà les deux.
  {
    mots: seule("(?:en |c est )?(?:hors taxes?|ht|ttc|toutes taxes(?: comprises)?)(?: ou (?:ttc|ht))?"),
    apres: ["ca"],
    question: pareil,
  },
  // « Mon chiffre du 14 juillet », puis « comparé à l'an dernier » : le même jour, et non toute l'année dernière.
  {
    mots: seule(
      "(?:compare\\w*|par rapport|versus|contre)(?: a| au| avec)? (?:l an dernier|l annee derniere|l an passe|l annee d avant)",
    ),
    apres: ["ca", "couverts", "personnel", "resultat"],
    question: (a) => {
      // « Mieux que la semaine dernière ? » : cette semaine reste le sujet, et non la semaine d'avant.
      if (
        a.sujets[0] === "ca" &&
        a.quand &&
        /(?<= |^)(?:mieux|plus|moins|pire|autant) (?:bien )?que(?= |$)/.test(a.question)
      )
        return `chiffre d affaires ${a.quand} par rapport a l an dernier`;
      return a.question ? `${a.question} par rapport a l an dernier` : null;
    },
  },
  // « Combien de personnes ce soir ? », puis « qui sert ? »
  {
    mots: seule("qui (?:est ce qui )?(?:sert|est au service|assure|bosse|tourne)(?: alors)?"),
    apres: ["reservations", "couverts", "prevision_ca"],
    question: (a) => `qui travaille ${a.quand || "aujourd hui"}`,
  },
  // « Donne-moi trois conseils », puis « développe le premier ».
  {
    mots: seule(
      "(?:(?:tu peux )?(?:developpe\\w*|explique\\w*|detaille\\w*|precise\\w*|parle moi du|dis m en plus sur)(?: moi)? )?(?:le |la )?(premiere?|deuxieme|second|seconde|troisieme|dernier)(?: (?:conseil|idee|piste))?(?: (?:explique|developpe|detaille|precise)\\w*(?: moi)?)?",
    ),
    apres: ["rentabilite"],
    question: (a, m) =>
      `pistes de rentabilite piste numero ${/^premi/.test(m[1]!) ? 1 : /^(?:deux|second)/.test(m[1]!) ? 2 : /^trois/.test(m[1]!) ? 3 : "derniere"} ${a.quand}`.trim(),
  },
  // « Combien d'avis négatifs ? », puis « répondu à tous ? »
  {
    mots: seule(
      "(?:j ai |on a |ai je |a t on )?(?:bien )?repondu (?:a )?(?:tous|toutes|tout le monde)|(?:ils|elles) ont (?:tous |toutes )?(?:eu )?(?:une )?reponses?",
    ),
    apres: ["avis"],
    question: () => "combien d avis sans reponse",
  },
  // « Combien de jours ouverts en novembre ? », puis « et en octobre ? » : le même compte, sur l'autre mois.
  {
    mots: seule("(?:en |pour )?(janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)"),
    apres: ["ventes_detail"],
    question: (a, m) =>
      /(?<= |^)combien de jours (?:\w+ ){0,4}ouverte?s?(?= |$)/.test(a.derniere ?? "")
        ? `combien de jours ouverts en ${m[1]}`
        : null,
  },
  // « Ventes de la semaine 50 », puis « et la 49 ? ».
  {
    mots: seule("(?:pour )?(?:la|celle de la) (?:n |numero )?([1-9]|[1-4]\\d|5[0-3])"),
    question: (a, m) => {
      const lue = /(?<= |^)semaine (?:n |numero )?\d{1,2}(?= |$)/;
      return lue.test(a.question) ? a.question.replace(lue, `semaine ${m[1]}`) : null;
    },
  },
  // « Je peux fermer le lundi ? », puis « ça me coûterait combien ? » : ce même jour, et non toutes les ventes.
  {
    mots: seule(
      "(?:ca |cela |je )?(?:me |nous |m |en )?(?:ferait |fera |fait )?(?:perdre|perdrais|perds|coute|couterait|coutera) combien|combien (?:je |ca me |ca |j y )?(?:perds|perdrais|perd|coute|couterait)",
    ),
    question: (a) => {
      const jour =
        /(?<= |^)(?:fermer|ferme|fermait|fermais) (?:le |les |ce )?(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s?(?= |$)/.exec(
          `${a.question} ${a.derniere ?? ""}`,
        )?.[1];
      return jour ? `combien je perds si je ferme le ${jour}` : null;
    },
  },
  // « Quel jour je devrais fermer ? », puis « et si je ferme ce jour-là, je perds combien ? » : ce jour de la semaine.
  {
    mots: seule(
      "(?:si |quand )?(?:je |on )(?:ferme|fermais|fermait) (?:ce jour(?: la)?|ce jour ci)(?: .+)?|combien (?:.+ )?si (?:je |on )(?:ferme|fermais|fermait) ce jour(?: la)?",
    ),
    dite: /(?<= |^)quel jour .*fermer?(?= |$)/,
    ecrite: true,
    question: () => "quel jour je gagne le moins d argent",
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
  // « Mes charges ont-elles augmenté ? », puis « laquelle surtout ? ».
  {
    mots: seule("(?:lesquelles|laquelle|quoi)(?: (?:surtout|le plus|en particulier|principalement))?"),
    apres: ["charges"],
    dite: /(?<= |^)(?:augment|mont|hauss)\w*(?= |$)/,
    question: (a) => `quelle charge a le plus augmente ${a.quand}`.trim() + memeContre(a),
  },
  // « Dernier avis reçu ? », puis « je réponds quoi ? ».
  {
    mots: seule(
      "(?:je |on |il faut |comment |qu est ce que je )*(?:lui |leur |y )?(?:reponds?|repondre)(?: quoi| comment| a ca)?",
    ),
    apres: ["avis"],
    question: () => "comment repondre a un avis",
  },
  { mots: seule("chez (?:quels? fournisseurs?|qui)|a qui"), apres: ["a_payer"], question: pareil },
  // « Température du frigo 1 », puis « hier soir ? ».
  {
    mots: seule("(hier|avant hier|aujourd hui)(?: (?:soir|matin|midi))?"),
    apres: ["haccp"],
    dite: /(?<= |^)temperatures?(?= |$)/,
    question: (a, m) => `${a.question.replace(a.quand, "").trim()} ${m[1]}`,
  },
  // « Résas samedi soir », puis « c'est complet ? » : ce soir-là, et non aujourd'hui.
  {
    mots: seule("(?:est ce que )?(?:c est|on est|on sera|ce sera) (?:complet|plein)(?: ou (?:pas|non))?"),
    apres: ["reservations"],
    question: (a) => (a.quand ? `on est complet ${a.quand}` : null),
  },
  // « On est combien ce soir en salle ? », puis « il en faudrait combien ? ».
  {
    mots: seule(
      "(?:il |on )?(?:en )?(?:faudrait|faut|nous en faut|m en faut|aurait besoin de) combien(?: en tout| au total)?",
    ),
    apres: ["equipe_jour"],
    question: (a) => (a.quand ? `il me faut combien de personnes ${a.quand}` : null),
  },
  // « Qui bosse demain ? », puis « Lou finit à quelle heure ? » : demain, et non toute la semaine (tour 189).
  {
    mots: seule("([a-z]{2,}) (?:finit|commence|arrive|part|termine|embauche|debauche) (?:a quelle heure|quand)"),
    apres: ["equipe_jour"],
    question: (a, m) =>
      a.quand && !/semaine|mois/.test(a.quand)
        ? `${m[0].replace(/^(?:(?:et|ok|oui|mais|donc|alors) )+/, "")} ${a.quand}`
        : null,
  },
  // « Jeudi 17 au soir », puis « et le même soir la semaine d'avant ? » ; « samedi dernier », puis « et celui d'avant ? ».
  {
    mots: seule(
      "(?:(?:le |la )?meme (?:jour|soir|midi|service) )?(?:de )?la semaine (?:d avant|precedente|derniere)|(?:celui|celle) d avant|(?:le |la )(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche) d avant",
    ),
    apres: ["ca", "couverts", "resultat", "meilleures_ventes", "paiements"],
    dite: /(?<= |^)le \d{2}\/\d{2}\/\d{4}/,
    question: (a, m) => {
      // « Et le dimanche d'avant ? » après un samedi : ce dimanche-là, et non le samedi d'avant (tour 189).
      const avant = m[1] ? jourAvant(a.quand, m[1]) : septJoursAvant(a.quand);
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
/** Après une règle du métier, sans chiffre : seule la question écrite dit de quoi on parle. */
const ALLERGIQUE = /(?<= )allergiques? (?:a la |a l |au |aux |a )([a-z]{3,}(?: a coques?)?)/;
const JOUR_DIT =
  /(?<= )(demain(?: soir| midi)?|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: prochain)?(?: soir| midi)?)(?= |$)/;
const SALAIRE_DE =
  /(?<= |^)(?:salaire|remuneration|paie|fiche de paie) (?:de |d )(?!la |le |les |l |mon |ma |mes )([a-z]{3,})$/;
const VENTES_DE =
  /^combien ([a-z]{3,}) a (?:vendu|encaisse|fait)(?= |$)(?: de (?:ca|chiffre|ventes?))?|^(?:le |la |les |quel est le )?(?:chiffre|ca|ventes?|ticket moyen|part) (?:de |d )(?!la |le |les |l |mon |ma |mes )([a-z]{3,})(?= |$)/;
/** « Un extra à 12 euros de l'heure pendant 6 heures » : le taux, puis les heures. */
const EXTRA_PAYE =
  /(?<= |^)extra (?:(?:[a-z]+di|dimanche|demain|payee?) ){0,2}a (\d+(?:[.,]\d+)?) ?(?:euros|€) (?:[a-z]+ ){0,6}(\d+(?:[.,]\d+)?) ?h(?:eures?)?(?= |$)/;

/** « Combien de portions dans 5 kg à 180 grammes ». */
const PORTIONS =
  /^combien de portions (?:de \w+ )?(?:de (?<avant>\d+) ?(?:g|grammes?) )?dans (?<kilos>\d+(?:[.,]\d+)?) ?(?:kg|kilos?)(?: de \w+)?(?: a (?<apres>\d+) ?(?:g|grammes?))?(?: avec \d+ % de pertes?)?$/;

const APRES_UNE_REGLE: readonly {
  mots: RegExp;
  dite: RegExp;
  question: string | ((m: RegExpExecArray, derniere: string) => string);
}[] = [
  // Tour 190. « J'ai embauché quelqu'un, rien déclaré », puis « je risque combien ? ».
  {
    mots: seule(
      "(?:et )?(?:je |on )?risque (?:combien|quoi|gros)|(?:c est |il y a )?(?:quoi |une |combien l )amende|qu est ce que (?:je |on )risque",
    ),
    dite: /(?<= |^)(?:declare\w*|dpae|au noir|embauche\w* .*(?:rien|pas))(?= |$)/,
    question: "que risque un employeur pour un salarie non declare",
  },
  // « Je veux passer mon CDD en CDI », puis « faut faire quoi comme papier ? ».
  {
    mots: seule(
      "(?:il )?(?:faut|je dois|on doit) (?:faire )?quoi(?: comme)?(?: papiers?| document)?|quels? (?:papiers?|documents?)|(?:il )?faut quels? (?:papiers?|documents?)",
    ),
    dite: /(?<= |^)cdd .*cdi(?= |$)/,
    question: "comment ecrire un avenant cdd en cdi",
  },
  // « Combien de fois changer l'huile ? », puis « comment je sais si elle est morte ? ».
  {
    mots: seule(
      "(?:et )?comment (?:je |on )?(?:sais|sait|savoir|vois|voit|voir) (?:si|quand|qu) (?:elle |il |l huile )?(?:est )?(?:morte|usee|finie|bonne|foutue|a changer|encore bonne)",
    ),
    dite: /(?<= |^)(?:huiles?|friture|friteuse)(?= |$)/,
    question: "comment savoir si l huile est usee",
  },
  // Tour 194. « Un client veut pas payer », puis « je peux garder sa carte d'identité ? », « j'appelle la police ? » : jamais la carte bancaire.
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:(?:je |on )(?:peux |peut |dois |doit )?(?:garder?|prendre|prends|confisquer?) (?:sa |une |la )(?:carte|piece) d identite|(?:je |j |on )(?:dois |peux |peut )?appelle(?:r)? (?:la police|les flics|la gendarmerie))",
    ),
    dite: /(?<= |^)client\w* (?:\w+ ){0,4}(?:payer|paye|paie)(?= |$)/,
    question: "un client refuse de payer",
  },
  // « J'ai un nouveau cuisinier lundi », puis « je dois faire quoi avant ? ».
  {
    mots: seule(
      "(?:et )?(?:(?:je |on )(?:dois |doit )?(?:fais |faire |prepare(?:r)? )quoi(?: avant| pour lui| pour son arrivee)?|il faut (?:faire |preparer )?quoi avant|quoi faire avant)",
    ),
    dite: /^preparer l arrivee d un nouveau salarie$/,
    question: "preparer l arrivee d un nouveau salarie",
  },
  // « Ma terrasse me coûte combien ? », puis « je dois la déclarer à la mairie ? ».
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:(?:je |on )(?:dois |doit )|il faut |faut )?(?:que je )?(?:la |une )?(?:declarer?|declaration|autorisation|demander(?: une autorisation)?)(?: (?:a|de) la mairie)?",
    ),
    dite: /(?<= |^)terrasses?(?= |$)/,
    question: "terrasse sur le trottoir autorisation de la mairie",
  },
  // « Je veux changer ma carte », puis « j'enlève quoi ? », « je rajoute quoi ? ».
  {
    mots: seule("(?:et )?(?:je |j |on )(?:enleve|retire|supprime|vire) (?:quoi|quels plats|quel plat|lesquels|lequel)"),
    dite: /(?<= |^)(?:changer|refaire|nouvelle|raccourcir) (?:de |ma |la |notre )?carte(?= |$)/,
    question: "produits les moins vendus",
  },
  // « Et je rajoute quoi ? » : comment choisir un plat.
  {
    mots: seule("(?:et )?(?:je |j |on )(?:rajoute|ajoute|mets) (?:quoi|quels plats|quel plat)(?: a la place)?"),
    dite: /(?<= |^)(?:changer|refaire|nouvelle|raccourcir) (?:de |ma |la |notre )?carte(?= |$)|^produits les moins vendus$/,
    question: "remplacer un plat de la carte par quoi",
  },
  // « J'ai oublié de déclarer une embauche », puis « je peux le faire maintenant ? ».
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )(?:peux |peut )(?:encore )?(?:le |la )(?:faire|declarer)(?: (?:maintenant|en retard|apres coup|quand meme|aujourd hui))?",
    ),
    dite: /(?<= |^)(?:declarer (?:une embauche|un salarie|un extra)|dpae|travail dissimule|au noir|non declaree?)(?= |$)/,
    question: "j ai oublie de declarer un salarie",
  },
  // « Le lait est périmé d'hier », puis « et les yaourts ? » : la même règle.
  {
    mots: seule(
      "(?:et )?(?:pour )?(?:les |le |la |des |un |une )(?:yaourts?|creme|lait|jambon|viandes?|poissons?|poulets?|charcuterie)",
    ),
    dite: /(?<= |^)(?:perimee?s?|dlc)(?= |$)/,
    question: (_, d) => d,
  },
  // « Combien coûte un couvert ? », puis « et je le vends combien ? ».
  {
    mots: seule("(?:et )?(?:je |on )(?:le |les )(?:vends?|facture) combien"),
    dite: /(?<= |^)coute un couvert(?= |$)/,
    question: "ticket moyen",
  },
  // « Mon chef me coûte combien ? », puis « et si je l'augmente de 200 euros ? ».
  {
    mots: seule("(?:et )?(?:si )?(?:je |on )l augmente de (\\d{1,4}) euros(?: (?:par mois|de plus|brut|net))*"),
    dite: /(?<= |^)coute (?:mon|ma|un|une|le|la) (?:chef|cuisini\w+|serveu\w+|commis|plongeur|salariee?|second|barman|apprentie?)(?= |$)/,
    question: (m) => `combien coute une augmentation de ${m[1]} euros brut par mois sur un an`,
  },
  // Puis « il vaut mieux une prime ? ».
  {
    mots: seule(
      "(?:et )?(?:il |ca )?(?:vaut|vaudrait) (?:mieux|pas mieux) (?:lui donner )?une prime|(?:et )?(?:plutot )?une prime (?:plutot|c est mieux)",
    ),
    dite: /(?<= |^)(?:augmentation|augmenter|l augmente)(?= |$)/,
    question: "prime ou augmentation",
  },
  // « Mes plus gros fournisseurs ? », puis « je dépends trop du premier ? », « j'en cherche un autre comment ? ».
  {
    mots: seule(
      "(?:et )?(?:je |on )depend(?:s)? trop (?:du premier|de lui|d eux|d un seul|de ce fournisseur)|(?:et )?(?:comment )?(?:je |j |on )(?:en )?(?:cherche|trouve|prends) un autre(?: comment| fournisseur)?",
    ),
    dite: /(?<= |^)fournisseurs?(?= |$)/,
    question: "changer de fournisseur",
  },
  // « Les desserts ça marche pas », puis « je fais quoi ? ».
  {
    mots: seule("(?:et )?(?:(?:je |on )fais? quoi|comment (?:je |on )fais?|que faire|quoi faire)"),
    dite: /^(?:les |mes |le |la )(?:desserts?|entrees?|vins?|cocktails?|boissons|cafes?|formules?|menus?) (?:ca |ne )?(?:se vend(?:ent)?|marche(?:nt)?|part(?:ent)?) pas(?= |$)|^ventes de (?:desserts?|entrees?|vins?|cocktails?|boissons|cafes?|formules?)/,
    question: (_, d) =>
      `comment vendre plus de ${/(desserts?|entrees?|vins?|cocktails?|boissons|cafes?|formules?|menus?)/.exec(d)![1]}`,
  },
  // « La plonge est en panne », puis « je lave comment ? ».
  {
    mots: seule(
      "(?:et )?(?:du coup )?(?:comment )?(?:je |on )(?:lave|fais la vaisselle|fait la vaisselle)(?: comment| (?:a la main|la vaisselle))*",
    ),
    dite: /(?<= |^)(?:plonge|lave vaisselle|lave verres?)(?= |$)/,
    question: "laver la vaisselle sans lave vaisselle",
  },
  // « Combien j'ai de salariés ? », puis « et les apprentis ? ».
  {
    mots: seule(
      "(?:et )?(?:combien )?(?:d |les |des |en |de )?(apprentis?|extras?|saisonniers?|stagiaires?|interimaires?)",
    ),
    dite: /^combien (?:j ai de |de |on a de )?(?:salaries|employes|personnes|cdi|cdd|en cdi|en cdd)(?= |$)/,
    question: (m) => `combien ${/^[aei]/.test(m[1]!) ? "d " : "de "}${m[1]}`,
  },
  // « Mes congés à valider ? », puis « je peux refuser ? ».
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )(?:peux |peut |ai le droit de |a le droit de )(?:les |la |le )?refuser?",
    ),
    dite: /(?<= |^)(?:conges?|vacances)(?= |$)/,
    question: "refuser des conges",
  },
  // « Il fait 35 degrés en cuisine », puis « ils peuvent arrêter le travail ? ».
  {
    mots: seule(
      "(?:et )?(?:est ce qu )?(?:ils |il |elle |l equipe |les salaries |mes salaries )(?:peuvent|peut|ont le droit d|a le droit d) ?(?:arreter|s arreter|partir|refuser)(?: (?:le travail|de travailler|de bosser))?",
    ),
    dite: /(?<= |^)(?:degres?|chaleur|canicule|froid|gaz|fumee)(?= |$)/,
    question: "droit de retrait",
  },
  // « J'ai un anniversaire de 25 personnes », puis « je prends combien par personne ? », « quel menu ? ».
  {
    mots: seule(
      "(?:et )?(?:(?:je |on )(?:prends?|demande|facture|compte|mets) combien (?:par personne|par tete|chacun)|quel (?:prix|tarif)(?: par personne)?|(?:je |on )(?:fais|fait|propose|mets) quel menu|quel menu(?: (?:je |on )?(?:propose|faire))?)",
    ),
    dite: /(?<= |^)(?:groupe|anniversaire|mariage|banquet|bapteme|\d{2,3} personnes)(?= |$)/,
    question: "prix d un menu de groupe par personne",
  },
  // « Mon caissier s'est trompé de 50 euros », puis « je corrige comment ? ».
  {
    mots: seule("(?:et )?(?:comment )?(?:je |on )(?:corrige|rectifie)(?: ca| la caisse)?(?: comment)?"),
    dite: /(?<= |^)(?:caissi\w+|caisse|salaire|ticket)(?= |$)/,
    question: "corriger une erreur de caisse",
  },
  // Tour 193. « Le frigo est à 9 », puis « et si je le répare aujourd'hui ? ».
  {
    mots: seule(
      "(?:et )?(?:si )?(?:je |on )(?:le |la )(?:repare|fais reparer|fait reparer)(?: (?:aujourd hui|demain|ce soir|vite|moi meme))?",
    ),
    dite: /(?<= |^)(?:frigos?|chambre froide|congelateur|refrigerateur|frigo trop chaud)(?= |$)/,
    question: "remettre des produits dans un frigo repare",
  },
  // « Je veux ouvrir le lundi », puis « faut combien de clients pour que ça vaille le coup ? ».
  {
    mots: seule(
      "(?:et )?(?:il )?(?:me |nous )?(?:faut|faudrait) combien de (?:clients?|couverts?|monde)(?: pour (?:que ca vaille le coup|que ce soit rentable|etre rentable|rentrer dans (?:mes|les) frais|que ca marche))?",
    ),
    dite: /(?<= |^)ouvrir(?= |$)/,
    question: "combien de couverts par jour pour ne pas perdre d argent",
  },
  // « Le client veut une facture avec la TVA », puis « je mets quel taux ? », « et s'il prend de l'alcool ? ».
  {
    mots: seule("(?:et )?(?:je |on )?(?:mets?|met|applique|compte)? ?(?:quel|c est quel) taux(?: de tva)?"),
    dite: /(?<= |^)(?:factures?|notes?|tva)(?= |$)/,
    question: "taux de tva au restaurant",
  },
  {
    mots: seule(
      "(?:et )?(?:s il |si il |si elle |si on |si le client )(?:prend|boit|commande|prennent) (?:de l alcool|du vin|une biere|un verre|un aperitif)",
    ),
    dite: /(?<= |^)(?:taux de tva|tva|factures?)(?= |$)/,
    question: "quel taux de tva sur l alcool",
  },
  // « J'ai trop de stock », puis « je le passe comment ? ».
  {
    mots: seule(
      "(?:et )?(?:comment )?(?:je |on )(?:le |l |les )?(?:passe|passer|ecoule|ecouler|vide|liquide)(?: comment)?",
    ),
    dite: /(?<= |^)(?:stocks?|surstock)(?= |$)/,
    question: "que faire de mon stock en trop",
  },
  // « Mes salariés veulent être augmentés », puis « si je donne 50 euros à chacun, ça fait combien ? ».
  {
    mots: seule(
      "(?:et )?si (?:je |on )(?:leur )?(?:donne|mets|rajoute|ajoute) (\\d{1,3}) euros(?: de plus)?(?: (?:a chacun|chacun|a tous|a tout le monde|par personne|par tete))?(?: (?:ca (?:fait|coute|me coute) combien|combien ca (?:fait|coute)))?",
    ),
    dite: /(?<= |^)(?:augmentations?|augmenter)(?= |$)/,
    question: (m) => `augmenter tous les salaries de ${m[1]} euros`,
  },
  // Tour 192. « Passer mes plats à 1 euro de plus », puis « ça rapporte combien ? », « les clients vont râler ».
  {
    mots: seule(
      "(?:et )?(?:ca |cela )(?:me |nous )?(?:rapporte|rapporterait|rapportera|fait|ferait) combien(?: en plus| de plus| par mois| au total)*",
    ),
    dite: /^un euro de plus sur tous les prix$/,
    question: "si le ticket moyen augmente de 1 euro",
  },
  {
    mots: seule(
      "(?:et )?(?:les |mes )clients (?:vont|risquent de|vont pas) (?:raler|se plaindre|partir|le prendre mal|apprecier)",
    ),
    dite: /^un euro de plus sur tous les prix$/,
    question: "les clients trouvent que c est cher",
  },
  // « Un salarié part vendredi », puis « je lui donne quoi comme papiers ? », « et ses congés pas pris ? ».
  {
    mots: seule(
      "(?:et )?(?:je |on )(?:lui )?(?:donne|dois donner|fais|prepare|remets) (?:quoi comme|quels?) (?:papiers?|documents?)",
    ),
    dite: /(?<= |^)salarie qui part$/,
    question: "quels papiers donner a un salarie qui part",
  },
  {
    mots: seule(
      "(?:et )?(?:pour )?(?:ses|les) (?:conges?|cp)(?: (?:payes|restants))?(?: (?:pas|non|qu il n a pas|qu elle n a pas) pris)?",
    ),
    dite: /(?<= |^)salarie qui part$/,
    question: "conges non pris d un salarie qui part",
  },
  // « La livraison était incomplète », puis « je fais une réclamation comment ? ».
  {
    mots: seule("(?:et )?(?:comment )?(?:je |on )?(?:fais|fait|faire|depose) une (?:reclamation|plainte)(?: comment)?"),
    dite: /(?<= |^)(?:livraisons?|livreur|fournisseurs?|facture|ce qui est arrive)(?= |$)/,
    question: "la livraison etait incomplete",
  },
  // « Mes ventes à emporter ? », puis « et la part dans le total ? ».
  {
    mots: seule("(?:et )?(?:c est )?(?:la |quelle |sa )?part (?:dans le|du|sur le) (?:total|chiffre|ca)"),
    dite: /(?<= |^)a emporter(?= |$)/,
    question: "part des ventes a emporter",
  },
  // « Combien de pourboires ? », puis « faut les déclarer ? ».
  {
    mots: seule("(?:et )?(?:il )?(?:faut|je dois|on doit)(?: il)? (?:les |que je les )?(?:declarer?)"),
    dite: /(?<= |^)pourboires?(?= |$)/,
    question: "faut il declarer les pourboires",
  },
  // Tour 191. « Lequel augmente le plus ? », puis « je peux négocier comment ? ».
  {
    mots: seule(
      "(?:et )?(?:comment )?(?:je |on )?(?:peux |peut |dois )?(?:negocie|negocier)(?: comment| avec lui| avec eux| ca| le prix| les prix)*",
    ),
    dite: /(?<= |^)(?:fournisseurs?|achats?|prix|hausses?|augment\w*)(?= |$)/,
    question: "comment negocier avec un fournisseur",
  },
  // « Je veux embaucher un serveur », puis « faut combien de ventes en plus ? », « quels papiers ? », « et pour un extra ? ».
  {
    mots: seule(
      "(?:et )?(?:il )?(?:me |nous )?(?:faut|faudrait) combien de (?:ventes?|ca|chiffre)(?: en plus| de plus)?(?: pour (?:ca|le payer|la payer))?",
    ),
    dite: /(?<= |^)(?:embauch\w*|recrut\w*|coute\w* (?:un |une )?(?:salarie|serveur|cuisinier|commis|plongeur)\w*|ventes pour payer un salarie)(?= |$)/,
    question: "combien de ventes pour payer un salarie",
  },
  {
    mots: seule(
      "(?:et )?(?:(?:je |on )(?:fais|fait|dois faire|prepare) |il faut |faut |c est )?quels? (?:papiers?|documents?|demarches?)(?: (?:il )?(?:faut|a faire))?",
    ),
    dite: /(?<= |^)(?:embauch\w*|recrut\w*|coute\w* (?:un |une )?(?:salarie|serveur|cuisinier|commis|plongeur)\w*|ventes pour payer un salarie)(?= |$)/,
    question: "quels papiers pour embaucher",
  },
  {
    mots: seule("(?:et )?pour un extra"),
    dite: /(?<= |^)(?:embauch\w*|recrut\w*|papiers?)(?= |$)/,
    question: "papiers pour embaucher un extra",
  },
  // « Quelle température pour la viande ? », puis « et si c'est au-dessus ? », « combien de temps max ? ».
  {
    mots: seule(
      "(?:et )?(?:si )?(?:c est |elle est |il est |ca passe |ca monte )?au dessus(?: (?:je |on )(?:fais|fait) quoi)?",
    ),
    dite: /(?<= |^)temperatures?(?= |$)/,
    question: "la chambre froide est trop chaude",
  },
  {
    mots: seule("(?:et )?(?:pendant )?combien de temps(?: (?:max(?:imum)?|au max(?:imum)?|au plus))?"),
    dite: /(?<= |^)(?:temperatures?|froide est trop chaude|hors du (?:frigo|froid))(?= |$)/,
    question: "combien de temps la viande peut rester hors du frigo",
  },
  // « Je dois la payer pendant son arrêt ? », puis « et si ça dure un mois ? » : la même réponse.
  {
    mots: seule(
      "(?:et )?si (?:ca |il |elle |l arret )(?:dure|continue|se prolonge|est prolongee?)(?: (?:longtemps|(?:plus d |pendant )?(?:un|une|deux|trois|\\d+) (?:mois|semaines?)))?",
    ),
    dite: /(?<= |^)(?:arret|malade|maladie)(?= |$)|(?<= |^)pay\w* .*absen/,
    question: (_, derniere) => derniere,
  },
  // « Je dois lui payer des heures sup ? », puis « à combien ? ».
  {
    mots: seule("(?:et )?(?:a combien|combien de plus|c est paye combien|majorees? (?:a |de )?combien)"),
    dite: /(?<= |^)(?:payer|paye|dois).* heures? sup\w*(?= |$)/,
    question: (_, derniere) => derniere,
  },
  // Tour 190. « Un client a été malade », puis « je lui réponds quoi ? ».
  {
    mots: seule(
      "(?:je |on )(?:lui |leur )?(?:reponds?|dis|dit) quoi|(?:que |quoi )(?:lui |leur )?(?:repondre|dire)|qu est ce que (?:je |on )(?:lui |leur )?(?:reponds?|dis|dit)",
    ),
    dite: /(?<= |^)(?:malades?|intoxi\w*|vomi\w*)(?= |$)/,
    question: "que repondre a un client malade apres un repas",
  },
  // « Les titres resto, on est obligé ? », puis « et le dimanche ? ».
  {
    mots: seule("(?:et )?(?:le |les )?(dimanches?|jours? feries?|week end)"),
    dite: /(?<= |^)(?:titres?|tickets?) resto?(?:aurant)?s?(?= |$)/,
    question: "les titres restaurant le dimanche",
  },
  // « Un salarié n'a pas pointé hier », puis « c'est qui ? ».
  {
    mots: seule("(?:c est |c etait )?qui(?: ca| c est)?|lequel|laquelle|son nom"),
    dite: /(?<= |^)point(?:e|er|ages?)(?= |$)/,
    question: (_, derniere) => derniere,
  },
  // Tour 186. « Je réponds quoi à un mauvais avis ? », puis « ça a monté depuis l'an dernier ? » : la note, pas les ventes.
  {
    mots: seule("(?:ca|elle|la note) a (?:monte|baisse|augmente|change|progresse|bouge)( depuis .+)?"),
    dite: /(?<= |^)avis(?= |$)/,
    question: (m) => `ma note a monte${m[1] ?? " depuis l an dernier"}`,
  },
  // « Je peux lui retirer du salaire ? », puis « je fais comment pour l'avertir ? », « et s'il recommence ? ».
  {
    mots: seule(
      "(?:je |on )(?:fais|fait) comment pour (?:l avertir|lui donner un avertissement)|comment (?:je |on )?(?:l averti[rst]|lui donne\\w* un avertissement)",
    ),
    dite: /(?<= |^)(?:salaires?|paye|retards?|absen\w*|vol\w*|faute|insult\w*)(?= |$)/,
    question: "comment donner un avertissement",
  },
  // « Quel est mon objectif ? », puis « je vais l'atteindre ? » : oui ou non d'abord.
  {
    mots: seule("(?:est ce que )?(?:je |on )(?:vais|va|peux|peut) (?:l |y )(?:atteindre|arriver|tenir)"),
    dite: /(?<= |^)objectif(?= |$)/,
    question: "est ce que je vais atteindre mon objectif",
  },
  // Tour 184. « Mon entrecôte coûte 9 € et je la vends 24 », puis « je devrais la vendre combien ? ».
  {
    mots: seule(
      "(?:et )?(?:je |on )(?:devrais |devrait |dois |doit )(?:le |la )?vendre (?:a )?combien|(?:et )?(?:a )?quel (?:prix|tarif)(?: alors| du coup)?",
    ),
    dite: /(?<= )coute (\d+(?:[.,]\d+)?) ?(?:euros?|€)(?= |$).*(?<= )(?:vends|vend|vendu|vendue)(?= |$)/,
    question: (_, derniere) =>
      `quel prix pour un plat qui me coute ${/(?<= )coute (\d+(?:[.,]\d+)?)/.exec(derniere)![1]} euros`,
  },
  // « Combien de portions dans 5 kg à 180 g ? », puis « et avec 15 % de perte ? » : le poids qui reste.
  {
    mots: seule(
      "(?:et )?(?:avec |si j ai |si je perds )(\\d{1,2}) ?(?:%|pour ?cent)(?: (?:de |d )?(?:pertes?|dechets?|parage|epluchage))?",
    ),
    dite: PORTIONS,
    question: (m, derniere) => {
      const { kilos, avant, apres } = PORTIONS.exec(derniere)!.groups!;
      const grammes = avant ?? apres;
      return grammes ? `combien de portions dans ${kilos} kg a ${grammes} grammes avec ${m[1]} % de pertes` : derniere;
    },
  },
  {
    mots: seule(
      "(?:et )?combien de plats (?:il )?(?:faut|faudrait|me faut|je dois avoir|je garde|c est bien)(?: il)?|(?:et )?(?:c est quoi )?(?:le )?bon nombre(?: de plats)?",
    ),
    dite: /(?<= |^)(?:carte|menu)(?= |$).*(?<= )(?:longue?|courte?|grande?|remplie?)(?= |$)/,
    question: (_, derniere) => derniere,
  },
  // « Je veux faire une formule midi à 16 € », puis « je mets quoi dedans ? », « c'est rentable ? ».
  {
    mots: seule(
      "(?:et )?(?:je |on )(?:mets|met) quoi(?: dedans)?|(?:et )?(?:avec )?quoi dedans|(?:et )?(?:est ce que )?(?:c est |ce sera |ce serait )rentable",
    ),
    dite: /(?<= |^)(?:formules?|menus?)(?= |$).*(?<= )\d+(?:[.,]\d+)? ?(?:euros?|€)(?= |$)/,
    question: "composer une formule du midi",
  },
  {
    mots: seule(
      "(?:et )?si (?:je |on )(?:l |le |la |les )?offr\\w+(?: a (?:un|mes|au) clients?)?|(?:et )?(?:je |on )peux l offrir",
    ),
    dite: /(?<= |^)cafes?(?= |$)/,
    question: "offrir un cafe au client",
  },
  {
    mots: seule(
      "(?:et )?meme si (?:la |le |les |l )?[a-z]+(?: [a-z]+)? (?:est|sont|vient|viennent) (?:achetee?s?|surgelee?s?|industriel(?:le)?s?|toute? faite?|congelee?s?)(?: [a-z]+)?|(?:et )?(?:je |on )risque quoi",
    ),
    dite: /^la mention fait maison$/,
    question: "la mention fait maison",
  },
  // « Quels plats n'ont pas de fiche ? », puis « comment je les ajoute ? ».
  {
    mots: seule(
      "(?:et )?comment (?:je |on )?(?:les |la |le |l |en )?(?:ajoute|ajouter|cree|creer|fais|faire|remplis|remplir)(?: une)?",
    ),
    dite: /(?<= |^)plats?(?= |$).*(?<= )(?:pas|sans)(?= |$).*fiches?(?= |$)/,
    question: "comment creer une fiche technique",
  },
  // « Combien me coûte mon burger ? », puis « je gagne combien dessus ? » : ce plat, et non le mois.
  {
    mots: seule(
      "(?:et )?(?:je |on |il |elle |ca )(?:me )?(?:gagne|rapporte|laisse|marge|fais|fait) (?:combien|quoi)(?: dessus| de marge)?|(?:et )?(?:quelle )?(?:ma |la )?marge(?: dessus)?",
    ),
    dite: /(?<= )(?:coute(?: a faire)?|revient(?: a)?) (?:mon|ma|mes|le|la|un|une) (?!equipe|salaries?|loyer|personnel|serveu|cuisinie|chef|extra|apprenti|commis|plongeu|banque|assurance|terrasse|livraison|voiture|vehicule|camion|scooter|velo|utilitaire|four|frigo|congelateur|machine|caisse|comptable|telephone|internet|electricite|energie|publicite|site|menage|travaux)([a-z]{4,})$/,
    question: (_, derniere) => `marge du ${/([a-z]{4,})$/.exec(derniere)![1]}`,
  },
  // « Coefficient multiplicateur, c'est quoi ? », puis « le mien est à combien ? » : son coût matière le donne.
  {
    mots: seule("(?:et )?(?:le mien|chez moi|pour moi)(?: (?:est |c est |il est )?(?:a |de )?(?:combien|quoi))?"),
    dite: /(?<= |^)coef(?:ficient)?(?= |$)/,
    question: "mon cout matiere ce mois ci",
  },
  // Tour 183 : une coupure de courant, puis « et la chambre froide ? » : un relevé d'hier dirait à tort que tout va bien.
  {
    mots: seule(
      "(?:et )?(?:(?:pour|dans) )?(?:la |le |les |l |mes |mon |ma )?(?:chambres? froides?|frigos?|congelateurs?|congelo|surgeles?|vitrines?|armoires? froides?|froid|produits?|viandes?|poissons?|stocks?|marchandises?|nourriture)(?: (?:ca tient|ils tiennent|ca se garde|tient) combien de temps)?",
    ),
    dite: /(?<= |^)(?:disjonct\w*|(?:coupures?|pannes?|coupee?|plus|sans|saute) (?:\w+ ){0,2}(?:courant|electricite)|(?:courant|electricite) (?:\w+ ){0,3}(?:coupee?|saute|revenue?|partie?))(?= |$)/,
    question: "coupure de courant la chambre froide",
  },
  // « Combien de réservations ce soir ? », puis « et la dernière ? ».
  {
    mots: seule(
      "(?:et )?(?:(?:a )?quelle heure (?:arrive|est|vient) (?:la derniere|le dernier)(?: table| client)?|(?:la derniere|le dernier)(?: table| client)?(?: (?:arrive |est |vient )?(?:a quelle heure|quand))?)",
    ),
    dite: /^(?:combien de |liste des |les |mes |premiere )?(?:reservations?|tables? reservees?) .*(?:ce soir|ce midi|demain(?: soir| midi)?|aujourd hui|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: soir| midi| prochain)?)$/,
    question: (_, derniere) =>
      `derniere reservation ${/(?:ce soir|ce midi|demain(?: soir| midi)?|aujourd hui|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: soir| midi| prochain)?)$/.exec(derniere)![0]}`,
  },
  // « Un salarié n'est pas venu », puis « je peux lui facturer ? » : ce n'est pas une table.
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )(?:peux|peut) (?:lui |le |la )?(?:faire payer|facturer|(?:retenir|retirer|enlever|deduire) (?:sa |la )?(?:journee|paie))(?: (?:sa |la )?journee)?",
    ),
    dite: /(?<= |^)(?:salariee?|serveu(?:r|se)|cuisiniere?|employee?|commis|plongeur|extra|apprentie?) .*(?:pas (?:venue?|presentee?|pointe)|absente?)(?= |$)/,
    question: "retirer du salaire pour une absence",
  },
  // « Mon chef est en arrêt », puis « je le paie combien ? ».
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )(?:dois |doit |vais )?(?:le |la |lui )?(?:paie|paye|payer|verse|verser)(?: (?:combien|quoi|son salaire|quand meme))?|(?:et )?(?:son|sa) (?:salaire|paie)",
    ),
    // « Mon frigo est en arrêt » : il faut une personne.
    dite: /(?<= |^)(?:arrets? (?:maladie|de travail)|(?:chef|serveu(?:r|se)|cuisiniere?|salariee?|employee?|commis|plongeur|extra|apprentie?|second|barman|manager|responsable) (?:\w+ ){0,3}(?:malade|en arret))(?= |$)/,
    question: "je dois payer un salarie en arret",
  },
  // « J'ai reçu une facture que je n'ai jamais commandée », puis « je dois la payer ? ».
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )(?:dois |doit |suis oblige de )?(?:la |le )?(?:paie|paye|payer|regler)(?: quand meme)?",
    ),
    dite: /^une facture d un fournisseur inconnu$/,
    question: (_, derniere) => derniere,
  },
  // « Mes ventes baissent », puis « je commence par quoi ? » : les pistes, et non les choses à faire du jour.
  {
    mots: seule(
      "(?:et )?(?:je |on )(?:commence par (?:quoi|ou)|fais quoi|fait quoi)|(?:et )?par (?:quoi|ou) (?:je |on )?commence(?:r)?|(?:et )?(?:que|quoi) faire",
    ),
    dite: /^(?!.*(?<= |^)(?:cout|charges|marge|retards?)(?= |$)).*(?<= |^)(?:ventes?|ca|chiffre)(?= ).*(?<= )(?:baisse(?:nt)?|chute(?:nt)?|diminue(?:nt)?|recule(?:nt)?|en baisse)(?= |$)/,
    question: "comment vendre plus",
  },
  // « Je n'ai pas encore fait le planning », puis « c'est trop tard ? ».
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:c est |il est )?(?:trop tard|encore bon|en retard)|(?:et )?(?:il me reste|j ai) combien de temps|(?:et )?(?:c est |a )?(?:quel|quoi le) delai",
    ),
    dite: /(?<= |^)plannings?(?= |$).*(?<= )(?:semaine prochaine|mois prochain|semaine)(?= |$)/,
    question: "je dois donner le planning combien de jours avant",
  },
  // « Deux salariés veulent les mêmes vacances », puis « je choisis comment ? ».
  {
    mots: seule(
      "(?:et )?(?:comment )?(?:je |on )(?:choisis|choisit|decide|fais|fait|tranche)(?: comment| entre les deux)?|(?:et )?(?:qui|lequel) (?:est prioritaire|a la priorite|passe en premier)|(?:et )?(?:je peux |on peut )(?:refuser|dire non)(?: a (?:un|l un|un des deux))?",
    ),
    dite: /^ordre des departs en conges$/,
    question: "ordre des departs en conges",
  },
  // Tour 182 : « ça vaut le coup d'ouvrir le 31 décembre ? », puis « j'ai fait combien l'an dernier ce jour-là ? ».
  {
    mots: seule(
      "(?:et )?(?:(?:j ai|on a|j avais|on avait) (?:fait|vendu) )?(?:combien )?(?:(?:j ai|on a|j avais|on avait) (?:fait|vendu) )?(?:l an dernier|l annee derniere)(?: (?:ce jour la|le meme jour|a la meme date))?(?: (?:j ai|on a|j avais|on avait) (?:fait|vendu) combien)?|(?:ce jour la|le meme jour|a la meme date) (?:de )?(?:l an dernier|l annee derniere)",
    ),
    dite: /(?<= )(?:ouvr\w+|ferm\w+)(?= |$).*(?<= )(?:1er|\d{1,2}) (?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?= |$)/,
    question: (_, derniere) =>
      `ca du ${/(?<= )(?:1er|\d{1,2}) (?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?= |$)/.exec(derniere)![0]} de l annee derniere`,
  },
  // « Un extra à 12 € de l'heure pendant 6 heures », puis « combien de ventes pour le rentabiliser ? » : son brut avec congés payés.
  {
    mots: seule(
      "(?:et )?(?:il |elle |je |on )?(?:doit |dois |faut )?(?:faire |vendre |il faut )?combien de ventes? (?:pour (?:le |la |l )?(?:etre rentable|rentabiliser|payer|couvrir)|il faut)",
    ),
    dite: EXTRA_PAYE,
    question: (_, derniere) => {
      const m = EXTRA_PAYE.exec(derniere)!;
      const brut = toDecimal(m[1]!.replace(",", "."))
        .times(toDecimal(m[2]!.replace(",", ".")))
        .times(110)
        .div(100);
      return `combien de ventes pour payer un extra a ${brut.toFixed(2).replace(".", ",")} euros`;
    },
  },
  {
    mots: seule("(?:et )?(?:pour |avec |si j en prends )?(deux|trois|quatre|[2-9])(?: extras?)?"),
    dite: EXTRA_PAYE,
    question: (m, derniere) => {
      const [, taux, heures] = EXTRA_PAYE.exec(derniere)!;
      return `${m[1]} extras a ${taux} euros de l heure pendant ${heures} heures`;
    },
  },
  // « Mon frigo est en arrêt », puis « je paie combien ? » : la réparation, et non les salaires.
  {
    mots: seule(
      "(?:et )?(?:je |on )(?:vais |va )?(?:paie|paye|payer) combien|(?:et )?(?:ca |cela )(?:me |nous )?(?:va )?(?:coute|coutera|couter) combien",
    ),
    dite: /(?<= |^)(?:frigos?|congelateurs?|chambres? froides?|fours?|friteuses?|lave (?:vaisselle|verres?)|hottes?|machine a cafe) (?:\w+ ){0,4}(?:en panne|en arret|casse|marche (?:plus|pas))(?= |$)/,
    question: (_, derniere) =>
      `combien coute une reparation de ${/(?:frigo|congelateur|chambre froide|four|friteuse|lave vaisselle|lave verre|hotte|machine a cafe)/.exec(derniere)![0]}`,
  },
  // Un jour férié et le restaurant fermé : ce que l'équipe garde.
  {
    mots: seule(
      "(?:et )?(?:meme )?si (?:le |mon )?(?:resto|restaurant|etablissement|on|je|c)(?: est)? (?:suis |est )?fermee?s?|(?:et )?si (?:je|on) ferme",
    ),
    dite: /(?<= |^)(?:feries?|1er (?:janvier|mai|novembre)|8 mai|14 juillet|15 aout|11 novembre|25 decembre|noel|payee? double)(?= |$)/,
    question: "je ferme un jour ferie je paie mes salaries",
  },
  // « Je gagne assez pour embaucher un manager ? », puis « à 2 500 € brut ».
  {
    mots: seule(
      "(?:et )?(?:a |pour |avec |paye )(?:un salaire de )?(\\d[\\d ]*?) ?(?:euros?|€)(?: (?:brut|net|par mois|mensuel|de salaire))*",
    ),
    dite: /(?<= |^)(?:embauch\w+|recrut\w+)(?= |$)/,
    question: (m) => `combien de ventes pour payer un salarie a ${m[1]!.trim()} euros`,
  },
  // « Combien pour battre novembre ? », puis « c'est faisable ? » : la prévision du mois.
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:c est |ce sera )?(?:faisable|jouable|realiste|possible|atteignable)|(?:je |on )(?:vais |va )?(?:y )?(?:arriver|arrive)",
    ),
    dite: /^(?=.*(?<= )(?:battre|depasser|egaler)(?= )).*(?<= )(?:mois|(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre))(?= |$)/,
    question: "prevision du ca ce mois ci",
  },
  // « Je fais l'inventaire quand ? », puis « pourquoi c'est important ? ».
  {
    mots: seule(
      "(?:et )?(?:pourquoi(?: (?:c est|est ce) (?:si )?(?:important|utile|obligatoire))?|a quoi (?:ca |cela )sert|ca sert a quoi|c est (?:utile|important))",
    ),
    dite: /(?<= |^)inventaires?(?= |$)/,
    question: "a quoi sert un inventaire",
  },
  // Tour 180.
  {
    mots: seule(
      "(?:et )?(?:(?:a )?quelle heure (?:arrive|est|vient) (?:la premiere|le premier)(?: table| client)?|(?:la premiere|le premier)(?: table| client)? (?:arrive |est |vient )?(?:a quelle heure|quand))",
    ),
    dite: /^(?:combien de |liste des |les |mes )?(?:reservations?|tables? reservees?) /,
    question: (_m, derniere) =>
      `premiere reservation ${/(?:ce soir|ce midi|demain(?: soir| midi)?|aujourd hui|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: soir| midi| prochain)?)$/.exec(derniere)?.[0] ?? "aujourd hui"}`,
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )(?:peux|peut) (?:(?:leur|lui|les|le|la) )?(?:faire payer|facturer|debiter|prelever)(?: quelque chose| l acompte| quand meme)?",
    ),
    dite: /(?<= |^)(?:no shows?|(?:pas|jamais) (?:venue?s?|presentee?s?|arrivee?s?)|pose un lapin)(?= |$)/,
    question: "faire payer une table qui ne vient pas",
  },
  // Tour 179.
  {
    mots: seule(
      "(?:et )?(?:il|elle|ca|c) (?:etait|coutait) (?:a )?(?:combien|quel prix)(?: avant)?|(?:et )?(?:a )?combien avant|(?:et )?avant(?: c etait combien)?",
    ),
    dite: /^evolution du prix /,
    question: (_m, derniere) => derniere,
  },
  {
    mots: seule("(?:et )?(?:le |lequel (?:est )?(?:le )?)(plus|moins) cher"),
    dite: /^(?:quels? |le |mon |mes )?plats? (?:qui )?(?:(?:me |nous )?(?:coute(?:nt)?|revien(?:t|nent)) )?(?:est )?le (?:plus|moins) cher (?:a |en )(?:faire|produire|preparer|matiere)/,
    question: (m) => `quel plat coute le ${m[1]} cher a faire`,
  },
  // Tour 178.
  {
    mots: seule(
      "(?:et )?(?:il|elle|ils|elles) (?:devait|devaient) (?:venir|arriver|commencer|etre la) (?:a quelle heure|quand)",
    ),
    dite: /^qui (?:n a pas pointe|a oublie de pointer) (?:hier|aujourd hui)$/,
    question: (_m, derniere) => `qui etait prevu ${/hier/.test(derniere) ? "hier" : "aujourd hui"}`,
  },
  {
    mots: seule("(?:et )?(?:de |combien de )(serveurs|serveuses|cuisiniers|commis|plongeurs|barmans|apprentis)"),
    dite: /^combien de (?:serveurs|serveuses|cuisiniers|commis|plongeurs|barmans|apprentis) (?:j ai|on a|ai je|avons nous)$|^combien (?:j ai|on a) de (?:serveurs|serveuses|cuisiniers|commis|plongeurs|barmans|apprentis)$/,
    question: (m) => `combien de ${m[1]} j ai`,
  },
  {
    mots: seule("(?:et )?(?:est ce qu )?(?:il est|c est|est il) (?:deja |bien )?(?:publie|envoye|en ligne)"),
    dite: /^(?:est ce que )?(?:le |mon )?planning (?:de (?:la semaine prochaine|cette semaine|la semaine) )(?:est )?(?:pret|fait|fini|termine|boucle)$/,
    question: (_m, derniere) =>
      `le planning de ${/cette semaine/.test(derniere) ? "cette semaine" : "la semaine prochaine"} est publie`,
  },
  {
    mots: seule("(?:et )?(?:de |d |en |combien de |combien en )(cdi|cdd)s?"),
    dite: /^combien (?:de |en |j ai de |on a de )(?:cdi|cdd)$/,
    question: (m) => `combien de ${m[1]}`,
  },
  {
    mots: seule("(?:et )?(?:c est |c etait )(?:qui|quel(?:le)? (?:personne|salarie))|(?:et )?qui (?:ca|donc)"),
    dite: /^combien de jours? (?:d |de )(?:arrets?|absences?|maladie)/,
    question: (_m, derniere) =>
      `qui etait ${/maladie/.test(derniere) ? "malade" : "absent"} ${/(?:ce mois ci|cette semaine|la semaine derniere|le mois dernier|cette annee)$/.exec(derniere)?.[0] ?? "ce mois ci"}`,
  },
  // Tour 176.
  {
    mots: seule(
      "(?:et )?(?:(?:je |on )(?:fais|fait|sers|sert|cuisine) quoi(?: a manger)?)|(?:et )?quoi (?:cuisiner|servir)",
    ),
    dite: /(?<= |^)(?:coupure|panne|plus) (?:de |d )gaz(?= |$)/,
    question: "quoi cuisiner sans gaz",
  },
  {
    mots: seule("(?:et )?(?:je |on )(?:declare|dois declarer) (?:quoi|comment|l accident)|(?:et )?(?:la )?declaration"),
    dite: /(?<= |^)(?:serveu(?:r|se)|salariee?|employee?|cuisini(?:er|ere)|commis|plongeur|barman|chef) .*(?:tombee?|blessee?|coupee?|brulee?|glisse)(?= |$)/,
    question: "comment declarer un accident du travail",
  },
  {
    mots: seule(
      "(?:et )?(?:c est |est ce )?(?:mon |l |notre )?assurance (?:qui )?(?:paie|paye|rembourse)|(?:et )?qui (?:paie|paye|rembourse)",
    ),
    dite: /(?<= |^)cliente? .*(?:dent|tombee?|blessee?|coupee?|glisse|brulee?)(?= |$)/,
    question: "chute d un client qui paie",
  },
  {
    mots: seule(
      "(?:et )?(?:il faut que |est ce que |faut il que )?(?:je |on )(?:dois |doit )?(?:le |la )?rembourse[r]?|(?:et )?qui (?:paie|rembourse)",
    ),
    dite: /^un vetement de client a disparu$/,
    question: "un vetement de client a disparu",
  },
  // Tour 175.
  {
    mots: seule("(?:et )?(?:c est |est ce )?(?:un )?(?:bon |juste )prix|(?:et )?(?:je |on )(?:accepte|vends|refuse)"),
    dite: /^une offre de rachat du restaurant$/,
    question: "une offre de rachat du restaurant",
  },
  {
    mots: seule("(?:et )?(?:combien|quel budget)(?: (?:je |on )?(?:mets|met|depense))?(?: par (?:mois|semaine))?"),
    dite: /^faire de la publicite$/,
    question: "faire de la publicite",
  },
  {
    mots: seule("(?:et )?(?:je |on )(?:fais|fait) quoi (?:ce mois la|pendant ce mois)"),
    dite: /(?<= |^)mois (?:le moins rentable|le plus faible)(?= |$)/,
    question: "un mois faible",
  },
  {
    mots: seule(
      "(?:et )?(?:mais )?comment (?:je |j |on )?(?:le |la |les |l )?(?:reduis|reduit|reduire|baisse|baisser|diminue|diminuer)",
    ),
    dite: /^charges hors salaires$/,
    question: "arreter de perdre de l argent",
  },
  {
    mots: seule("(?:et )?celles? (?:des |de la |de l |du |de )([a-z]{3,}(?: [a-z]{3,})?)"),
    dite: /(?<= |^)part (?:des?|du|de la) .*(?:ca|chiffre|ventes)(?= |$)/,
    question: (m) => `part des ${m[1]} dans le ca`,
  },
  {
    mots: seule(
      "(?:et )?(?:en |au bout de |dans )combien de temps (?:c est |est ce |ca devient |je serai )?(?:rentable|rembourse|amorti)|(?:et )?(?:c est|ca devient) rentable (?:quand|en combien de temps)",
    ),
    dite: /(?<= |^)(?:renov\w*|travaux|refaire|acheter|investir) .*\d ?(?:€|euros?)/,
    question: (_, derniere) =>
      `combien de temps pour rentabiliser un investissement de ${/(\d[\d ]*?) ?(?:€|euros?)/.exec(derniere)![1]} euros`,
  },
  {
    mots: seule(
      "(?:et )?qui (?:gere|s occupe de tout|tient le restaurant|me remplace)(?: (?:pendant ce temps|a ma place|pendant mes vacances))?",
    ),
    dite: /(?<= |^)(?:vacances|conges?)(?= |$)/,
    question: "je pars en vacances qui gere",
  },
  {
    mots: seule("(?:et )?(?:si )?(?:je |on )(?:le )?(?:vends|vend)|(?:et )?pour (?:le )?vendre"),
    dite: /(?<= |^)(?:vaut|valeur|prix) .*(?:restaurant|resto|fonds)(?= |$)/,
    question: "par ou commencer pour vendre le restaurant",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )(?:l |les )?(?:amortis|amortit|amorti)(?: ca)? (?:comment|sur combien (?:de temps|d annees))|(?:et )?l amortissement",
    ),
    dite: /(?<= |^)(?:renov\w*|travaux|refaire|repeindre)(?= |$)/,
    question: "amortir des travaux",
  },
  {
    mots: seule(
      "(?:et )?(?:mais )?comment (?:je |j |on )?(?:arrete|arreter|corrige|corriger|evite|eviter|regle|regler)(?: (?:ca|cela))?|(?:et )?(?:je |on )(?:arrete|corrige|regle) ca comment",
    ),
    dite: /(?<= |^)(?:perds?|perte|rentabilite|gaspille)(?= |$)/,
    question: "arreter de perdre de l argent",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )(?:peux|peut) (?:demander|avoir) (?:un delai|du temps|un echeancier|un etalement)|(?:et )?(?:je |on )(?:fais|fait) (?:quoi|comment)",
    ),
    dite: /(?<= |^)(?:charges sociales|cotisations|urssaf)(?= |$)/,
    question: "demander un delai a l urssaf",
  },
  // Tour 174.
  {
    mots: seule(
      "(?:et )?(?:pour |a )?(?:l |mon )?assur(?:ance|eur)|(?:et )?(?:je |on )(?:previens|appelle|declare)(?: a)? l assur(?:ance|eur)(?: quand| comment)?",
    ),
    dite: /(?<= |^)(?:feu|incendie|brule|flammes?)(?= |$)/,
    question: "prevenir l assurance apres un feu",
  },
  {
    mots: seule(
      "(?:et )?(?:(?:je |on )(?:peut|peux|pourra) )?(?:rouvr(?:ir|e)|reprendre le service|reouvrir)(?: quand)?|(?:et )?quand (?:est ce qu )?(?:je |on )(?:peut |peux )?(?:rouvre|rouvrir|reouvrir)",
    ),
    dite: /(?<= |^)(?:feu|incendie|brule|flammes?)(?= |$)/,
    question: "rouvrir apres un incendie",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )(?:fais|fait) (?:comment|quoi)(?: (?:ce soir|ce midi|demain|maintenant|pour le service))?",
    ),
    dite: /^un salarie quitte son poste en plein service$/,
    question: "un salarie quitte son poste en plein service",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )(?:dois |doit )?(?:le |la )?(?:paie|paye|payer)(?: quand meme| (?:sa|cette) journee| ses heures)*",
    ),
    dite: /^un salarie quitte son poste en plein service$/,
    question: "payer un salarie parti en plein service",
  },
  {
    mots: seule(
      "(?:et )?(?:pour )?(?:les |mes )?(?:tickets?|notes?|additions?|factures?)|(?:et )?apres (?:je |on )(?:saisis|rentre|note) tout",
    ),
    dite: /(?<= |^)caisse(?= ).*(?<= )(?:pannes?|marche|plante\w*|bloque\w*|hs|morte?)(?= |$)/,
    question: "saisir les tickets apres une panne de caisse",
  },
  {
    mots: seule("(?:et )?(?:je |on )(?:sers|sert|mange|mets|fais|fait) (?:dans quoi|la vaisselle comment|comment)"),
    dite: /(?<= |^)(?:lave vaisselle|plonge)(?= |$)/,
    question: "servir sans lave vaisselle",
  },
  {
    mots: seule("(?:et )?(?:je |on )(?:mets|met|propose|sers|sert|fais|fait) quoi (?:a la place|d autre)"),
    dite: /(?<= |^)(?:plus de|finie?s?|rupture|livraison|manque|epuisee?s?|place d un produit)(?= |$)/,
    question: "quel plat a la place d un produit fini",
  },
  {
    mots: seule(
      "(?:et )?combien (?:vont|de personnes vont|de salaries vont) (?:manquer|etre absents|etre en retard|venir)|(?:et )?(?:mon |l )equipe(?: va venir)?|(?:et )?qui (?:va )?(?:manquer|manquera|venir)",
    ),
    dite: /(?<= |^)greves?(?= |$)/,
    question: "l equipe pendant une greve",
  },
  {
    mots: seule(
      "(?:et )?(?:la carte(?: bancaire)?|carte bancaire|le terminal|le tpe) (?:marche|passe|fonctionne)(?: encore| quand meme)?|(?:et )?(?:la |les )?(?:cartes?(?: bancaires?)?|paiements?)",
    ),
    dite: /(?<= |^)(?:internet|wifi|box|reseau)(?= |$)/,
    question: "la carte bancaire sans internet",
  },
  // Tour 172.
  {
    mots: seule(
      "(?:et )?(?:a |pour )?(?:quel|combien)(?: comme)? (?:salaire|paie|paye)|(?:et )?(?:je |on )(?:le |la )?paie combien",
    ),
    dite: /(?<= |^)(?:recruter|embaucher|trouver|chercher) (?:un |une )(?:second|seconde|chef|cheffe|manager)(?= |$)/,
    question: "grille des salaires hcr",
  },
  {
    mots: seule(
      "(?:et )?(?:comment )?(?:je |on )(?:le |la |les )?(?:mets?|met|vends?|vend) (?:en avant|plus|mieux)(?: comment)?|(?:et )?comment (?:le |la |les )?(?:mettre en avant|vendre (?:plus|mieux))",
    ),
    dite: /(?<= |^)(?:plats?|desserts?|vins?|boissons?|produits?|cocktails?)(?= |$)/,
    question: "vendre plus de desserts",
  },
  // Tour 171.
  {
    mots: seule("(?:et )?(?:le |les )?(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s?"),
    dite: /^ventes par jour de la semaine$/,
    question: "ventes par jour de la semaine",
  },
  {
    mots: seule("(?:et )?(?:c est |est ce )?(?:mieux|pire|moins bien|plus) (?:que |qu )(?:celle|la semaine) d avant"),
    dite: /^(?:mon |le )?(resultat|ca|benefice|chiffre d affaires) (?:de |sur )?la semaine derniere$/,
    question: (_, derniere) => `${derniere} par rapport a la semaine d avant`,
  },
  // Tours 169 et 170.
  {
    mots: seule(
      "(?:et )?(?:(?:il |le mien |la mienne |c est )?(?:est )?(?:bon|bonne|correct|normal|bien)(?: chez moi| pour moi)?|(?:le |la )mien(?:ne)?(?: est (?:bon|bonne))?|(?:je |j en )suis a combien|et chez moi)",
    ),
    dite: /^(?:comment )?(?:calculer|c est quoi|qu est ce que)(?= ).*(?<= )(?:cout matiere|food cost|ratio matiere)$/,
    question: "food cost du mois",
  },
  {
    mots: seule("(?:et )?(?:en |dans |il faut |ca prend )?combien de (?:jours|temps)(?: il (?:me |en )?faut)?"),
    dite: /^(?!.*(?<= )(?:reste|manque) ).*(?<= |^)pour (?:faire|atteindre) \d[\d ]*/,
    question: (_, derniere) =>
      `combien de jours pour faire ${/pour (?:faire|atteindre) (\d[\d ]*)/.exec(derniere)![1]!.trim()} euros`,
  },
  // Tour 168.
  {
    mots: seule(
      "(?:et )?(?:il |elle )?(?:veut|demande|exige) (?:etre remboursee?|un remboursement|qu on (?:le |la )?rembourse)|(?:et )?(?:je |on )(?:le |la )?rembourse(?: ou pas)?",
    ),
    dite: /(?<= |^)(?:clients?|clientes?|table)(?= |$)/,
    question: "un client veut etre rembourse",
  },
  {
    mots: seule(
      "(?:et )?(?:pour )?(?:un |une |mon |ma )?(?:cuisini(?:er|ere)|serveu(?:r|se)|chef(?: de partie| de rang)?|commis|plongeur|barman|second)(?: confirmee?| qualifiee?| debutante?)?",
    ),
    dite: /(?<= |^)(?:smic|salaires? minimums?|salaire minimal|minimum (?:legal|en restauration))(?= |$)/,
    question: "grille des salaires hcr",
  },
  {
    mots: seule("(?:et )?(?:a |en )?(?:mi temps|temps partiel)"),
    dite: /^(?!.*\d)(?=.*(?<= )cout).*(?<= )(plongeur|serveu(?:r|se)|cuisini(?:er|ere)|commis|barman)(?= |$)/,
    question: (_, derniere) =>
      `cout d un ${/(?:plongeur|serveu(?:r|se)|cuisini(?:er|ere)|commis|barman)/.exec(derniere)![0]} a mi temps`,
  },
  // Tours 166 et 167.
  {
    mots: seule("(?:et )?(?:pour |a |avec )?(\\d{4}) ?(?:euros?|€)?(?: brut)?"),
    dite: /(?<= |^)(?:coute?|coutent)(?= ).*(?<= )(?:cuisini(?:er|ere)|serveu(?:r|se)|commis|chef|plongeur|salariee?|manager|barman)(?= ).*(?<= )\d{4}/,
    question: (m, derniere) => derniere.replace(/\d{4}/, /\d{4}/.exec(m[0])![0]),
  },
  {
    mots: seule("(?:et )?par (jour|semaine)"),
    dite: /(?<= |^)duree(?= ).*(?<= )max\w*(?= |$)/,
    question: (m) => `duree maximale du travail par ${m[0].split(" ").at(-1)}`,
  },
  {
    mots: seule("(?:et )?(?:c est )?(?:de )?combien (?:de clients |de couverts )?(?:de |en )?plus|(?:et )?de combien"),
    dite: /(?<= |^)plus de (?:clients|monde|couverts)(?= ).*(?<= )midi(?= ).*(?<= )soir/,
    question: (_, derniere) => derniere,
  },
  {
    mots: seule(
      "et (?:de |des |les |d )(?!autres?|hier|semaine|mois|clients?|couverts?|combien)([a-z]{3,}(?: [a-z]{3,})?)",
    ),
    dite: /^(?:j ai |on a )?(?:vendu )?combien de [a-z]+ .*(?<= )(?:hier|ce) (?:soir|midi)$|^(?:j ai|on a) vendu combien de [a-z]+ (?:hier|ce) (?:soir|midi)$/,
    question: (m, derniere) =>
      `${m[0].replace(/^et (?:de |des |les |d )/, "")} vendus ${/(?:hier|ce) (?:soir|midi)$/.exec(derniere)![0]}`,
  },
  {
    mots: seule(
      "(?:et )?(?:pour )?(?:la |le |celle de la |piste )?(?:premiere?|deuxieme|seconde?|troisieme|derniere)(?: piste| idee)?(?: (?:je |on )(?:fais|fait|commence|m y prends) (?:comment|par quoi)| comment (?:faire|je fais|on fait|je m y prends))|(?:et )?(?:je |on )(?:commence|m y prends) (?:comment|par quoi|par laquelle)",
    ),
    dite: /(?<= |^)(?:idees?|pistes?|conseils?|gagner plus|rentab\w+)(?= |$)/,
    question: "appliquer une piste de rentabilite",
  },
  {
    mots: seule(
      "(?:et )?(?:il |elle )?(?:me |nous )?(?:demande|reclame|veut) (?:de l argent|un remboursement|des dommages|un dedommagement|une indemnite)",
    ),
    dite: /(?<= |^)(?:clients?|clientes?|table)(?= ).*(?<= )(?:malades?|intoxi\w*|vomi\w*)(?= |$)/,
    question: "un client malade demande de l argent",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )(?:les |le |la )?remplace(?:r)?(?: les| le| la)? par quoi|(?:et )?(?:je |on )(?:fais|fait) (?:quoi|comment) (?:sans|pour le service)",
    ),
    dite: /(?<= |^)(?:pas livre|oublie|livraison|manque|livreur|rupture)(?= |$)/,
    question: "rupture d un produit en plein service",
  },
  {
    mots: seule("(?:et )?(?:ca |il |c est )?(?:a (?:monte|augmente) )?depuis (?:quand|combien de temps|longtemps)"),
    dite: /^(?:est ce que )?(?:le )?prix (?:du |de la |des |de l |de |d )[a-z ]+ (?:a |ont )?(?:monte|augmente|baisse)\w*$/,
    question: (_, derniere) => derniere,
  },
  // Tour 165. « Lequel de mes restaurants gagne le plus ? », puis « et le mois dernier ? » : la comparaison reste.
  {
    mots: seule(
      "(?:et )?(?:pour |en )?(le mois dernier|la semaine derniere|hier|cette annee|l annee derniere|cette semaine|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)",
    ),
    dite: /(?<= |^)(?:lequel|laquelle|quel|quelle)(?= ).*(?<= )(?:restaurants?|etablissements?|adresses?)(?= ).*(?<= )(?:gagne|rapporte|vend|rentable|marche)/,
    question: (m) => `quel restaurant gagne le plus ${m[0].replace(/^(?:et )?(?:pour |en )?/, "")}`,
  },
  {
    mots: seule("(?:et )?(?:pour |sur |au )?(?:un |le |les )?verres?(?: de vin)?"),
    dite: /(?<= |^)bouteille(?= ).*?(?<= )(?:achetee?|paye[e]?|coute) (\d+(?:[.,]\d+)?)(?= ).*(?<= )(?:vendue?|a) (\d+(?:[.,]\d+)?)/,
    question: "combien de verres dans une bouteille",
  },
  {
    mots: seule(
      "(?:et )?(?:pour |le |les |un )?(?:dimanches?|week ends?)(?: aussi| alors)?|(?:et )?(?:il |elle )(?:peut|a le droit de) travailler le dimanche",
    ),
    dite: /^(?!.*apprenti).*(?<= |^)(?:mineure?s?|1[67] ans)(?= |$)/,
    question: "faire travailler un mineur le dimanche",
  },
  // Tour 164. « Je veux passer mes serveurs à 39 heures », puis « ça change quoi sur la paie ? ».
  {
    mots: seule(
      "(?:et )?(?:ca |cela )(?:me |nous )?(?:change|coute|couterait|coutera|fait|represente)(?: (?:quoi|combien))?(?: (?:sur|pour) (?:la paie|les salaires|le salaire|la fiche de paie)| (?:en plus|par mois|de plus))*",
    ),
    dite: /(?<= |^)39 ?h(?:eures?)?(?= |$)/,
    question: "passer de 35 a 39 heures sur la paie",
  },
  // « J'ai besoin de 10 000 € pour des travaux », puis « je les ai ? ».
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )(?:les |l )(?:ai|a)|(?:et )?(?:j ai|on a) (?:assez|de quoi|les moyens|cet argent)",
    ),
    dite: /^est ce que je peux depenser \d+ €$/,
    question: (_m, d) => d,
  },
  // « Mon fournisseur a augmenté le beurre de 12 % », puis « je change mes prix ? ».
  {
    mots: seule(
      "(?:et |donc |alors )?(?:est ce que )?(?:je |on )(?:change|monte|augmente|dois (?:changer|monter|augmenter)|peux (?:changer|monter|augmenter)) (?:mes |les |ma |la )(?:prix|tarifs?|carte)",
    ),
    dite: /(?<= |^)(?:fournisseurs?|beurre|viande|huile|cafe|farine|lait|poisson|legumes?|boucher|energie|electricite|gaz)(?= ).*(?<= )(?:augment\w*|hausse|mont\w*|plus chers?)(?= |$)|(?<= |^)(?:augment\w*|hausse|mont\w*)(?= ).*(?<= )(?:fournisseurs?|beurre|viande|huile|cafe|farine|lait|poisson|legumes?)(?= |$)/,
    question: "quand augmenter mes prix",
  },
  // Tour 163. « Mes ventes de la Saint-Sylvestre l'an dernier ? », puis « combien je vais faire cette année ? » : ce jour-là.
  {
    mots: seule("(?:et )?(?:combien )?(?:je |on )(?:vais |va )faire (?:combien )?cette annee"),
    dite: /(?<= |^)(?:saint sylvestre|noel) (?:de )?l an(?:nee)? (?:dernier|derniere|passe)(?= |$)/,
    question: (_m, d) => `combien je vais faire ${/sylvestre/.test(d) ? "le 31 decembre" : "a noel"}`,
  },
  // « Il y a eu une coupure de courant », puis « les surgelés sont encore bons ? ».
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:les |mes )(?:surgeles?|glaces?|congeles?|produits congeles?)(?: (?:sont|ils sont|elles sont))?(?: encore| toujours)?(?: (?:bons?|bonnes?|mangeables?|utilisables?|a jeter))?|(?:et )?(?:le |mon )congelateur",
    ),
    dite: /(?<= |^)(?:coupures?|panne|plus) (?:de |d )(?:courant|electricite)(?= |$)/,
    question: "des surgeles ont commence a fondre",
  },
  // Tours 161 et 162. « Combien coûte un extra ? », puis « et pour deux ? ».
  {
    mots: seule(
      "(?:et )?(?:pour )?(?:deux|trois|quatre|cinq|[2-9])(?: extras?| personnes?)?|(?:et )?(?:pour )?(?:une |la )?(?:soiree|journee)",
    ),
    dite: /(?<= |^)coute(?:nt)? (?:un |des )extras?(?= |$)/,
    question: "combien coute un extra",
  },
  // « Quelle température pour le frigo ? », puis « et pour la vitrine à desserts ? » : une température, et non des ventes.
  {
    mots: seule(
      "(?:et )?(?:pour |dans )?(?:le |la |les |l |un |une |mon |ma )?(frigo|refrigerateur|congelateur|chambre froide(?: negative| positive)?|vitrine|saladette|armoire froide|buffet froid)(?: (?:a |aux |des |de |du )[a-z]+)?",
    ),
    dite: /^(?:a )?quelle (?:est la )?temperature (?:pour|dans|du|de|faut)(?= )/,
    question: (m) => `quelle temperature pour la ${m[1]}`,
  },
  // « Comment calculer le prix d'un plat ? », puis « et si mes ingrédients coûtent 4 euros ? ».
  {
    mots: seule(
      "(?:et |donc )?(?:si )?(?:(?:mes |les )(?:ingredients?|produits?|marchandises?) (?:me )?(?:coutent|valent|font|reviennent a)|(?:il |ca |le plat |mon plat )(?:me )?(?:coute|revient a)|(?:pour|avec|a)) (\\d{1,3}(?:,\\d{1,2})?) ?(?:€|euros?)(?: (?:d |de |en )?(?:ingredients?|matieres?|produits?))?",
    ),
    dite: /(?<= |^)(?:calcul\w*|fix\w*|trouv\w*) (?:le |un |mon |les )?(?:bon )?prix(?: de vente)? (?:d un |de mes |du |des |de mon )plats?(?= |$)/,
    question: (m) => `prix de vente d un plat qui coute ${m[1]} €`,
  },
  // « Mon livreur n'est pas venu », puis « je le remplace comment ? » : un autre fournisseur, et non un salarié absent.
  {
    mots: seule(
      "(?:et )?(?:je |on )(?:le |la )?(?:remplace|trouve)(?: (?:comment|par qui|qui|un autre|ou))?|(?:et )?(?:comment )(?:je |on )?(?:le |la )?(?:remplace|remplacer)|(?:et )?(?:je |on )(?:prends|trouve) qui a la place",
    ),
    dite: /(?<= |^)(?:livreu\w+|livraisons?)(?= |$)/,
    question: "mon fournisseur ne livre plus",
  },
  // « J'ai fait trop de sauce », puis « je la garde combien de temps ? » : la durée d'une préparation maison.
  {
    mots: seule(
      "(?:et )?(?:(?:je |on )(?:la |le |les |l )?(?:garde|conserve|peux (?:la |le |les )?garder|peut (?:la |le |les )?garder)|(?:ca |elle |il )(?:se garde|se conserve|tient)) (?:combien de (?:temps|jours)|jusqu a quand|longtemps)",
    ),
    dite: /^j ai fait trop de soupe$/,
    question: "combien de temps je garde une sauce faite maison",
  },
  // Tour 160.
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )(?:garde|jette|sers|peux garder|dois jeter|peux servir|fais quoi)(?: (?:de |des |les |tous les |le |tout)?(?:les )?(?:produits?|surgeles?|tout)?)?",
    ),
    dite: /(?<= |^)congelateurs?(?= |$)/,
    question: "des surgeles ont commence a fondre",
  },
  {
    mots: seule(
      "(?:par quoi |par ou |comment )(?:je |on |il faut )?(?:commence|commencer|fais|faire|m y prends)|je fais comment|quelles etapes",
    ),
    dite: /(?<= |^)(?:vendre|ceder) (?:mon |le |notre |ma )(?:restaurant|affaire|fonds|commerce|brasserie|etablissement)(?= |$)/,
    question: "par ou commencer pour vendre le restaurant",
  },
  {
    mots: seule(
      "(?:et )?(?:la mienne|le mien|chez moi|et moi)(?: (?:est a combien|c est combien|est de combien|est comment))?|(?:et )?(?:j en suis|je suis) a combien",
    ),
    dite: /(?<= |^)(marge brute|food cost|cout matiere|masse salariale|ticket moyen|seuil de rentabilite|tresorerie)(?= |$)/,
    question: (_m, d) =>
      `mon ${/(marge brute|food cost|cout matiere|masse salariale|ticket moyen|seuil de rentabilite|tresorerie)/.exec(d)![1]}`.replace(
        /^mon (marge|masse|tresorerie)/,
        "ma $1",
      ),
  },
  {
    mots: seule("(?:et )?(?:dans|pour) (?:les |le |la )?(?:vestiaires?|cuisine|salle|bureau|equipe|clients)"),
    dite: /(?<= |^)affich\w+(?= |$)/,
    question: "affichage obligatoire",
  },
  // Tour 159.
  {
    mots: seule("(?:et )?(?:[67]|six|sept|8|huit|9|10|11|12) jours(?: (?:de suite|d affilee))?"),
    dite: /(?<= |^)(?:jours|six jours) (?:de suite|d affilee|consecutifs)(?= |$)/,
    question: "travailler plus de six jours de suite",
  },
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )(?:dois|doit) (?:le |la |l )?(?:declarer|signaler)(?: quand)?|(?:je |on )(?:le |la )?declare (?:comment|quand|a qui|ou)",
    ),
    dite: /(?<= |^)accident (?:\w+ ){0,3}(?:en (?:venant|rentrant|allant|partant)|sur (?:le|la) (?:trajet|route|chemin)|de trajet)(?= |$)/,
    question: "declarer un accident de trajet",
  },
  {
    mots: seule("(?:et )?(?:meme )?(?:si )?(?:elle est |il est |c est |une fois |apres )?(?:cuite?s?|cuisson|cuisine)"),
    dite: /(?<= |^)recongel\w*(?= |$)/,
    question: "recongeler un produit une fois cuit",
  },
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )(?:peux|peut|dois|doit) (?:ouvrir|rester ouvert|servir|fermer|continuer)(?: (?:quand meme|ce soir|ce midi|aujourd hui|demain))*|(?:je |on )ferme",
    ),
    dite: /(?<= |^)(?:eau (?:est |a ete )?coupee|(?:plus|sans|coupure) d eau)(?= |$)/,
    question: "ouvrir sans eau",
  },
  {
    mots: seule(
      "(?:et )?(?:pour )?(?:le )?((?:(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: midi| soir)?|midi|soir|matin|apres midi))",
    ),
    dite: /^(?:comment )?(?:avoir plus de (?:monde|clients)|remplir|attirer (?:plus de |des )?(?:monde|clients))(?= |$)/,
    question: (m) => `comment remplir le ${m[1]}`,
  },
  {
    mots: seule(
      "(?:ca |cela )?(?:me |va me )?(?:coute|couter|couterait)(?: a peu pres)? combien|combien (?:ca |cela )(?:me )?coute|c est (?:combien|cher|payant)|quel prix",
    ),
    dite: /(?<= |^)(?:musique|sacem|playlist|radio)(?= |$)/,
    question: "combien coute la sacem",
  },
  {
    mots: seule(
      "(?:et )?comment (?:est ce que )?tu (?:calcules?|fais|sais|reponds|marches?|fonctionnes?)|d ou (?:viennent|sortent) tes (?:chiffres|reponses)",
    ),
    dite: /^(?:est ce que )?tu (?:peux|es|as|te|fais|sais)(?= |$)/,
    question: "comment tu fonctionnes",
  },
  // Tour 158.
  {
    mots: seule("(?:et )?(?:si )?(?:c est |c etait )(?:une |la |sa )?(?:ddm|dluo|date de durabilite)"),
    dite: /(?<= |^)(?:dlc|perimee?s?|date (?:limite|depassee|passee))(?= |$)/,
    question: "un produit a depasse sa ddm",
  },
  {
    mots: seule(
      "(?:et )?(?:si )?(?:je |on )(?:le |la |les )?(?:change|modifie|publie|donne|previens|dis)(?: (?:un |l |le |son )?(?:horaires?|planning))?(?: (?:que |seulement ))?(?: la veille| le jour meme| au dernier moment)",
    ),
    dite: /(?<= |^)(?:planning|horaires?)(?= |$)/,
    question: "changer le planning la veille",
  },
  {
    mots: seule(
      "(?:mais )?(?:il|elle|le client|la cliente|ils) (?:ne )?(?:veut|veulent|refuse|refusent)(?: pas)?(?: de)? (?:payer|regler)(?: l addition| la note)?",
    ),
    dite: /(?<= |^)clients?(?= |$)/,
    question: "un client ne veut pas payer",
  },
  {
    mots: seule(
      "(?:et )?(?:s |si )?(?:ils?|elles?|le client|le groupe|la table) (?:annulent?|viennent? pas|ne viennent? pas)(?: (?:je |on )(?:les |le |la |l )?(?:garde|rends|rend|rembourse)(?: tout)?)?",
    ),
    dite: /(?<= |^)(?:arrhes|acomptes?)(?= |$)/,
    question: "un client annule sa reservation arrhes ou acompte",
  },
  {
    mots: seule(
      "(?:et )?(?:avec |pour )?(?:un cout de |une matiere de )?(\\d+(?:,\\d+)?) ?(?:€|euros?) (?:de |d )(?:matieres?(?: premieres?)?|cout|ingredients?|marchandises?|produits?)",
    ),
    dite: /(?<= |^)prix(?= |$)/,
    question: (m) => `prix de vente pour un cout de ${m[1]} euros`,
  },
  // Tour 157.
  {
    mots: seule("(?:pour )?(?:a |un jeune de |un apprenti de )?(1[4-7]) ans"),
    dite: /(?=.*(?<= |^)(?:apprentie?s?|mineure?s?|\d{2} ans)(?= |$)).*(?<= |^)(?:heures?|\d+ ?h|soir|nuit|minuit)(?= |$)/,
    question: (m) => `travail d un mineur de ${m[1]} ans le soir`,
  },
  {
    mots: seule("(?:c etait |c est |ca tombait |ca tombe )?quel jour(?: de la semaine)?(?: c etait| c est)?"),
    dite: /(?<= |^)(?:\d{1,2}|1er) (?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?= |$)/,
    question: (_m, d) => d,
  },
  {
    mots: seule(
      "(?:ca |cela )?(?:me |nous |m |ca )?(?:coute|couterait|revient|fait|ferait)?(?: a)? ?combien (?:par an|sur un an|a l annee|sur l annee)|(?:et )?(?:par an|sur un an|a l annee)",
    ),
    // Une hausse de salaire, et non celle d'un loyer ou d'une facture.
    dite: /^(?!.*(?<= |^)(?:loyer|factures?|electricite|gaz|eau|prix|fournisseurs?|assurances?|abonnements?)(?= |$))(?=.*(?<= |^)(?:augment\w*|hausse)(?= |$)).*(?<= )(\d+) (?:euros?|€)/,
    question: (_m, d) => `combien coute une augmentation de ${/(\d+) (?:euros?|€)/.exec(d)![1]} euros par an`,
  },
  // « Mon loyer augmente de 200 euros », puis « par an ? » : douze fois ce montant.
  {
    mots: seule(
      "(?:ca |cela )?(?:me |nous |ca )?(?:coute|couterait|fait|ferait) ?combien (?:par an|sur un an|a l annee|sur l annee)|(?:et )?(?:par an|sur un an|a l annee)",
    ),
    dite: /(?<= |^)(?:loyer|abonnements?|assurances?) (?:\w+ ){0,4}(?:augment\w*|monte\w*|hausse) (?:\w+ ){0,3}(\d+) (?:euros?|€)(?! par an)/,
    question: (_m, d) => `${/(\d+) (?:euros?|€)/.exec(d)![1]} x 12`,
  },
  {
    mots: seule(
      "(?:je |on )(?:peux|peut) (?:continuer a |quand meme )?servir(?: quand meme| les clients)?|(?:je |on )(?:ferme|fait comment|fais comment|lave a la main)",
    ),
    dite: /(?<= |^)(?:lave vaisselle|plonge|machine a laver la vaisselle)(?= |$)/,
    question: "servir sans lave vaisselle",
  },
  {
    mots: seule(
      "(?:ca |je |on )?(?:vais |va )?(?:perds?|perdre|perdrais|couterait|coute|ferait perdre)(?: de)? ?(?:combien|quoi) (?:par an|sur un an|a l annee)|combien (?:je |on |ca me )?(?:perds?|perdrais|coute|couterait) (?:par an|sur un an|a l annee)",
    ),
    dite: /(?=.*(?<= |^)(?:fermer|ferme|fermeture)(?= |$)).*(?<= )(?:le |les |tous les )?(lundis?|mardis?|mercredis?|jeudis?|vendredis?|samedis?|dimanches?)(?= |$)/,
    question: (_m, d) => `ca des ${/(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)/.exec(d)![1]}s cette annee`,
  },
  {
    mots: seule(
      "(?:et )?(?:combien de (?:serveurs|personnes|gens|monde|salaries)(?: (?:il me faut|il faut|me faut il|faut il|je mets|prevoir))?|il me faut combien de (?:serveurs|personnes|gens|monde|salaries))",
    ),
    dite: /^combien de couverts prevus ./,
    question: (_m, d) => `combien de personnes il me faut ${d.replace("combien de couverts prevus ", "")}`,
  },
  // Tour 156.
  {
    mots: seule(
      "(?:je |on )?risque (?:quoi|combien|une amende|gros)|(?:c est )?quelles? (?:amende|sanctions?|risques?)",
    ),
    dite: /(?<= |^)(?:sans contrat|(?:non|pas) declaree?s?|sans (?:le |la |les )?declarer|au noir|sans dpae)(?= |$)/,
    question: "risque du travail dissimule",
  },
  {
    mots: seule(
      "(?:ca |je |on |j )?(?:vais |va )?(?:perds?|perdre|perdrais|couterait|coute|fait perdre)(?: de)? (?:combien|quoi)|combien (?:je |on |ca me )?(?:perds?|perdrais|coute|rapporte)",
    ),
    dite: /(?=.*(?<= |^)(?:arreter|quitter|stopper|supprimer)(?= |$)).*(?<= |^)(?:livraisons?|uber eats|deliveroo)(?= |$)/,
    question: "ventes en livraison",
  },
  {
    mots: seule(
      "(?:les )?heures? (?:en plus|sup|supplementaires?|au dela)(?: (?:je |on )?(?:les |la )?(?:paie|paye|dois payer|payees?|c est)? ?combien| comment)?|(?:et )?au dela",
    ),
    dite: /(?=.*(?<= |^)heures?(?= |$)).*(?<= |^)(?:temps plein|temps complet|35 ?h|39 ?h)(?= |$)/,
    question: "heures supplementaires payees combien",
  },
  {
    mots: seule("(?:et |meme )?(?:pour )?(?:un |les |des )?chiens? (?:guides?|d aveugle|d assistance)"),
    dite: /(?<= |^)(?:chiens?|animaux|animal)(?= |$)/,
    question: "refuser un chien guide",
  },
  // Tour 155.
  {
    mots: seule("(?:les |un |des )?(?:gros )?billets?(?: de (\\d+)(?: euros?| €)?)?"),
    dite: /(?=.*(?<= |^)(?:cheques?|especes|carte|paiement|billets?)(?= |$)).*(?<= |^)refuser?(?= |$)/,
    question: (m) => `refuser un billet de ${m[1] ?? "200"} euros`,
  },
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )?(?:dois |doit |peux )?(?:le |la |lui |l )?(?:rembourse|rembourser|offrir|offre)(?: (?:le plat|l addition|quoi))?",
    ),
    dite: /(?=.*(?<= |^)cliente?s?(?= |$)).*(?<= |^)(?:cheveux?|insecte|mouche|cafard|verre|plastique|froide?|brulee?|cru|crue|mauvaise?|plaint|mecontente?)(?= |$)/,
    question: "je dois rembourser un client",
  },
  {
    mots: seule(
      "(?:le soir |a la fermeture |pour |en )?(?:en )?(?:fermant|fermeture|fermer|avant de fermer|le soir)(?: le soir| du soir)?",
    ),
    dite: /(?=.*(?<= |^)(?:faire|verifier|taches?)(?= |$)).*(?<= |^)(?:ouvrir|ouverture|ouvrant)(?= |$)/,
    question: "fermer le restaurant apres le service du soir",
  },
  // Tour 154.
  {
    mots: seule(
      "(?:je |on )?(?:le |la |les )?(?:declare|declarer|dis|previens|prevenir|signale)(?: (?:ca|cela|le vol))? a qui",
    ),
    dite: /(?<= |^)(?:vol|voles?|volee?s?|cambriol\w*)(?= |$)/,
    question: "porter plainte apres un vol",
  },
  {
    mots: seule("(?:s ils sont |ceux )?(?:payes? )?(?:par|en) (?:carte(?: bleue)?|cb)"),
    dite: /^(?=.*(?<= |^)pourboires?(?= |$)).*(?<= |^)(?:garder?|partager?|prendre|reprendre)(?= |$)/,
    question: "je peux garder les pourboires",
  },
  {
    mots: seule(
      "(?:avec |pour |si )?(?:un |le |son )?(?:cout |plat )?(?:de |a |est de |qui coute )?(\\d{1,3}(?:,\\d{1,2})?) ?(?:€|euros?)(?: de cout| d ingredients?)?",
    ),
    dite: /(?=.*(?<= |^)prix(?= |$))(?=.*(?<= |^)plats?(?= |$)).*(?<= |^)(?:calcul\w*|fixer|trouver|vente)(?= |$)/,
    question: (m) => `prix de vente d un plat qui coute ${m[1]} €`,
  },
  {
    mots: seule(
      "(?:je |on )?(?:commence|commencer|dois commencer) par (?:quoi|ou|quel plat)|par (?:quoi|ou) (?:je )?commencer?",
    ),
    dite: /(?=.*(?<= |^)carte(?= |$)).*(?<= |^)(?:courte?|petite|reduire|raccourcir|longue|simplifier)(?= |$)/,
    question: "quels plats se vendent le moins",
  },
  // Tour 149. « Le frigo affiche 9 degrés », puis « depuis une heure » : quoi jeter (donnait le chiffre d'affaires).
  {
    mots: seule(
      "(?:c est comme ca |ca dure )?depuis (?:au moins |environ |plus d |plus de )?(?:une?|deux|trois|quatre|cinq|\\w+|\\d+) ?(?:h|heures?|minutes?|jours?|nuit)|depuis (?:ce matin|hier(?: soir)?|cette nuit|longtemps)",
    ),
    dite: /(?=.*(?<= |^)(?:frigos?|chambres? froides?|congelateurs?|vitrines?|refrigerateurs?)(?= |$)).*(?:degres?|°|trop chaud|\d)/,
    question: "je jette tout ce qu il y a dans le frigo",
  },
  // Tour 153.
  {
    mots: seule("(?:a |pour (?:l |la )?)?(?:emporter|emporte|livraison|livre)"),
    dite: /^(?=.*(?<= |^)tva(?= |$))(?!.*(?<= |^)(?:emporter|livraison|ventes|payer|encaissee?|declar\w*)(?= |$)).+$/,
    question: (_m, derniere) =>
      /(?<= |^)(?:vins?|bieres?|alcools?|champagnes?|cocktails?|spiritueux)(?= |$)/.test(derniere)
        ? "tva sur le vin a emporter"
        : "tva sur un plat a emporter",
  },
  {
    mots: seule("(?:a |pour )(?:un )?(?:mi temps|(\\d{1,2}) ?h(?:eures?)?(?: par semaine)?)"),
    // Un salaire écrit est celui d'un temps plein : une suite plus bas en prend la moitié.
    dite: /^(?!.*(?<= |^)(?:augment\w*|prime|extra|\d{3,5})(?= |$)).*(?<= |^)(?:cout\w*|smic)(?= |$).*$/,
    question: (m, derniere) => {
      const deja = derniere.replace(/ (?:a |pour )?(?:un )?(?:mi temps|\d{1,2} ?h(?:eures?)?(?: par semaine)?)$/, "");
      return `${deja} ${m[1] ? `a ${m[1]} h` : "a mi temps"}`;
    },
  },
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )?(?:peux |peut )?(?:l |le |la )?(?:virer|licencier|renvoyer|vire|licencie)(?: pour (?:ca|cela))?",
    ),
    dite: /(?<= |^)(?:en retard|retards?)(?= |$)/,
    question: "retards repetes et fin de contrat",
  },
  {
    mots: seule(
      "(?:est ce que )?(?:c est |je suis |on est |suis je )(?:de )?(?:ma |mon |notre |la )?(?:responsabilite|faute|responsables?)(?: (?:du restaurant|a moi))?",
    ),
    dite: /(?=.*(?<= |^)(?:cliente?s?|personne|dame|monsieur|enfant)(?= |$)).*(?<= |^)(?:tombee?|glissee?|blessee?|chute|brulee?)(?= |$)/,
    question: "un client est tombe suis je responsable",
  },
  {
    mots: seule("(?:il |ca )?(?:manque|manquait|en manque) (?!quoi|combien)(?:.+)"),
    dite: /(?<= |^)(?:livraisons?|livreurs?)(?= |$)/,
    question: "il manque des produits dans la livraison",
  },
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )?(?:peux |peut )(?:le |la |l )?(?:garder|obliger a rester|faire rester|retenir)(?: (?:un peu )?(?:plus longtemps|plus|apres|quand meme))?",
    ),
    dite: /(?<= |^)(?:demission\w*|preavis)(?= |$)/,
    question: "garder un salarie apres son preavis",
  },
  {
    mots: seule("(?:c est (?:combien |quoi )?)?(?:le mien|chez moi|pour moi|moi)(?: c est combien)?"),
    dite: /^repere de cout matiere$/,
    question: "mon cout matiere",
  },
  // Tour 146. Le terminal seul est en panne : ses gestes, et non ceux de la caisse.
  {
    mots: seule("(?:et )?(?:comment )?(?:je |j |on )?(?:encaisse|fais payer|fait payer)(?: comment)?(?: les clients)?"),
    dite: /(?<= |^)(?:tpe|terminal|carte)(?= |$)/,
    question: "le terminal de paiement est en panne",
  },
  // « Il manque un cuisinier dimanche », puis « qui peut venir ? » : les personnes libres ce jour-là.
  {
    mots: seule("(?:et )?qui (?:peut|pourrait) (?:venir|remplacer|le remplacer|la remplacer|aider)"),
    dite: /(?<= |^)assez de monde(?= )|(?<= |^)manque (?:un |une |deux )(?:cuisini\w+|serveu\w+|commis|plongeu\w+|barman|chef|second|personne)(?= )/,
    question: (_, d) =>
      `qui ne travaille pas ${/(?<= |^)(?:demain|ce soir|ce midi|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?= |$)/.exec(d)?.[0] ?? "aujourd hui"}`,
  },
  // « Emma arrive toujours en retard », puis « je peux la sanctionner ? » : la règle, et non les retards.
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )?(?:peux |peut |dois |doit |puis )?(?:je )?(?:la |le |l |les |lui )?(?:sanctionner|avertir|punir|donner un avertissement|mettre un avertissement)",
    ),
    dite: /(?<= |^)(?:en retards?|retards?)(?= |$)/,
    question: (_, d) => (/\blivr/.test(d) ? d : "un salarie est toujours en retard que faire"),
  },
  // Tour 120. « Embaucher un cuisinier à 2 200 € net ? », puis « ça me coûte combien en tout ? ».
  {
    mots: seule(
      "(?:et )?(?:ca |il |elle )?(?:me |nous )?(?:coute|coutera|coutait|revient) (?:a )?combien(?: en tout| au total| tout compris)?",
    ),
    dite: /(?<= |^)(\d[\d ]*) ?(?:€|euros?)? ?(net|brut)(?= |$)/,
    question: (_, d) => {
      const m = /(?<= |^)(\d[\d ]*) ?(?:€|euros?)? ?(net|brut)(?= |$)/.exec(d)!;
      return `combien coute un salarie a ${m[1]!.trim()} € ${m[2]}`;
    },
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on |ca )?(?:vais|va|risque de|risque d|fait|fera) ?(?:perdre|fuir|faire fuir|faire partir) (?:des |mes |les )clients",
    ),
    dite: /(?<= |^)(?:augment\w*|hauss\w*|mont\w*) (?:\w+ ){0,3}(?:prix|tarifs?|carte)(?= |$)/,
    question: "perdre des clients si j augmente mes prix",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )(?:peux |peut |pourrais )?(?:le |la |les )?(?:decaler|repousser|reporter)",
    ),
    dite: /(?<= |^)(?:payer|a payer|factures?|loyer|echeances?|urssaf|tva)(?= |$)/,
    question: "decaler le paiement d une facture",
  },
  {
    mots: seule("(?:et )?(?:je |on )(?:fais|fait|dis|dit) quoi (?:avec le |au |du )livreur"),
    dite: /(?<= |^)(?:livree?s?|livraison|livreur|recu)(?= |$)/,
    question: "comment refuser une livraison",
  },
  {
    mots: seule(
      "(?:et )?(?:avec |il faut |dans )?(?:combien de (?:jours|temps)|quel delai|quel preavis)(?: (?:avant|de preavis|a l avance))?",
    ),
    dite: /(?<= |^)(?:licencier|arreter|rompre|virer|renvoyer)(?= ).*(?<= )(?:periode d essai|essai)(?= |$)/,
    question: "rompre une periode d essai quel delai",
  },
  // « Yanis travaille trop ? », puis « combien d'heures ? » : les siennes, et non celles de toute l'équipe.
  {
    mots: seule(
      "(?:et )?(?:il |elle )?(?:a |fait |fait il |fait elle )?(?:fait )?combien d heures(?: (?:en tout|au total|exactement))?",
    ),
    dite: /^(?:est ce que |et )?(?!(?:je|on|il|elle|nous|tu|ca|qui|que|quand|combien|personne|equipe) )([a-z]{2,}) (?:travaille|bosse|fait|a fait) (?:beaucoup )?(?:trop|assez|plus|beaucoup)(?= |$)/,
    question: (_, d) => {
      const nom = /^(?:est ce que |et )?([a-z]{2,}) /.exec(d)![1]!;
      return `combien d heures a fait ${nom} ce mois ci`;
    },
  },
  {
    mots: seule(
      "(?:et )?(?:c est quoi|quelle est|d ou vient|ca vient d ou|quelles sont) ?(?:la cause|les causes|le probleme|la raison)?",
    ),
    dite: /(?<= |^)(?:cout matiere|cout des marchandises|food cost)(?= ).*(?<= )(?:trop|eleve|haut|monte|augmente|mauvais)(?= |$)/,
    question: "pourquoi mon cout matiere augmente",
  },
  // Tour 123. Des suites qui perdaient le sujet.
  {
    mots: seule("(?:et )?combien (?:sont )?en (cuisine|salle)"),
    dite: /^(?=.*(?<= |^)combien (?:de |d )(?:personnes?|salariee?s?|employee?s?|monde)(?= |$))(?!.*(?<= |^)(?:demain|ce soir|aujourd hui|samedi|dimanche|planning)(?= |$)).*(?<= )(?:travaillent|chez moi|equipe|salariee?s?|employee?s?)(?= |$)/,
    question: (m) => `combien de personnes en ${m[1]}`,
  },
  {
    mots: seule(
      "(?:et )?(?:il |elle |ils |on |lui )?(?:en )?(?:a |ont )?(?:en )?(?:fait )?combien(?: d heures)?|(?:et )?(?:il |elle )en a fait combien",
    ),
    dite: /(?<= |^)heures? sup\w*(?= |$)/,
    question: (_, d) =>
      `heures sup par personne ${/(?<= |^)(?:(?:de |d |en )?(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)|cette semaine|la semaine derniere|le mois dernier|ce mois ci)(?= |$)/.exec(d)?.[0] ?? "ce mois ci"}`,
  },
  {
    mots: seule("(?:et )?(?:il (?:me |nous )?manque qui|qui (?:il (?:me |nous )?manque|manque))"),
    dite: /(?<= |^)(?:personnel|equipe|planning|assez de monde)(?= |$)/,
    question: (_, d) =>
      `qui est disponible ${/(?<= |^)(?:aujourd hui|demain|ce soir|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?= |$)/.exec(d)?.[0] ?? "aujourd hui"}`,
  },
  {
    mots: seule("(?:et )?(?:celui|celle) (du bar|de la cuisine|de la cave|de la reserve|de la salle|de la terrasse)"),
    dite: /(?<= |^)(frigo|congelateur|chambre froide|four|lave vaisselle|vitrine)(?= |$)/,
    question: (m, d) =>
      `mon ${/(?<= |^)(frigo|congelateur|chambre froide|four|lave vaisselle|vitrine)(?= |$)/.exec(d)![0]} ${m[1]} marche bien`,
  },
  {
    mots: seule(
      "(?:et )?(?:c est |il faut le |on doit le |je dois le |le )?(?:a )?refaire (?:quand|tous les combien)|(?:et )?c est quand (?:le prochain|la prochaine(?: fois)?)|(?:et )?tous les combien",
    ),
    dite: /(?<= |^)(?:nettoye\w*|degraisse\w*|ramon\w*)(?= ).*(?<= )hotte(?= |$)/,
    question: "tous les combien nettoyer la hotte",
  },
  {
    mots: seule(
      "(?:et )?(?:du coup |alors )?(?:il (?:me |nous )?faut |il (?:me |nous )?faudrait |ca fait )combien de (?:clients|couverts)(?: (?:par jour|minimum|au minimum))?(?: pour (?:les )?(?:payer|couvrir))?",
    ),
    dite: /(?<= |^)(?:charges?|loyer|frais)(?= |$)|^et par jour$/,
    question: "combien de couverts par jour pour couvrir mes charges",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )(?:fais|fait|peux faire|peut faire) quoi (?:ces jours la|ce jour la|pour les remplir|pour (?:ca|changer ca))|(?:et )?comment (?:je )?(?:les |le )(?:remplir|remplis)",
    ),
    dite: /(?<= |^)jours?(?= ).*(?<= )(?:creux|calmes?|faibles?|mauvais|morts?)(?= |$)|(?<= |^)(?:pires?|moins bons?) jours?(?= |$)/,
    question: "comment remplir un jour creux",
  },
  {
    mots: seule(
      "(?:et )?(?:comment )(?:je (?:fais|peux faire) )?(?:pour )?(?:le |la |les )?(?:reduire|baisser|diminuer|faire baisser)",
    ),
    dite: /(?<= |^)(?:postes? de depenses?|depenses?|charges?)(?= |$)|^(?:et )?(?:il|elle) a augmente$/,
    question: "comment reduire mes charges",
  },
  {
    mots: seule("(?:et )?(?:ils |elles |on les |je les )(?:sont |paie |paye )?(?:payee?s? )?combien"),
    dite: /(?<= |^)(?:noel|25 decembre|jour ferie|1er mai|1er janvier|14 juillet|15 aout|11 novembre)(?= |$)/,
    question: "jour ferie paye double",
  },
  {
    mots: seule(
      "(?:j ai |on a )?(?:deja )?appele (?:le 15|le samu|les secours|les pompiers|le 18|le 112)(?: (?:et )?(?:apres|maintenant|ensuite|je fais quoi|quoi faire))*",
    ),
    dite: /(?<= |^)(?:malaise|blesse\w*|coupe\w*|brule\w*|tombe\w*|evanoui\w*)(?= |$)/,
    question: (_, d) => d,
  },
  {
    mots: seule("(?:et )?(?:quelle est )?(?:la mienne|la notre)"),
    dite: /(?<= |^)(?:bonne|normale|quelle|bon taux de) marge(?= |$)/,
    question: "quelle est ma marge brute",
  },
  // Tour 124.
  {
    mots: seule(
      "(?:et )?quel (?:est le )?mois (?:a |m a )?(?:coute |ou j ai paye )?(?:le )?(?:plus|plus cher)(?: coute)?",
    ),
    dite: /(?<= |^)(electricite|gaz|energie|eau)(?= |$)/,
    question: (_, d) => `${/(?<= |^)(?:electricite|gaz|energie|eau)(?= |$)/.exec(d)![0]} par mois cette annee`,
  },
  {
    mots: seule(
      "(?:et )?(?:lequel|laquelle) (?:a|coute) (?:le )?(?:moins|plus) (?:de |d |en )?(?:personnel|salaires?|masse salariale|equipe)",
    ),
    dite: /(?<= |^)(?:restaurants?|etablissements?|restos?)(?= |$)|(?<= |^)(?:lequel|laquelle)(?= |$)/,
    question: "masse salariale par restaurant",
  },
  {
    mots: seule("(?:et )?(?:c est )?(plus|moins) que le (midi|soir)"),
    dite: /(?<= |^)(?:clients?|couverts?|monde)(?= ).*(?<= )(?:midi|soir)(?= |$)/,
    question: (m) => `combien de clients le ${m[2]}`,
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )(?:peux |peut |dois )(?:ne pas )?(?:lui |les |le )?(?:retirer|payer|enlever|deduire)(?: (?:ces heures|ce temps|quand meme|ses heures))?",
    ),
    dite: /(?<= |^)(?:retard|en retard)(?= |$)/,
    question: (_, d) => d,
  },
  {
    mots: seule("(?:et )?(?:c est )?(?:mieux|moins bien|plus|pire) que l (ete|hiver|automne) (?:dernier|d avant)"),
    dite: /(?<= |^)(?:ete|hiver|automne)(?= |$)/,
    question: (m) => `ca de l ${m[1]} par rapport a l ${m[1]} dernier`,
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )(?:le |la |les )?(?:remplace|remplacer|prends|achete)(?: ca)? (?:par quoi|ou|ailleurs|chez qui)",
    ),
    dite: /(?<= |^)(?:augmente|augmentation|cher|chere|hausse)(?= |$)/,
    question: "comment changer de fournisseur",
  },
  // Tour 115. « Un salarié s'est coupé le doigt », puis « je dois le déclarer ? » : l'accident, et non l'embauche.
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )?(?:dois |doit |faut |il faut |peux )?(?:je )?(?:le |la |l |ca )?(?:declarer?)(?: (?:ca|cela|comment|a qui|ou|quand))?",
    ),
    dite: /(?<= |^)(?:salariee?|employee?|serveu\w+|cuisini\w+|commis|plongeu\w+|apprentie?|stagiaire|chef|second|barman)(?= ).*(?<= )(?:coupee?|brulee?|blessee?|tombee?|gliss\w*|fait mal|accident|malaise)(?= |$)/,
    question: "accident du travail",
  },
  // « Combien de CFE je dois payer ? », puis « je la paie quand ? » (C19-403).
  {
    mots: seule(
      "(?:et )?(?:(?:je |on )(?:la |le )?(?:paie|paye|dois(?: la| le)? payer) |c est (?:pour |a payer )?|a payer |pour )?(?:quand|quelle date|quel jour)|(?:et )?quand (?:est ce que )?(?:je |on )(?:la |le )?(?:paie|paye|dois(?: la| le)? payer)",
    ),
    dite: /(?<= |^)(?:cfe|cotisation fonciere|taxes? foncieres?|taxe d apprentissage)(?= |$)/,
    question: (_, d) =>
      /apprentissage/.test(d) ? "taxe d apprentissage" : `quand payer la ${/taxe/.test(d) ? "taxe fonciere" : "cfe"}`,
  },
  // « Yanis est malade », puis « qui le remplace ? », « il faut que je le paie ? ».
  {
    mots: seule(
      "(?:et )?(?:qui (?:peut |va |pourrait )?(?:le |la |l )?remplace(?:r|ra)?|je (?:le |la )remplace par qui|(?:le |la )remplacer par qui)",
    ),
    dite: /^(?!(?:un|une|mon|ma|le|la|il|elle|on|qui|quelqu|quelqu un|personne|sera|est) )([a-z]{3,}) (?:est |sera )?(?:malade|absente?|en arret|en retard|blessee?)(?= |$)/,
    question: (_, d) =>
      `qui peut remplacer ${d.split(" ")[0]} ${/(?<= |^)demain(?= |$)/.exec(d)?.[0] ?? "aujourd hui"}`,
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:il faut que )?(?:je |on )(?:dois |doit )?(?:le |la )?(?:paie|paye|payer)(?: (?:quand meme|ses jours|sa journee))?|(?:et )?(?:il |elle )est (?:quand meme )?payee?",
    ),
    dite: /(?<= |^)(?:malade|en arret(?: maladie)?|arret maladie)(?= |$)|^qui (?:peut remplacer|est disponible)(?= |$)/,
    question: "je dois payer un salarie malade",
  },
  // « La machine à café coûte 6 000 euros », puis « je peux me la payer ? » : cet achat-là.
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )?(?:peux|peut|ai les moyens de|a les moyens de) (?:me |se |nous )?(?:la |le |l |les )?(?:payer|offrir|acheter|permettre)|j ai les moyens",
    ),
    dite: /^je peux acheter .* \d{3,6} ?(?:€|euros?)$/,
    question: (_, d) => d,
  },
  {
    mots: seule("(?:c est |il est |le feu est )(?:eteint|maitrise|fini)(?: maintenant)?|(?:on l a |je l ai )eteint"),
    dite: /(?<= |^)(?:feu|incendie|flammes?|brule)(?= |$)/,
    question: "le feu est eteint",
  },
  // « Ça ne s'éteint pas », « il a repris » : le feu dont on vient de parler (CA15-194).
  {
    mots: seule(
      "(?:(?:mais |et |non )*(?:il |ca |c est |on |je |j |elle )?)?(?:(?:ne |n )?(?:s |est |arrive |arrivons )?(?:eteint |eteindre |maitrise )?(?:pas|plus|toujours pas|pas encore)(?: a)?(?: encore)?(?: l)?(?: eteint| eteindre| maitrise)?|(?:a |est )?(?:repris|reparti|repart|reprend|continue|revenu)(?: de plus belle| encore)?|impossible (?:de |a )?l eteindre)",
    ),
    dite: /(?<= |^)(?:feu|incendie|flammes?)(?= |$)/,
    question: "le feu continue",
  },
  {
    mots: seule(
      "(?:je |on |il faut )?(?:previens|previent|prevenir|appelle|appeler|dois prevenir|dois appeler|doit prevenir) (?:qui|quelqu un)|qui (?:je |on )?(?:prevenir|previens|appeler|appelle)",
    ),
    dite: /(?<= |^)(?:feu|incendie|flammes?)(?= |$)/,
    question: (_, d) => d,
  },
  // « Un stagiaire est arrivé », puis « je le paie ? ».
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )?(?:dois |doit )?(?:le |la )?(?:pay\\w+|paie|remuner\\w+)(?: combien)?|(?:il |elle )(?:est |a )(?:paye\\w*|un salaire)|combien",
    ),
    dite: /(?<= |^)(?:stagiaires?|stage)(?= |$)/,
    question: "payer un stagiaire",
  },
  {
    mots: seule(
      "(?:est ce que )?(?:il |elle |je |on )?(?:doit |dois |peut |peux )?(?:le |la |lui )?(?:payer|rembourser|faire payer|facturer)",
    ),
    dite: /(?<= |^)(?:clients?|clientes?|enfants?) .*(?:casse\w*|renverse\w*|abime\w*)(?= |$)/,
    question: "un client casse un verre doit il payer",
  },
  {
    mots: seule(
      "(?:mais )?(?:et )?si (?:je|on|personne) (?:ne |n )?(?:suis |est |sommes )?(?:pas |absente?|ferme|n est )(?: ?(?:la|present))?|et si (?:je suis absente?|c est ferme)",
    ),
    dite: /(?<= |^)(?:livraisons?|livreurs?|livre\w*)(?= |$)/,
    question: "une livraison arrive et personne n est la",
  },
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )?(?:peux |peut |dois )?(?:garder?|rendre|rends) (?:l |les |son |leur )?(?:acomptes?|arrhes|argent)",
    ),
    dite: /(?<= |^)(?:annul\w*|reservations?|groupe|viennent pas)(?= |$)/,
    question: "garder l acompte d un client qui annule",
  },
  // « Un salarié refuse de porter sa tenue », puis « c'est une faute ? » : la même règle.
  {
    mots: seule(
      "(?:est ce que )?(?:c est |ca fait )?(?:une |un )?(?:faute(?: grave)?|motif(?: de (?:licenciement|sanction))?)(?: professionnelle)?|(?:je |on )?(?:peux |peut )?(?:le |la )?(?:sanctionner|punir|avertir)",
    ),
    dite: /(?<= |^)(?:refuse\w*|dort|retards?|parle mal|vol\w*|insulte\w*|fume\w*|telephone|absente?s?)(?= |$)/,
    question: (_, d) => d,
  },
  {
    mots: seule(
      "(?:il |ca )?(?:me |nous |en )?(?:manque|manquent|manquait) (?:des |les |une partie des |plusieurs )(?:tickets?|ventes?|notes?|additions?|commandes?)",
    ),
    dite: /(?<= |^)(?:chiffre|ca|ventes?|caisse)(?= |$)/,
    question: (_, d) => d,
  },
  {
    mots: seule(
      "(?:comment |je peux |on peut )?(?:je |on )?(?:peux |peut )?(?:recuperer?|recupere|ravoir|me faire rembourser)(?: (?:l argent|mon argent|la somme|le trop paye))?",
    ),
    dite: /(?<= |^)(?:deux fois|en double|trop paye)(?= |$)/,
    question: "recuperer l argent d une facture payee deux fois",
  },
  {
    mots: seule(
      "(?:je |on )?(?:lui |leur )(?:dis|dit|parle|reponds) (?:quoi|comment)|(?:que |quoi |comment )(?:lui )?(?:dire|parler)",
    ),
    dite: /(?<= |^)(?:parle mal|repond mal|impolie?|desagreable|dort|insolente?)(?= |$)/,
    question: (_, d) => d,
  },
  {
    mots: seule("(?:et )?(?:en |dans la |a la |au )(?:cuisine|bar|vestiaires?|salle)"),
    dite: /(?<= |^)affich\w*(?= |$)/,
    question: "affichages obligatoires",
  },
  // Tour 104. « Une serveuse est enceinte », puis « son congé dure combien ? ».
  {
    mots: seule(
      "(?:son |le )?conge (?:\\w+ )?(?:dure|c est) (?:combien(?: de temps)?|longtemps)|combien (?:de temps |de semaines )?(?:dure )?(?:son|le) conge|(?:elle |il )(?:part|s arrete|est absente) (?:combien de temps|quand)",
    ),
    dite: /(?<= |^)(?:enceinte|grossesse|maternite)(?= |$)/,
    question: "duree du conge maternite",
  },
  // « On a cassé une vitre », puis « l'assurance paie ? » : la règle, et non les papiers à compléter.
  {
    mots: seule(
      "(?:est ce que )?(?:l |mon |notre )?assurances?(?: (?:va|peut))?(?: \\w+)? (?:paie|paye|payer|rembourse|rembourser|couvre|couvrir|marche)(?: (?:ca|tout))?|(?:c est |je suis |on est )(?:assuree?|couverte?|rembourse)",
    ),
    dite: /(?<= |^)(?:casse\w*|vitres?|fuite|bouche\w*|inond\w*|degat\w*|vole?s?|incendie|feu|cambriol\w*)(?= |$)/,
    question: (_, d) => (/(?<= |^)vitres?(?= |$)/.test(d) ? d : "l assurance rembourse quoi apres un sinistre"),
  },
  // « Une coupure d'eau », puis « on peut ouvrir ce midi ? » : la règle, et non les ventes du midi.
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )?(?:peux |peut |dois |doit )(?:ouvrir|servir|rester ouverts?|fermer|travailler)(?: (?:ce midi|ce soir|quand meme|aujourd hui|demain|comme ca|le restaurant|sans))*",
    ),
    dite: /(?<= |^)(?:coupure|panne|plus d (?:eau|electricite)|plus de (?:gaz|courant|chauffage)|fuite|bouche\w*|incendie|feu)(?= |$)/,
    question: (_, d) => d,
  },
  {
    mots: seule(
      "(?:la banque |elle |ils |on )?(?:va |vont |peut )?(?:me |nous )?demande\\w*(?:r)? quoi|(?:quels? |il faut quels? )(?:papiers?|documents?)(?: (?:pour ca|il faut|preparer))?|(?:je |il faut )?prepare?r? quoi|(?:elle |ils )(?:va |vont )?accepter?",
    ),
    dite: /(?<= |^)(?:prets?|emprunt\w*|credit)(?= |$)/,
    question: "demander un credit a la banque",
  },
  // « Il me manque 40 euros en caisse », puis « je peux lui demander de rembourser ? ».
  {
    mots: seule(
      "(?:est ce que )?(?:je |on |il |elle )?(?:peux |peut |dois |doit )?(?:lui |leur )?(?:demander? de |faire )?(?:me |nous |le |la |les )?(?:rembourser?|payer la difference|retirer de sa paie|retenir sur (?:sa|la) paie)",
    ),
    dite: /(?<= |^)(?:caisse|casse\w*|perdu\w*)(?= |$)/,
    question: "je peux demander a un salarie de rembourser une erreur de caisse",
  },
  {
    mots: seule(
      "(?:ca fait |je l attends depuis |on l attend depuis |depuis |il a |deja )+(?:\\d+|une?|deux|trois|quatre) ?(?:h|heures?|min|minutes?)(?: de retard)?",
    ),
    dite: /^(?=.*(?<= |^)(?:livr\w*|camion|fournisseur)(?= |$)).*(?<= |^)(?:retard|attend\w*)(?= |$)/,
    question: "un livreur en retard de deux heures",
  },
  // « Un inspecteur du travail est là », puis « je peux refuser ? ».
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )?(?:peux |peut |ai le droit de |a le droit de )?(?:lui |le |la |l )?(?:refuser?|dire non|empecher d entrer|laisser dehors)(?: (?:l entree|le controle|d ouvrir|qu il entre))?",
    ),
    dite: /(?<= |^)inspect\w+ du travail(?= |$)/,
    question: "refuser l inspection du travail",
  },
  {
    mots: seule(
      "(?:il |elle |ca )?(?:me |nous )?(?:demande|reclame|veut|fait) \\d{2,6} ?(?:€|euros?)|(?:je |on )?(?:dois |doit )?(?:payer|repondre)|je (?:fais|reponds|risque) quoi|je le paie",
    ),
    dite: /(?<= |^)(?:ancien(?:ne)?|ex) (?:salarie|employe|serveu|cuisini|apprenti|commis|chef)/,
    question: "un ancien salarie me reclame de l argent",
  },
  // Tour 103. « La livraison était incomplète », puis « il manquait le beurre ».
  {
    mots: seule("(?:il |ca )?(?:manquait|manque|manquaient|manquent) \\w+(?: \\w+){0,3}"),
    dite: /(?<= |^)(?:livraison|livre\w*|commande)(?= |$).*(?<= )(?:incomplete?|manqu\w*)(?= |$)|manque des produits/,
    question: "la livraison etait incomplete",
  },
  {
    mots: seule(
      "(?:ca |il |elle )?(?:me |nous )?(?:coute|couterait|coutera) combien|combien (?:ca |il |elle )?(?:me |nous )?(?:coute|couterait|coutera)",
    ),
    dite: /(?<= |^)apprentie?s?(?= |$)/,
    question: "combien coute un apprenti par mois",
  },
  {
    mots: seule(
      "(?:(?:il|elle) )?(?:a (?:droit a )?)?combien de (?:jours de )?(?:vacances|conges?)(?: (?:il|elle) a| pour (?:lui|elle))?|(?:ses |les )?(?:vacances|conges)",
    ),
    dite: /(?<= |^)apprentie?s?(?= |$)/,
    question: "combien de conges pour un apprenti",
  },
  // « Un client est tombé », puis « je dois déclarer quelque chose ? » : l'assurance, et non les impôts.
  {
    mots: seule(
      "(?:est ce que )?(?:je |on |il faut )?(?:dois |doit )?(?:le |la |l )?(?:declarer?|prevenir|signaler)(?: (?:quelque chose|quoi|quelqu un|a qui|l assurance))?",
    ),
    dite: /(?<= |^)(?:clients?|clientes?|enfant) .*(?:tombe\w*|bless\w*|glisse\w*|brul\w*|coupe\w*)(?= |$)/,
    question: "un client est tombe",
  },
  // « Un serveur est arrivé en retard », puis « c'est la troisième fois », « je peux lui retirer de l'argent ? ».
  {
    mots: seule(
      "(?:c est |c etait )?(?:deja )?(?:la )?(?:deuxieme|troisieme|quatrieme|cinquieme|\\d+ ?e(?:me)?|enieme) fois(?: (?:ce mois ci|cette semaine|ce mois|cette annee))?|(?:il|elle) (?:recommence|le fait (?:tout le temps|souvent))|ca (?:recommence|arrive (?:souvent|tout le temps))",
    ),
    dite: /^(?!.*(?:livr|fournisseur|client)).*(?<= |^)retards?(?= |$)/,
    question: "un salarie est toujours en retard",
  },
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )?(?:peux |peut )?(?:lui |leur )?(?:retirer|enlever|retenir|deduire|baisser|sucrer) (?:de l argent|sur (?:sa|la) paie|(?:sa|la) paie|son salaire|sur son salaire|le temps)(?: (?:sur (?:sa paie|son salaire)))?",
    ),
    dite: /^(?!.*(?:livr|fournisseur|client)).*(?<= |^)(?:retards?|absente?|absences?)(?= |$)/,
    question: "je peux retirer de l argent sur la paie d un salarie en retard",
  },
  // « La chambre froide est à 9 degrés », puis « depuis cette nuit » : trop longtemps pour garder sans mesurer.
  {
    mots: seule(
      "(?:ca dure |c est )?depuis (?:cette nuit|hier(?: soir| matin| midi)?|ce matin|ce midi|toute la nuit|longtemps)",
    ),
    dite: /(?<= |^)(?:frigos?|froide?|congelateurs?|vitrine|degres?)(?= |$)/,
    question: (m, d) =>
      /(?<= |^)(?:frigos?|froide?|congelateurs?|vitrine)(?= |$)/.test(d)
        ? `${d} ${/depuis .*$|toute la nuit/.exec(m[0])![0]}`
        : "le frigo etait en panne toute la nuit",
  },
  // « Il a fait 48 heures », puis « je lui dois combien en plus ? » : la majoration de chaque heure.
  {
    mots: seule(
      "(?:je |on )?(?:lui |leur )?(?:dois|doit) (?:lui |leur )?(?:combien(?: en plus)?|quoi en plus)|combien (?:je |on )?(?:lui |leur )?(?:dois|doit)(?: en plus)?|(?:je |on )?(?:lui |les |le |la )?(?:paie|paye) combien(?: en plus)?",
    ),
    dite: /(?<= |^)(?:3[6-9]|4\d|5\d|6\d) ?(?:h|heures?)(?= |$)|heures? sup/,
    question: "comment sont payees les heures supplementaires",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )(?:dois |doit |peux |peut )?(?:lui |leur )?(?:offrir|offre|faire payer|facturer|rembourser|fais payer)(?: (?:le |tout le |son )?(?:repas|plat|note|addition))?",
    ),
    // « Un salarié a cassé un verre », puis « je lui fais payer ? » : la casse, plus bas (tour 150).
    dite: /^(?!.*(?:casse|abime|perdu) (?:un |le |des |mon )).*(?<= |^)(?:cheveux?|poils?|insecte|mouche|cafard|verre|plastique|froid|brulee?|crue?|pas cuite?)(?= |$)/,
    question: "un plat rate je dois offrir le repas au client",
  },
  // « Une cliente a trouvé un cheveu », puis « je lui offre le dessert ? ».
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )?(?:peux |peut |dois |doit )?(?:lui |leur )?offr(?:e|ir) (?!quoi|combien)(?:\\w+(?: \\w+){0,3})",
    ),
    dite: /(?<= |^)(?:clients?|clientes?|table|plat|cheveux?|assiette)(?= |$)/,
    question: "offrir un cafe a un client",
  },
  // « Un salarié veut poser trois semaines en août », puis « je peux dire non ? ».
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )?(?:peux |peut |dois |ai le droit de )?(?:lui )?(?:dire non|refuser?|dois accepter|oblige d accepter)",
    ),
    dite: /(?<= |^)(?:poser|conges?|vacances|absence|semaines?|jours?)(?= |$)/,
    question: "un salarie demande un conge",
  },
  // « Vendre de l'alcool à emporter ? », puis « à un jeune de 17 ans ? ».
  {
    mots: seule(
      "(?:et )?(?:a |pour )?(?:un |une |des )?(?:jeunes?|mineurs?|ados?|client)(?: (?:de |qui a )1[0-7] ans)?|(?:et )?(?:s il a|il a|elle a) 1[0-7] ans",
    ),
    dite: /(?<= |^)(?:alcools?|vins?|bieres?|cocktails?|licence)(?= |$)/,
    question: "vendre de l alcool a un mineur",
  },
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )?(?:peux |peut )?(?:le |la |les |l )?(?:re)?(?:servir|sers|sert|vendre|garder|rechauffer|utiliser|jeter|jette)(?: (?:froide?s?|chaude?s?|ce (?:midi|soir)|demain|en salade|aujourd hui|quand meme))?",
    ),
    dite: /(?<= |^)(?:restes|roti|cuit|grille)(?= |$)/,
    question: "que faire des restes de la cuisine",
  },
  // « Un employé s'est brûlé », puis « il doit aller à l'hôpital ? » : les premiers gestes, et non le guide de l'arrêt.
  {
    mots: seule(
      "(?:est ce que )?(?:il|elle|je|on) (?:doit |dois )?(?:l |le |la )?(?:aller|emmener?|amener?|envoyer?|envoie|va)(?: \\w+)? (?:a l hopital|aux urgences|chez le medecin|voir un medecin)",
    ),
    dite: /^(?!.*client).*(?<= |^)(?:brul\w*|coupe\w*|bless\w*|tombe\w*|accident|malaise)(?= |$)/,
    // Une simple brûlure garde son guide ; un danger mortel garde sa consigne.
    question: (_, d) => (/^(?!Une brûlure)/.test(dangerDit(d)?.titre ?? "Une brûlure") ? d : "un employe s est brule"),
  },
  {
    mots: seule(
      "(?:les |des |mes )?(?:clients?|gens) (?:veulent|attendent pour|demandent a) (?:payer|regler)|comment (?:ils |les clients )?(?:paient|payent|encaisser)|j encaisse comment",
    ),
    dite: /(?<= |^)(?:carte|cb|terminal|tpe|caisse)(?= |$)/,
    question: "le terminal de carte est en panne",
  },
  // « Mon loyer augmente de 200 euros », puis « il faut vendre combien en plus ? ».
  {
    mots: seule(
      "(?:il |je |on )?(?:me |nous )?(?:faut|dois|doit) (?:vendre |faire )?combien (?:de ventes |de ca |de couverts )?(?:en plus|de plus)(?: pour (?:compenser|payer|couvrir))?|combien (?:je dois |il faut |on doit )?(?:vendre|faire) (?:en plus|de plus)|(?:ca fait )?combien de couverts(?: en plus| de plus)?",
    ),
    dite: /(?<= |^)(?:augment\w*|monte\w*|hausse) (?:de )?\d+(?:,\d+)? ?(?:€|euros?)/,
    question: (_, d) =>
      `combien je dois vendre pour couvrir ${/(\d+(?:,\d+)?) ?(?:€|euros?)/.exec(d)![1]} euros de plus`,
  },
  {
    mots: seule("(?:ca fait |il y en a pour |pour |la note est de )?\\d+(?:,\\d+)? ?(?:€|euros?)"),
    dite: /(?<= |^)(?:pas paye|sans payer)(?= |$)/,
    question: "un client n a pas paye",
  },
  // « Il me faut un remplaçant pour ce soir », puis « qui est libre ? » : ceux qui n'ont pas d'horaire.
  {
    mots: seule(
      "(?:mais )?qui (?:est|serait) (?:libre|dispo|disponible|en repos)|qui (?:ne )?travaille pas|qui (?:peut|pourrait) venir",
    ),
    dite: /(?<= |^)(?:remplac\w*|renfort|manque (?:un|une|du)|absente?)(?= |$)/,
    question: (_, d) => `qui est en repos ${JOUR_DIT.exec(d)?.[1]?.replace(/ (?:soir|midi)$/, "") ?? "aujourd hui"}`,
  },
  // « La TVA, c'est pour quand ? », puis « je peux payer en plusieurs fois ? ».
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )?(?:peux |peut )?(?:(?:la |le |les )?(?:payer?|regler)|etaler|avoir un delai|demander un delai)(?: (?:en (?:plusieurs|deux|trois|\\d) fois|plus tard|en retard))?",
    ),
    dite: /(?<= |^)(?:tva|urssaf|impots?|cotisations)(?= |$)/,
    question: (_, d) => `payer ${/urssaf|cotisations/.test(d) ? "l urssaf" : "la tva"} en plusieurs fois`,
  },
  {
    mots: seule(
      "(?:on |je )?(?:fait|fais|lave) (?:comment |quoi )?(?:pour )?(?:la |avec la )?vaisselle(?: comment)?|comment (?:on |je )?(?:fait |fais |laver? )?(?:pour )?(?:la )?vaisselle|et la vaisselle",
    ),
    dite: /lave ?vaisselle|(?<= |^)plonge(?= |$)/,
    question: "laver la vaisselle a la main",
  },
  // « Un salarié demande une avance », puis « 500 euros » ou « c'est obligatoire ? ».
  {
    mots: seule(
      "(?:de )?\\d{2,4} ?(?:€|euros?)|(?:est ce que )?(?:c est |je suis |on est )?(?:obligatoire|obligee?|force)(?: d accepter| de (?:dire oui|payer|donner))?|je peux (?:dire non|refuser)",
    ),
    dite: /(?<= |^)(?:avance|acompte)(?= |$)/,
    question: "un salarie demande une avance",
  },
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )?(?:lui |leur )?(?:dois|doit) (?:lui )?(?:une |des |la )?(?:primes?|indemnites?|argent|quelque chose|quoi)",
    ),
    dite: /(?<= |^)retraite(?= |$)/,
    question: "un depart a la retraite",
  },
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )?(?:risque|risques?|encours|peux avoir|peut avoir) (?:quoi|combien|une amende|une fermeture|une sanction|un pv)|combien l amende|(?:il y a )?une amende",
    ),
    dite: /(?<= |^)(?:bruit|tapage|musique|voisins?)(?= |$)/,
    question: "amende pour le bruit",
  },
  {
    mots: seule("(?:et )?(?:pour |avec |sur )(\\d{1,2}) ?(?:h|heures?)(?: (?:de travail|par jour|de service))?"),
    dite: /(?<= |^)pauses?(?= |$)/,
    question: (m) => `pause pour ${m[1]} heures de travail`,
  },
  {
    mots: seule(
      "(?:est ce que )?(?:elle |elles |c |ca |je (?:la|les) |on (?:la|les) )?(?:est |sont )?(?:paye\\w*|remunere\\w*|paie|compte\\w*)(?: ou pas)?",
    ),
    dite: /(?<= |^)pauses?(?= |$)/,
    question: "la pause est payee",
  },
  {
    mots: seule(
      "(?:et )?(?:dans |en )?(?:la |le |les )?(cuisine|vestiaires?|bar|caisse|terrasse|reserve|entree|plonge)(?: aussi)?",
    ),
    dite: /(?<= |^)(?:film\w+|cameras?|videosurveillance)(?= |$)/,
    question: (m) => `je peux filmer ma ${m[1]}`,
  },
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )?(?:peux |peut |dois |doit )?(?:la |l )?filtr(?:e|er)|(?:et )?si je la filtre",
    ),
    dite: /(?<= |^)(?:huiles?|friteuses?|friture)(?= |$)/,
    question: "filtrer l huile de friture",
  },
  {
    mots: seule(
      "(?:je |on )?(?:lui |leur )?(?:reponds?|dis|ecris) (?:quoi|comment)|(?:que |quoi |comment )(?:lui |leur )?(?:repondre|dire)",
    ),
    dite: /(?<= |^)factures?(?= |$).*(?<= )(?:deja (?:payee?|reglee?)|reclam\w*|fausse|impayee?)(?= |$)|(?<= |^)reclam\w* .*facture/,
    question: "un fournisseur me reclame une facture deja payee",
  },
  {
    mots: seule("(?:et )?(?:meme |aussi )?(?:par|en|sur) (?:la )?(?:carte|cb|especes|liquide)(?: aussi)?"),
    dite: /(?<= |^)pourboires?(?= |$)/,
    question: "les pourboires par carte sont imposables",
  },
  {
    mots: seule(
      "(?:qu est ce que |que |quoi |je |il faut )?(?:je |on )?(?:dois |doit |faut )?(?:preparer?|prepare|prevoir|prevois|organiser|faire avant|laisser)(?: quoi| avant(?: de partir)?)?",
    ),
    dite: /^je .*(?<= )(?:vacances|conges?|absente?|que preparer)(?= |$)/,
    question: "je pars en vacances que preparer",
  },
  {
    mots: seule(
      "(?:(?:le|la|un|une) client\\w? )?(?:(?:me |nous )?dit |trouve )?(?:qu |que )?(?:il |elle |c )?(?:est |etait )?(?:trop |pas assez )(?:cuite?|salee?|froide?|sec|seche|dure?|saignante?|chaude?|gras|grasse|epicee?)",
    ),
    dite: /(?<= |^)(?:renvoi\w*|revenue?s?|plat|assiette)(?= |$)/,
    question: "un client renvoie son plat",
  },
  // « Il fait 35 degrés en cuisine », puis « l'équipe veut partir ».
  {
    mots: seule(
      "(?:l equipe |ils |les (?:cuisiniers|salaries) |il |elle |mon (?:chef|cuisinier|equipe) )(?:veut|veulent|refuse|refusent|demande|demandent) (?:de |a )?(?:partir|rentrer|arreter|s arreter|travailler)|(?:ils |il )(?:ont|a) le droit (?:de partir)?",
    ),
    dite: /(?<= |^)(?:chaud|chaleur|canicule|(?:3[0-9]|4\d) ?(?:degres?|°))(?= |$|c)/,
    question: "l equipe refuse de travailler a cause de la chaleur",
  },
  {
    mots: seule("(?:de )?(?:combien|quel (?:prix|pourcentage))|(?:je |on )?(?:mets|met) combien"),
    dite: /(?<= |^)(?:fixer|changer|revoir) (?:\w+ )?prix(?= |$)/,
    question: "comment fixer mes prix",
  },
  {
    mots: seule(
      "(?:combien |quel cout )(?:doit |peut )?(?:me |nous )?(?:couter |coute )?(?:la |de |en )?(?:nourriture|marchandises?|matieres?|ingredients)(?: au (?:plus|maximum))?|(?:ca |il |elle )(?:doit |peut )?(?:me )?(?:couter|coute) combien(?: au (?:plus|maximum))?",
    ),
    dite: /(?<= |^)(menu|plat|formule|dessert|entree) .*?(?<= )(\d{1,3}(?:,\d{1,2})?) ?(?:€|euros?)/,
    question: (_, d) => `un plat a ${/(\d{1,3}(?:,\d{1,2})?) ?(?:€|euros?)/.exec(d)![1]} euros doit me couter combien`,
  },
  {
    mots: seule(
      "(?:ca |cela |il )?(?:me |nous )?(?:coute|couterait|coutera) combien|combien (?:ca |cela |il )(?:me |nous )?(?:coute|couterait|coutera)",
    ),
    dite: /(?<= |^)extras?(?= |$)/,
    question: "combien coute un extra",
  },
  // « La TVA sur le vin ? », puis « et sur un café ? » : le taux, et non une commande.
  {
    mots: seule("(?:et )?(?:sur|pour) (?:un |une |le |la |l |les |des |du )?(\\w+(?: \\w+){0,3})"),
    dite: /(?<= |^)tva (?:sur|pour|d|de|du) (?!vente|achat|mois|charge|novembre|decembre)/,
    question: (m) => `tva sur un ${m[1]}`,
  },
  // « Est-ce que je peux embaucher ? », puis « à temps partiel plutôt ».
  {
    mots: seule(
      "(?:plutot )?(?:a|en) (?:temps partiel|mi temps)(?: plutot| alors)?|un (?:temps partiel|mi temps)(?: plutot)?",
    ),
    dite: /^(?!.*(?:\d|(?<= |^)(?:combien|coute\w*|cout|simul\w*)(?= |$))).*(?<= |^)(?:embauch\w*|recrut\w*)(?= |$)/,
    question: "embaucher quelqu un en temps partiel",
  },
  // Tour 102. « Un doute sur l'huile », puis « je la change tous les combien ? ».
  {
    mots: seule(
      "(?:je |on |il faut )?(?:la |l )?(?:change|changer|remplace|remplacer|garde|garder) (?:tous les combien|quand|combien de temps|a quelle frequence)|(?:tous les combien|quand|a quelle frequence|combien de temps) (?:(?:je |on |il faut |faut il |dois je )(?:dois |doit |peux |peut )?)?(?:la |l )?(?:change|changer|garde|garder|remplacer)",
    ),
    dite: /(?<= |^)(?:huiles?|friteuses?|friture)(?= |$)/,
    question: "tous les combien changer l huile de friture",
  },
  // « La salle est vide ce soir », puis « je renvoie quelqu'un chez lui ? ».
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )?(?:(?:peux|peut|dois) )?(?:renvoyer?|renvoie|laisser? partir|laisse partir|libere|liberer|fais partir) (?:quelqu un|un (?:serveur|salarie|cuisinier)|une (?:serveuse|personne)|du monde)(?: (?:chez (?:lui|elle)|plus tot|a la maison))?",
    ),
    dite: /(?<= |^)(?:vide|calme|personne|creux|pas de (?:monde|clients?)|peu de (?:monde|clients?))(?= |$)/,
    question: "je peux renvoyer quelqu un chez lui quand c est calme",
  },
  // « Le plat qui rapporte le moins ? », puis « je fais quoi avec ? ».
  {
    mots: seule(
      "(?:je |on )(?:en )?(?:fais|fait) quoi(?: (?:avec|de (?:ce plat|lui)))?|(?:je |on )(?:l |le |la )(?:enleve|retire|garde|supprime)(?: (?:ou pas|de la carte))?|que faire(?: avec| de ce plat)?",
    ),
    dite: /(?<= |^)plats? (?:\w+ ){0,3}(?:rapporte\w* (?:le moins|peu|rien|pas)|(?:le |les )?moins rentables?)(?= |$)/,
    question: "que faire d un plat qui ne rapporte pas",
  },
  // Tour 101. « Le four est en panne », puis « je fais quoi du menu ? » : le même conseil le dit.
  {
    mots: seule(
      "(?:je |on )(?:fais|fait|mets|met|change|garde|propose) quoi (?:du|de la|au|a la|sur la|dans la|dans le|comme) (?:menu|carte|plats?)|(?:et )?(?:pour )?(?:le menu|la carte)|que (?:mettre|proposer|faire) (?:a|de|sur|du|au) ?(?:la |le )?(?:menu|carte)|(?:je |on )(?:enleve|retire) quoi",
    ),
    dite: /(?<= |^)(?:pannes?|marche plus|chauffe plus|fonctionne plus|cassee?s?|lache)(?= |$)/,
    question: (_m, derniere) => derniere,
  },
  // « Le poulet sent bizarre », puis « il était livré hier » : le même conseil parle de l'avoir.
  {
    mots: seule(
      "(?:il |elle |ils |elles |c )(?:etait|est|a ete|vient d etre|etaient|sont|ont ete) (?:livree?s?|arrivee?s?|recue?s?)(?: (?:hier|ce matin|aujourd hui|avant hier|il y a (?:\\w+ ){1,2}jours?|\\w+))?|(?:je |on )(?:l |les )(?:ai|a) (?:recue?s?|achetee?s?)(?: (?:hier|ce matin|aujourd hui|avant hier|\\w+))?",
    ),
    dite: /(?<= |^)(?:sent|sentent|odeur|moisi\w*|gonflee?s?|couleur|bizarres?|grise?s?|verte?s?)(?= |$)/,
    question: (_m, derniere) => derniere,
  },
  // « Mon commis a 16 ans », puis « il peut finir à minuit ? ».
  {
    mots: seule(
      "(?:il |elle |ils )(?:peut|peuvent|a le droit de|doit) (?:finir|terminer|travailler|rester|partir|faire)(?: (?:a|jusqu a|apres|le|la|les))? ?(?:minuit|\\d{1,2} ?h(?:eures?)?|soirs?|nuits?|tard|quelle heure|service du soir|fermeture)|(?:il |elle )(?:finit|termine) a quelle heure|jusqu a quelle heure",
    ),
    dite: /(?<= |^)(?:1[4-7] ans|mineure?s?)(?= |$)/,
    question: "un mineur de 16 ans peut finir a minuit",
  },
  // « J'ai un groupe de 40 personnes samedi », puis « combien de personnel en plus ? ».
  {
    mots: seule(
      "(?:(?:il )?(?:me |nous )?faut |je (?:mets|prevois|prends) )?combien (?:de |d )(?:personnel|monde|personnes|serveu\\w+|extras?|gens)(?: (?:en plus|de plus|il (?:me |nous )?faut|je (?:mets|prevois|prends)))*",
    ),
    dite: /(?<= |^)(?:groupe|table|reservation|mariage|banquet|anniversaire)(?= |$).*\d{2}|\d{2,3} (?:personnes|couverts|clients)/,
    question: "combien de personnel en plus pour un groupe",
  },
  // « Un contrôle d'hygiène vient d'arriver », puis « je montre quoi en premier ? ».
  {
    mots: seule(
      "(?:je |on )(?:(?:lui |leur )?(?:montre|donne|presente|sors|fais|fait|dis)) quoi(?: en premier| d abord)?|(?:je |on )(?:commence|commencer) par quoi|que (?:montrer|faire)(?: en premier| d abord)?|quels? (?:papiers?|documents?)",
    ),
    dite: /(?<= |^)(?:hygiene|sanitaires?|ddpp|veterinaires?)(?= |$)/,
    question: "un controle d hygiene vient d arriver",
  },
  // « J'ai le droit de refuser un client ? », puis « même s'il est poli ? » : la même règle.
  {
    mots: seule("meme (?:si |s il |s ils |s elle )\\w+(?: \\w+){0,4}"),
    dite: /(?<= |^)refus\w*(?= |$).*(?<= )(?:clients?|clientes?|quelqu un|table)(?= |$)/,
    question: "refuser un client",
  },
  // « Mon commis arrive toujours en retard », puis « je peux le sanctionner ? ».
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )?(?:peux |peut |dois |puis je )?(?:le |la |les )?(?:sanctionn\\w+|averti\\w*|punir|virer|licencier)|(?:je |on )(?:peux|peut) (?:lui )?(?:mettre|donner|faire) un avertissement",
    ),
    dite: /(?<= |^)(?:toujours|souvent|encore|tout le temps|sans arret)(?= ).*(?<= )retard(?= |$)|(?<= |^)retards? (?:\w+ ){0,3}(?:toujours|souvent|tout le temps)(?= |$)/,
    question: "mon salarie arrive toujours en retard",
  },
  // « La caisse est en panne », puis « comment j'encaisse ? ».
  {
    mots: seule(
      "(?:comment |et )*(?:j |je |on |faut il |faire pour )(?:encaisse|encaisser|fais payer|fait payer|faire payer|fais|fait)(?: les clients)?",
    ),
    dite: /(?<= |^)caisse(?= |$).*(?<= )(?:panne|marche (?:plus|pas)|bloquee?|plantee?|hs|morte)(?= |$)/,
    question: "la caisse est en panne",
  },
  {
    mots: seule(
      "(?:il peut (?:faire|travailler) )?combien d heures(?: max(?:imum)?| par an| par semaine| au plus)?|(?:il y a )?une limite",
    ),
    dite: /(?<= |^)etudiante?s?(?= |$)/,
    question: "heures d un etudiant",
  },
  // « J'ai besoin d'un crédit de 30 000 euros », puis « sur 5 ans, ça fait combien par mois ? » : la mensualité.
  {
    mots: seule(
      "(?:sur |pendant |en )?(\\d{1,2}) ans(?: (?:ca |cela )?(?:fait|ferait|donne|coute) combien(?: par mois)?| c est combien(?: par mois)?| combien par mois)?|(?:ca |cela )?(?:fait|ferait) combien par mois sur (\\d{1,2}) ans",
    ),
    dite: /(?<= |^)(?:credits?|emprunt\w*|prets?)(?= |$).*(?<= )\d{4,7}(?:,\d+)?(?= |€|$)/,
    question: (m, avant) =>
      `mensualite pour un emprunt de ${/(?<= )\d{4,7}(?:,\d+)?(?= |€|$)/.exec(avant)![0]} sur ${m[1] ?? m[2]} ans`,
  },
  {
    mots: seule(
      "comment (?:je |on |faire pour )?(?:compare|comparer|choisir|choisis|faire|je fais)(?: (?:les |leurs )prix)?",
    ),
    dite: /(?<= |^)chang\w* de (?:fournisseur|boucher|grossiste)(?= |$)/,
    question: "changer de fournisseur",
  },
  {
    mots: seule("(?:est ce que )?(?:c est |est ce )?(?:vraiment )?obligatoire|(?:je |on )(?:suis|est) obligee?"),
    dite: /(?<= |^)formations?(?= |$).*(?<= )(?:hygiene|haccp)(?= |$)/,
    question: "la formation haccp est obligatoire",
  },
  // « Il faut un permis pour vendre de l'alcool ? », puis « ça coûte combien ? », « et ça dure combien de temps ? ».
  {
    mots: seule(
      "(?:ca |cela |il |elle )?(?:me |nous )?(?:coute|couterait) combien|combien (?:ca |cela |il )?(?:me |nous )?coute|(?:quel est |c est quoi )?(?:le |son )prix|(?:ca |cela |il |elle )?(?:dure|est valable|c est valable) (?:combien(?: de temps)?|longtemps)|combien de temps (?:ca |cela |il )?(?:dure|est valable)|(?:il faut |ca prend )combien de temps",
    ),
    dite: /^(?=.*(?<= |^)(?:permis|licences?)(?= |$)).*(?<= |^)(?:alcools?|vins?|bieres?|boissons?|exploitation)(?= |$)/,
    question: (m) =>
      /dure|valable|temps/.test(m[0]) ? "duree du permis d exploitation" : "combien coute le permis d exploitation",
  },
  // « Le lave-vaisselle ne chauffe plus », puis « je peux laver à la main ? » : la vaisselle, et non les mains.
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )?(?:peux |peut |dois |doit )?(?:tout )?(?:laver?|lave) (?:tout |ca )?a la main",
    ),
    dite: /(?<= |^)(?:lave vaisselle|lave verres?|plonge|machine)(?= |$)/,
    question: "laver la vaisselle a la main",
  },
  {
    mots: seule(
      "(?:est ce qu )?(?:il )?(?:me |nous )?(?:faut|faudrait|j ai besoin|ai je besoin)(?: il)? (?:de |d avoir |avoir )?(?:des |une |de )?preuves?",
    ),
    dite: /(?<= |^)vol(?:e|ent|ait|er|s)?(?= |$)/,
    question: "un salarie vole",
  },
  // « On m'a livré 3 cartons au lieu de 5 », puis « je paye quand même les 5 ? ».
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )?(?:dois |doit |vais |faut |il faut )?(?:payer?|paie|regler?) (?:quand meme |tout |tous |toutes )*(?:les |la |le )?(?:\\d+|tout|tous|totalite|facture|total|reste|manquants?|deux|trois|quatre|cinq|six)?(?: quand meme)?",
    ),
    dite: /(?<= |^)(?:livr\w*|recue?s?)(?= ).*(?<= )(?:au lieu|manqu\w*|en moins|pas tout)(?= |$)|(?<= |^)manqu\w*(?= ).*(?<= )(?:livr\w*|commande)(?= |$)/,
    question: "payer quand meme les produits pas livres",
  },
  // « Combien de temps je garde une sauce maison ? », puis « et si elle est sous vide ? ».
  {
    mots: seule(
      "(?:si )?(?:(?:il|elle|c|on le|on la|je le|je la) (?:est |met |mets )?)?(?:sous vide|au congelateur|congelee?|en bocal|au frigo)",
    ),
    dite: /(?<= |^)(?:garde\w*|conserve\w*|se garde|tient)(?= |$)/,
    question: (m) =>
      /je l[ae] congele/.test(m[0]) ? "je peux congeler une sauce" : "combien de temps je garde un produit sous vide",
  },
  // « J'ai trop de stock ? », puis « de quoi surtout ? ».
  {
    mots: seule("(?:de |sur |en |c est )?(?:quoi|quels? produits?|lesquels?|lequel)(?: surtout| exactement| le plus)?"),
    dite: /(?<= |^)trop de (?:stocks?|marchandises?)(?= |$)/,
    question: "stock qui dort",
  },
  // « On a jeté 5 kilos de viande », puis « ça me coûte combien ? » : les pertes notées, et non le prix d'un produit.
  {
    mots: seule(
      "(?:ca |cela )?(?:me |nous |m a |nous a )?(?:coute|couterait|fait perdre) combien|combien (?:ca |cela )(?:me |nous |m a |nous a )?coute|(?:j ai|on a) perdu combien",
    ),
    dite: /(?<= |^)(?:jete|gaspille|gache)(?= ).*(?<= )(?:viandes?|poissons?|legumes?|fruits|pains?|nourriture|marchandises?|plats?)$/,
    question: "combien de pertes ce mois ci",
  },
  // Un congélateur à −12, puis « je peux garder les glaces ? ».
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )?(?:peux |peut |dois |doit )?(?:garder|servir|vendre|jeter|jette|garde|sers|vends) (?:quand meme )?(?:les |mes |des |la |le )?(?:glaces?|sorbets?|surgeles?)(?: quand meme)?",
    ),
    dite: /(?<= |^)(?:congelateurs?|congelo)(?= |$)/,
    question: "garder les glaces congelateur trop chaud",
  },
  // « Un salarié démissionne », puis « il part quand ? », « il a droit au chômage ? ».
  {
    mots: seule(
      "(?:il |elle )(?:part|finit|s en va|arrete|quitte) quand|quand (?:est ce qu )?(?:il |elle )(?:part|finit|s en va|arrete)|(?:il |elle )(?:doit|me doit) (?:rester|travailler|faire)(?: encore)? combien(?: de temps)?|(?:il |elle )(?:a|fait) (?:combien de |un |quel )preavis",
    ),
    dite: /(?<= |^)demission\w*(?= |$)/,
    question: "preavis d une demission",
  },
  {
    mots: seule(
      "(?:est ce qu )?(?:il |elle )?(?:a|aura|a t il|a t elle|touche|touchera) (?:il |elle )?(?:le droit |droit )?(?:au |le |du )?chomage",
    ),
    dite: /(?<= |^)demission\w*(?= |$)/,
    question: "demission et chomage",
  },
  // « Un inspecteur du travail est là », puis « il peut voir quoi ? ».
  {
    mots: seule(
      "(?:il |elle )(?:peut |a le droit de |va |veut )?(?:voir|demander|regarder|controler|verifier|demande|regarde|verifie|controle) quoi|(?:je |on )(?:lui )?(?:montre|donne|dois (?:lui )?(?:montrer|donner)) quoi",
    ),
    dite: /(?<= |^)inspect\w+ du travail(?= |$)|(?<= |^)urssaf(?= |$)/,
    question: "inspecteur du travail que montrer",
  },
  // « Je veux faire un brunch », puis « ça peut rapporter combien ? » : rien ne permet de le prévoir.
  {
    mots: seule(
      "(?:ca |cela )(?:peut |pourrait |va |me )?(?:rapporter?|rapporterait|faire|gagner) combien|(?:est ce que )?(?:c est|ce serait|ca serait) rentable",
    ),
    dite: /(?<= |^)brunchs?(?= |$)/,
    question: "lancer un brunch rentable",
  },
  // « Quels produits périment bientôt ? », puis « j'en fais quoi ? ».
  {
    mots: seule(
      "(?:je |on )?(?:j )?(?:en )?(?:fais|fait) quoi|que faire|(?:je |on )(?:peux |peut )?(?:encore )?(?:les )?(?:sers|servir|utiliser)",
    ),
    dite: /(?<= |^)(?:perim\w*|expir\w*|dlc|dates? (?:courtes?|limites?))(?= |$)/,
    question: "que faire de produits bientot perimes",
  },
  // « Je peux acheter un four à 8 000 € ? », puis « en plusieurs fois ? ».
  {
    mots: seule(
      "(?:et )?(?:si je (?:le |la )?paye? )?(?:en plusieurs fois|a credit|en leasing|en location|avec un (?:credit|pret))",
    ),
    dite: /(?<= |^)(?:acheter|achete|m acheter|investir|payer)(?= |$)/,
    question: "payer du materiel en plusieurs fois",
  },
  // « Mon apprenti a 17 ans, il finit à quelle heure ? », puis « et le dimanche ? ».
  {
    mots: seule(
      "(?:est ce qu )?(?:il |elle )?(?:peut |a le droit de )?(?:travailler |bosser )?(?:pour )?(?:le |les )?dimanches?",
    ),
    dite: /(?<= |^)apprentie?s?(?= |$)/,
    question: "un apprenti peut travailler le dimanche",
  },
  // Odeur de gaz, puis « je rouvre quand ? ».
  {
    mots: seule(
      "(?:je |on )?(?:peux |peut |dois |vais )?(?:rouvrir|rouvre|reouvrir|reouvre|reprendre|reprends)(?: quand| maintenant)?|quand (?:est ce que )?(?:je |on )?(?:peux |peut )?(?:rouvrir|rouvre)",
    ),
    dite: /(?<= |^)gaz(?= |$)/,
    question: "rouvrir apres une odeur de gaz",
  },
  // Coupure de courant, puis « les frigos sont bons ? » : le dernier relevé date d'avant.
  {
    mots: seule(
      "(?:est ce que )?(?:les |mes |nos )?(?:frigos?|congelateurs?|chambres? froides?) (?:sont |vont |ont )?(?:encore )?(?:bons?|bonnes?|ok|bien|tenu)",
    ),
    dite: /(?<= |^)(?:coupures?|panne de courant|sans courant)(?= |$)/,
    question: "coupure de courant les frigos sont bons",
  },
  // Un salarié en arrêt, puis « je dois faire quoi pour la sécu ? ».
  {
    mots: seule(
      "(?:je |on )?(?:dois |doit |il faut )?(?:faire |fais |fait )?quoi(?: a faire)? (?:pour|avec) (?:la )?(?:secu|securite sociale|cpam|dsn)|(?:je |on )?(?:dois |doit )?(?:le |la |l )?(?:declare|declarer|signaler|signale)(?: comment| a la secu| ou)?",
    ),
    dite: /(?<= |^)(?:en|un|son|l) arret(?= |$)/,
    question: "declarer un arret de travail a la secu",
  },
  // « Il faut un permis pour vendre de l'alcool ? », puis « ça dure combien de temps ? » : la validité du permis.
  {
    mots: seule(
      "(?:et )?(?:(?:ca |il |c est )?(?:dure|est valable|valable) (?:combien de temps|combien|longtemps)|(?:pour |pendant )?combien de temps(?: (?:ca |il )?dure)?|(?:il |ca )?(?:faut|doit) (?:le )?(?:refaire|renouveler)(?: quand)?)",
    ),
    dite: /(?<= |^)permis(?= |$).*(?<= )(?:alcools?|exploitation|vins?|bieres?)(?= |$)/,
    question: "duree du permis d exploitation",
  },
  // « Le chef veut 200 euros de plus par mois », puis « ça me coûte combien par an ? » : la même réponse, qui le dit.
  {
    mots: seule(
      "(?:et )?(?:ca |cela )?(?:me |nous )?(?:coute|couterait|coutera|fait|ferait|revient a|reviendrait a) combien(?: (?:par|sur|a l) ?(?:an|annee|un an)| au total| en tout)?|(?:j accepte|je dis (?:oui|quoi)|je refuse)",
    ),
    dite: /(?<= |^)\d+ ?(?:euros?|€) (?:de |en )?plus(?= |$)|(?<= |^)augmentation(?= |$)/,
    question: (_, derniere) => derniere,
  },
  // « Livraison incomplète », puis « je paie quand même ? » : ce qui est dû, et non la masse salariale.
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )?(?:(?:dois|doit|peux) )?(?:la |le |les )?(?:paie|paye|payer|regle|regler)(?: (?:quand meme|la totalite|tout|le tout|la facture|toute la facture|la difference))*",
    ),
    dite: /(?<= |^)(?:livraisons?|livree?s?|livreur|commandee?s?|manqu\w*)(?= |$)/,
    question: "payer seulement ce qui est arrive",
  },
  // « Une cliente est tombée », puis « c'est à moi de payer ? » : l'assurance, et non les factures.
  {
    mots: seule(
      "(?:est ce que )?(?:c est (?:a )?(?:moi|nous) (?:de|qui) (?:payer?|paie|paye)|qui (?:paie|paye|va payer)|je (?:dois |vais )?(?:payer|paie|paye)|je suis responsable|c est ma faute)",
    ),
    dite: /(?<= |^)clientes?(?= |$).*(?<= |^)(?:tombee?|glisse\w*|blessee?|brulee?|coupee?|chute\w*|cassee?|malaise)(?= |$)/,
    question: "chute d un client qui paie",
  },
  // « Comment calculer mon prix de vente ? », puis « pour un plat qui coûte 4 euros ? ».
  {
    mots: seule(
      "(?:pour |avec |si )?(?:un |le |mon |une )?(?:plat|dessert|assiette|produit|cocktail|entree)? ?(?:qui |me |il |elle )*(?:coute|revient a|a) (\\d+(?:,\\d+)?) ?(?:euros?|€)",
    ),
    dite: /(?<= |^)(?:prix de vente|coefficient|fixer (?:le |mon |un )?prix)(?= |$)/,
    question: (m) => `un plat me coute ${m[1]} euros je le vends combien`,
  },
  // « Je veux vendre à emporter », puis « quelle TVA ? » : le taux, et non la TVA encaissée.
  {
    mots: seule("(?:a )?(?:quelle?|combien de|quel taux de) tva|(?:la |et la )?tva"),
    dite: /(?<= |^)emporter(?= |$)/,
    question: "taux de tva d un plat a emporter",
  },
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )?(?:(?:dois|peux|peut) )?(?:le |la |l )?(?:debranche|debrancher|eteins|eteindre|coupe|couper)",
    ),
    dite: /(?<= |^)(?:frigos?|refrigerateurs?|congel\w*|chambres? froides?|vitrines?)(?= |$)/,
    question: "debrancher l appareil froid",
  },
  // « Combien de temps garder du riz cuit ? », puis « au chaud ? » : 63 °C au moins, et non les contrôles du jour.
  {
    mots: seule("(?:et )?(?:au chaud|chaud|au bain marie|sur le passe)"),
    dite: /(?<= |^)(?:garder?|conserv\w*|gard\w*)(?= |$)/,
    question: "a quelle temperature garder un plat au chaud",
  },
  // « Le plat chaud est à 58 », puis « je le jette ? » : la même consigne, qui le dit.
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )?(?:(?:dois|peux|peut) )?(?:le |la |les |l )?(?:jette|jeter|garde|garder|sers|servir|refroidis|rechauffe|rechauffer)",
    ),
    dite: /(?<= )(?:a )?\d{1,2}(?: ?(?:degres?|°c?))?$/,
    question: (_, derniere) => derniere,
  },
  // « Un salarié est arrivé ivre », puis « je peux le renvoyer chez lui ? » : rentrer, et non licencier.
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )?(?:(?:peux|peut|dois) )?(?:le |la )?(?:renvoyer?|renvoie|laisser?|ramener?|raccompagner?|faire) (?:rentrer(?: chez (?:lui|elle))?|partir|repartir|chez (?:lui|elle)|a la maison)",
    ),
    dite: /(?<= |^)(?:ivres?|bourree?s?|saoule?s?|soule?s?|alcoolisee?s?|drogue\w*)(?= |$)/,
    question: (_, d) =>
      dangerDit(d) || petitAccident(d) || /(?<= |^)clients?/.test(d) ? d : "faire rentrer un salarie pas en etat",
  },
  // « La machine à café est en panne », puis « ça va coûter combien ? » : ce qui a été dépensé en entretien.
  {
    mots: seule(
      "(?:et )?(?:ca |elle |il )?(?:va |vont |peut )?(?:me |nous )?(?:couter?|coute|coutera) combien|combien (?:ca )?(?:va )?(?:me )?(?:couter?|coute|coutera)",
    ),
    dite: /(?<= |^)(?:pannes?|cassee?s?|reparer|reparation)(?= |$)/,
    question: "cout d une reparation",
  },
  // « Mon chef est malade », puis « je le remplace par qui ? » : ceux qui n'ont pas d'horaire aujourd'hui.
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:le |la |les )?remplace (?:par )?(?:qui|comment)|(?:et )?(?:par )?qui (?:peut |pour )?(?:le |la |les )?remplacer?|(?:et )?qui (?:est )?(?:dispo|disponible|libre)",
    ),
    dite: /(?<= |^)(?:malade|absente?|absents|vient pas|viendra pas|manque|blessee?|accident)(?= |$)/,
    question: (_m, derniere) =>
      `qui est disponible ${new RegExp(`(?<= |^)(?:apres demain|demain|${JOURS.join("|")})(?: prochain)?(?= |$)`).exec(derniere)?.[0] ?? "aujourd hui"}`,
  },
  // « Combien de temps garder une sauce ? », puis « et au congélateur ? » : la conservation, et non une panne.
  {
    mots: seule("(?:et )?(?:(?:si je (?:la |le |les )?)?congele\\w*|(?:au|dans le) (?:congelateur|congelo|surgele))"),
    dite: /(?<= |^)(?:garder?|conserv\w*|gard\w*|dlc)(?= |$)/,
    question: (_, d) =>
      /(?<= |^)(?:congel|surgel)/.test(d)
        ? "combien de temps garder un plat au congelateur"
        : "je peux congeler une sauce",
  },
  // « Le client veut une facture », puis « avec la TVA ? ».
  {
    mots: seule("(?:et )?(?:(?:avec|sans) (?:la )?tva|je (?:mets|ecris|note) quoi(?: dessus)?|avec quoi dessus)"),
    dite: /(?<= |^)(?:facture|note)(?= |$)/,
    question: "les mentions d une facture a une entreprise",
  },
  // « Je peux payer un extra en espèces ? », puis « et le déclarer ? ».
  {
    mots: seule("(?:et )?(?:je dois |il faut )?(?:le |la |les )?declarer?(?: (?:comment|quand|ou))?"),
    dite: /(?<= |^)(?:extras?|salariee?s?|embauch\w*|recrut\w*)(?= |$)/,
    question: "declarer un extra",
  },
  // « Lou veut démissionner », puis « combien je lui dois ? » : les documents et le solde.
  {
    mots: seule(
      "(?:et )?(?:je (?:lui |leur )?dois combien|combien (?:je |on )?(?:lui |leur )?(?:dois|doit)|je (?:lui )?(?:donne|verse|paye|paie) (?:quoi|combien)|combien (?:je )?(?:lui )?(?:verse|paye|paie)|quels? (?:papiers?|documents?))",
    ),
    dite: /(?<= |^)(?:demission\w*|partir|part|quitte\w*|depart|fin de contrat)(?= |$)/,
    question: "solde de tout compte",
  },
  // « Je veux recruter un commis », puis « à quel salaire ? » : le minimum légal, et non la masse salariale.
  {
    mots: seule(
      "(?:et )?(?:(?:a |pour )?quel salaire|(?:je (?:le |la |les )?)?(?:paye|paie|propose) combien|combien (?:je )?(?:le |la )?(?:paye|paie|payer|propose))",
    ),
    dite: /(?<= |^)(?:recrut\w*|embauch\w*|engag\w*)(?= |$)/,
    question: "salaire minimum d un commis",
  },
  {
    mots: seule(
      "(?:et )?(?:je )?(?:mets?|ecris|dis) quoi dans (?:l |mon |une )?(?:annonce|offre)|(?:et )?(?:pour )?(?:l )?annonce",
    ),
    dite: /(?<= |^)(?:recrut\w*|embauch\w*|engag\w*|salaire minimum)(?= |$)/,
    question: "comment ecrire une offre d emploi",
  },
  // « Mon loyer… », « un livreur en retard », puis « je peux la refuser ? ».
  {
    mots: seule(
      "(?:et )?(?:est ce que )?je peux (?:la |le |les )?refuser(?: la livraison| la marchandise| les produits)?",
    ),
    dite: /(?<= |^)(?:livr\w*)(?= |$)/,
    question: "refuser une livraison",
  },
  // « Une serveuse est enceinte », puis « elle doit arrêter quand ? » : les dates du congé, et non les livraisons.
  {
    mots: seule(
      "(?:et )?(?:elle )?(?:doit |peut |va |s )*(?:arreter?|partir?|part) (?:quand|combien de temps)|(?:et )?(?:quand|combien de temps) (?:elle |est ce qu elle )?(?:doit |peut |va |s )*(?:elle )?(?:s )?(?:arreter?|partir?|part|absente)|(?:et )?(?:son |le )?conge (?:dure )?(?:combien de temps|commence quand)|(?:et )?pour combien de temps",
    ),
    dite: /(?<= |^)(?:enceintes?|grossesse|maternite)(?= |$)/,
    question: "duree du conge maternite",
  },
  // « Il peut faire 45 heures ? », puis « et payées comment ? » : les majorations.
  {
    mots: seule(
      "(?:et )?(?:elles sont |c est |je les |on les )?(?:payees?|paye|paie|majorees?) (?:comment|combien)|(?:et )?(?:comment|combien) (?:je |on |c est )?(?:les )?(?:paye|paie|payees?)",
    ),
    dite: /(?<= |^)(?:\d+ ?(?:h|heures?)|heures? sup\w*)(?= |$)/,
    question: "combien sont payees les heures sup",
  },
  // « La caisse ne correspond pas aux ventes », puis « il manque combien ? » : l'argent, et non le stock.
  {
    mots: seule(
      "(?:et )?(?:il |ca )?manque combien|(?:et )?combien (?:il |ca )?(?:me )?manque|(?:l |quel )?ecart (?:est )?de combien|de combien",
    ),
    dite: /(?<= |^)(?:caisse|tiroir|cloture)(?= |$)/,
    question: "la caisse est juste",
  },
  // « Je veux licencier un cuisinier », puis « ça me coûte combien ? » : pas la masse salariale.
  {
    mots: seule(
      "(?:et )?(?:ca |cela )?(?:me |nous )?(?:va |vais )?(?:coute|couter|coutera|couterait) combien|(?:et )?combien (?:est ce que )?(?:ca |cela )(?:me |nous )?(?:va )?(?:coute|couter|coutera|couterait)|(?:et )?je (?:lui )?dois (?:lui )?(?:payer |verser |donner )?(?:combien|quoi)",
    ),
    dite: /(?<= |^)(?:licenci\w*|virer|renvoyer)(?= |$)/,
    question: "combien coute un licenciement",
  },
  // « On m'a livré du poisson à 6 degrés », puis « je le refuse ? » : la même règle, qui dit quoi faire.
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )(?:dois |peux |peut |doit )?(?:le |la |les |l )?(?:refus\\w+|renvo\\w+|garde\\w*|accepte\\w*|prends?|rends?)(?: (?:quand meme|tout))?|(?:et )?je (?:le |la |les )?(?:sers|jette|cuisine|mange|vends)",
    ),
    dite: /(?<= |^)(?:livr\w*|recu\w*|arriv\w*)(?= ).*\d+(?:,\d+)? ?(?:°c?|degres?|c)(?= |$)/,
    question: (_, derniere) => derniere,
  },
  // « Lou a oublié de pointer », puis « je corrige comment ? ».
  {
    mots: seule(
      "(?:et )?(?:je |on )(?:le |la |l |les )?(?:corrige|modifie|change|ajoute|rattrape|regularise)(?: (?:ca|cela))? (?:comment|ou)|(?:et )?comment (?:je |on )?(?:le |la |l |les )?(?:corrige|corriger|modifier|modifie|rattraper|regulariser|ajouter)(?: (?:ca|cela))?",
    ),
    dite: /(?<= |^)(?:point\w*|badg\w*)(?= |$)/,
    question: "comment corriger un pointage",
  },
  // « Je veux ouvrir le lundi », puis « ça vaut le coup ? » : ce jour-là, et non les services.
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:ca |c est |cela )(?:vaut|vaudrait) (?:le coup|la peine)|(?:et )?(?:c est|ce serait|ca serait|ca sera) (?:rentable|interessant)",
    ),
    dite: /(?<= |^)ouvrir (?:le |les |un )?(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s?(?= |$)/,
    question: (_, derniere) =>
      `ca vaut le coup d ouvrir le ${/(?<= )(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)/.exec(derniere)![1]}`,
  },
  // « Un client veut privatiser le restaurant », puis « combien je lui demande ? ».
  {
    mots: seule(
      "(?:et )?(?:combien (?:je |on )?(?:(?:lui |leur |les |le )?(?:demande|facture|prends|fais payer)|dois (?:lui |leur )?(?:demander|facturer|prendre))|(?:a )?quel (?:prix|tarif)|(?:je |on )(?:lui |leur )?(?:demande|facture|prends) combien)",
    ),
    dite: /(?<= |^)(?:privatis\w*|groupe|mariage|banquet|seminaire|traiteur)(?= |$)/,
    question: "quel prix pour une privatisation",
  },
  // « Le contrôleur demande les relevés », puis « je les trouve où ? ».
  {
    mots: seule(
      "(?:et )?(?:je |on )(?:les |le |la |l )?(?:trouve|vois|sors|imprime|telecharge) (?:ou|comment)|(?:et )?(?:ils|elles) sont ou|(?:et )?ou (?:je )?(?:les |le |la )?(?:trouve|trouver|sont ils|sont elles)",
    ),
    dite: /(?<= |^)(?:releves?|temperatures?|haccp|hygiene)(?= |$)/,
    question: "ou sont les releves de temperature",
  },
  // « Je veux embaucher un apprenti », puis « il est payé combien ? », « il peut travailler le soir ? ».
  {
    mots: seule(
      "(?:et )?(?:il|elle|on le|je le) (?:est |sera |gagne |touche |coute |paye |paie |me coute )(?:paye |payee )?combien|(?:et )?(?:c est|ca coute|combien) (?:combien|il coute|il gagne|elle gagne)",
    ),
    dite: /(?<= |^)(?:apprentie?s?|alternante?s?)(?= |$)/,
    question: "combien gagne un apprenti",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce qu )?(?:il|elle) (?:peut|a le droit de|doit) (?:travailler |bosser |etre la |finir )?(?:le soir|la nuit|tard|apres \\d+ ?h(?:eures?)?)",
    ),
    dite: /(?<= |^)(?:apprentie?s?|alternante?s?|mineure?s?)(?= |$)/,
    question: "un apprenti peut travailler le soir",
  },
  // « Mon loyer augmente en janvier », puis « c'est légal ? ».
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:c est|il a le droit|ils ont le droit)(?: (?:legal|autorise|permis|normal|possible|de faire ca))?|(?:et )?je (?:peux|dois) (?:refuser|accepter|payer)",
    ),
    dite: /(?<= |^)(?:loyer|bailleur|proprietaire).*(?<= |^)(?:augmente\w*|hausse|monte)(?= |$)/,
    question: "mon loyer augmente",
  },
  // « J'ai oublié les relevés hier », puis « je peux les noter aujourd'hui ? ».
  {
    mots: seule(
      "(?:et )?(?:je |on )(?:peux|peut|dois|doit|les|le) (?:(?:les|le) )?(?:noter|remplir|faire|inventer|rattraper|mets|note)(?: (?:aujourd hui|maintenant|quand meme|apres|plus tard|ce matin|ce soir))?",
    ),
    dite: /(?<= |^)(?:oublie\w*|pas fait).*(?<= |^)(?:releves?|temperatures?|controles?)(?= |$)/,
    question: "j ai oublie de faire les releves",
  },
  // « Le prochain jour férié ? », puis « on ouvre ? » : l'équipe prévue ce jour-là dit si c'est préparé.
  {
    mots: seule(
      "(?:et )?(?:est ce qu )?(?:on|je|nous) (?:est |suis )?(?:ouvre|ouvrons|ouverts?|ferme|fermons|fermes?|travaille)(?: ce jour la)?",
    ),
    dite: /(?<= |^)(?:prochain|quel est le) (?:jour )?ferie(?= |$)/,
    question: "je peux ouvrir un jour ferie",
  },
  // « Je me suis trompé dans l'inventaire », puis « je corrige où ? ».
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:le |la |l |les )?(?:corrige|change|modifie|refais|annule) (?:ou|comment)|(?:et )?(?:ou|comment) (?:je |on )?(?:le |la |l |les )?(?:corrige|corriger|change|modifier|modifie)",
    ),
    dite: /(?<= |^)inventaire(?= |$)/,
    question: "je me suis trompe dans l inventaire",
  },
  // « Yanis arrive toujours en retard », puis « je peux lui retirer du salaire ? ».
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )(?:peux |peut |dois )(?:lui |leur )?(?:retirer|enlever|deduire|retenir|baisser)(?: .*)?(?:salaire|paie|paye|argent)(?: .*)?",
    ),
    dite: /(?<= |^)(?:retards?|absente?|absences?|casse|cassee?)(?= |$)/,
    question: "retirer du salaire pour un retard",
  },
  // « Le chauffe-eau est cassé », puis « je peux ouvrir sans eau chaude ? ».
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )(?:peux |peut |dois |doit )(?:quand meme )?(?:ouvrir|fermer|servir|travailler|rester ouvert|continuer)(?: (?:sans eau chaude|quand meme|comme ca|sans))?",
    ),
    dite: /(?<= |^)(?:eau chaude|chauffe eau|cumulus|ballon)(?= |$)/,
    question: "plus d eau chaude",
  },
  // « Que veut dire DLC ? », puis « et DDM ? ».
  {
    mots: seule("(?:et )?(?:la |le |l )?(ddm|dlc|dluo|haccp|pms|smic|dpae|tva|ebe|has)"),
    dite: /^(?:que veut dire|que signifie|c est quoi|ca veut dire quoi|definition|qu est ce que?)(?= |$)/,
    question: (m) => `que veut dire ${m[1]}`,
  },
  // « Un avis 1 étoile injuste », puis « je peux le supprimer ? ».
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )?(?:peux |peut |fais pour )?(?:le |l |les )?(?:faire )?(?:supprimer|effacer|enlever|retirer|signaler|contester)(?: comment)?|(?:et )?comment (?:je |on )?(?:le |l )?(?:supprime|supprimer|efface|effacer|signaler?|retirer)",
    ),
    dite: /(?<= |^)(?:avis|commentaires?|etoiles?)(?= |$)/,
    question: "supprimer un avis injuste",
  },
  // « Le poulet sent mauvais », puis « je le rends au fournisseur ? ».
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )(?:peux |peut |dois )?(?:le |la |les )(?:rends?|rendre|renvoie|renvoyer|refuse|refuser|jette|jeter|garde|garder|sers|servir)(?: (?:au|a mon|a un) fournisseur| quand meme)?",
    ),
    dite: /(?<= |^)(?:sent (?:mauvais|fort|bizarre)|pue|odeur|douteux|douteuse|couleur bizarre)(?= |$)/,
    question: "un produit sent mauvais",
  },
  // « J'ai trop de stock de vin », puis « comment l'écouler ? ».
  {
    mots: seule(
      "(?:et )?comment (?:je |on )?(?:fais |fait )?(?:pour )?(?:l |le |la |les )?(?:ecouler|ecoule|vendre|vends|sortir|sors|baisser|reduire)",
    ),
    dite: /(?<= |^)trop de (?:stock|\w+ en stock)(?= |$)/,
    question: "comment vendre plus de vin",
  },
  // « Un salarié me demande une avance », puis « je suis obligé ? ».
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je suis |on est |c est )?(?:oblige|obligatoire|force)|(?:et )?(?:je |on )(?:peux|peut|dois|doit) (?:refuser|accepter|dire non|la refuser|lui refuser)",
    ),
    dite: /(?<= |^)(?:avance|acompte)(?= |$)/,
    question: "un salarie me demande une avance",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce qu )?elle (?:peut |a le droit de )?(?:continuer (?:a |de ))?(?:porter|porte|soulever) .+",
    ),
    dite: /(?<= |^)enceintes?(?= |$)/,
    question: "une salariee enceinte peut porter des charges",
  },
  // « Une serveuse est enceinte », puis « elle peut porter des charges ? ».
  {
    mots: seule(
      "(?:et )?(?:est ce qu )?(?:elle|ma serveuse) (?:peut|a le droit de|doit) (?:porter|travailler|rester|continuer|faire|servir|soulever)(?: .+)?|(?:et )?(?:je |on )(?:peux|peut) (?:la )?(?:licencier|virer|changer de poste|garder)(?: .+)?",
    ),
    dite: /(?<= |^)(?:enceinte|grossesse)(?= |$)/,
    question: "une salariee enceinte je fais quoi",
  },
  // « Lou me demande une augmentation », puis « de 100 euros par mois, ça me coûte combien ? ».
  {
    mots: seule(
      "(?:une augmentation |une hausse |si je (?:donne|mets) |pour )?(?:de )?(\\d{2,4}) ?(?:€|euros?)(?: (?:brut|net))?(?: (?:de plus|par mois|en plus))*(?: (?:ca |cela )?(?:me |nous )?(?:coute(?:rait)?|fait|revient a) combien| combien ca coute)?",
    ),
    dite: /(?<= |^)augment\w*(?= |$)/,
    question: (m) => `une augmentation de ${m[1]} euros brut coute combien`,
  },
  // « Combien coûte Yanis par mois ? », puis « il coûte plus que Lou ? » : aucun salaire n'est comparé ici.
  {
    mots: seule(
      "(?:est ce qu )?(?:il |elle )?(?:coute|gagne|touche|est paye|est payee) (?:plus|moins|autant|pareil)(?: cher)? (?:que |qu )[a-z]{3,}",
    ),
    dite: /(?<= |^)(?:coute|gagne|touche|salaires?|payee?)(?= |$)/,
    question: "qui est mon salarie le plus cher",
  },
  // « On m'a livré 8 kilos au lieu de 10 », puis « je fais quoi avec la facture ? ».
  {
    mots: seule(
      "(?:je |on )?(?:fais |fait )?(?:quoi )?(?:avec |de |pour )?(?:et )?la facture(?: (?:je|on) (?:fais|fait|en fais) quoi)?",
    ),
    dite: /(?<= |^)(?:livr\w*|livraisons?|recue?s?|manque\w*)(?= |$)/,
    question: "la facture ne correspond pas a la livraison",
  },
  // « Le salaire minimum d'un serveur ? », puis « et pour un apprenti ? ».
  {
    mots: seule("(?:pour |d )?(?:un |une |les |mon |l )?(?:apprentie?s?|alternante?s?|contrat d apprentissage)"),
    dite: /(?<= |^)(?:smic|salaires?|minimum|paye\w*)(?= |$)/,
    question: "salaire d un apprenti",
  },
  // « J'embauche un plongeur à 1 800 € brut, ça me coûte combien ? », puis « et à mi-temps ? » : la moitié du salaire.
  {
    mots: seule("(?:a |en )?mi temps"),
    dite: /(?<= |^)(?:embauch\w*|recrut\w*)(?= ).*(?<= )\d{3,5} ?(?:€|euros?)(?= |$)/,
    question: (_, avant) =>
      avant.replace(/\d{3,5}(?= ?(?:€|euros?))/, (n) => toDecimal(n).div(2).toString().replace(".", ",")),
  },
  // Tour 87. « Je peux recongeler de la viande ? », puis « et du pain ? ».
  {
    mots: seule("(?:pour )?(?:du |de la |de l |des |le |la |les |l |un |une )([a-z]{3,}(?: [a-z]+)?)"),
    dite: /(?<= |^)recongel\w*(?= |$)/,
    question: (m) => `je peux recongeler ${m[1]}`,
  },
  // « La température du poisson à la livraison ? », puis « et si c'est 5 degrés ? ».
  {
    mots: seule(
      "(?:si )?(?:c est|il est|elle est|il arrive|elle arrive|je mesure|il fait) (?:a )?(moins )?(\\d{1,2}(?:,\\d)?) ?(?:°c?|degres?)?",
    ),
    dite: /(?<= |^)temperature (?=.*(?:livraison|livree?s?|reception|maximale|poisson|viande|volaille)).*/,
    question: (m, derniere) => {
      const quoi =
        /(?<= |^)(viandes? hachees?|steaks? haches?|poissons?|volailles?|poulets?|viandes?|surgeles?|laits?|beurres?|fromages?|cremes?|glaces?|abats?|crevettes?|saumons?)(?= |$)/.exec(
          derniere,
        )?.[1];
      return `${quoi ?? "le produit"} livre a ${m[1] ?? ""}${m[2]} degres je l accepte`;
    },
  },
  // « Explique-moi la marge brute », puis « et la mienne ? » : ce chiffre-là, chez vous.
  {
    mots: seule(
      "(?:c est |quel(?:le)? est |combien (?:est |fait )?)?(?:la mienne|le mien|les miens|la notre|le notre|chez (?:moi|nous)|(?:et )?moi)(?: (?:est (?:de )?|c est )?combien)?",
    ),
    dite: /^(?:explique\w*(?: moi)?|c est quoi|qu est ce que(?: c est que)?|definition|que veut dire|ca veut dire quoi) (?:le |la |l |les |un |une |de |du )*(?:marge brute|marge nette|cout matiere|food cost|masse salariale|seuil de rentabilite|point mort|ticket moyen|resultat|tresorerie|ebe|valeur (?:du|de) stock)(?= |$)/,
    question: (_, derniere) =>
      `quel est mon ${/(marge brute|marge nette|cout matiere|food cost|masse salariale|seuil de rentabilite|point mort|ticket moyen|resultat|tresorerie|ebe|valeur (?:du|de) stock)/.exec(derniere)![1]}`,
  },
  // « Le frigo du bar affiche 11 », puis « je peux garder les yaourts ? » : ce degré-là, pour ce produit.
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )(?:peux |peut |dois |doit )?(?:garder?|jete?r?|jette|servir|sers|vendre|utiliser) (?:quand meme )?(?:le |la |les |l |mes |mon |ma )(viandes? hachees?|poissons?|volailles?|poulets?|viandes?|yaourts?|fromages?|laits?|beurres?|cremes?|jambons?|charcuteries?|plats? cuisines?|crevettes?|saumons?)",
    ),
    dite: /(?<= |^)(?:chambres? froides?|frigos?|vitrines?|refrigerateurs?)(?= ).*(?<= )\d{1,2}(?:,\d)?(?= |$)/,
    question: (m, derniere) =>
      `le frigo est a ${/(?<= )(\d{1,2}(?:,\d)?)(?!.* \d)(?= |$)/.exec(derniere)?.[1]} je peux garder les ${m[1]}`,
  },
  // « Un client a trouvé un cheveu », puis « je lui offre quoi ? ».
  {
    mots: seule(
      "(?:je |on )(?:(?:lui |leur )?(?:offre|donne|propose|dis)|(?:dois |peux )?(?:lui |leur |le |la )?(?:offrir|proposer))(?: (?:quoi|combien|tout|le plat|le repas|un dessert|un cafe))?",
    ),
    dite: /(?<= |^)clients?(?= ).*(?<= )(?:trouve|cheveu\w*|insecte|verre|plastique|mecontente?|froid|attend\w*|trop (?:cuit|sale)|tache\w*|renvers\w*|se plaint|rale)(?= |$)/,
    question: "quel geste commercial pour un client mecontent",
  },
  // « Combien de temps pour refroidir un plat ? », puis « et après, je le garde combien de temps ? ».
  {
    mots: seule(
      "(?:apres |ensuite )?(?:(?:je |on )(?:le |la |les |peux le |peut le )?(?:garder?|conserver?)|(?:il|elle|ca) se (?:garde|conserve)) (?:combien de (?:temps|jours)|jusqu a quand)|(?:apres )?combien de (?:temps|jours) (?:je |on )?(?:peux |peut )?(?:le |la |les )?(?:garder?|conserver?)",
    ),
    dite: /(?<= |^)(?:refroid\w*|decongel\w*|cuit\w*|ouvert\w*|entame\w*)(?= |$)/,
    question: "combien de temps conserver un produit ouvert",
  },
  // « Il y a une souris en cuisine », puis « je dois fermer ? » (C15-1005).
  {
    mots: seule("(?:est ce que )?(?:je |on |il )?(?:dois|doit|faut)(?: je| on| il)? fermer(?: .+)?|je ferme"),
    dite: /(?<= |^)(?:souris|rats?|cafards?|blattes?|nuisibles?|rongeurs?)(?= |$)/,
    question: "une souris en cuisine je dois fermer",
  },
  // « J'ai un contrôle d'hygiène demain », puis « je prépare quoi ? » (C15-1006).
  {
    mots: seule(
      "(?:je |on |il faut |je dois |qu est ce que je )*(?:prepare|preparer|montre|montrer|fais|faire)(?: quoi)?",
    ),
    dite: /(?<= |^)controles? (?:d |de |des |de la )?(?:hygiene|sanitaires?|ddpp|services? veterinaires?)(?= |$)/,
    question: "que preparer pour un controle d hygiene",
  },
  // « Lou est en arrêt, je fais quoi ? », puis « et je la paie ? » (C15-1001).
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )(?:dois |doit )?(?:le |la |les |l )?(?:paie|paye|payer)(?: quand meme)?|(?:il|elle) est payee?",
    ),
    dite: /(?<= |^)(?:arret|malade|maladie)(?= |$)/,
    question: "un salarie en arret maladie je le paie",
  },
  // « La chambre froide est à 7 », puis « je jette tout ? » (C15-980).
  {
    mots: seule(
      "(?:est ce que )?(?:je |on |il faut |faut il |je dois )*(?:jete?r?|jette|garder?|garde|servir|sers)(?: (?:tout|tous|les produits|ce qu il y a dedans|ca|quoi))?",
    ),
    dite: /(?<= |^)(?:chambres? froides?|frigos?|congelateurs?|vitrines?|refrigerateurs?)(?= ).*(?<= )(?:\d+|monte\w*|chaude?)(?= |$)/,
    question: "le frigo est trop chaud je jette tous les produits",
  },
  // « Le jour de l'an, je suis ouvert ? », puis « combien de réservations ? » : ce jour-là, et non aujourd'hui (C15-958).
  {
    mots: seule(
      "(?:j ai |on a |il y a )?(?:combien de |des |les |quelles )?(reservations?|couverts? reserves?)(?: j ai| on a)?",
    ),
    dite: /(?<= |^)(?:ouverte?s?|fermee?s?)(?= |$)/,
    question: (_, derniere) => {
      const jour =
        /(?<= |^)(?:jour de l an|1er janvier|noel|\d{1,2} (?:janvier|decembre)|demain(?: soir| midi)?|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: prochain)?)(?= |$)/.exec(
          derniere,
        )?.[0];
      return `combien de reservations ${jour ? (jour === "demain" || /^demain|di( prochain)?$|manche/.test(jour) ? jour : `le ${jour}`) : ""}`.trim();
    },
  },
  // « Combien m'a coûté Uber Eats ? », puis « et Deliveroo ? » : la même question pour l'autre plateforme.
  {
    mots: seule("(?:(?:pour|chez|avec|sur) )?(uber(?: eats)?|deliveroo|just eat)"),
    dite: /(?<= |^)(?:uber(?: eats)?|deliveroo|just eat)(?= |$)/,
    question: (m, derniere) => derniere.replace(/(?<= |^)(?:uber(?: eats)?|deliveroo|just eat)(?= |$)/, m[1]!),
  },
  // « Combien de temps garder les tickets de caisse ? », puis « et les fiches de paie ? ».
  {
    mots: seule(
      "(?:pour )?((?:les |mes |des )?(?:fiches?|bulletins?|factures?|contrats?|releves?|plannings?|tickets?|etiquettes?|bons?)(?: .+)?)",
    ),
    dite: /(?<= |^)(?:combien de temps|combien d annees|jusqu a quand) .*(?:gard|conserv|archiv)\w*(?= |$)/,
    question: (m) => `combien de temps garder ${m[1]}`,
  },
  // « Quel serveur a le plus gros ticket moyen en novembre ? », puis « et le plus petit ? ».
  {
    mots: /^(?:et )?(?:le |la )?(?:plus (?:petit|faible|bas)e?|moins bone?|moins bonne?|pire|dernier|derniere)$/,
    dite: /^(?:quel |qui |quelle )(?:.*(?<= ))?(?:serveu\w+|vendeu\w+|ticket moyen)(?= |$).*(?<= )(?:plus|meilleure?)(?= |$)/,
    question: (_, derniere) =>
      derniere.replace(/(?<= )(?:(?:plus|meilleure?)(?: (?:gros|grand|haut|eleve|bon)e?)?)(?= |$)/, "moins bon"),
  },
  // « Quel serveur vend le plus ? », puis « et le moins ? ».
  {
    mots: seule("(?:qui |lequel |celui qui )?(?:vend )?(?:le )?moins(?: bien)?"),
    dite: /^(?:quel |qui |quelle )(?:.*(?<= ))?(?:serveu\w+|vendeu\w+)(?= |$).*(?<= )(?:plus|mieux)(?= |$)/,
    question: (_, derniere) => derniere.replace(/(?<= )(?:plus|mieux)(?= |$)/, "moins"),
  },
  // « Combien de tables ce soir ? », puis « et combien de personnes ? » : les réservations du même moment.
  {
    mots: seule("(?:combien de |pour combien de )(?:personnes?|couverts?|clients?)"),
    dite: /^combien de (?:tables?|reservations?) .*(ce soir|ce midi|demain(?: soir| midi)?|samedi|dimanche|vendredi)$/,
    question: (_, derniere) =>
      `combien de personnes ont reserve ${/(ce soir|ce midi|demain(?: soir| midi)?|samedi|dimanche|vendredi)$/.exec(derniere)![1]}`,
  },
  // « Un salarié veut travailler le dimanche », puis « je le paie combien ? ».
  {
    mots: seule(
      "(?:je |on )?(?:le |la |les )?(?:paie|paye|payer) (?:combien|plus|double)|c est (?:paye|majore)(?: plus| double)?",
    ),
    dite: /(?<= |^)(?:travaill\w*|boss\w*|vien\w*) (?:\w+ ){0,3}dimanches?(?= |$)/,
    question: "le dimanche est paye double",
  },
  // « Combien Lou a vendu hier ? », puis « et ses horaires ? » : la même personne, les mêmes jours.
  {
    mots: seule("(?:quels sont |c est quoi )?(?:ses|leurs?) (?:horaires?|heures?|shifts?)"),
    dite: VENTES_DE,
    question: (_, derniere) => {
      const m = VENTES_DE.exec(derniere)!;
      return `les horaires de ${m[1] ?? m[2]}${derniere.slice(m[0].length)}`;
    },
  },
  // « Le lave-vaisselle fuit », puis « ça peut attendre demain ? ».
  {
    mots: seule(
      "(?:est ce que )?(?:(?:ca|cela|c|on|je) )?(?:peut|peux|pouvons) (?:attendre|patienter)(?: .+)?|c est urgent",
    ),
    dite: /^(?!.*(?:gaz|frigos?|congelateurs?|chambres? froides?)).*(?:fuit|fuite|panne|(?:marche|chauffe|tourne|demarre|allume) (?:pas|plus)|casse\w*)(?= |$)/,
    question: "une panne peut attendre demain",
  },
  // Le froid n'attend pas : la règle de l'appareil froid en panne, redite.
  {
    mots: seule(
      "(?:est ce que )?(?:(?:ca|cela|c|on|je) )?(?:peut|peux|pouvons) (?:attendre|patienter)(?: .+)?|c est urgent",
    ),
    dite: /^(?=.*(?<= |^)(?:frigos?|congelateurs?|chambres? froides?)(?= |$)).*(?:panne|(?:marche|refroidit|tourne|demarre|allume) (?:pas|plus))(?= |$)/,
    question: "la chambre froide est en panne",
  },
  // « Un plongeur 20 heures, ça coûte combien ? », puis « et 30 heures ? » : la même embauche.
  {
    mots: seule("(?:pour |a |en )?(\\d{1,2}) ?(?:heures?|h)(?: par semaine)?"),
    dite: /(?<= |^)(?:embauch\w*|recrut\w*)(?= ).*(?<= )\d{1,2} ?(?:heures?|h)(?= |$)/,
    question: (m, derniere) => derniere.replace(/(?<= )\d{1,2}(?= ?(?:heures?|h)(?= |$))/, m[1]!),
  },
  // « Un serveur veut ses congés en août, je peux refuser ? », puis « je dois le prévenir quand ? ».
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )?(?:dois |doit )?(?:le |la |les |l )?(?:prevenir|prevenu|prevenue|repondre|dire)(?: combien de temps)?(?: quand| avant quand| avant| a l avance)|(?:combien de temps|quand) (?:avant )?(?:je |on )?(?:dois |doit )?(?:le |la |les |lui |leur )?(?:prevenir|repondre|dire)",
    ),
    dite: /(?<= |^)(?:conges?|vacances)(?= |$)/,
    question: "combien de temps avant je dois prevenir pour des conges",
  },
  // « Un extra ce soir, quels papiers ? », puis « et si c'est un ami qui aide ? ».
  {
    mots: seule(
      "(?:et )?si (?:c est |ce sont )?(?:un |une |mon |ma |mes |des )(?:amie?s?|copains?|copines?|cousine?|freres?|soeurs?|femme|mari|parents?)(?: qui .+| .*aide\\w*)?",
    ),
    dite: /(?<= |^)extras?(?= |$)/,
    question: "un ami vient aider sans contrat",
  },
  // « Mon apprenti a 17 ans, il peut finir à minuit ? », puis « et la veille de Noël ? » : la même règle.
  {
    mots: seule(
      "(?:pour |a |au )?(?:la veille de |le jour de |le soir de )?(?:noel|nouvel an|reveillon|jour de l an|vendredi|samedi|week end)|(?:le )?(?:vendredi|samedi|dimanche|week end)|pendant les vacances",
    ),
    dite: /^(?=.*(?<= |^)(?:apprentie?|mineure?|1[4-7] ans)(?= |$)).*(?<= )(?:finir|travailler|minuit|soir|nuit|\d{1,2} ?h|heures?)(?= |$)/,
    question: (_, derniere) => derniere,
  },
  // « J'ai reçu deux fois la même facture », puis « comment je le signale ? ».
  {
    mots: seule(
      "(?:comment |ou )(?:je |on )?(?:le |la |l )?(?:signale|signaler|corrige|corriger|regle|regler|traite|traiter|fais|faire)(?: ca)?|je (?:fais|dois faire) quoi",
    ),
    dite: /(?<= |^)(?:deux fois|en double|doublon)(?= |$)/,
    question: (_, derniere) => derniere,
  },
  // « Un client veut réserver pour 40 personnes », puis « je lui demande un acompte ? », « de combien ? ».
  {
    mots: seule(
      "(?:est ce que )?(?:je |on |il faut )?(?:lui |leur )?(?:dois |doit |peux |faut )?(?:lui |leur )?(?:demande|demander|prendre|prends) (?:un acompte|des arrhes)",
    ),
    dite: /(?<= |^)(?:groupe|\d{2,3} (?:personnes|couverts)|mariage|banquet|privatis\w*|grande table)(?= |$)/,
    question: "demander un acompte a un groupe",
  },
  {
    mots: seule("(?:de )?combien(?: je (?:lui |leur )?demande)?|quel montant"),
    dite: /(?<= |^)(?:demande\w*|prends|prendre) (?:un acompte|des arrhes)(?= |$)/,
    question: "demander un acompte a un groupe",
  },
  // « La caisse ne correspond pas au tiroir », puis « il manque 35 euros ».
  {
    mots: seule(
      "(?:il )?(?:me |nous )?(?:manque|manquait) \\d+(?:,\\d+)? ?(?:€|euros?)?|(?:il y a |j ai )?\\d+(?:,\\d+)? ?(?:€|euros?) (?:de|en) (?:trop|moins)",
    ),
    dite: /(?<= |^)(?:caisse|tiroir)(?= |$)/,
    question: (m) => `${m[0].replace(/^et /, "")} dans la caisse`,
  },
  // « Une salariée revient de congé maternité », puis « elle a droit à quoi ? ».
  {
    mots: seule(
      "(?:elle a |a )?(?:droit a quoi|quoi comme droits?|quels? (?:sont ses )?droits?(?: elle a)?)|(?:je |on )(?:dois |doit )(?:faire|prevoir|preparer) quoi|qu est ce que je dois (?:faire|prevoir|preparer)",
    ),
    dite: /(?<= |^)maternite(?= |$)/,
    question: "retour de conge maternite ses droits",
  },
  // « Je peux ouvrir le 1er janvier ? », puis « c'est payé double ? ».
  {
    mots: seule(
      "(?:est ce que )?(?:c est|ce sera|je (?:les |dois les )?|on (?:les )?)? ?(?:paye|paie|payer|payes)(?: en)? double",
    ),
    dite: /(?<= |^)(?:1er|14 juillet|15 aout|11 novembre|8 mai|noel|ferie\w*|paques|pentecote|ascension|toussaint)(?= |$)/,
    question: (_, derniere) =>
      /(?<= |^)1er mai(?= |$)/.test(derniere) ? "1er mai paye double" : "jour ferie paye double",
  },
  // « Le cuisinier s'est brûlé », puis « je dois le déclarer ? », « dans quel délai ? ».
  {
    mots: seule(
      "(?:est ce que )?(?:je |on |il )?(?:dois |doit |faut )?(?:je |il )?(?:le |la |l |ca )?(?:declarer?)(?: (?:ca|l accident|a qui|comment|quand))?|(?:dans |sous )?quel delai|(?:j ai |on a )combien de temps|sous combien de (?:temps|jours)",
    ),
    dite: /(?<= |^)(?:accident|bless\w*|brul\w*|coupee?|tombee?|glissee?|declarer)(?= |$)/,
    question: "declarer un accident du travail dans quel delai",
  },
  // « Un client demande une facture au nom de sa société », puis « quelles infos il me faut ? ».
  {
    mots: seule(
      "(?:quelles? |les )?(?:infos?|informations?|mentions?)(?: .+)?|(?:il (?:me )?)?faut (?:mettre |ecrire )?quoi(?: dessus)?|je (?:mets|marque|ecris) quoi(?: dessus)?",
    ),
    dite: /(?<= |^)facture(?= ).*(?<= )(?:societe|entreprise|pro|professionnel\w*)(?= |$)/,
    question: "mentions obligatoires sur une facture a une societe",
  },
  // « On a reçu du poisson à 6 degrés », puis « et si le livreur est déjà parti ? ».
  {
    mots: seule(
      "(?:si |mais )?(?:le |la )?(?:livreur|livreuse|chauffeur|camion) (?:est |etait )?(?:deja )?(?:parti|partie|reparti|repartie)",
    ),
    dite: /(?<= |^)(?:degres?|°|chaude?s?|tiedes?|abimee?s?|casse\w*|livr\w*|recu\w*)(?= |$)/,
    question: "le livreur est parti et le produit a une mauvaise temperature",
  },
  // « Une cliente est allergique aux arachides », puis « quels plats elle peut manger ? ».
  {
    mots: seule(
      "(?:quels? plats? |qu est ce qu |que )(?:est ce qu )?(?:il |elle |ils |elles |on )?(?:peut|peuvent|peux)(?: il| elle| on| t on| je)?(?: lui)? (?:manger|prendre|commander|servir|proposer)",
    ),
    dite: ALLERGIQUE,
    question: (_, derniere) => `plats sans ${ALLERGIQUE.exec(derniere)![1]}`,
  },
  // « Quel est le salaire de Lou ? », puis « et son contrat finit quand ? » : toujours Lou.
  {
    mots: seule("(?:quand (?:finit|se termine) )?son contrat(?: (?:finit|se termine|s arrete) quand)?"),
    dite: SALAIRE_DE,
    question: (_, derniere) => `le contrat de ${SALAIRE_DE.exec(derniere)![1]} finit quand`,
  },
  // « Un client a trouvé un cheveu », puis « je dois le rembourser ? ».
  {
    mots: seule(
      "(?:est ce que )?(?:je |on |il faut )?(?:dois |doit |vais |peux |faut )?(?:le |la |les |lui )?rembourser(?: (?:le |son )?(?:plat|repas|client))?",
    ),
    dite: /(?<= |^)(?:clients?|clientes?|tables?)(?= |$)/,
    question: "je dois rembourser un client",
  },
  // « Je veux ouvrir le dimanche », puis « ça me coûterait combien ? » : le coût d'un jour ouvert.
  {
    mots: seule(
      "(?:ca |cela )?(?:me |nous )?(?:coute|couterait|couterai|va couter|coutera) combien|combien (?:ca |cela )?(?:me |nous )?(?:coute|couterait|coutera|va couter)",
    ),
    dite: /(?<= |^)ouvrir (?:le |les |un )?(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|midi|soir|jour)/,
    question: "combien coute une journee d ouverture",
  },
  // « J'ai commandé trop de poisson », puis « j'en fais quoi ? » ; « le four ne chauffe plus », puis « qui appeler ? ».
  {
    mots: seule("(?:j |on )en (?:fais|fait) quoi|(?:que|quoi) (?:en )?faire|je fais quoi|(?:et )?maintenant"),
    dite: /(?<= )trop (?:de |d )[a-z]{3,}/,
    question: (_, derniere) => derniere,
  },
  {
    mots: seule(
      "qui (?:est ce que )?(?:je |on )?(?:(?:peux|peut|dois|doit) )?(?:je )?appeler?|j appelle qui|on appelle qui|qui appeler",
    ),
    dite: /(?<= )(?:ne )?(?:\w+ )?(?:plus|panne|casse\w*|fuit|fuite|marche pas|bouchee?s?)(?= |$)/,
    question: "qui appeler pour une panne",
  },
  // « Qui a demandé des congés ? », puis « je dois accepter ? ».
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )?(?:dois|peux|suis oblige d|doit) ?(?:l |les |la |le )?(?:accepter|refuser|dire (?:oui|non))",
    ),
    dite: /(?<= |^)(?:conges?|vacances|repos|absences?)(?= |$)/,
    question: "un salarie demande un conge",
  },
  // « Un client est ivre », puis « je peux refuser de le servir ? ».
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )?(?:peux|peut|dois|doit|ai le droit de|a le droit de)(?: je| on)? (?:refuser (?:de (?:le |la |les |lui )?servir)?|arreter de (?:le |la |lui )servir|le mettre dehors|la mettre dehors)",
    ),
    dite: /(?<= |^)(?:ivres?|bourree?s?|saoule?s?|soule?s?|alcoolisee?s?)(?= |$)/,
    question: "un client est ivre",
  },
  // « La chambre froide affiche 9 degrés », puis « depuis ce matin ».
  {
    mots: seule(
      "(?:ca fait |c est )?depuis (?:ce matin|hier(?: soir)?|cette nuit|midi|la nuit|quelques heures|longtemps)",
    ),
    dite: /(?<= |^)(?:chambres? froides?|frigos?|congelateurs?|vitrines?|refrigerateurs?)(?= ).*(?<= )(?:affiche|est a|monte\w*|\d+ (?:degres?|°))/,
    question: (m, derniere) => `${derniere} ${m[0]}`,
  },
  // « J'ai un groupe de 30 demain », puis « j'ai assez de monde ? » : ce jour-là, et non aujourd'hui.
  {
    mots: seule(
      "(?:est ce que )?(?:j ai |on a |nous avons |il y a )?assez de (?:monde|personnel|serveurs?|gens|bras)(?: prevus?)?",
    ),
    dite: JOUR_DIT,
    question: (_, derniere) => `j ai assez de monde ${JOUR_DIT.exec(derniere)![1]}`,
  },
  // « Qui était là samedi soir ? », puis « et dimanche ? » : le dimanche passé.
  {
    mots: seule("(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)( midi| soir)?"),
    dite: /^qui (?:etait|etaient|a travaille|travaillait|a bosse)(?= |$)/,
    question: (m) => `qui a travaille ${m[1]} dernier${m[2] ?? ""}`,
  },
  // « Je veux embaucher un cuisinier », puis « c'est possible avec mes chiffres ? » : la simulation.
  {
    mots: seule(
      "(?:est ce que )?(?:c est |ce serait )?(?:possible|faisable|raisonnable|rentable)(?: avec mes chiffres| pour moi)?|(?:j |je |on )(?:peux|peut|ai les moyens|a les moyens)(?: me le permettre| se le permettre)?",
    ),
    dite: /(?<= |^)(?:embauch\w*|recrut\w*|coute\w* (?:un |une )?(?:salarie|serveur|cuisinier|commis|plongeur)\w*|ventes pour payer un salarie)(?= |$)/,
    question: "si j embauche",
  },
  // « Je peux embaucher mon fils ? », puis « il a 15 ans » : l'âge change la réponse.
  {
    mots: seule("(?:il|elle) (?:a|n a que|aura) (1[2-7]) ans"),
    dite: /(?<= |^)(?:embauch\w*|recrut\w*|travailler|bosser)(?= |$)/,
    question: (m) => `embaucher un jeune de ${m[1]} ans`,
  },
  {
    mots: seule(
      "(?:ca fait |c est )?(?:depuis|pendant|il y a|environ|presque)(?: environ| presque)? (?:\\d{1,2}|une|deux|trois|quatre|cinq|six) ?(?:h|heures?|min|minutes?|jours?)",
    ),
    dite: /(?<= |^)(?:frigos?|froide?|congelateurs?)(?= ).*(?<= )(?:coupee?s?|panne|electricite|courant|eteinte?s?|arretee?s?)(?= |$)|(?<= |^)(?:coupure|panne|courant|electricite)(?= ).*(?<= )(?:frigos?|congelateurs?|froid)(?= |$)/,
    question: "panne de courant les frigos sont coupes",
  },
  {
    mots: seule(
      "(?:est ce que )?(?:et )?(?:le mien|la mienne|le notre|moi|chez moi)(?: il| elle)?(?: est| c est)?(?: il| elle)?(?: bon| bonne| correct| correcte| normal| ok| combien| trop haut)?",
    ),
    dite: /(?<= |^)(?:ratio|cout|taux) (?:de |des )?(?:matiere|nourriture|marchandises?)|food cost/,
    question: "mon cout matiere",
  },
  {
    mots: seule(
      "(?:est ce que )?(?:et )?(?:le mien|la mienne|le notre|moi|chez moi)(?: il| elle)?(?: est| c est)?(?: il| elle)?(?: bon| bonne| correct| correcte| normal| ok| combien| trop haut)?",
    ),
    dite: /(?<= |^)(?:ratio|cout|taux) (?:de |des |du )?(?:personnel|masse salariale|salaires?)|(?<= |^)masse salariale/,
    question: "ma masse salariale",
  },
  // Les règles des tours 105 et 106 passent en dernier : les plus anciennes sont plus précises.
  // « Mon meilleur vendeur », puis « et le moins bon ? » : le même classement (C15-1514).
  {
    mots: seule(
      "(?:le |la |les )?(?:pires?|moins bons?|plus mauvais|moins bonnes?|derniers?)(?: vendeurs?| serveurs?)?",
    ),
    dite: /(?<= |^)(?:vendeu\w+|serveu\w+) ?(?!.*(?:absent|malade|retard))/,
    question: (_, d) => (/vend|vente|ca(?= |$)/.test(d) ? d : "ventes par serveur"),
  },
  // « Ça vaut le coup d'ouvrir le 1er janvier ? », puis « combien ça coûte en personnel ? » : la règle du jour férié.
  {
    mots: seule(
      "(?:combien )?(?:ca (?:me |nous )?coute|c est) ?(?:plus cher|plus|combien|cher)?(?: (?:en |de |pour le )?(?:personnel|salaires?|l equipe))",
    ),
    dite: /(?<= |^)(?:noel|25 decembre|1er janvier|jour de l an|14 juillet|15 aout|feries?|8 mai|11 novembre|1er novembre)(?= |$)/,
    question: "je dois payer double un jour ferie",
  },
  // Tour 106 : même chose, sur une autre série de conversations.
  {
    mots: seule(
      "(?:et )?(?:(?:je |on )?(?:dois |doit )?(?:j )?(?:appelle|appeler) (?:qui|un reparateur|un technicien)|qui (?:je |j |on |dois je )?(?:appelle|appeler|contacter)|(?:c est |il est |elle est |il y a )?(?:garantie?|sous garantie|une garantie))",
    ),
    dite: /(?<= |^)(?:four|frigo|friteuse|hotte|clim|climatisation|plaques?|lave vaisselle|machine|congelateur|chambre froide|mixeur|robot|chaudiere|appareil|tireuse)(?= |$)/,
    question: "qui appeler pour une panne",
  },
  {
    mots: seule(
      "(?:je |on |il faut )(?:dois |doit )?(?:(?:tout |le |la |les )?(?:jette|jeter)(?: tout| quoi| les produits)?)|(?:depuis |pendant )?combien de temps (?:c est (?:encore )?bon|ca tient|je peux (?:les )?(?:garder|attendre)|les produits tiennent)",
    ),
    dite: /(?<= |^)(?:frigos?|refrigerateurs?|congelateurs?|chambre froide|vitrine refrigeree)(?= |$)/,
    question: "mon frigo est en panne je jette quoi",
  },
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )(?:garde|perds|peux garder|recupere)(?: bien)? (?:toutes )?(?:mes |les )?(?:anciennes |vieilles )?(?:ventes|donnees|chiffres|historique|tickets)|c est (?:complique|long|difficile)|(?:je |on )(?:fais|fait) (?:comment|quoi)",
    ),
    dite: /(?<= |^)(?:chang\w*|nouvelle?|quitt\w*|remplac\w*) (?:\w+ ){0,3}caisse(?= |$)/,
    question: "changer de caisse",
  },
  {
    mots: seule("(?:est ce que )?(?:c est |il y a |j ai |ca peut etre )(?:peut etre )?une fuite"),
    dite: /(?<= |^)eau(?= |$)/,
    question: "eau est ce une fuite",
  },
  {
    mots: seule("(?:et )?(?:de |la |le |travailler )?(?:la )?nuit"),
    dite: /(?<= |^)etudiante?s?(?= |$)/,
    question: "un etudiant peut travailler la nuit",
  },
  {
    mots: seule(
      "(?:et )?(?:si )?(?:j ai |c est |on a |ca se passe )?(?:une )?(?:mauvaise note|mal|mauvais|pas bon|rate)|(?:et )?s ils trouvent (?:un probleme|quelque chose)",
    ),
    dite: /(?<= |^)(?:controles? (?:sanitaire|d hygiene)|inspect\w+|ddpp|hygiene)(?= |$)/,
    question: "mauvais resultat au controle d hygiene",
  },
  {
    mots: seule(
      "(?:je |on |il faut )?(?:dois |doit |peux )?(?:le |la |l |les )?(?:declare|declarer)(?: ou| comment| quand| a qui)?|(?:ou|comment|quand) (?:je |on )?(?:le |la |l )?(?:declare|declarer)",
    ),
    dite: /(?<= |^)(?:brulee?s?|blessee?s?|coupee?s?|tombee?s?)(?= |$)/,
    question: "accident du travail",
  },
  {
    mots: seule(
      "(?:il |elle )(?:a )?(?:droit a quoi|touche quoi|touche combien|est payee?|sera payee?)|(?:je |on )(?:dois )?(?:le |la )(?:paie|paye|payer)",
    ),
    dite: /(?<= |^)(?:brulee?s?|blessee?s?|coupee?s?|tombee?s?|accident)(?= |$)/,
    question: "accident du travail il est paye",
  },
  {
    mots: seule(
      "(?:je |on )(?:fais|fait) quoi|que faire|quoi faire|comment (?:je |on )?(?:l |le |les )?(?:ecoule|ecouler|vendre|vends)",
    ),
    dite: /(?<= |^)trop de (?:stock|produits?|marchandises?)(?= |$)/,
    question: "trop de stock que faire",
  },
  {
    mots: seule(
      "(?:et )?s (?:il|ils|elle|elles) (?:annule|annulent|viennent pas|vient pas)|(?:et )?si (?:c est )?(?:annule|le client annule|les clients annulent)",
    ),
    dite: /(?<= |^)(?:mariage|bapteme|anniversaire|seminaire|groupe|banquet|acomptes?|arrhes|\d+ personnes)(?= |$)/,
    question: "garder l acompte d un client qui annule",
  },
  {
    mots: seule(
      "(?:je |on )?(?:demande|prends|prend|fais payer) (?:combien (?:d |de )?)?(?:un )?(?:acompte|arrhes)|combien (?:d |de )?(?:acompte|arrhes)|(?:un |quel )(?:acompte|montant d acompte)|je demande combien d acompte",
    ),
    dite: /(?<= |^)(?:mariage|bapteme|anniversaire|seminaire|groupe|banquet|\d+ personnes)(?= |$)/,
    question: "demander un acompte pour un mariage",
  },
  {
    mots: seule(
      "(?:je |on )?(?:peux |dois )?(?:la |le |l |les )?(?:garde|garder|conserve|conserver)(?: pendant)? combien de temps|combien de temps (?:je |on )?(?:la |le |l )?(?:garde|garder|conserve)|(?:j en |on en |je )(?:fais|fait) quoi",
    ),
    dite: /(?<= |^)(?:oubliee?s?|laissee?s?|perdue?s?|trouvee?s?)(?= |$)/,
    question: (_, d) => d,
  },
  {
    mots: seule(
      "(?:son |le )?salaire (?:change|baisse|bouge)(?: comment| de combien)?|(?:je |on )(?:le |la )(?:paie|paye) combien|(?:il |elle )(?:gagne|touche) combien|ca change quoi (?:a |pour )?(?:son salaire|sa paie|sa paye)",
    ),
    dite: /(?<= |^)(?:mi temps|temps partiel|moins d heures)(?= |$)/,
    question: "comment calculer le salaire d un temps partiel",
  },
  {
    mots: seule(
      "(?:je |on )(?:les |la |le )(?:jette|jeter|sers|garde|rattrape)|(?:je |on )(?:dois |peux )(?:les |la |le )(?:jeter|servir|garder|rattraper)|(?:je |on )(?:fais|fait) quoi",
    ),
    dite: /(?<= |^)trop (?:sal|poivr|epic|sucr|acid)\w*(?= |$)/,
    question: (_, d) => d,
  },
  // Tour 105 : la deuxième question d'une conversation, quand la première avait une règle pour réponse.
  {
    mots: seule(
      "(?:est ce que )?(?:ca |c est )(?:coute |est )?(?:cher|combien|payant)|(?:ca |il |elle )(?:me |nous )?coute(?: combien)?|combien ca (?:me |nous )?coute",
    ),
    dite: /(?<= |^)(?:sans contact|terminal|tpe)(?= |$)/,
    question: "le sans contact coute cher",
  },
  {
    mots: seule(
      "(?:je |on )?(?:paie|paye|dois payer|payer|dois) combien|(?:ca |c est )(?:coute |est )?(?:combien|cher|payant)|combien (?:ca coute|je paie|je paye|je dois)",
    ),
    dite: /(?<= |^)terrasses?(?= |$)/,
    question: "redevance de la terrasse a la mairie",
  },
  {
    mots: seule(
      "(?:il )?(?:me |nous )?(?:faut|faudrait) (?:son |leur |le )?(?:siret|siren|numero(?: de siret| de tva)?)|(?:je |on )?(?:dois |peux )?(?:demander|mettre) (?:son |leur |le )?(?:siret|siren)",
    ),
    dite: /(?<= |^)(?:factures?|tva)(?= |$)/,
    question: "les mentions d une facture pour une entreprise",
  },
  {
    mots: seule(
      "(?:est ce que )?(?:je |on )?(?:peux |peut |pourrais )?(?:quand meme )?(?:(?:l |le |la |les |en |m en )?(?:utiliser|cuisiner|servir|cuire|garder|congeler|faire) ?(?:\\w+ ){0,3}?(?:avec|quand meme|dedans)?|(?:l |le |la |les )(?:utiliser|cuisiner|servir|cuire|garder|congeler))",
    ),
    dite: /(?<= |^)(?:perimee?s?|dlc|depassee?s?)(?= |$)/,
    question: (_, d) => d,
  },
  {
    mots: seule(
      "(?:quand |comment |tous les combien |il faut |je dois |on doit )*(?:on |je |il faut )?(?:(?:la |le |les )(?:nettoie|nettoyer|lave|laver|degraisse|degraisser)|c est obligatoire)(?: quand| tous les combien| a quelle frequence| souvent)?",
    ),
    dite: /(?<= |^)(?:hottes?|obligatoire (?:de )?(?:la )?hotte)(?= |$)|^(?:on |je )?(?:la |les )?nettoie quand$/,
    question: "la hotte se nettoie tous les combien",
  },
  {
    mots: seule(
      "(?:il |elle )(?:ne )?(?:me )?(?:repond (?:pas|plus|jamais)(?: au telephone)?|decroche pas|donne (?:pas|plus) de nouvelles)|(?:toujours )?(?:pas|aucune) (?:de )?(?:nouvelles?|reponse)",
    ),
    dite: /(?<= |^)(?:salariee?|serveu\w+|cuisini\w+|commis|chef|employee?|plongeu\w+|apprentie?|extra|barman) .*(?:vient (?:plus|pas)|absente?|disparue?|venue?|presentee?)(?= |$)/,
    question: "un salarie absent sans nouvelles",
  },
  {
    mots: seule("(?:qu est ce que )?(?:je |on )(?:fais|fait) (?:quoi|comment)|que faire|quoi faire"),
    dite: /^(?:il|elle) (?:ne )?(?:me )?repond (?:pas|plus)/,
    question: "un salarie absent sans nouvelles",
  },
  {
    mots: seule(
      "(?:un |une |des |le |la )?(?:clients?|clientes?|table) (?:l |les |le )?(?:a |ont )?(?:vue?s?|aussi vue?|photographiee?|filmee?)|(?:il|ils) (?:l |les )?(?:a|ont) vue?s?",
    ),
    dite: /(?<= |^)(?:cafards?|blattes?|souris|rats?|nuisibles?|insectes?|fourmis?|asticots?)(?= |$)/,
    question: "un client a vu un cafard en salle",
  },
  {
    mots: seule(
      "(?:et )?(?:si |que se passe t il si )?(?:je |on )?(?:suis |est |paie |paye |le paie |la paie )?(?:en retard|trop tard|a la bourre)|(?:et )?(?:si )?(?:je |on )(?:l |les )?(?:oublie|paie pas|paye pas)",
    ),
    dite: /(?<= |^)(?:urssaf|cotisations?|dsn)(?= |$)/,
    question: "payer l urssaf en retard",
  },
  {
    mots: seule(
      "(?:et )?(?:a |pour |aux |au )(?:un |une |les |des )?(?:enfants?|bebe|petits?|femme enceinte|femmes enceintes|personnes? agees?)",
    ),
    dite: /(?<= |^)(?:tartares?|carpaccios?|steak tartare)(?= |$)/,
    question: "servir un tartare a un enfant",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on |ca me fait )?(?:perds|perd|perdre|perdrais) (?:combien|beaucoup)(?: d argent)?|combien (?:je |on |ca me fait )?(?:perds|perd|perdre)",
    ),
    dite: /^(?!.*(?<= |^)quels? jours?(?= |$)).*(?<= |^)ferm(?:er|e|ons|eture)(?= |$)/,
    question: (_, d) =>
      `combien je perds si je ferme ${/(?<= |^)(?:en|le|les|du|la|une|deux|trois|pendant|\d+) .*$/.exec(d.replace(/^.*?ferm\w+ ?/, ""))?.[0] ?? ""}`.trim(),
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:l equipe|les salaries|mes salaries|le personnel|les employes|ils|les serveurs) (?:est |sont |sera |seront )(?:quand meme |toujours )?payee?s?|(?:je |on )(?:dois |doit )?(?:les |l )?(?:paie|paye|payer) (?:quand meme )?(?:quand meme|l equipe|les salaries|mes salaries)",
    ),
    dite: /(?<= |^)ferm(?:er|e|ons|eture)(?= |$)|^(?:je |on )?perds? combien$/,
    question: "je ferme sans payer l equipe",
  },
  {
    mots: seule(
      "(?:et )?(?:j ai |on a |il y a )?(?:assez|suffisamment) de (?:tables?|places?|chaises?)|(?:et )?de tables|(?:et )?(?:il (?:me )?faut )?combien de tables",
    ),
    dite: /(?<= |^)(\d{2,3}) (?:personnes|couverts|clients|invites)/,
    question: (_, d) => `combien de tables pour ${/\d{2,3}/.exec(d)?.[0] ?? "80"} personnes`,
  },
  // « Le total de mes emprunts ? », puis « combien par mois ? » : la mensualité, et non le résultat (C19-376).
  {
    mots: seule("(?:ca fait )?(?:combien )?(?:par|chaque) mois|quelle mensualite"),
    dite: /(?<= |^)(?:mes |les |nos |mon |notre )(?:emprunts?|prets?|credits?)(?= |$)/,
    question: "mensualites de mes emprunts",
  },
  // « Combien coûte un serveur au SMIC ? », puis « et il gagne combien net ? » : son salaire, et non le résultat (CA15-199).
  {
    mots: seule(
      "(?:et )?(?:lui |elle )?(?:il |elle |lui |le salarie |le serveur |la serveuse |le cuisinier )?(?:(?:gagne|touche|recoit|percoit|a|aura) (?:combien|quoi)(?: (?:en )?net)?(?: par mois)?|(?:en )?net (?:c est |ca fait )?combien|combien (?:il |elle )?(?:gagne|touche|recoit)?(?: (?:en )?net)?)|(?:et )?(?:en )?net",
    ),
    dite: /^(?!.*(?<= |^)(?:primes?|augment\w*|nets?)(?= |$)).*(?<= |^)(?:cout\w*|embauch\w*|recrut\w*|estimation du net)(?= |$).*(?<= )(?:smic|\d{4}(?:,\d{1,2})?(?: ?(?:€|euros?))?(?: brut)?)(?= |$)/,
    question: (_, d) => {
      const brut = /(?<= )(\d{4}(?:,\d{1,2})?)(?= |€|$)/.exec(d)?.[1];
      const h = /(?<= )(\d{1,2}) ?h(?:eures?)?(?= |$)/.exec(d)?.[1];
      return brut
        ? `estimation du net pour ${brut} euros brut`
        : `estimation du net au smic${h ? ` a ${h} heures` : ""}`;
    },
  },
  // « Quelle amende pour travail au noir ? », puis « on risque combien ? », « et s'il se blesse ? ».
  {
    mots: seule(
      "(?:et )?(?:(?:je |on )?risque (?:combien|quoi|gros)|(?:c est |ca fait )?(?:combien|quoi)(?: (?:l |d |comme )amende)?|(?:l |quelle )amende(?: (?:c est |est de )?combien)?|je peux aller en prison|la prison)",
    ),
    dite: /(?<= |^)(?:au noir|au black|non declaree?s?|travail dissimule|(?:sans|oublie de|oublie) (?:le |la |les )?declarer|(?:payer?|paie|paye) .*(?:liquide|especes|cash))(?= |$)/,
    question: "amende travail dissimule",
  },
  {
    mots: seule("(?:et )?(?:si |s )?(?:il |elle |l extra |le salarie )?(?:se blesse|a un accident|se fait mal)"),
    dite: /(?<= |^)(?:au noir|au black|non declaree?s?|travail dissimule|sans (?:le |la |les )?declarer)(?= |$)/,
    question: "un salarie non declare se blesse",
  },
  // Tour 108. « Quel plat enlever de la carte ? », puis « pourquoi celui-là ? », « je le remplace par quoi ? ».
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:le |les |la )?(?:remplace|remplacer|mets|met) (?:par |a la place )?(?:quoi|par quoi)(?: a la place)?",
    ),
    dite: /(?<= |^)plats?(?= |$).*(?<= )(?:enlever|retirer|supprimer|carte|arreter)(?= |$)/,
    question: "remplacer un plat de la carte par quoi",
  },
  {
    mots: seule("(?:et )?pourquoi (?:celui (?:la|ci)|celle (?:la|ci)|ceux (?:la|ci)|ce plat|lui)"),
    dite: /(?<= |^)plats?(?= |$).*(?<= )(?:enlever|retirer|supprimer|arreter)(?= |$)/,
    question: "comment choisir le plat a retirer",
  },
  // « Mon chef veut partir », puis « il doit me prévenir combien de temps avant ? », « et s'il part plus tôt ? ».
  {
    mots: seule(
      "(?:et )?(?:il |elle )?(?:doit |faut )?(?:me |nous )?(?:prevenir|previent|donner|faire) (?:combien de (?:temps|jours|semaines|mois)|un preavis)(?: (?:avant|a l avance|de combien))?|(?:et )?(?:le |son |quel )?preavis(?: (?:est |c est |de |dure )?(?:de )?combien(?: de temps)?)?|combien de (?:temps|jours|semaines) (?:de preavis|avant)",
    ),
    dite: /(?<= |^)(?:veut|voudrait|va|souhaite|pense) (?:partir|quitter|demissionner|arreter|me quitter|nous quitter)(?= |$)|(?<= |^)demission\w*(?= |$)/,
    question: "preavis de demission",
  },
  {
    mots: seule(
      "(?:et )?(?:si )?(?:je (?:veux|voudrais|prefere) qu )?(?:il |elle )(?:parte?|veut partir|s en aille|s en va|arrete)(?: (?:plus tot|avant|tout de suite|aujourd hui|maintenant|demain|sans preavis))+",
    ),
    dite: /(?<= |^)(?:partir|quitter|demission\w*|preavis)(?= |$)/,
    question: "dispenser le salarie de preavis",
  },
  // « J'ai reçu une mauvaise note sur Google », puis « je peux la faire supprimer ? ».
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )?(?:peux |peut )?(?:l |le |la |les )?(?:faire )?(?:supprimer|enlever|effacer|retirer|signaler)|(?:et )?(?:est ce que )?(?:je |on )(?:peux |peut )(?:l |le |la |les )(?:faire )?(?:supprimer|enlever|effacer|retirer|signaler)",
    ),
    dite: /(?<= |^)(?:avis|note|commentaires?|google|tripadvisor)(?= |$)/,
    question: "je peux faire supprimer un avis google",
  },
  // « Le frigo du bar est monté à 9 degrés », puis « je jette ? », « depuis quand ? ».
  {
    mots: seule(
      "(?:et )?(?:je |on |il faut )?(?:dois |doit )?(?:tout |les )?(?:jette|jeter)(?: (?:tout|quoi|les produits|ce qu il y a dedans))?",
    ),
    dite: /^(?!.*(?<= |^)(?:combien|livr\w*)(?= |$)).*(?<= |^)(?:frigos?|congelateurs?|congelo|chambres? froides?|vitrine)(?= |$).*\d/,
    question: "que jeter apres un frigo trop chaud",
  },
  {
    mots: seule("(?:et )?depuis (?:quand|combien de temps)|(?:et )?ca dure depuis (?:quand|combien de temps)"),
    dite: /^(?!.*(?<= |^)(?:combien|livr\w*)(?= |$)).*(?<= |^)(?:frigos?|congelateurs?|congelo|chambres? froides?|vitrine)(?= |$).*(?:\d|monte|chaud)/,
    question: "depuis quand le frigo est trop chaud",
  },
  // « Je veux ouvrir le lundi », puis « ça rapporterait combien ? » : un jour voisin, qui a des ventes.
  {
    mots: seule(
      "(?:et )?(?:ca |cela )?(?:me |nous )?(?:rapporte\\w*|fera\\w*|donnerait) combien|(?:et )?combien (?:ca |cela )?(?:me |nous )?rapporte\\w*|(?:et )?c est rentable",
    ),
    dite: /(?<= |^)ouvrir (?:\w+ )?(?:le |les )?(?:lundi|dimanche)s?(?= |$)/,
    question: (_, d) => `ca vaut le coup d ouvrir le ${/lundi/.test(d) ? "mardi" : "samedi"} pris en exemple`,
  },
  {
    mots: seule(
      "(?:et )?(?:il (?:me |nous )?faut|j ai besoin de|il faudrait) (?:qui|combien de (?:monde|personnes|gens))|(?:et )?avec qui|(?:et )?combien de (?:monde|personnes)",
    ),
    dite: /(?<= |^)ouvrir (?:\w+ )?(?:le |les )?(?:lundi|dimanche|midi|soir)s?(?= |$)|^ca vaut le coup d ouvrir le (?:mardi|samedi) pris en exemple$/,
    question: "equipe d un jour ouvert en plus",
  },
  // « Les clients se plaignent de l'attente », puis « comment aller plus vite ? ».
  {
    mots: seule(
      "(?:et )?(?:comment |que |quoi )?(?:je |on )?(?:peux |peut |fais |fait |faire )?(?:pour )?(?:faire |aller |servir )?(?:plus vite|moins attendre|reduire l attente)",
    ),
    dite: /(?<= |^)(?:attente|attend\w*|lente?s?|retard)(?= |$)/,
    question: "comment servir plus vite",
  },
  // « Mon loyer augmente de 200 € », puis « il faut que je vende combien de plus ? ».
  {
    mots: seule(
      "(?:et )?(?:il faut que je |je dois |il faut |on doit )?(?:vende|vendre|faire|fasse) combien (?:de |d )?(?:plus|ventes|ca|chiffre)(?: (?:en plus|de plus|pour (?:payer|compenser|couvrir)))?|(?:et )?combien (?:de ventes |de ca |je dois vendre )?(?:en plus|de plus)(?: pour (?:compenser|payer|couvrir))?",
    ),
    dite: /(?<= )\d{2,5} ?(?:€|euros?)(?= |$)/,
    question: (_, d) => `combien de ventes en plus pour payer ${/(\d{2,5}) ?(?:€|euros?)/.exec(d)?.[1]} euros`,
  },
  // « Mon fournisseur de viande a augmenté de 8 % », puis « ça me coûte combien ? ».
  {
    mots: seule(
      "(?:et )?(?:ca |cela )?(?:me |nous )?(?:coute\\w*|fait|represente) (?:combien|quoi)(?: (?:en plus|de plus|par mois|par an))*|(?:et )?combien (?:ca |cela )?(?:me |nous )?coute\\w*(?: (?:en plus|de plus|par mois|par an))*",
    ),
    dite: /^(?=.*(?<= |^)(?:augment\w*|hausse|monte\w*)(?= |$))(?=.*(?<= )\d{1,2}(?:,\d)? ?%).*(?<= |^)(?:viandes?|poissons?|legumes?|beurre|farine|huile|cafe|vins?|boissons?|pain|fromages?|fruits?|lait|oeufs?)(?= |$)/,
    question: (_, d) =>
      `si ${/(?:viande|poisson|legumes|beurre|farine|huile|cafe|vin|boissons|pain|fromage|fruits|lait|oeufs)/.exec(d)?.[0] ?? "la viande"} augmente de ${/(\d{1,2}(?:,\d)?) ?%/.exec(d)?.[1]} %`,
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:dois |doit |faut )?(?:monte|monter|augmente|augmenter) (?:mes |les |la )?(?:prix|carte)(?: (?:de )?combien)?",
    ),
    dite: /^(?=.*(?<= |^)(?:augment\w*|hausse|monte\w*)(?= |$)).*(?<= )\d{1,2}(?:,\d)? ?%/,
    question: (_, d) =>
      `mes achats augmentent de ${/(\d{1,2}(?:,\d)?) ?%/.exec(d)?.[1]} % je monte mes prix de combien`,
  },
  // « Mon CA de décembre va être bon ? », puis « et janvier ? » : la prévision, et non l'an dernier.
  {
    mots: seule(
      "(?:pour )?(?:en )?(janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|le mois prochain)",
    ),
    dite: /^prevision du ca (?:de |d )/,
    question: (m) =>
      `prevision du ca ${/^[ao]/.test(m[1]!) ? "d " : m[1] === "le mois prochain" ? "du mois prochain" : "de "}${m[1] === "le mois prochain" ? "" : m[1]}`,
  },
  // « Le lave-vaisselle est en panne », puis « on fait comment en attendant ? ».
  {
    mots: seule(
      "(?:et )?(?:on |je )?(?:fait|fais|faire) (?:comment|quoi) (?:en attendant|pour (?:la vaisselle|le service|ce soir|ce midi))|(?:et )?en attendant",
    ),
    dite: /^(?!.*(?<= |^)(?:terminal|tpe|caisse|tablette|imprimante|internet|wifi|carte|telephone|site)(?= |$)).*(?<= |^)(?:en panne|hs|casse|marche plus|panne)(?= |$)/,
    question: (_, d) =>
      /lave (?:vaisselle|verres?)/.test(d) ? "laver la vaisselle sans machine" : "travailler sans un appareil en panne",
  },
  // « Mes serveurs font combien d'heures sup ? », puis « qui en fait le plus ? ».
  {
    mots: seule("(?:et )?(?:c est )?qui (?:en fait|en a|fait|a) le plus"),
    dite: /(?<= |^)heures? sup\w*(?= |$)/,
    question: "qui fait le plus d heures sup",
  },
  // « Je veux embaucher un apprenti », puis « j'ai droit à des aides ? ».
  {
    mots: seule(
      "(?:et )?(?:j ai |on a |il y a )?(?:droit a )?(?:des |une |quelles? |les )?(?:aides?|primes?)(?: (?:de l etat|financieres?|a l embauche))?|(?:et )?(?:l etat|on) (?:m |me |nous )?aide",
    ),
    dite: /(?<= |^)apprenti\w*(?= |$)/,
    question: "aides pour embaucher un apprenti",
  },
  // « Quel jour je fais le moins ? », puis « je devrais fermer ce jour-là ? ».
  {
    mots: seule(
      "(?:et )?(?:je |on |il )?(?:devrais |devrait |dois |doit |peux |faut )?(?:fermer|ferme) (?:ce jour(?: la)?|ces jours(?: la)?)",
    ),
    dite: /(?<= |^)(?:quels? jours?|jour)(?= |$)/,
    question: "fermer le jour le plus faible",
  },
  // « Le café est à combien chez mon fournisseur ? », puis « et ailleurs ? ».
  {
    mots: seule(
      "(?:et )?(?:c est combien |combien )?(?:ailleurs|chez (?:un |les )autres?(?: fournisseurs?)?|c est moins cher ailleurs)|(?:et )?(?:il y a |on trouve )?moins cher(?: ailleurs)?",
    ),
    dite: /(?<= |^)(?:prix|combien|coute|tarif)(?= |$).*(?<= |^)(?:fournisseurs?|kilo|achat)(?= |$)/,
    question: "comparer un prix chez un autre fournisseur",
  },
  // Tour 109. « Un client s'est évanoui », puis « il respire » : comment le tourner et le surveiller.
  {
    mots: seule(
      "(?:oui |mais |et )?(?:il |elle |la personne |le client |la cliente )(?:respire|respire encore|respire bien|est vivante?)(?: (?:encore|toujours|normalement))?",
    ),
    dite: /(?<= |^)(?:evanoui\w*|inconsciente?|perdu connaissance|tombee? dans les pommes|reagit (?:plus|pas)|repond (?:plus|pas)|malaise)(?= |$)/,
    question: "position laterale de securite",
  },
  {
    mots: seule(
      "(?:et )?(?:c est |la plaie est |elle est |la coupure est )?(?:tres |assez |vraiment )?(?:profonde?|ouverte|ca saigne (?:beaucoup|fort))",
    ),
    dite: /(?<= |^)(?:coupee?|coupure|entaille|plaie)(?= |$)/,
    question: "une coupure profonde",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:peux |peut |dois |doit )?(?:enlever|retirer|supprimer|mettre) (?:quelqu un|une personne|un serveur|un cuisinier|qui)(?: (?:du planning|en repos))?|(?:et )?(?:j en |on en )enleve (?:un|une|qui)",
    ),
    dite: /(?<= |^)(?:equipe|personnel|masse salariale|planning|monde)(?= |$)|^c est trop$/,
    question: (_, d) =>
      `j ai assez de monde ${/(?<= |^)(?:demain|ce soir|ce midi|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|la semaine prochaine)(?= |$)/.exec(d)?.[0] ?? "cette semaine"}`,
  },
  {
    mots: seule(
      "(?:et )?(?:il (?:me |nous )?faut |j ai besoin d |je dois demander |on a besoin d )(?:une? )?(?:autorisations?|permis|declaration)(?: (?:de la mairie|pour ca))?|(?:et )?j ai le droit",
    ),
    dite: /(?<= |^)(?:karaoke|concert|dj|soiree|musiciens?|groupe de musique)(?= |$)/,
    question: "organiser une soiree musicale au restaurant",
  },
  // « Mes ventes de vin baissent », puis « depuis quand ? », « je fais quoi ? ».
  {
    mots: seule("(?:et )?depuis (?:quand|combien de temps)"),
    dite: /^(?:mes |les )?ventes de (?!(?:midi|soir|jour|nuit)(?= |$))[a-z]+ (?:baissent|diminuent|chutent|reculent|augmentent|montent)/,
    question: (_, d) => `mes ventes de ${/ventes de ([a-z]+)/.exec(d)?.[1]} par mois`,
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )(?:fais|fait|peux faire|dois faire) quoi|(?:et )?que faire|(?:et )?comment (?:les |le |en )?(?:faire remonter|remonter|vendre plus|relancer)",
    ),
    dite: /^(?:mes |les )?ventes de (?!(?:midi|soir|jour|nuit)(?= |$))[a-z]+ (?:baissent|diminuent|chutent|reculent|par mois)/,
    question: (_, d) => `comment vendre plus de ${/ventes de ([a-z]+)/.exec(d)?.[1]}`,
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:fais |fait |peux |peut )?(?:comment )?(?:pour )?(?:le |les )?(?:corriger|modifier|rectifier|ajouter)(?: (?:le |un |son )?(?:pointage|oubli))?(?: comment)?",
    ),
    dite: /(?<= |^)point(?:e|er|age|ages)(?= |$)/,
    question: "comment corriger un pointage",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:le |la )?(?:trouve|trouver|recupere|telecharge) ou|(?:et )?(?:il |c )est ou|(?:et )?qui (?:le |me le )?(?:fait|donne)",
    ),
    dite: /(?<= |^)(?:bilans?|liasse)(?= |$)/,
    question: "mon bilan comptable pour la banque",
  },
  // « Assez de monde pour le réveillon ? », puis « combien de couverts d'habitude ce soir-là ? ».
  {
    mots: seule(
      "(?:et )?(?:on |je )?(?:fait |fais |a fait |ai fait )?combien de (?:couverts|clients|monde)(?: (?:on fait|d habitude|l an dernier|en general))*(?: (?:ce soir la|ce jour la))?(?: d habitude| l an dernier)?",
    ),
    dite: /(?<= |^)(?:reveillon|saint sylvestre|31 decembre)(?= |$)/,
    question: "combien de couverts la saint sylvestre l an dernier",
  },
  {
    mots: seule(
      "(?:et )?(?:pour |a |aux |chez )(?:un |une |les |des )?(?:enfants?|bebe|petits?|femme enceinte|femmes enceintes|personnes? agees?)",
    ),
    dite: /(?<= |^)(?:hache\w*|hachee\w*|burgers?)(?= |$)/,
    question: "je peux servir un steak hache saignant a un enfant",
  },
  // « Un client a glissé », puis « il veut porter plainte ».
  {
    mots: seule(
      "(?:et |mais )?(?:il |elle |le client |la cliente )(?:veut|va|menace de|a|dit qu il va) (?:de )?(?:porter|porte) plainte|(?:et )?(?:il |elle )(?:reclame|veut|demande) (?:de l argent|une indemnisation|des dommages)",
    ),
    dite: /(?<= |^)(?:clients?|clientes?|glisse\w*|tombee?|blessee?|malade)(?= |$)/,
    question: "un client veut porter plainte",
  },
  {
    mots: seule(
      "(?:et )?(?:ca fait |c est )?combien de (?:fois|retards)( (?:ce mois ci|cette semaine|cette annee|le mois dernier))?",
    ),
    dite: /^(?!(?:il|elle|on|qui|un|une|le|la|mon|ma) )[a-z]{3,} (?:est |arrive )(?:toujours |souvent |encore |tout le temps )*en retard(?= |$)/,
    question: (m, d) => `combien de retards de ${d.split(" ")[0]}${m[1] ?? " ce mois ci"}`,
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:les |la |le )?(?:mets|met|mettre|coupe|arrete)(?: (?:en pause|pause))?(?: comment)?|(?:et )?comment (?:je |on )?(?:les |la |le )?(?:mets|met|mettre|coupe|couper|arreter?)(?: en pause)?",
    ),
    dite: /(?<= |^)(?:uber|deliveroo|just eat|plateformes?)(?= |$)/,
    question: "suspendre une plateforme de livraison",
  },
  // « Le contrôleur est là », puis « il demande les températures ».
  {
    mots: seule(
      "(?:et )?(?:il |elle |le controleur )?(?:demande|veut|veut voir|reclame|regarde) (?:les |la |le |l |des )?(?:temperatures?|releves?|tracabilite|etiquettes?|nettoyage|huiles?|documents?|papiers?)(?: .+)?|(?:et )?(?:l |les )?attestations? (?:d |de formation )?hygiene",
    ),
    dite: /(?<= |^)(?:controleu\w*|controle|inspect\w*|ddpp|services? veterinaires?)(?= |$)/,
    question: "montrer les temperatures au controleur",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:peux |peut |dois |doit )?(?:le |la |les |l )?(?:refuse|refuser|renvoie|renvoyer|rends|rendre)(?: au livreur)?",
    ),
    dite: /(?<= |^)(?:livr\w*|livraison)(?= |$)/,
    question: "je peux refuser une livraison",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:previens|dois prevenir|previent|dis a) qui|(?:et )?qui (?:je |on |il faut )?(?:dois )?prevenir",
    ),
    dite: /(?<= |^)(?:horaires|heures) d ouverture(?= |$)/,
    question: "annoncer de nouveaux horaires d ouverture",
  },
  {
    mots: seule(
      "(?:et )?(?:il |ca |c )?(?:vaut|est a|se vend) combien|(?:et )?(?:a )?combien (?:il |ca )?(?:vaut|le vendre)|(?:et )?quel prix",
    ),
    dite: /(?<= |^)(?:vendre|ceder) (?:mon |le |ma )?(?:restaurant|fonds|affaire|etablissement|commerce|brasserie|bar)(?= |$)/,
    question: "combien vaut mon restaurant",
  },
  // Tour 109. Des suites courtes après une règle du métier : la bonne règle, jamais un total.
  {
    mots: seule(
      "(?:je |on )?(?:le |la |l )?repare(?:r)? ou (?:je |on )?(?:(?:le |la |l |en |j en )?(?:change|changer|remplace|remplacer|rachete|racheter)(?: un)?)",
    ),
    dite: /(?<= |^)(?:frigos?|fours?|congelateur|lave vaisselle|machine|hotte|friteuse|plaques?|chambre froide|appareil|climatisation|clim|chauffe eau|lave verres?)(?= |$)/,
    question: "reparer ou changer un appareil",
  },
  {
    mots: seule(
      "(?:et )?(?:ca |c est |on |je )?(?:va |vais )?(?:me |nous )?(?:coute|coutera?|est|sera) (?:beaucoup )?plus cher",
    ),
    dite: /(?<= |^)bio(?= |$)/,
    question: "passer au bio coute plus cher",
  },
  {
    mots: seule(
      "(?:et )?(?:on|je|ca) (?:va |vais |peut |peux |fait )?(?:economiser?|gagner?|economies?) combien|combien (?:on|je|d) (?:peut |peux )?(?:economi\\w*|gagner?)",
    ),
    dite: /(?<= |^)(?:electricite|energie|gaz|chauffage)(?= |$)/,
    question: "economiser combien sur l energie",
  },
  {
    mots: seule("(?:et )?(?:je |on |il faut |faut il )?(?:dois |doit )?change(?:r)? (?:la |les |ma |mes )?serrures?"),
    dite: /(?<= |^)(?:cles?|clefs?|trousseau|badge)(?= |$)/,
    question: "on a perdu les cles du restaurant",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:rembourse|paie|paye|rends) combien (?:par|chaque|tous les) mois|(?:et )?(?:ca |c est )?(?:fait )?combien par mois",
    ),
    dite: /(?<= |^)(?:credits?|emprunt\w*|prets?)(?= |$).*(?<= )\d{4,7}(?= |€|$)/,
    question: (_, avant) => `mensualite pour un emprunt de ${/(?<= )\d{4,7}(?= |€|$)/.exec(avant)![0]} sur 5 ans`,
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:les |le )?(?:partage|repartis|divise|distribue)(?:r|nt)? comment|(?:et )?comment (?:je |on )?(?:les |le )?(?:partage|repartis|repartir|partager|divise|diviser)(?:r)?",
    ),
    dite: /(?<= |^)pourboires?(?= |$)/,
    question: "comment partager les pourboires",
  },
  {
    mots: seule("(?:et )?(?:ils sont |c est |est ce que c est )?(?:imposes?|imposables?|declares?|a declarer)"),
    dite: /(?<= |^)pourboires?(?= |$)/,
    question: "les pourboires sont imposes",
  },
  {
    mots: seule(
      "(?:et )?(?:la |ma |pour la )?caisse(?: marche| fonctionne)?(?: encore| quand meme)?|(?:et )?les (?:cartes|paiements)",
    ),
    dite: /(?<= |^)(?:wifi|internet|box|reseau|connexion)(?= |$)/,
    question: "la caisse ne marche plus sans internet",
  },
  {
    mots: seule(
      "(?:et )?(?:il|elle) (?:est|sera|va etre|reste) (?:en )?arret(?:e|ee)? combien de temps|(?:et )?(?:ca |l arret )(?:dure|durera) combien de temps",
    ),
    dite: /(?<= |^)(?:(?:s est|est) (?:coupe|brule|blesse|fait mal|ouvert|foule|casse|tombe)e?|accident|malade|arret)(?= |$)/,
    question: "duree d un arret de travail",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:fais|fait|faire|lance|peux faire|peut faire)?(?: une| des)? (?:promos?|promotions?|reductions?)|(?:et )?une (?:promo|promotion)",
    ),
    dite: /(?<= |^)(?:trop de|stock|ecouler|invendus?|reste)(?= |$)/,
    question: "faire une promo pour ecouler du stock",
  },
  {
    mots: seule(
      "(?:et )?(?:de |a )?combien(?: de baisse| je baisse| de moins)?|(?:et )?(?:quel|quelle) (?:prix|baisse|pourcentage|reduction)",
    ),
    dite: /(?<= |^)faire une promo(?= |$)/,
    question: "combien de baisse pour une promo",
  },
  {
    mots: seule("(?:et )?(?:je |on )?(?:lui |leur )?(?:demande |prends |prend |peux demander )?un acompte"),
    dite: /(?<= |^)(?:privatis\w*|groupe|banquet|mariage|anniversaire)(?= |$)/,
    question: "demander un acompte pour un groupe",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:peux |peut )?(?:lui )?(?:retiens|retire|retirer|retenir|enleve|deduis) (?:ca |le retard |de l argent )?(?:sur|de) (?:son|sa|le|la) (?:salaire|paie)",
    ),
    dite: /(?<= |^)(?:retards?|absent\w*|absences?)(?= |$)/,
    question: "retirer du salaire pour un retard",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:lui )?(?:peux |peut )?(?:lui )?(?:donne(?:r)? |fais |faire |mets |envoie |envoyer )?un avertissement(?: alors)?",
    ),
    dite: /(?<= |^)(?:retards?|absent\w*|refuse|insulte\w*|faute|telephone|alcool|vole|salaire|sanction\w*|tenue)(?= |$)/,
    question: "donner un avertissement",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:le |l |en )?(?:change|changer|quitte|remplace)(?: de fournisseur)?|(?:et )?(?:tu )?(?:en )?connais (?:tu )?(?:un |d )?autres?(?: fournisseurs?)?",
    ),
    dite: /(?<= |^)(?:fournisseur|boucher|boulanger|primeur|poissonnier|maraicher|livreur|grossiste)(?= |$).*(?<= )(?:retard|livre|oublie|cher|augmente)(?= |$)/,
    question: "changer de fournisseur",
  },
  {
    mots: seule("(?:et )?(?:ca |c est )?(?:fait )?combien (?:par|a l) an(?:nee)?|(?:et )?(?:par|a l) an(?:nee)?"),
    dite: /(?<= )\d+(?:,\d+)? (?:euros|€) (?:par|chaque|tous les) mois(?= |$)/,
    question: (_, avant) => `${/(?<= )(\d+(?:,\d+)?) (?:euros|€) (?:par|chaque|tous les) mois/.exec(avant)![1]} x 12`,
  },
  {
    mots: seule(
      "(?:et )?(?:si |quand )?(?:je |j |on )?(?:n )?(?:ai|a|peux|peut) (?:pas|plus) (?:assez|de quoi|payer|la payer|les payer|l argent)(?: .{1,20})?",
    ),
    dite: /(?<= |^)(?:tva|urssaf|impots?|cotisations?|loyer|salaires)(?= |$)/,
    question: "je ne peux pas payer la tva",
  },
  {
    mots: seule(
      "(?:et )?(?:le |la |les |du |de la |des )?(?:fromages?|charcuterie|poissons?|sushis?|oeufs?|salade|crudites|viande|saumon|foie gras|huitres?|coquillages|mousse|tiramisu)",
    ),
    dite: /(?<= |^)enceinte(?= |$)/,
    question: (m) => `une cliente enceinte peut manger ${m[0].replace(/^et /, "")}`,
  },
  {
    mots: seule(
      "(?:et )?(?:ca |c est |il |elle )?(?:dure|valable|est valable)(?: combien)?(?: de temps)?|(?:et )?(?:pour )?combien de temps",
    ),
    dite: /(?<= |^)(?:ce qu il faut pour vendre de l alcool|permis d exploitation)(?= |$)/,
    question: "le permis d exploitation dure combien de temps",
  },
  // Tour 110.
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:peux |peut |dois )?(?:le |les |la )?negocier?(?: (?:avec eux|avec lui|les prix|le prix))?|(?:et )?comment (?:je |on )?(?:les |le )?negocier?",
    ),
    dite: /(?<= |^)(?:fournisseurs?|hausses?|augmente\w*|prix|devis|contrat)(?= |$)/,
    question: "negocier avec un fournisseur",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:suis |est |sommes )?(?:oblige|force)(?:e|s)?(?: d accepter| de la donner| de dire oui| de lui donner)?|(?:et )?(?:je |on )?(?:peux |peut )?refuser?",
    ),
    dite: /(?<= |^)primes?(?= |$)/,
    question: "suis je oblige de donner une prime",
  },
  {
    mots: seule(
      "(?:et )?(?:c est |elle est |est ce que c est )?(?:chargee?|cotisee?|soumise? a cotisations?|imposable|imposee?|taxee?)|(?:et )?(?:je |on )?(?:paie |paye )?(?:des |les )?(?:charges|cotisations) dessus",
    ),
    dite: /(?<= |^)primes?(?= |$)/,
    question: "suis je oblige de donner une prime",
  },
  {
    mots: seule(
      "(?:et )?comment (?:je peux |on peut |faire pour )?(?:les |le |l )?(?:eviter|reduire|limiter|empecher)",
    ),
    dite: /(?<= |^)(?:no shows?|non venues?|lapins?)(?= |$)/,
    question: "comment eviter les no show",
  },
  {
    mots: seule(
      "(?:et )?(?:il |elle )?(?:a )?(?:droit a )?combien (?:de |d )(?:jours|semaines|conges?)|(?:et )?(?:il |elle )(?:a droit a quoi|a droit a un conge)",
    ),
    dite: /(?<= |^)(?:(?:a|vient d) (?:eu|avoir) un (?:bebe|enfant)|naissance|papa)(?= |$)/,
    question: "conge paternite combien de jours",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:dois |doit )?(?:lui |leur )?(?:montrer?|donner?|presenter?|sortir) quoi|(?:et )?(?:il |elle )?(?:veut|demande|regarde|controle) quoi|(?:et )?quels (?:papiers|documents)",
    ),
    dite: /(?<= |^)(?:controleu\w*|inspect\w*) du travail(?= |$)/,
    question: "que montrer a l inspection du travail",
  },
  {
    mots: seule(
      "(?:et )?(?:il (?:me |nous )?faudrait |il (?:me |nous )?faut |j aurais besoin de )(?:qui|combien de (?:monde|personnes|salaries))|(?:et )?(?:avec )?qui (?:travaillerait|viendrait)",
    ),
    dite: /(?<= |^)(?:ouvrir|ouvre) (?:le |un )?(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|midi|soir|jour)(?= |$)/,
    question: "des gens en plus pour un jour ouvert de plus",
  },
  // Tour 111. « Mon loyer est trop cher ? », puis « et par rapport à mon chiffre ? » : sa part des ventes est dans la réponse.
  {
    mots: seule(
      "(?:et )?(?:(?:c est combien |ca fait combien |ca represente quoi )?(?:par rapport a|sur) (?:mon |mes |le |les )?(?:chiffre(?: d affaires)?|ca|ventes)|(?:c est |ca fait )?(?:quel |combien de )?(?:pourcentage|pourcent|pour cent)(?: (?:de |du )(?:mon |mes |chiffre|ca|ventes)(?: \\w+){0,2})?)",
    ),
    dite: /(?<= |^)(?:loyer|electricite|energie|gaz|eau|assurances?|telephone|entretien)(?= |$)/,
    question: (_, d) => d,
  },
  {
    mots: seule(
      "(?:et )?(?:(?:c est combien |combien )?(?:en |pour le |avec le |de )(?:personnel|equipe|salaires?|main d oeuvre)|le personnel)",
    ),
    dite: /(?<= |^)couverts?(?= ).*(?<= )(?:matiere|marchandises?|nourriture|produits)(?= |$)|(?<= |^)(?:matiere|marchandises?|nourriture)(?= ).*(?<= )couverts?(?= |$)/,
    question: "combien me coute un couvert en personnel",
  },
  {
    mots: seule("(?:et )?(?:qui (?:en a|en fait|a) trop|(?:il y en a )?qui (?:depassent?|debordent?))"),
    dite: /(?<= |^)(?:heures|ecart au contrat)(?= |$)/,
    question: (_, d) =>
      `quelqu un fait trop d heures ${/(?<= |^)(?:la )?semaine (?:prochaine|derniere)(?= |$)/.exec(d)?.[0] ?? "cette semaine"}`,
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:peux |peut |dois |doit )?(?:les |la )?(?:payer|regler|paie|paye) (?:quand|avant quand|jusqu a quand|sous combien de temps)|(?:et )?(?:j ai |on a )?(?:quel delai|combien de temps)(?: pour (?:les |la )?(?:payer|regler))?",
    ),
    dite: /(?<= |^)factures?(?= ).*(?<= )(?:a payer|a regler|en attente|impayees?)(?= |$)/,
    question: "quel delai pour payer un fournisseur",
  },
  {
    mots: seule(
      "(?:et )?(?:qui (?:peut |va |pourrait )?(?:le |la |les )?remplace(?:r|ra)?|je (?:le |la )?remplace par qui|par qui (?:je |on )?(?:le |la )?remplace)",
    ),
    dite: /^(?:un |une |mon |ma |le |la )(?:\w+ ){1,3}?(?:est |sont )?(?:malade|absente?|en arret|en retard|blessee?)(?= |$)/,
    question: (_, d) => `qui est disponible ${/(?<= |^)demain(?= |$)/.exec(d)?.[0] ?? "aujourd hui"}`,
  },
  // « Demain c'est férié », « combien de couverts demain midi ? », puis « qui travaille ? » : ce jour-là.
  {
    mots: seule(
      "(?:et )?(?:qui (?:travaille|est prevue?|est la|bosse|vient|sera la|est au planning)|(?:on est|on sera|il y a|j ai) combien(?: (?:de personnes|en salle|en cuisine))?|combien (?:de personnes|de monde) (?:travaillent?|au planning))",
    ),
    dite: /^(?!qui ).*(?<= |^)(?:apres demain|demain|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: prochain)?|ce soir|ce midi)(?= |$)/,
    question: (_, d) =>
      `qui travaille ${/(?<= |^)(?:apres demain|demain|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: prochain)?|ce soir|ce midi)(?= |$)(?: (?:midi|soir))?/.exec(d)![0]}`,
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:l |mon )?assurance (?:me |va |nous )?(?:paie|paye|rembourse\\w*|couvre|marche|payer|prend en charge)|(?:et )?(?:je |on )(?:suis|serai|sera|est) (?:rembourse|indemnise|couvert|assure)e?",
    ),
    dite: /(?<= |^)(?:vole?e?s?|cambriol\w*|braqu\w*|degats?|inondation|incendie|feu|vitre)(?= |$)/,
    question: "l assurance rembourse quoi apres un sinistre",
  },
  {
    mots: seule(
      "(?:et )?(?:(?:c est |ca fait )?(?:avec|en comptant|y compris) (?:les )?(?:charges|cotisations)|(?:ca me coute |ca coute |ca fait |c est )?combien (?:par an|par mois|a l annee|au total|tout compris)|(?:ca me coute|ca coute|ca fait) combien(?: (?:par an|par mois|en tout|tout compris))?|a combien|(?:avec )?quel salaire|(?:je le |je la )?(?:paie|paye) combien|(?:un|une) (?:chef|cheffe|cuisinier|cuisiniere|serveur|serveuse|commis|plongeur|plongeuse|barman|barmaid|apprenti|apprentie|extra|manager|second|salarie|salariee|chef de rang|chef de partie))",
    ),
    dite: /(?<= |^)(?:embaucher?|recruter?|prendre|coute(?:rait)?) (?:un|une) (?:chef|cheffe|cuisinier|cuisiniere|serveur|serveuse|commis|plongeur|plongeuse|barman|barmaid|apprenti|apprentie|extra|manager|second|salarie|salariee|chef de rang|chef de partie)(?= |$)/,
    question: "combien coute un salarie en moyenne",
  },
  {
    mots: seule(
      "(?:et )?(?:il (?:me |nous )?(?:faut|faudrait) |il faudrait |ca demande )?combien (?:de couverts|de clients|de tables|de ventes)(?: (?:il (?:me |nous )?(?:faut|faudrait)|je dois faire|pour (?:que ce soit rentable|etre rentable)))?",
    ),
    dite: /(?<= |^)ouvrir (?:le |un )?(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|midi|soir|jour)(?= |$)/,
    question: "combien de couverts par jour pour etre rentable",
  },
  {
    mots: seule(
      "(?:et )?(?:il |elle |lui )(?:a |en a )?(?:fait|vendu|encaisse) (?:combien|quoi)|(?:et )?combien (?:il |elle )(?:a |en a )?(?:fait|vendu|encaisse)",
    ),
    dite: /^(?:quel|quelle|qui) (?:est (?:le |la |mon |ma )?(?:meilleure? )?)?(?:serveu\w*|vend)/,
    question: (_, d) => d,
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:peux |peut |le |la |les )*(?:trouver?|acheter?|commander?|prendre) (?:le |la |les )?(?:ou|chez qui|a quel endroit)?(?: pour)? ?(?:moins cher|ailleurs|chez qui)|(?:et )?ou (?:c est |je le trouve |je la trouve |est ce )?(?:le )?moins cher",
    ),
    dite: /(?<= |^)(?:augmente\w*|prix|cher|chere|hausse|monte)(?= |$)/,
    question: (_, d) => {
      const nom =
        /(?<= |^)(?:le |la |les |l |du |des |de la |de l )([a-z]{3,}) (?:a |ont |est |sont |augmente\w*|coute\w*|monte\w*)/.exec(
          d,
        )?.[1];
      return nom ? `qui vend le ${nom} le moins cher` : "trouver le fournisseur le moins cher";
    },
  },
  {
    mots: seule(
      "(?:et )?(?:si )?(?:je |on )(?:ne |n )?(?:peux|peut|arrive|ai) (?:pas|plus)(?: (?:payer|la payer|a payer|l argent|les moyens))?",
    ),
    dite: /(?<= |^)(?:tva|urssaf|impots?|loyer|salaires?|fournisseurs?|factures?|charges|credit|emprunt)(?= |$)/,
    question: "je ne peux pas payer la tva",
  },
  // « Le burger est rentable ? », puis « et si je le passe à 18 euros ? ».
  {
    mots: seule(
      "(?:et )?si (?:je |on )(?:le |la |les )(?:passe|mets|met|vends?|monte|baisse|augmente) a (\\d+(?:,\\d+)?)(?: euros?| €)?",
    ),
    dite: /^(?:est ce que )?(?:le |la |les |mon |ma |l )([a-z]{3,}(?: [a-z]{3,})?) (?:est|sont|me rapporte|rapporte|coute|se vend)(?= |$)/,
    question: (m, d) =>
      `si je passe le ${/^(?:est ce que )?(?:le |la |les |mon |ma |l )([a-z]{3,}(?: (?!est |sont |me |rapporte |coute |se )[a-z]{3,})?)(?= )/.exec(d)![1]} a ${m[1]} euros`,
  },
  {
    mots: seule(
      "(?:et )?(?:j en fais quoi|(?:je |on )(?:en )?(?:fais|fait) quoi(?: avec| de tout ca)?|comment (?:je |on )?(?:l |le |les )?(?:ecouler?|ecoule|vendre|baisser?|reduire)|que faire)",
    ),
    dite: /(?<= |^)(?:trop de|surplus de|plein de) (?:stocks?|marchandises?|produits?)(?= |$)/,
    question: "comment ecouler un stock trop gros",
  },
  // « Quel jour je devrais fermer ? », puis « ça me ferait économiser combien ? » : le jour le plus calme.
  {
    mots: seule(
      "(?:et )?(?:ca (?:me |nous )?(?:ferait|fait|fera) (?:economiser|gagner) combien|(?:j |on )economise(?:rais|rait)? combien|combien (?:j |on |ca )(?:economise\\w*|me ferait economiser)|(?:je |on )(?:gagne|gagnerais|perds|perdrais) (?:quoi|combien))",
    ),
    dite: /^(?:quel jour|quand) .*(?<= )fermer(?= |$)/,
    question: "quel jour je gagne le moins d argent",
  },
  {
    mots: seule(
      "(?:et )?(?:qu est ce que |que )?(?:je |j |on )?(?:change|changer|fais|fait|faire|ameliorer?)(?: (?:quoi|comment))?|(?:et )?comment (?:je |on |faire pour )?(?:change|ameliorer?|reduire|fais|fait|aller plus vite)",
    ),
    dite: /^(?!.* depuis ).*(?<= |^)(?:attente|attendent|lenteur)(?= |$)/,
    question: "comment reduire l attente",
  },
  {
    mots: seule(
      "(?:et )?(?:comment (?:je peux |on peut |faire pour |je fais pour )?(?:les |le |la |en )?(?:reduire|baisser|eviter|jeter moins|limiter|diminuer))",
    ),
    dite: /(?<= |^)(?:invendus?|pertes?|gaspill\w*|jet(?:te|ter|ons)|poubelle)(?= |$)/,
    question: "comment reduire le gaspillage",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:dois |doit )?(?:lui |leur )(?:dois|doit|verser?|payer?|paie|donner?|donne) (?:quoi|combien)|(?:et )?(?:qu est ce que |que )(?:je |on )(?:lui )(?:dois|doit|verse|paie|donne)|(?:et )?(?:son )?solde",
    ),
    dite: /(?<= |^)(?:demission\w*|(?:part|quitte|s en va)(?= |$))/,
    question: "solde de tout compte",
  },
  {
    mots: seule(
      "(?:et )?(?:les clients |ils |on |je )?(?:paient|payent|paie|paye|encaisse|fais|fait) comment|comment (?:je |on |ils |les clients )?(?:paient|payent|encaisser?|paie|fais|fait|faire)",
    ),
    dite: /(?<= |^)(?:terminal|tpe|carte bancaire|lecteur de carte|machine a carte)(?= |$)/,
    question: (_, d) => d,
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:commence|demarre|debute|commencer) (?:par (?:quoi|ou)|ou|comment)|par (?:quoi|ou) (?:je |on )?commence\\w*",
    ),
    dite: /(?<= |^)(?:changer (?:de |la |ma )carte|nouvelle carte|refaire (?:la |ma )carte)(?= |$)/,
    question: (_, d) => d,
  },
  {
    mots: seule(
      "(?:et )?(?:(?:je |on )(?:fais|fait|mets|met|range) (?:quoi |ou )?(?:du |le |ce |avec le |avec ce )?(?:papier|arret|certificat|document)(?: ou)?|(?:je |on )(?:l |le )?(?:envoie|garde|declare)(?: a qui| ou| combien de temps)?|a qui (?:je |on )(?:l |le )?envoie)",
    ),
    dite: /(?<= |^)(?:arret de travail|medecin|arret maladie)(?= |$)/,
    question: "un salarie m a donne son arret de travail",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )?(?:dois |doit )?(?:le |la |les )?(?:paie|paye|payer) (?:le )?(?:double|plus|en plus)|(?:et )?(?:c est |il est |elle est )?(?:paye |payee |payes )?(?:le )?double",
    ),
    dite: /(?<= |^)(?:ferie|1er (?:janvier|mai|novembre)|premier (?:janvier|mai)|14 juillet|15 aout|11 novembre|8 mai|25 decembre|noel|paques|ascension|pentecote|toussaint)(?= |$)/,
    question: (_, d) =>
      /(?<= |^)(?:1er|premier) mai(?= |$)/.test(d)
        ? "le 1er mai est il paye double"
        : "travailler un jour ferie c est paye double",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )(?:les |le |la )?(?:lui )?(?:donne|reverse|partage|rends|verse) (?:comment|a qui|quand)|(?:et )?comment (?:je |on )(?:les |le )?(?:lui )?(?:donne|reverse|partage|verse)",
    ),
    dite: /(?<= |^)pourboires?(?= |$)/,
    question: "les pourboires par carte je les donne comment",
  },
  {
    mots: seule(
      "(?:et )?(?:il (?:me |nous )?(?:reste|manque) (?:combien|quoi)(?: a (?:faire|vendre))?|combien il (?:me |nous )?(?:reste|manque)|(?:ca fait )?combien par jour|par jour (?:ca fait )?combien|ca fait combien par jour)",
    ),
    dite: /(?<= |^)objectif(?= |$)/,
    question: "ou en est mon objectif",
  },
  {
    mots: seule(
      "(?:et )?(?:c est )?(?:a )?qui (?:de )?(?:paie|paye|payer|rembourse|doit payer|va payer)(?: (?:ca|les reparations|la reparation))?",
    ),
    dite: /(?<= |^)(?:casse\w*|abime\w*|raye\w*|degat\w*|fuite|vitre|inond\w*|renverse\w*)(?= |$)/,
    question: (_, d) => d,
  },
  {
    mots: seule(
      "(?:et )?(?:combien de temps|jusqu a quand|pendant combien de temps) (?:je |on |il faut |dois je )?(?:dois )?(?:les |le |la )?(?:garder?|conserver?)|(?:et )?(?:je |on )(?:les )?(?:garde|conserve) combien(?: de temps)?",
    ),
    dite: /(?<= |^)(?:plannings?|du travail|horaires|emargement|pointages?)(?= |$)/,
    question: "combien de temps garder les plannings",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?c est (?:normal|legal|autorise|courant)|(?:et )?(?:je |on )(?:accepte|dois accepter|peux refuser|refuse)",
    ),
    dite: /(?<= |^)fournisseurs?(?= ).*(?<= )(?:paie|paye|payer|paiement|comptant|avance)(?= |$)/,
    question: "un fournisseur demande un paiement a la commande",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?c est obligatoire (?:d avoir |de garder )?(?:une |la |des |les )?(?:cartes?|menus?)(?: en)? papier|(?:et )?(?:il faut |je dois garder )(?:une |la |des )?cartes? papier(?: quand meme)?",
    ),
    dite: /(?<= |^)qr ?code(?= |$)/,
    question: "qr code pour la carte papier",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )(?:lui |les lui |la lui |le lui )(?:envoie|envoies|donne|transmets) comment|(?:et )?comment (?:je |on )(?:lui |les lui |le lui )(?:envoie|envoyer|donne|transmets)",
    ),
    dite: /(?<= |^)(?:comptable|expert comptable|cabinet)(?= |$)/,
    question: "comment envoyer l export au comptable",
  },
  // Tour 112. « Le lait est périmé », puis « je peux le servir en cuisson ? » : jamais le registre du jour.
  {
    mots: seule(
      "(?:et |mais )?(?:est ce que )?(?:je |on )?(?:peux |peut )?(?:quand meme |encore )?(?:le |la |les |l )?(?:quand meme )?(?:servir|utiliser|cuire|cuisiner|garder|congeler|donner|vendre|manger)(?: (?:en cuisson|cuite?s?|a l equipe|quand meme|encore|aujourd hui|en sauce|dans un plat|au personnel|au chien))*|(?:et )?(?:si )?(?:je |on )(?:le |la |les )(?:cuis|cuit|chauffe|fais cuire|fait cuire|congele)(?: bien)?|(?:et )?(?:bien )?cuite?s?",
    ),
    dite: /(?<= |^)(?:perimee?s?|dlc (?:depassee?|passee?)|date (?:depassee?|passee?)|depassee?s?)(?= |$)/,
    question: (_, d) => d,
  },
  {
    mots: seule(
      "(?:et )?(?:je |on |il faut )?(?:dois |doit )?(?:le |la |les |l )?(?:declarer?) (?:comment|ou|quand|a qui)|(?:et )?(?:comment|ou|quand) (?:je |on )?(?:dois )?(?:le |la |les |l )?declarer?|(?:et )?(?:il faut |je fais |je dois faire )(?:une )?(?:dpae|declaration)",
    ),
    dite: /(?<= |^)(?:extras?|embauch\w*|recrut\w*|nouveau salarie|nouvelle salariee|saisonniers?|apprentie?s?|stagiaires?|renfort)(?= |$)/,
    question: (_, d) => (/(?<= |^)extras?(?= |$)/.test(d) ? "declarer un extra" : "ou faire la dpae"),
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:dois |doit )?(?:le |la |les )?(?:paie|paye|payer) (?:combien|comment)|(?:et )?(?:c est |ca coute |ca fait )?combien (?:de l heure|pour la soiree|par heure)?|(?:et )?quel tarif",
    ),
    dite: /(?<= |^)extras?(?= |$)/,
    question: "combien payer un extra",
  },
  {
    mots: seule(
      "(?:et )?(?:du coup |alors )?(?:je |on )(?:fais|fait) quoi|(?:et )?que faire|(?:et )?(?:je |on )(?:le |la )?(?:sanctionne|recadre|lui dis quoi)",
    ),
    dite: /(?<= |^)(?:souvent|toujours|encore|tout le temps) en retard(?= |$)|^(?:les |combien de )?retards(?= |$)/,
    question: "un salarie est souvent en retard que faire",
  },
  {
    mots: seule(
      "(?:et )?(?:comment (?:je |on )?(?:le |la )?(?:fais|fait|faire)|(?:je |on )(?:fais|fait) comment|comment (?:ca marche|s y prendre))",
    ),
    dite: /(?<= |^)inventaire(?= |$)/,
    question: "comment faire un inventaire",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:j ai |on a |il y a |il reste |il me reste )?(?:assez de |encore de la |de la |combien de )(?:places?|tables?)(?: (?:libres?|pour eux|ce jour la|disponibles?))?|(?:et )?(?:ca rentre|je suis complet|on est complet)",
    ),
    dite: /(?<= |^)(?:reserver|reservation|groupe|table pour)(?= |$)/,
    question: (_, d) =>
      `reservations ${/(?<= |^)(?:aujourd hui|demain|ce soir|ce midi|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: (?:soir|midi|prochain))?)(?= |$)/.exec(d)?.[0] ?? "aujourd hui"}`,
  },
  {
    mots: seule(
      "(?:et )?(?:ca |cela )(?:me |nous )?(?:rapporte|ferait|fait|donne|rapporterait) (?:combien|quoi)(?: (?:par mois|en plus|de plus|par an))*",
    ),
    dite: /(?<= |^)si mon (?:ticket|panier) moyen augmente(?= |$)/,
    question: (_, d) => d,
  },
  // Tours 113 et 114.
  {
    mots: seule(
      "(?:et )?(?:sinon )?(?:je )?(?:le |la )?(?:mets?|mettre|vendre|vends) a combien(?: sinon)?|(?:et )?a quel prix(?: sinon)?",
    ),
    dite: /(?<= |^)plats?(?= |$).*(?<= )(?:enlever|retirer|supprimer|carte|arreter)(?= |$)/,
    question: "mes prix sont ils trop bas",
  },
  {
    mots: seule(
      "(?:et )?comment (?:je )?(?:faire|fais|jeter|gaspiller|en jeter|on fait) (?:pour )?(?:moins|mieux|baisser|reduire|en jeter moins)",
    ),
    dite: /(?<= |^)(?:gaspill\w*|pertes?|poubelles?|jete\w*|invendus?)(?= |$)/,
    question: "comment reduire le gaspillage",
  },
  {
    mots: seule(
      "(?:et )?(?:il |elle |on |ils )?(?:va |vont |veut |veulent )?(?:me )?(?:voir|regarde\\w*|controle\\w*|demande\\w*|verifie\\w*) (?:quoi|quels papiers)(?: exactement)?",
    ),
    dite: /(?<= |^)(?:controleu\w+|inspecteurs?|inspection|hygiene|dd ?pp)(?= |$)/,
    question: (_, d) =>
      /(?<= |^)(?:travail|urssaf|impots?|planning\w*|fisc\w*)(?= |$)/.test(d)
        ? d
        : "que regarde un inspecteur de l hygiene",
  },
  {
    mots: seule("(?:et )?(?:ca |cela )?(?:fait )?combien par mois"),
    dite: /(?<= |^)(?:augment\w+|hausse|baisse\w*|monte)(?= |$).* (?:de |d )\d+/,
    question: (_, d) => d,
  },
  {
    mots: seule(
      "(?:et )?(?:ca |cela )?(?:me |nous )?(?:fait|coute) combien (?:par an|a l annee|sur (?:un |l )an(?:nee)?)|(?:et )?(?:par an|sur l annee)",
    ),
    dite: /(?<!(?<= |^)(?:loyer|factures?|electricite|gaz|prix|fournisseurs?|assurances?|abonnements?) (?:\w+ ){0,2})(?<= |^)augmente\w* (?:\w+ ){0,3}(?:de )?\d+ euros?(?= |$)/,
    question: (_, d) =>
      `combien coute une augmentation de ${/(\d+) euros?/.exec(d)?.[1] ?? ""} euros brut par mois sur un an`,
  },
  {
    mots: seule("(?:et )?(?:en|dans la|pour la) cuisine"),
    dite: /(?<= |^)(?:groupe|\d+ (?:personnes|couverts|convives))(?= |$)/,
    question: "combien de personnel en plus pour un groupe",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )?(?:peux|pourrais|pourrait|dois|devrais|peut) fermer (?:a ce moment(?: la)?|a cette heure(?: la)?|la|entre temps)|(?:et )?si je ferme(?: a ce moment| a cette heure)?(?: la)?",
    ),
    dite: /(?<= |^)heures?(?= |$).*(?<= )(?:calmes?|creuses?|faibles?|vides?|morte?s?)(?= |$)/,
    question: "fermer une heure calme",
  },
  {
    mots: seule("(?:et )?(?:de l |par |a l )heure"),
    dite: /(?<= |^)(?:gagne|paye|payee|paie|salaire|touche)(?= |$)/,
    question: (_, d) => d,
  },
  {
    mots: seule("(?:et )?quel jour(?: surtout| le plus| en particulier)?|(?:et )?(?:c etait )?quel jour le meilleur"),
    dite: /(?<= |^)(?:la|cette|ma) semaine(?= |$).*(?<= )(?:bonne|mauvaise|bien|mal|ete)(?= |$)|(?<= |^)(?:bonne|mauvaise) semaine(?= |$)/,
    question: (_, d) =>
      `quel a ete mon ${/mauvais|mal(?= |$)/.test(d) ? "pire" : "meilleur"} jour ${/semaine (?:derniere|passee)/.test(d) ? "la semaine derniere" : "cette semaine"}`,
  },
  {
    mots: seule(
      "(?:et )?si (?:j ai|on a|je fais|j avais) (\\d+) (?:pour ?cent|%) de (?:clients|couverts) (?:en |de )plus",
    ),
    dite: /(?<= |^)(?:prix|tarifs?)(?= |$)/,
    question: (m) => `que se passe t il si je fais ${m[1]} % de ventes en plus`,
  },
  {
    mots: seule("(?:et )?(?:je |on )?(?:risque|encours) quoi|(?:et )?(?:c est )?quoi le risque"),
    dite: /(?<= |^)(?:conflit|disput\w*|parlent plus)(?= |$)/,
    question: (_, d) => d,
  },
  {
    mots: seule("(?:et )?(?:avec les|charges comprises|toutes) charges(?: comprises)?|(?:et )?charge"),
    dite: /(?<= |^)smic(?= |$)/,
    question: "combien coute un salarie au smic",
  },
  {
    mots: seule("(?:et )?en moyenne(?: ca fait combien)?|(?:et )?(?:la |le )?(?:ticket )?moyen(?:ne)?(?: par ticket)?"),
    dite: /(?<= |^)tickets?(?= |$)/,
    question: (_, d) => d,
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )?(?:suis |est )?(?:vraiment )?(?:obligee?|force)(?: de le faire)?|(?:et )?c est obligatoire",
    ),
    dite: /(?<= |^)rembours\w*(?= |$)/,
    question: "un client veut etre rembourse",
  },
  {
    mots: seule("(?:et )?(?:pour )?(?:les |mes )fournisseurs"),
    dite: /(?<= |^)(?:de quoi|assez|peux|pourrai) (?:\w+ ){0,3}(?:payer|regler)(?= |$)/,
    question: "est ce que j ai de quoi payer mes fournisseurs",
  },
  {
    mots: seule(
      "(?:et )?comment (?:j y arrive|y arriver|on y arrive|je fais pour y arriver|faire pour y arriver|je l ameliore|l ameliorer)",
    ),
    dite: /(?<= |^)(?:cout matiere|food cost|et moi|marge|ratio)(?= |$)/,
    question: "mon cout matiere est trop haut que faire",
  },
  {
    mots: seule(
      "(?:et )?(?:combien )?(?:il )?(?:me |nous )?reste(?: t il)? (?:combien )?a (?:faire|vendre)|(?:et )?combien il (?:me |nous )?reste a (?:faire|vendre)",
    ),
    dite: /(?<= |^)(?:jours|temps) .*(?:fin du mois)(?= |$)/,
    question: "objectif du mois",
  },
  {
    mots: seule(
      "(?:et )?(?:c est |c etait |on a fait )?(?:mieux|pire|plus|moins)(?: bien)? que la semaine (?:derniere|d avant|passee)",
    ),
    dite: /(?<= |^)(?:midi|soir)(?= |$)/,
    question: (_, d) =>
      `ventes du ${/(?<= |^)midi(?= |$)/.test(d) ? "midi" : "soir"} hier par rapport a la semaine derniere`,
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )?(?:peux|dois|peut|pourrais) (?:en )?(?:renvoyer|laisser partir|liberer)(?: un| une| quelqu un| une personne)?(?: chez (?:lui|elle|eux))?",
    ),
    dite: /(?<= |^)trop de (?:personnel|monde|gens|serveurs|salaries|cuisiniers)(?= |$)/,
    question: "je renvoie quelqu un plus tot ce soir calme",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:il|elle) (?:a le droit|peut)(?: d| de)?(?: en)? (?:faire|travailler)(?: encore)? plus",
    ),
    dite: /(?<= |^)heures?(?= |$)/,
    question: "combien d heures maximum par semaine",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on |c est moi qui )?(?:dois |doit )?(?:paie|paye|payer|rembourser?) (?:le |son )?(?:pressing|nettoyage|teinturier)",
    ),
    dite: /(?<= |^)(?:renvers\w*|tach\w*|sali\w*)(?= |$)/,
    question: (_, d) => d,
  },
  {
    mots: seule(
      "(?:et )?(?:a partir de combien|a combien(?: de degres)?|quand) (?:je |on |il faut )?(?:dois |doit |faut )?(?:arreter|fermer|s arreter)(?: la cuisine)?",
    ),
    dite: /(?<= |^)(?:chaud|chaleur|canicule|degres)(?= |$)/,
    question: "il fait trop chaud en cuisine 38 degres",
  },
  {
    mots: seule("(?:et )?(?:c est )?qui (?:le |la |l )?(?:paie|paye)(?: ca)?"),
    dite: /(?<= |^)(?:arrets? (?:maladie|de travail)|malade)(?= |$)/,
    question: "qui paie un arret maladie",
  },
  {
    mots: seule(
      "(?:et )?pourquoi (?:ce n est|c est|ce est) (?:pas|que) (?:sur|fiable|certain|precis|partiel|une estimation)",
    ),
    dite: /./,
    question: (_, d) => d,
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:peux |dois |peut )?(?:lui |leur )?(?:donner?|donne|verser?) combien|(?:et )?combien (?:je |on )?(?:peux |dois |peut )?(?:lui |leur )?(?:donner?|verser?|donne)",
    ),
    dite: /(?<= |^)(?:demande|veut|reclame) (?:\w+ )?prime(?= |$)/,
    question: (_, d) => d,
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:ca |cela |c est )(?:va |suffira|suffit|suffisant|suffire)(?: suffire)?(?: pour)? (?:payer )?(?:les |mes )?(?:salaires|paies?|payes?)",
    ),
    dite: /(?<= |^)(?:banque|tresorerie|solde|compte|fin du mois)(?= |$)/,
    question: "est ce que j ai de quoi payer les salaires",
  },
  {
    mots: seule(
      "(?:et )?(?:lesquels|lesquelles|quoi|il veut quoi)(?: exactement| comme (?:chiffres|papiers|documents))?",
    ),
    dite: /(?<= |^)(?:banque|banquier)(?= |$)/,
    question: "quels papiers pour voir la banque",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )(?:lui |leur )?offre (?:quoi|un truc)|(?:et )?(?:je |on )(?:peux |dois )?(?:lui |leur )offrir quoi",
    ),
    dite: /(?<= |^)(?:cliente?s?|table|plat)(?= |$)/,
    question: (_, d) => d,
  },
  // Tour 115. « Qui a encore des heures à faire cette semaine ? », puis « et la semaine prochaine ? » (CA15-216).
  {
    mots: seule("(?:et )?(?:pour )?(la semaine (?:prochaine|derniere|d apres)|cette semaine)"),
    dite: /(?<= |^)(?:heures a faire|ecart au contrat|assez d heures)(?= |$)/,
    question: (m) => `ecart au contrat ${m[1]!.replace("d apres", "prochaine")}`,
  },
  // « Est-ce que mes salariés coûtent trop cher ? », puis « comment je fais pour baisser ? ».
  {
    mots: seule(
      "(?:et )?comment (?:je |on )?(?:fais |fait |faire |peux |peut )?(?:pour )?(?:la |les |le |ca )?(?:baisser|reduire|diminuer)(?: (?:ca|cela|ce cout))?",
    ),
    dite: /(?<= |^)(?:masse salariale|salariee?s?|personnel|equipe|salaires?)(?= |$)/,
    question: "comment baisser la masse salariale sans licencier",
  },
  {
    mots: seule(
      "(?:et )?(?:c etait |c est )?(?:quel jour|un quoi|quel jour de la semaine)(?: (?:de la semaine|c etait))?",
    ),
    dite: /(?<= |^)(?:pires?|meilleure?s?|plus (?:faible|forte?|mauvaise?|grosse?)) (?:journees?|jours?)(?= |$)/,
    question: (_, d) => d,
  },
  {
    mots: seule("(?:et )?(?:c est (?:quoi |laquelle )?)?(?:la |quelle est la )?plus (chere|grosse|elevee|petite)"),
    dite: /^(?!.*(?<= |^)(?:payer|payees?|impayees?|attente|regler|retard|dues?|doit|dois|clients?)(?= |$)).*(?<= |^)factures?(?= |$)/,
    question: (m, d) =>
      `quelle est ma facture la plus ${m[1]} ${/(?<= |^)(?:hier|cette semaine|la semaine derniere|le mois dernier|ce trimestre|cette annee|l annee derniere)(?= |$)/.exec(d)?.[0] ?? "ce mois ci"}`,
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:dois |doit |peux |peut )?(?:les |lui |leur )*(?:payer|recuperer|payees?|recuperees?)(?: (?:ou|et) (?:les |leur )*(?:payer|recuperer|payees?|recuperees?|(?:donner|mettre) en repos))",
    ),
    dite: /(?<= |^)heures? sup\w*(?= |$)/,
    question: "les heures sup sont payees ou recuperees",
  },
  {
    mots: seule(
      "(?:et )?(?:qu est ce qui|qu est ce que|c est quoi qui) (?:ne )?(?:va mal|va pas|ne va pas|cloche|coince)",
    ),
    dite: /(?<= |^)(?:comment va|compte rendu|bilan|resume|point sur)(?= |$)/,
    question: "qu est ce qui ne va pas en ce moment",
  },
  {
    mots: seule("(?:et )?(?:a partir de |pour |c est )?quand"),
    dite: /(?<= |^)(?:probleme|souci|manque\w*) de (?:tresorerie|cash|liquidites?|argent)(?= |$)/,
    question: "quand est ce que je serai a decouvert",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:ca |elle |c est )(?:me )?(?:rapporte|marche|sert(?: a quelque chose)?|vaut le coup|rentable|utile)(?: (?:quelque chose|vraiment|au moins))?",
    ),
    dite: /(?<= |^)(?:pub|publicites?|flyers?)(?= |$)/,
    question: "est ce que la publicite rapporte",
  },
  {
    mots: seule(
      "(?:et )?(?:qu est ce que |quoi |qui )?(?:je |on )?(?:dois |doit )?(?:paie|paye|payer|regler)(?: quoi| qui)? (?:d abord|en premier|en priorite)",
    ),
    dite: /(?<= |^)(?:decouvert|dans le rouge|plus d argent|probleme de tresorerie)(?= |$)/,
    question: "mon compte est a decouvert",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:paie|paye|dois payer) (?:combien |comment )?(?:mon |l |les |mes )?(?:equipe|salaries|gens|serveurs|personnel)(?: combien| comment)?",
    ),
    dite: /(?<= |^)1er mai(?= |$)/,
    question: "comment payer le 1er mai",
  },
  // « Mon chef part dans un mois », puis « comment je le remplace ? » : recruter, et non un absent d'un jour.
  {
    mots: seule(
      "(?:et )?(?:comment |par qui )?(?:je |on )?(?:le |la )?(?:remplace|remplacer)(?: comment)?|(?:et )?(?:comment |par qui )(?:je |on )?(?:fais |fait )?(?:pour )?(?:le |la )?(?:remplace|remplacer)",
    ),
    dite: /(?<= |^)(?:chef|cuisini\w+|serveu\w+|salariee?|second|barman|plongeu\w+)(?= ).*(?<= )(?:demissionne\w*|part (?:dans|bientot|a la fin|fin|en))(?= |$)/,
    question: (_, d) =>
      `comment recruter un ${/(?<= |^)(chef|cuisini\w+|serveu\w+|second|barman|plongeu\w+)(?= |$)/.exec(d)?.[0].replace("chef", "cuisinier") ?? "salarie"}`,
  },
  // « Un client a glissé », puis « et pour l'assurance ? ».
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:dois |doit |fais |fait )?(?:faire |dire )?(?:quoi |comment )?(?:pour |avec |a |je previens )?(?:l |mon |ma |notre )?(?:assurance|assureur)(?: (?:je fais quoi|je dis quoi|quoi))?",
    ),
    dite: /(?<= |^)(?:clients?|clientes?)(?= ).*(?<= )(?:gliss\w*|tombee?s?|blessee?s?|brulee?s?|coupee?s?|chute)(?= |$)/,
    question: "un client blesse prevenir mon assurance",
  },
  // « Mes trois plus gros fournisseurs », puis « et leur part ? » : la réponse porte déjà les parts.
  {
    mots: seule(
      "(?:et )?(?:quelle est )?(?:leurs? (?:part|poids)s?|ca fait quelle part|en pourcentage|en %|ca represente (?:combien|quoi))(?: du total| des achats)?",
    ),
    dite: /(?<= |^)(?:gros|principaux|premiers?) fournisseurs?(?= |$)/,
    question: (_, d) => d,
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:commande|achete|trouve|vais)(?: ca)? (?:ou|chez qui|a qui)|(?:et )?(?:ou|chez qui) (?:je |on )?(?:commande|achete|trouve)(?: ca)?",
    ),
    dite: /(?<= |^)livraisons?(?= ).*(?<= )(?:arrivee?|venue?|recue?|en retard)(?= |$)/,
    question: "mon fournisseur ne livre plus",
  },
  // « Quel mois j'ai le plus dépensé ? », puis « en quoi ? » : le détail par poste, et non la liste des choses à faire.
  {
    mots: seule("(?:et )?(?:en |pour |sur )quoi(?: (?:surtout|principalement))?"),
    dite: /(?<= |^)(?:plus|trop|beaucoup) depense(?= |$)|(?<= |^)depenses?(?= ).*(?<= )plus(?= |$)/,
    question: (_, d) =>
      `mes charges par poste ${/(?<= |^)(?:ce mois ci|le mois dernier|cette annee|l annee derniere|ce trimestre)(?= |$)/.exec(d)?.[0] ?? "cette annee"}`,
  },
  {
    mots: seule(
      "(?:et )?(?:quel est |c est quoi |combien (?:fait|est) )?(?:le mien|le notre|la mienne)(?: (?:il |elle |c )?est (?:de )?(?:combien|comment|bon|bonne|bien))?",
    ),
    dite: /(?<= |^)(cout matiere|food cost|ratio matiere|ticket moyen|masse salariale|seuil de rentabilite)(?= |$)/,
    question: (_, d) =>
      `quel est mon ${/(?<= |^)(?:cout matiere|food cost|ratio matiere|ticket moyen|masse salariale|seuil de rentabilite)(?= |$)/.exec(d)?.[0] ?? "cout matiere"} ce mois ci`,
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )?(?:suis |est )?(?:oblige|obligee|obliges)(?: (?:de |d )(?:faire|agir)(?: (?:quelque chose|quoi))?)?|(?:et )?(?:est ce |c est )(?:obligatoire|oblige)",
    ),
    dite: /(?<= |^)(?:chaud|chaude|chaleur|canicule)(?= |$)/,
    question: (_, d) => d,
  },
  {
    mots: seule("(?:et )?(?:je |on )(?:peux |peut )(?:les |la |le |l )?(?:refuser|dire non|contester|negocier)"),
    dite: /(?<= |^)fournisseurs?(?= ).*(?<= )(?:prix|tarifs?|augment\w*|hausses?)(?= |$)/,
    question: "comment negocier avec un fournisseur",
  },
  // « Je veux augmenter mon chef de 200 € », puis « ça me coûte combien par an ? ».
  {
    mots: seule(
      "(?:et )?(?:ca |cela )?(?:me |nous )?(?:coute(?:ra)?|fait|represente) (?:combien|quoi) (?:par|sur|a l|pour) (?:un |l )?an(?:nee)?|(?:et )?(?:combien )?(?:par|sur) (?:un )?an(?:nee)?",
    ),
    dite: /(?<= |^)augment\w+(?= ).*(?<= )\d+ ?(?:€|euros?)(?= |$)/,
    question: (_, d) => `cout d une augmentation de ${/(\d+) ?(?:€|euros?)/.exec(d)![1]} € par mois sur un an`,
  },
  // Tour 116. « Quelle est ma meilleure semaine ? », puis « j'avais fait combien ? » : la réponse le dit déjà.
  {
    mots: seule(
      "(?:et )?(?:j |on |nous )?(?:avais|avait|avions|ai|a|avons) (?:fait )?combien|(?:et )?(?:ca faisait|c etait|pour) combien|(?:et )?combien(?: j avais fait| on avait fait)",
    ),
    dite: /(?<= |^)(?:pires?|meilleure?s?|plus (?:faible|forte?|mauvaise?|grosse?)) (?:semaines?|mois|journees?|jours?)(?= |$)/,
    question: (_, d) => d,
  },
  {
    mots: seule("(?:et )?(?:je |on )?(?:fais |fait )?(?:comment|quoi)(?: (?:je |on )?(?:fais|fait))?(?: ce jour la)?"),
    dite: /(?<= |^)livre(?:nt)? (?:pas|plus|jamais)(?= |$)/,
    question: (_, d) => d,
  },
  {
    mots: seule("(?:et )?comment(?: (?:je |on )?(?:fais|fait|faire))?"),
    dite: /(?<= |^)inventaires?(?= |$)/,
    question: "comment faire l inventaire",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce qu |est ce que )?(?:il |elle )?(?:depasse|a depasse|est au dessus de|reste dans) (?:son contrat|ses heures|le contrat)",
    ),
    dite: /(?<= |^)(?:heures?|travaille)(?= |$)/,
    question: (_, d) =>
      `heures sup de ${/heures? (?:de |d )?(?:a fait )?([a-z]{3,}) (?:a |fait )/.exec(d)?.[1] ?? "l equipe"} ${/(?<= |^)(?:cette semaine|la semaine derniere|ce mois ci|le mois dernier)(?= |$)/.exec(d)?.[0] ?? "ce mois ci"}`,
  },
  // Tour 117. « Depuis le début de la semaine », puis « et la semaine d'avant à la même date ? » : les mêmes jours.
  {
    mots: seule(
      "(?:et )?(?:pour )?la semaine (?:d avant|derniere|precedente|passee) (?:a la meme date|au meme (?:jour|moment|stade)|a la meme (?:periode|epoque))",
    ),
    dite: /(?<= |^)(?:ca|chiffre|vendu|ventes|fait)(?= |$)/,
    question: "ca de cette semaine par rapport a la semaine derniere",
  },
  // « Combien de clients dimanche ? », puis « et c'était mieux que le dimanche d'avant ? ».
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:c etait |c est |on a fait |j ai fait )?(?:mieux|plus|moins(?: bien)?|pire) (?:que |qu )(?:le |la )?(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche) (?:d avant|precedent|dernier)",
    ),
    dite: /(?<= |^)(?:clients?|couverts?)(?= |$)/,
    question: (m) => `combien de couverts ${m[1]} par rapport au ${m[1]} d avant`,
  },
  {
    mots: seule(
      "(?:et )?(?:est ce qu |est ce que )?(?:il |on |j )?(?:me |nous )?(?:faut|ai besoin de|a besoin de)(?: il)? (?:plus|davantage) de (?:monde|personnel|serveurs)",
    ),
    dite: /(?<= |^)meteo(?= |$)/,
    question: (_, d) =>
      `j ai assez de monde ${/(?<= |^)(?:demain|aujourd hui|ce soir|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?= |$)/.exec(d)?.[0] ?? "demain"}`,
  },
  // Tour 118.
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )?(?:peux |peut )(?:la |le )?(?:renouveler|prolonger)(?: une fois)?",
    ),
    dite: /(?<= |^)(?:periode )?d essai(?= |$)/,
    question: "renouveler la periode d essai",
  },
  {
    mots: seule(
      "(?:et )?(?:quel est |quelle est )?(?:le |la )?plus (?:gros|grosse|grand|grande) (?:groupe|table|reservation)",
    ),
    dite: /(?<= |^)reservations?(?= |$)/,
    question: (_, d) =>
      `quelle est la plus grosse reservation ${/(?<= |^)(?:ce soir|demain|aujourd hui|cette semaine|la semaine prochaine|ce mois ci|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche))(?= |$)/.exec(d)?.[0] ?? ""}`.trim(),
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:lui |leur )?(?:dis|dit|montre|prepare|demande)(?: lui)? quoi|(?:et )?(?:qu est ce que |quoi )?(?:je |on )?(?:lui |leur )?(?:dis|dire|montrer|preparer)",
    ),
    dite: /(?<= |^)(?:banquier|banque)(?= |$)/,
    question: "que montrer a mon banquier",
  },
  // Tour 119.
  {
    mots: seule("(?:et )?(?:ca fait combien |combien )?par jour(?: en moyenne)?|(?:et )?en moyenne par jour"),
    dite: /^(?!.*(?<= |^)(?:seuil|rentab\w*|perdre|gagner|pour|faut|par jour|charges?)(?= |$)).*(?<= |^)(?:couverts|clients)(?= |$)/,
    question: (_, d) =>
      `combien de couverts par jour en moyenne ${/(?<= |^)(?:(?:en |de |d )?(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)|cette semaine|la semaine derniere|le mois dernier|cette annee|l annee derniere)(?= |$)/.exec(d)?.[0] ?? "ce mois ci"}`,
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )?(?:les |la |le )?(?:enleve|retire|supprime|arrete|garde)(?: (?:de la carte|ou pas|quand meme))?",
    ),
    dite: /(?<= |^)(?:desserts?|entrees?|plats?|vins?|cocktails?|boissons?)(?= ).*(?<= )vend(?:ent)? (?:mal|peu|pas)(?= |$)/,
    question: "faut il changer la carte du restaurant",
  },
  {
    mots: seule("(?:et )?(?:pour )?(?:quelles? raisons?|quel motif|quels motifs|pourquoi)"),
    dite: /(?<= |^)(?:absente?s?|absences?)(?= |$)/,
    question: (_, d) => d,
  },
  {
    mots: seule("(?:et )?(?:mes |les )?(trois |deux |cinq |3 |5 |10 )?(?:pires?|moins bons|plus mauvais|plus faibles)"),
    dite: /(?<= |^)meilleure?s? (?:jours?|journees?)(?= |$)/,
    question: (m, d) =>
      `mes ${m[1] ?? ""}pires jours ${/(?<= |^)(?:du mois(?: dernier)?|de la semaine|de l annee|cette semaine|le mois dernier|cette annee)(?= |$)/.exec(d)?.[0] ?? "du mois"}`,
  },
  {
    mots: seule(
      "(?:et )?(?:compare |comparee? |par rapport )(?:a |au |avec )(?:celui d avant|l ete dernier|l ete d avant|l annee d avant|l an dernier)",
    ),
    dite: /(?<= |^)(ete|hiver|printemps|automne)(?= |$)/,
    question: (_, d) => {
      const saison = /(?<= |^)(ete|hiver|printemps|automne)(?= |$)/.exec(d)![1]!;
      return `ca de ${saison === "printemps" ? "du " : "l "}${saison} par rapport a ${saison === "printemps" ? "au " : "l "}${saison} dernier`
        .replace("de du", "du")
        .replace("a au", "au");
    },
  },
  {
    mots: seule(
      "(?:et )?(?:est ce qu )?(?:il (?:me |nous )?|j ai (?:encore )?|on a (?:encore )?)(?:reste )?(?:encore )?de la place(?: ce (?:soir|jour) la)?",
    ),
    dite: /(?<= |^)(?:reserve|reservations?)(?= ).*(?<= )(?:saint sylvestre|nouvel an|noel|reveillon|31 decembre|saint valentin)(?= |$)/,
    question: (_, d) =>
      `reservations du ${/saint valentin/.test(d) ? "14 fevrier" : /noel/.test(d) ? "25 decembre" : "31 decembre"}`,
  },
  // Tour 120. « Quel est le jour le moins rentable ? », puis « je le ferme ? ».
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )(?:dois |peux |devrais )?(?:le |l )?(?:ferme|fermer|arrete|arreter)(?: (?:ce jour la|ou pas))?",
    ),
    dite: /(?<= |^)jour(?: \w+){0,2} (?:moins|plus mauvais|pire|plus faible|plus calme)(?: \w+)?(?= |$)/,
    question: (_, d) => d,
  },
  {
    mots: seule(
      "(?:et )?(?:du coup |alors )?(?:il (?:me |nous )?|j ai |on a )(?:reste(?:ra)?|aurai|aura) (?:quoi|combien)(?: (?:apres|a la fin))?",
    ),
    dite: /(?<= |^)(?:entrees et (?:les |mes |de )?sorties|sorties d argent|a payer|solde|banque|tresorerie)(?= |$)/,
    question: "quel sera mon solde dans 30 jours",
  },
  {
    mots: seule(
      "(?:et )?(?:apres|une fois|sans) (?:la |ma )?tva(?: payee)?|(?:et )?(?:apres|une fois) (?:avoir )?paye (?:la )?tva",
    ),
    dite: /(?<= |^)(?:solde|banque|tresorerie|compte)(?= |$)/,
    question: "quel sera mon solde dans 30 jours",
  },
  {
    mots: seule(
      "(?:et )?(?:il |elle |ils |elles |on |c est )(?:a |ont )?(?:le droit|autorise)(?: de (?:faire )?(?:autant|ca))?",
    ),
    dite: /(?<= |^)(?:heures?)(?= ).*(?<= )(?:semaine|jour|mois)(?= |$)/,
    question: "duree maximale de travail par semaine",
  },
  {
    mots: seule("(?:et )?(?:si |qu est ce que je perds si )(?:j |je |on )(?:l |le )?(?:arrete|ferme|supprime)"),
    dite: /(?<= |^)(?:midi|soir)(?= |$)/,
    question: (_, d) => `qu est ce que je perds si je ferme le ${/(?<= |^)(?:midi|soir)(?= |$)/.exec(d)![0]}`,
  },
  // Tour 127.
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )(?:peux |peut )(?:le |la |les |encore le |encore la )(?:servir|vendre|cuisiner|utiliser|garder)",
    ),
    dite: /(?<= |^)(?:d hier|d avant hier|de la veille|d il y a \w+ jours)(?= |$)/,
    question: "produit d un autre jour a servir ou non",
  },
  {
    mots: seule(
      "(?:et )?(?:ca |il |elle )(?:va )?(?:me |nous )?(?:coutera|coute|couterait|coutera|couter|coutera t il) combien(?: (?:par mois|par an|en tout))?",
    ),
    dite: /(?<= |^)(?:embauch\w*|recrut\w*|coute\w* (?:un |une )?(?:salarie|serveur|cuisinier|commis|plongeur)\w*|ventes pour payer un salarie)(?= |$)/,
    question: "combien me coute un salarie en plus",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:j ai|on a|nous avons) (?:les moyens|de quoi|assez)|(?:et )?je peux me le permettre",
    ),
    dite: /(?<= |^)(?:embauch\w*|recrut\w*|salarie en plus)(?= |$)/,
    question: "est ce que je peux me permettre d embaucher",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:j ai le droit de |je peux |on peut )(?:l |leur |le |les )?(?:interdire|refuser)",
    ),
    dite: /(?<= |^)fum\w+(?= |$)/,
    question: "fumer en terrasse interdit",
  },
  {
    mots: seule("(?:et )?(?:est ce que )?(?:je |on )(?:les |y )(?:fais|fait|suis|est|atteins)"),
    dite: /(?<= |^)(?:equilibre|seuil|rentable)(?= |$)/,
    question: (_, d) => d,
  },
  {
    mots: seule("(?:et )?(?:je |on )(?:dois |doit )?(?:declare|declarer) (?:ca |le |cela )?(?:a qui|ou|comment)"),
    dite: /(?<= |^)(?:malaise|accident|blesse\w*|brule\w*|coupee?|tombee?|chute)(?= |$)/,
    question: "declarer un accident du travail",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce qu )?(?:il |on |je )?(?:faut |doit |dois )?(?:il )?(?:faire |signer )?(?:un |une |des )(?:papiers?|contrats?|conventions?|documents?)(?: (?:pour ca|a signer))?",
    ),
    dite: /(?<= |^)(?:invendus?|don|dons|association)(?= |$)/,
    question: "donner des invendus a une association",
  },
  {
    mots: seule(
      "(?:et )?(?:du coup |donc )?(?:est ce que )?(?:je |on |il )(?:ferais? mieux de |ferait mieux de |vaut mieux |devrais |devrait |dois |doit )?(?:le )?(?:ferme|fermer)(?: ce jour la)?",
    ),
    dite: /(?<= |^)(?:rentable|calme|creux|marche|rapporte)(?= ).*(?<= )(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?= |$)/,
    question: (_, d) =>
      `est ce que je dois fermer le ${/(?<= )(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?= |$)/.exec(d)![0]}`,
  },
  {
    mots: seule("(?:et )?(?:est ce que )?c est (?:si |tres )?(?:grave|embetant|un probleme)"),
    dite: /(?<= |^)pas (?:\w+ ){0,7}releves?(?= |$)/,
    question: "je n ai pas fait un releve de temperature",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on |il faut )(?:dois |doit )?(?:mets|met|mettre|ecris|ecrire|marquer) quoi(?: (?:dessus|dedans))?|qu est ce que je mets dessus",
    ),
    dite: /(?<= |^)factures?(?= |$)/,
    question: "quelles mentions sur une facture",
  },
  {
    mots: seule(
      "(?:et )?(?:meme )?(?:le |la |les )(?:fromages?|beurre|yaourts?|legumes?|charcuterie|sauces?|creme|oeufs?)(?: aussi)?",
    ),
    dite: /(?<= |^)(?:frigo|congelateur|chambre froide|degres)(?= |$)/,
    question: "le frigo est trop chaud je jette tout",
  },
  {
    mots: seule("(?:et )?(?:moi )?(?:je |on |nous )(?:suis|est|sommes) (?:a )?combien(?: moi)?"),
    dite: /(?<= |^)(?:personnel|masse salariale)(?= |$)/,
    question: "ma masse salariale",
  },
  {
    mots: seule(
      "(?:et )?(?:tu |vous )(?:me )?(?:conseilles?|conseillez|proposes?|proposez) (?:combien|quel prix|quoi)",
    ),
    dite: /(?<= |^)prix(?= ).*(?<= )(?:menu|formule|plat|dessert)(?= |$)/,
    question: "comment fixer le prix d un plat",
  },
  // Tour 126.
  {
    mots: seule("(?:et )?(?:jusqu a )?(?:quelle heure|quand)(?: (?:au plus tard|maximum|max))?"),
    dite: /(?<= |^)(?:apprentie?|mineure?|stagiaire)(?= ).*(?<= )(?:soir|nuit|tard)(?= |$)/,
    question: (_, d) =>
      /apprenti/.test(d) ? "un apprenti peut travailler le soir" : "un mineur peut travailler jusqu a quelle heure",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )(?:dois |doit )?(?:previens |prevenir |informer )(?:les |mes |l )?(?:salaries|equipe|employes|clients)",
    ),
    dite: /(?<= |^)(?:cameras?|film\w+|videosurveillance)(?= |$)/,
    question: "je dois prevenir les salaries pour les cameras",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:garde|garder|conserve|conserver) (?:les |ces )?(?:images|videos|enregistrements) (?:pendant )?(?:combien de (?:temps|jours)|longtemps)",
    ),
    dite: /(?<= |^)(?:cameras?|film\w+|videosurveillance)(?= |$)/,
    question: "combien de temps garder les images des cameras",
  },
  {
    mots: seule(
      "(?:et )?(?:on |je |ca )(?:fera|ferai|va faire|vais faire|devrait faire) (?:pareil|autant|mieux|combien)(?: cette annee)?",
    ),
    dite: /(?<= |^)(?:saint sylvestre|reveillon|nouvel an|noel|24 decembre|25 decembre|31 decembre)(?= |$)/,
    question: (_, d) =>
      `combien on va faire le ${/(?<= |^)(?:noel|25 decembre)(?= |$)/.test(d) ? "25" : /(?<= |^)24 decembre(?= |$)/.test(d) ? "24" : "31"} decembre`,
  },
  {
    mots: seule(
      "(?:et )?(?:c est )?(?:quoi |quel est )?(?:le |la )?(?:pire|plus gros|plus grosse|plus jete)(?: produit)?",
    ),
    dite: /(?<= |^)(?:gaspill\w*|pertes?|jete\w*|poubelle)(?= |$)/,
    question: "quel produit je jette le plus",
  },
  {
    mots: seule(
      "(?:et )?(?:j |je |on )(?:appelle|appeler|commande|prends|vais) (?:a |chez )?qui(?: d autre| a la place)?|qui d autre",
    ),
    dite: /(?<= |^)fournisseurs?(?= |$)/,
    question: "quels sont mes fournisseurs",
  },
  {
    mots: seule(
      "(?:et )?(?:il |elle )(?:lui )?(?:en )?(?:lui en )?(?:reste|a encore)(?: combien| encore)?|(?:et )?combien il (?:lui )?en reste|(?:et )?il lui en reste(?: combien)?",
    ),
    dite: /(?<= |^)(?:conges?|vacances)(?= |$)/,
    question: (_, d) => d,
  },
  {
    mots: seule("(?:et )?(?:a |pour )(?:un |une |les |des )(enfants?|femmes? enceintes?|personnes? agees?)"),
    dite: /(?<= |^)(?:steak|viande|saignante?|bleue?|tartare)(?= |$)/,
    question: (m) => `un steak saignant pour un ${m[1]}`,
  },
  {
    mots: seule("(?:et )?(?:est ce que )?(?:ca |c est )(?:me )?(?:rapporte|rentable)(?: (?:combien|quoi))?"),
    dite: /(?<= |^)(?:ouverture|ouvrir)(?= ).*(?<= )(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?= |$)/,
    question: (_, d) =>
      `combien rapporte le ${/(?<= )(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?= |$)/.exec(d)![0]}`,
  },
  {
    mots: seule(
      "et sur (?:les |le |la |l )(?!bieres?|boissons?|nourriture|desserts?|entrees?|plats?|cuisine|vins?)(\\w+)",
    ),
    dite: /(?<= |^)marges?(?= ).*(?<= )sur (?:le |la |les |l )/,
    question: (m) => `ma marge sur le ${m[1]!.replace(/s$/, "")}`,
  },
  {
    mots: seule(
      "(?:et )?(?:est ce qu )?(?:il |elle )(?:verra|voit|pourra voir|peut voir) (?:les |mes |tous les )?(?:salaires|chiffres|comptes|ventes|tout)",
    ),
    dite: /(?<= |^)(?:comptes?|acces|inviter?)(?= |$)/,
    question: "qui peut voir les salaires",
  },
  {
    mots: seule("(?:et )?(?:je |j |on )(?:l )?(?:envoie|envoyer) (?:ca )?a qui"),
    dite: /(?<= |^)(?:paies?|payes?)(?= |$)/,
    question: "envoyer les heures au cabinet de paie",
  },
  {
    mots: seule("(?:et )?(?:je |on )(?:lui dis|le previens|la previens|le dis|fais) (?:quoi|comment)"),
    dite: /(?<= |^)(?:toujours|souvent|encore|tout le temps) en retard(?= |$)/,
    question: "un salarie est toujours en retard",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )(?:peux |peut )(?:le |la )(?:virer|licencier|sanctionner|renvoyer)",
    ),
    dite: /(?<= |^)insulte\w*(?= |$)/,
    question: "comment sanctionner un salarie",
  },
  // Tour 125. « Le plombier a cassé un carreau », « on peut lui retenir ? » : une entreprise (CA15-225).
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:(?:je |on )(?:peux |peut |dois )(?:lui |leur |le |les )?(?:retenir|retirer|deduire|faire payer|faire rembourser|facturer|refuser de payer)(?: (?:sur )?(?:la |sa )facture)?|(?:c est )?qui (?:va |doit )?(?:paie|paye|payer|rembourse|rembourser)|c est a (?:lui|eux) de payer)",
    ),
    dite: /(?<= |^)(?:plombiers?|electriciens?|artisans?|peintres?|depanneurs?|frigoristes?|chauffagistes?|macons?|menuisiers?|technicien\w*|reparateurs?|ouvriers?|prestataires?|societe|entreprise)(?= ).*(?<= )(?:casse\w*|abime\w*|endommage\w*|raye\w*|perce\w*|brule\w*|inonde\w*|fait tomber)(?= |$)/,
    question: (_, d) => d,
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )(?:peux |peut |ai le droit de )(?:lui |le |la )?(?:refuser|dire non)",
    ),
    dite: /(?<= |^)(?:temps partiel|mi temps)(?= |$)/,
    question: "refuser un temps partiel",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )(?:peux |peut )(?:le |la )?(?:renouveler|prolonger|reconduire)(?: (?:son contrat|encore))?",
    ),
    dite: /(?<= |^)(?:contrat|cdd|saisonniere?|extra)(?= |$)/,
    question: "je peux renouveler un cdd",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:la |ma )?banque (?:peut |va )(?:elle )?(?:me |nous |le |tout )?(?:couper|bloquer|arreter|lacher|refuser|supprimer)(?: (?:le |mon )(?:compte|decouvert))?",
    ),
    dite: /(?<= |^)(?:decouvert|dans le rouge)(?= |$)/,
    question: "la banque peut arreter mon decouvert",
  },
  {
    mots: seule(
      "(?:et )?(?:ca |cela )?(?:fait |coute |ferait )?combien par mois(?: (?:sur|pendant) (?:\\d{1,2}) ans)?",
    ),
    dite: /(?<= |^)(?:credit|pret|emprunt\w*)(?= |$)/,
    question: "montant et taux du credit",
  },
  {
    mots: seule(
      "(?:et )?(?:il (?:m |nous )?en reste |ca (?:va )?(?:dure|durer|tient|tenir) |j en ai )(?:pour )?(?:combien de (?:temps|jours)|longtemps)",
    ),
    dite: /(?<= |^)(?:stocks? (?:\w+ ){0,4}vaut|valeur (?:\w+ ){0,3}stocks?|vaut (?:\w+ ){0,3}stocks?)(?= |$)/,
    question: "combien de jours de stock il me reste",
  },
  {
    mots: seule("(?:et )?(?:pour )?(?:les |mes )(?:charges|factures|fournisseurs|loyers?)"),
    dite: /(?<= |^)(?:assez|de quoi)(?= ).*(?<= )(?:payer|regler)(?= |$)/,
    question: "mes charges du mois dernier",
  },
  {
    mots: seule("(?:et )?par table"),
    dite: /(?<= |^)(?:couverts?|clients?)(?= |$)/,
    question: "ticket moyen par table",
  },
  {
    mots: seule("(?:et )?(?:est ce que )?(?:ca |c est )(?:en )?(?:vaut (?:le coup|la peine)|rentable)"),
    dite: /(?<= |^)(?:en |la )(?:livraison)(?= |$)/,
    question: "est ce que la livraison est rentable",
  },
  {
    mots: seule("(?:et )?(?:il |elle )(?:vend|fait|a vendu|a fait) combien"),
    dite: /(?<= |^)(?:meilleure?|pire) (?:vendeu\w+|serveu\w+)(?= |$)/,
    question: (_, d) => d,
  },
  {
    mots: seule(
      "(?:et )?(?:du coup )?(?:j en |on en )(?:commande|rachete|prends|prend) combien|combien (?:j en |on en |en )(?:commande|commander|racheter|prendre)",
    ),
    dite: /(?<= |^)(?:manque|plus) (?:de |d )(?!monde|personnel|temps|place|argent)/,
    question: (_, d) => `combien commander de ${/(?<= |^)(?:manque|plus) (?:de |d )(\w+)/.exec(d)![1]}`,
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:il |elle |ils )(?:peut|peuvent) (?:me |nous )?(?:faire fermer|fermer le (?:restaurant|resto))",
    ),
    dite: /(?<= |^)voisin\w*(?= |$)/,
    question: "un voisin peut faire fermer",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )(?:previens|previent|dois prevenir) qui|qui (?:je |on )(?:previens|previent|dois prevenir)|qui prevenir",
    ),
    dite: /(?<= |^)(?:ferme|fermer|fermons)(?= ).*(?<= )(?:plus tot|avant l heure|ce soir|en avance)(?= |$)/,
    question: "prevenir d une fermeture plus tot",
  },
  {
    mots: seule("(?:et )?(?:je |on )(?:risque|risquons) quoi|qu est ce que (?:je |on )risque|c est grave"),
    dite: /(?<= |^)loyers?(?= ).*(?<= |^)(?:retard|impayee?s?)(?= |$)|(?<= |^)retard(?= ).*(?<= )loyers?(?= |$)/,
    question: "un loyer en retard",
  },
  {
    mots: seule(
      "(?:et )?(?:du coup )?(?:je |on |il faut )(?:en )?(?:garde|garder|mets|met|laisse) combien(?: de plats)?",
    ),
    dite: /(?<= |^)(?:carte|menu)(?= ).*(?<= )(?:longue?|grande?|chargee?|de plats)(?= |$)/,
    question: "ma carte est trop longue",
  },
  {
    mots: seule("(?:et )?jusqu a (?:combien|quel montant)|(?:c est )?combien (?:au )?max(?:imum)?"),
    dite: /(?<= |^)especes(?= |$)/,
    question: (_, d) => d,
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |j |on )?(?:en )?(?:rachete|racheter|change|changer|remplace|remplacer|repare|reparer|le repare|le change|la repare|la change|le remplace|la remplace)(?: un| une)?(?: neuf| neuve)? ou (?:je |j |on )?(?:en )?(?:le |la )?(?:rachete|racheter|change|changer|remplace|remplacer|repare|reparer)(?: un| une)?",
    ),
    dite: /(?<= |^)(?:lave vaisselle|four|frigo|congelateur|hotte|friteuse|machine|piano|clim|plonge)(?= ).*(?<= )(?:morte?|hs|panne|casse\w*|marche|fonctionne|lache)(?= |$)/,
    question: (_, d) =>
      `reparer ou remplacer le ${/(?<= |^)(?:lave vaisselle|four|frigo|congelateur|hotte|friteuse|machine|piano|clim|plonge)(?= |$)/.exec(d)![0]}`,
  },
  // Un livreur ou un fournisseur n'est pas un salarié (CA15-220).
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:(?:je |on )(?:peux |peut |dois )(?:lui |leur |le |les )?(?:faire payer|faire rembourser|facturer|demander (?:un avoir|de payer|de rembourser))|(?:c est )?qui (?:va |doit )?(?:paie|paye|payer|rembourse|rembourser)|c est a (?:lui|eux) de payer)",
    ),
    dite: /(?<= |^)(?:livreu\w+|fournisseurs?|transporteurs?)(?= ).*(?<= )(?:casse\w*|abime\w*|endommage\w*|renverse\w*|ecrase\w*|fait tomber|raye\w*)(?= |$)/,
    question: (_, d) => d,
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )(?:peux |peut |dois )(?:lui |leur |le |les )?(?:retenir|retirer|deduire|faire payer|faire rembourser)(?: (?:sur (?:sa paie|son salaire)))?",
    ),
    dite: /(?<= |^)(?:casse\w*|perdu\w*)(?= |$)/,
    question: "je peux retenir la casse sur le salaire",
  },
  {
    mots: seule(
      "(?:et )?(?:il (?:me |nous )?faut |il (?:me |nous )?faudrait )?combien de (?:couverts|clients|ventes)(?: (?:en plus|de plus))? (?:pour (?:le |la |les |l )?(?:payer|financer|couvrir))",
    ),
    dite: /(?<= |^)\d[\d ]* ?(?:€|euros?|net|brut)(?= |$)/,
    question: (_, d) =>
      `combien de couverts pour gagner ${/(?<= |^)(\d[\d ]*) ?(?:€|euros?|net|brut)(?= |$)/.exec(d)![1]!.trim()} € de plus`,
  },
  {
    mots: seule("(?:et )?(?:de |pour )?l an(?:nee)? (?:d avant|derniere?|passee?|precedente)"),
    dite: /(?<= |^)(?:meilleur|pire|plus gros|plus mauvais) mois(?= ).*(?<= )(?:annee|an)(?= |$)/,
    question: (_, d) =>
      `quel est mon ${/(?<= )(?:pire|plus mauvais) mois/.test(d) ? "pire" : "meilleur"} mois de l annee derniere`,
  },
  // Tour 129.
  {
    mots: seule("(?:et )?(?:sur |pour )?(?:la |ma |les |mes )?(?:cuisine|nourriture|boissons?|bar|desserts?|vins?)"),
    dite: /(?<= |^)marges? (?:\w+ )?(?:sur|des|de) (?:les |mes |la |l )?(?:boissons?|alcools?|vins?|bieres?|desserts?|entrees?|plats|cocktails?|nourriture)(?= |$)/,
    question: "marge sur les plats",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce qu |est ce que )?(?:il |elle )(?:peut|a le droit de) (?:les |en )?(?:poser|prendre)(?: (?:en|au|pour|a|cet|cette|la) .+)?",
    ),
    dite: /(?<= |^)conges?(?= |$)/,
    question: "un salarie choisit il ses dates de conges",
  },
  {
    mots: seule("(?:et )?(?:a|pour|s il a|quand il a|si il a) 1[89] ans(?: (?:il|elle) (?:peut|a le droit).*)?"),
    dite: /(?<= |^)(?:1[4-7] ans|mineure?s?)(?= |$)/,
    question: "un salarie de 18 ans peut travailler la nuit",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:lui |leur )?(?:demande|demander|prends|prendre) (?:combien d |un |quel )(?:acomptes?|arrhes)(?: de combien| combien)?|(?:et )?combien d (?:acomptes?|arrhes)|(?:et )?quel acompte",
    ),
    dite: /(?<= |^)(?:privatis\w*|groupe|mariage|bapteme|seminaire|banquet)(?= |$)/,
    question: "quel acompte demander pour un groupe",
  },
  {
    mots: seule(
      "(?:et )?(?:ca |cela )?(?:me |nous )?(?:coute|coutera|fait) combien (?:par an|a l annee|sur un an|sur l annee)",
    ),
    dite: /(?<= |^)augmentation (?:\w+ ){0,2}\d+ ?(?:€|euros?)/,
    question: (_, d) => `une augmentation de ${/(\d+) ?(?:€|euros?)/.exec(d)![1]} euros coute combien par an`,
  },
  // Tour 130.
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )?(?:(?:le |la |les |l |en )?(?:garde|renvoie|refuse|rends|rend|prends|prend|accepte)(?: tout)?)(?: ou (?:je |on )?(?:(?:le |la |les |l )?(?:garde|renvoie|refuse|rends|rend|prends|jette)))",
    ),
    dite: /(?<= |^)livr\w*(?= ).*(?<= )(?:au lieu|trop|en trop|le double|pas le bon|pas la bonne)(?= |$)/,
    question: "on m a livre un produit au lieu d un autre",
  },
  {
    mots: seule(
      "(?:et )?(?:qu est ce qu |que |quoi )?(?:il |elle |ils |l inspecteur )?(?:va |vont |peut |peuvent )?(?:regarder?|controler?|verifier?|demander?|me demander|vouloir voir)(?: quoi| en premier| exactement)?",
    ),
    dite: /(?<= |^)(?:inspect\w+ du travail|urssaf)(?= |$)/,
    question: "l inspecteur du travail arrive que preparer",
  },
  {
    mots: seule(
      "(?:et )?(?:on |je )(?:fait|fais) (?:comment|quoi)(?: (?:pour |avec )?(?:ce soir|ce midi|le service|la vaisselle|en attendant|maintenant))?|(?:et )?comment (?:on fait|faire|je fais)(?: (?:ce soir|ce midi|en attendant))?",
    ),
    dite: /(?<= |^)(?:lave vaisselle|lave verres?)(?= |$)/,
    question: "laver la vaisselle a la main",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )(?:le |l )?(?:peux |peut )?(?:fais|fait|faire) (?:moi meme|nous memes?|maison|sur place)|(?:et )?(?:si )?(?:je |on )(?:le )?(?:faisais|faisait|fais) (?:moi meme|nous memes?|maison)",
    ),
    dite: /(?<= |^)pain(?= |$)/,
    question: "faire mon pain moi meme",
  },
  {
    mots: seule(
      "(?:et )?(?:pour )?(?:les |mes )?(?:tickets?(?: de caisse| z| de carte)?|z de caisse|factures?|releves? de (?:banque|caisse))",
    ),
    dite: /(?<= |^)(?:garder?|conserver?|archiver?)(?= |$)/,
    question: "combien de temps garder les factures et tickets de caisse",
  },
  {
    mots: seule(
      "(?:et )?(?:si )?(?:je |on )(?:me |se )?(?:trompe|trompait|fais une erreur|fait une erreur)|(?:et )?en cas d erreur",
    ),
    dite: /(?<= |^)(?:sans gluten|allergi\w*|allergenes?|sans (?:lactose|arachides?))(?= |$)/,
    question: "quels risques si je me trompe sur un allergene",
  },
  // « Trop de personnel le mardi ? », puis « j'enlève qui ? » : ce jour-là, et non aujourd'hui.
  {
    mots: seule(
      "(?:et )?(?:je |j |on )(?:enleve|retire|libere|renvoie|mets en repos) (?:qui|lequel|laquelle)|(?:et )?qui (?:j |je |on )?(?:enleve|enlever|retirer?|liberer?)",
    ),
    dite: /(?<= |^)(?:personnel|monde|serveu\w+|equipe|salaries)(?= ).*(?<= )(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?= |$)/,
    question: (_, d) =>
      `qui travaille ${/(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?= |$)/.exec(d)![0]} prochain`,
  },
  {
    mots: seule(
      "(?:et )?(?:pour |avec )?(?:le |la |les |du |des )?(poissons?|fruits de mer|crustaces?|volailles?|poulet|porc|boeuf|agneau)",
    ),
    dite: /(?<= |^)(?:origines?|provenance)(?= |$)/,
    question: (m) => `afficher l origine du ${m[1]}`,
  },
  {
    mots: seule(
      "(?:et )?(?:celui |le salaire )?(?:du |de la |de l |le |la )?(chef|cheffe|second|seconde|commis|plongeur|serveur|serveuse|gerant|barman)",
    ),
    dite: /(?<= |^)salaire (?:du|de la|de l|de|d un|d une) (?:chef|cheffe|second|seconde|commis|plongeur|serveur|serveuse|gerant|barman)(?= |$)/,
    question: (m) => `quel est le salaire du ${m[1]}`,
  },
  {
    mots: seule("(?:et )?(?:combien )?(?:de |d )?(?:deja )?(?:non |pas (?:encore )?)?(?:payees?|reglees?|impayees?)"),
    dite: /(?<= |^)combien (?:de |d )factures?(?= |$)/,
    question: (m) => (/non|pas|impaye/.test(m[0]) ? "combien de factures a payer" : "quelles factures sont payees"),
  },
  {
    mots: seule(
      "(?:et )?(?:ca |cela )?(?:me |nous )?(?:coute(?:ra)? combien|combien (?:ca |cela )?(?:me |nous )?coute(?:ra)?) (?:pour |si je donne |avec )?(\\d+) ?(?:€|euros?)?(?: (?:chacun|par personne|chaque))?",
    ),
    dite: /(?<= |^)primes?(?= |$)/,
    question: (m) => `combien coute une prime de ${m[1]} euros`,
  },
  // Tour 131.
  {
    mots: seule("(?:et )?(?:les |des |mes |pour les )?(?:softs?|boissons? sans alcool|sodas?|sans alcool)"),
    dite: /(?<= |^)alcools?(?= |$)/,
    question: "mes ventes de boissons sans alcool",
  },
  {
    mots: seule(
      "(?:et )?(?:c est |ce sont |ca c est )?(?:qui|lesquels|lesquelles)(?: exactement| alors)?|(?:et )?(?:leurs|les) noms",
    ),
    dite: /(?<= |^)(?:combien|plus de) .*(?<= )\d{2} ?(?:h|heures?)(?= |$)/,
    question: "qui a fait plus de 35 heures cette semaine",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:tu |vous )?(?:(?:en )?(?:connais|connaissez|as|avez|trouves|proposes)|ou (?:en )?trouver) (?:un |d |des )?(?:autres?|moins chers?|mieux)(?: moins chers?)?",
    ),
    dite: /(?<= |^)fournisseurs?(?= |$)/,
    question: "trouver un fournisseur moins cher",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )?(?:peux |peut |puis je )?(?:baisser|reduire|diminuer|couper) (?:les |leurs |des |ses )heures?(?: de (?:l equipe|chacun|tout le monde))?",
    ),
    dite: /(?<= |^)(?:personnel|masse salariale|equipe|salaries?|salaires?)(?= |$)/,
    question: "je peux baisser les heures d un contrat",
  },
  {
    mots: seule(
      "(?:et )?(?:s il |si il |s |si elle |si ca )(?:recommence|continue|refait|le refait|se repete)(?: encore)?",
    ),
    dite: /(?<= |^)(?:en retard|retards?|absente?s?|absences?|avertissement|retirer du salaire)(?= |$)/,
    question: "un salarie toujours en retard",
  },
  {
    mots: seule(
      "(?:et )?(?:de combien )?(?:il |elle )?(?:a |a t il )?(?:bouge|change|evolue|varie|augmente|monte|baisse)(?: de combien)? depuis janvier",
    ),
    dite: /(?<= |^)ticket moyen(?= |$)/,
    question: "evolution du ticket moyen depuis janvier",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:dois |doit |faut |il faut )?(?:prevenir|avertir|appeler|declarer (?:a )?)(?: ca)? ?(?:a )?qui|(?:et )?qui (?:je dois |dois je |faut il |on doit |il faut )?(?:prevenir|avertir|appeler)|(?:et )?(?:je |on )?(?:garde|garder|dois garder) quoi(?: comme preuves?)?|(?:et )?(?:quelles?|quoi comme) preuves?(?: garder)?",
    ),
    dite: /(?<= |^)(?:malades?|intoxi\w*|vomi\w*)(?= ).*(?<= )(?:mange|repas|plat|chez nous|restaurant|huitres?|poisson|viande)(?= |$)|(?<= |^)intoxi\w*/,
    question: "un client a ete malade apres avoir mange",
  },
  {
    mots: seule("(?:et )?(?:la |pour la |ma |sur la |en )terrasse"),
    dite: /(?<= |^)(?:ouvrir|ouvert|fermer|fermeture)(?= ).*(?<= )(?:heure|tard|minuit)(?= |$)/,
    question: "jusqu a quelle heure ouvrir la terrasse",
  },
  {
    mots: seule(
      "(?:l |son |le )?(?:ecole|cfa|centre) (?:m |nous )?(?:a |ont )?(?:appelee?|ecrit|prevenue?|contactee?)|(?:l |le )(?:ecole|cfa) (?:m |nous )?(?:appelle|ecrit)",
    ),
    dite: /(?<= |^)apprentie?s?(?= |$)/,
    question: "mon apprenti rate les cours",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:le |la )?(?:vends|vend|vendre) (?:a )?combien|(?:et )?(?:a )?(?:quel prix|combien)(?: (?:je |on )?(?:le |la )?(?:vends|vend|vendre))",
    ),
    dite: /(?<= |^)(?:coute|cout|revient)(?= ).*(?<= )(?:plat|dessert|entree|menu|formule)(?= |$)/,
    question: "comment fixer le prix d un plat",
  },
  {
    mots: seule(
      "(?:et )?(?:j |je |on )?(?:enleve|retire|supprime|garde|enlever|retirer) (?:quoi|lesquels|quels plats|lequel)",
    ),
    dite: /(?<= |^)(?:carte|menu)(?= ).*(?<= )(?:courte?|longue?|reduire|petite?)(?= |$)|(?<= |^)(?:raccourcir|reduire|alleger) (?:ma |la )?carte/,
    question: "quels sont mes produits les moins vendus",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )?(?:suis |est |sommes )?(?:obligee?s? (?:d |de l |de )?(?:accepter|dire oui)?|peux refuser|peut refuser|dois accepter|dois dire oui)",
    ),
    dite: /(?<= |^)(?:temps partiel|mi temps|80 pour cent)(?= |$)/,
    question: "refuser un temps partiel demande par un salarie",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )?(?:peux |peut |puis je )?(?:le |la |les )?(?:fais|fait|faire) (?:payer|rembourser)(?: (?:par |a |au )?(?:la |le |l )?(?:serveu\\w+|equipe|salariee?|employee?))?",
    ),
    dite: /(?<= |^)(?:sans payer|impayee?)(?= |$)/,
    question: "retenir une perte sur le salaire d un serveur",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )?(?:dois |doit |faut il )?(?:la |le |les )?(?:paie|paye|payer|regle|regler)(?: quand meme| (?:les )?deux| la deuxieme)?",
    ),
    dite: /(?<= |^)facturee?s?(?= ).*(?<= )(?:deux fois|double|trop|en trop|pas recue?s?|non recue?s?)(?= |$)/,
    question: "une facture ne correspond pas a la livraison que faire",
  },
  {
    mots: seule(
      "(?:et )?(?:(?:qui|lesquels|lequel) (?:finit|finissent|se termine|se terminent|s arrete|s arretent)|(?:ils |il |ca )?(?:finit|finissent|se terminent?) quand|jusqu a quand)(?: bientot| en premier)?",
    ),
    dite: /(?<= |^)cdd(?= |$)/,
    question: "quels cdd finissent bientot",
  },
  // Tour 132.
  {
    mots: seule(
      "(?:et )?(?:pour )?(?:combien de (?:jours|temps)|(?:je |on )?(?:dois |doit )?(?:le |la )?(?:payer?|paye)|(?:il |elle |c )?est (?:il |elle )?payee?|sans salaire|la procedure)",
    ),
    dite: /(?<= |^)(?:mise?|mettre) (?:\w+ )?a pied(?= |$)/,
    question: "mise a pied disciplinaire",
  },
  {
    mots: seule("(?:et )?comment (?:je |on )?(?:peux |peut )?(?:les |la |le )?(?:reduire|baisser|diminuer|negocier)"),
    dite: /(?<= |^)(?:frais bancaires?|commissions? (?:cb|carte|bancaires?))(?= |$)/,
    question: "reduire mes frais bancaires",
  },
  {
    mots: seule(
      "(?:et )?(?:qui (?:le |la |les )?(?:paie|paye|indemnise)|(?:je |on )?(?:dois |doit )?(?:le |la )?(?:payer?|paye)|(?:il |elle )?est (?:il |elle )?payee?)",
    ),
    dite: /(?<= |^)(?:arret|certificat) (?:maladie|medical|de travail|de \d)/,
    question: "qui paie un salarie en arret maladie",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:le |la )?(?:remplace|remplacer|remplacerait) par qui|(?:et )?qui (?:peut |pourrait |va )?(?:le |la )?remplacer?",
    ),
    dite: /(?<= |^)(?:arret|certificat) (?:maladie|medical|de travail|de \d)/,
    question: "qui est disponible aujourd hui",
  },
  {
    mots: seule(
      "(?:et )?(?:a )?(?:quel prix|combien|quel tarif)(?: (?:je |on )?(?:le |la )?(?:vends|vend|mets|met|facture))?",
    ),
    dite: /(?<= |^)brunchs?(?= |$)/,
    question: "comment fixer le prix d un menu",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:ca |cela )?(?:vaut|vaudrait) (?:le coup|la peine)(?: de (?:rester ouvert|fermer|ouvrir))?",
    ),
    dite: /(?<= |^)(?:entre )?\d{1,2} ?h(?:eures?)?(?= |$).*(?<= )\d{1,2} ?h(?:eures?)?(?= |$)/,
    question: "raccourcir l ouverture du restaurant",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:le |la )?(?:trouve|trouver|recupere|obtiens|demande) (?:ou|comment)|(?:et )?ou (?:je |on )?(?:le |la )?(?:trouver?|recuperer?|demander?)",
    ),
    dite: /(?<= |^)kbis(?= |$)/,
    question: "ou obtenir un kbis",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )?(?:(?:lui |leur )?fais|fait|peux faire|accorde) (?:un |une )(?:prix|remise|tarif|reduction)",
    ),
    dite: /(?<= |^)(?:entreprise|societe|groupe|bureau|chantier)(?= |$)/,
    question: "faire une remise a une entreprise",
  },
  {
    mots: seule(
      "(?:et )?(?:elle |il |ca )?(?:finit|se termine|expire|s arrete|dure) (?:quand|jusqu a quand)|(?:et )?jusqu a quand",
    ),
    dite: /(?<= |^)assurances?(?= |$)/,
    question: "quand finit mon assurance",
  },
  {
    mots: seule("(?:et )?(?:qui |il )?(?:me |nous )?(?:rembourse|paie|paye)(?: qui| le plat| la commande)?"),
    dite: /(?<= |^)livreurs?(?= |$).*(?<= |^)(?:uber\w*|deliveroo|plateforme)(?= |$)|(?<= |^)livreurs? (?:uber\w*|deliveroo)/,
    question: "le livreur uber n est pas venu",
  },
  {
    mots: seule(
      "(?:et )?(?:ca |cela |elle |ils? )?(?:represente|rapporte|pese|fait|me rapporte)(?: \\w+)? combien|(?:et )?combien (?:ca |cela )?(?:represente|rapporte)",
    ),
    dite: /(?<= |^)(?:uber(?: eats)?|deliveroo|just eat|plateformes?)(?= |$)/,
    question: "combien je vends avec uber eats",
  },
  {
    mots: seule("(?:et )?(?:le |la |il |elle )?(?:client\\w* )?(?:l |en |a |tout )*(?:mangee?|avale|goute|fini)"),
    dite: /(?<= |^)(?:pas|mal) (?:assez )?cuite?s?(?= |$)/,
    question: "un client a mange un plat pas cuit",
  },
  {
    mots: seule("(?:et )?(?:est ce que )?(?:c est|ca serait|ce serait|ca peut etre) rentable"),
    dite: /(?<= |^)(?:homards?|langoustes?|truffes?|caviar|foie gras|wagyu)(?= |$)/,
    question: "proposer du homard a la carte",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )?(?:peux |peut )?(?:le |les |lui )?(?:confisque|confisquer|prendre)(?: son telephone)?",
    ),
    dite: /(?<= |^)(?:telephones?|portables?)(?= |$)/,
    question: "confisquer le telephone d un salarie en service",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )?(?:peux |peut |dois |doit )?(?:rester ouverte?|reste ouverte?|fermer?)(?: pendant)?",
    ),
    dite: /(?<= |^)(?:repeindre|peinture|travaux|renover|refaire)(?= |$)/,
    question: "fermer le restaurant pour des travaux",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )?(?:dois |doit |peux |peut )?(?:refuse|refuser)(?: du monde| des gens| des clients| des tables)?",
    ),
    dite: /(?<= |^)(?:trop de (?:reservations?|monde|clients?)|complete?)(?= |$)/,
    question: "refuser des clients salle complete",
  },
  {
    mots: seule(
      "(?:et )?(?:je |j |on )?(?:l |leur |lui )?(?:offre|offrir|donne|propose) quoi|(?:et )?quoi (?:offrir|proposer)",
    ),
    dite: /(?<= |^)(?:se plai\w+|plainte|attente|attend\w*|mecontente?s?|froid)(?= |$)/,
    question: "un client attend depuis trop longtemps",
  },
  {
    mots: seule("(?:et )?(?:j |on )?(?:accepte|accepter|dis oui|prends|dois accepter|dois dire oui)"),
    dite: /(?<= |^)fournisseurs?(?= |$).*(?<= |^)(?:comptant|escompte|remise)(?= |$)/,
    question: "fournisseur remise paiement comptant",
  },
  {
    mots: seule(
      "(?:et )?comment (?:je |on )?(?:fais|fait|faire)(?: (?:ca|cela))?(?: (?:dans|sur|en|avec) (?:la |ma )?caisse)",
    ),
    dite: /(?<= |^)rembourser(?= |$)/,
    question: "rembourser un client dans la caisse",
  },
  {
    mots: seule(
      "(?:et )?(?:c est |est ce |est ce que c est )?(?:grave|genant|un probleme|dangereux)(?: (?:pour|avec) (?:des |les |mes )?(?:bieres?|sodas?|boissons?|vins?|jus|coca))",
    ),
    dite: /(?<= |^)\d{1,2}(?: degres?)?(?= |$)/,
    question: "des bieres tiedes sont dangereuses",
  },
  // Tour 133.
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:fais |fait |peux )?(?:quoi |comment )?(?:pour )?(?:le )?(?:verifie|verifier)(?: comment)?",
    ),
    dite: /(?<= |^)(?:ribs?|iban|coordonnees bancaires)(?= |$)/,
    question: "verifier le nouveau rib d un fournisseur",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )?(?:dis |reponds |dois dire |dois )?(?:oui|non|accepte|accepter|refuse|refuser)",
    ),
    dite: /(?<= |^)(?:influenceu\w+|blogu\w+)(?= |$)/,
    question: "un influenceur demande un repas gratuit",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:ca |cela )?(?:vaut|vaudrait) (?:le coup|la peine)(?: (?:d ouvrir|de rester ouvert|de fermer|d etre ouvert))?",
    ),
    dite: /(?<= |^)(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche) (soir|midi)(?= |$)/,
    question: (_, d) => {
      const [, jour, quand] = /(?<= |^)(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche) (soir|midi)(?= |$)/.exec(
        d,
      )!;
      return `est ce que ca vaut le coup d ouvrir le ${jour} ${quand}`;
    },
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:lui |leur )?(?:explique|apprends|apprend|forme|montre|expliquer|apprendre|former)(?: (?:l |la |le |les )?(?:hygiene|regles|travail|recettes?|securite))?(?: comment)?|(?:et )?comment (?:je |on )?(?:lui |leur )?(?:explique|apprends|apprendre|expliquer|former)(?: .{1,20})?",
    ),
    dite: /(?<= |^)parle\w* (?:pas |mal |peu )(?:bien )?(?:le )?francais(?= |$)/,
    question: "un salarie ne parle pas francais",
  },
  {
    mots: seule(
      "(?:et )?(?:de )?combien (?:de (?:moins|plus) )?(?:par rapport (?:au|a)|que le|contre le) (?:le )?(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)",
    ),
    dite: /(?<= |^)quel jour(?= |$)/,
    question: "ventes par jour de la semaine",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:dois |doit |faut )?(?:prevenir|prevenu|prevenir le proprietaire|resilier|renouveler|partir) (?:quand|combien de temps avant)|(?:et )?(?:je dois )?(?:prevenir|m y prendre) (?:quand|combien de temps (?:avant|a l avance))|(?:et )?quand (?:je |on )?(?:dois |doit )?(?:prevenir|renouveler)",
    ),
    dite: /(?<= |^)bail(?= |$)/,
    question: "renouveler mon bail quand prevenir",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:dois )?(?:declare|declarer|fais|faire) (?:quoi|comment)|(?:et )?(?:qu est ce que |quoi )(?:je |on )?(?:declare|dois declarer|declarer)",
    ),
    dite: /(?<= |^)accident(?= |$).*(?<= |^)(?:venant|allant|trajet|route|chemin|rentrant)(?= |$)/,
    question: "declarer un accident de trajet",
  },
  {
    mots: seule(
      "(?:et )?(?:j |on |je |il faut )?(?:en )?(?:commande|commander|prevois|prevoir|achete|acheter|faut)(?: en)? combien(?: .{1,25})?",
    ),
    dite: /(?<= |^)champagnes?(?= |$)/,
    question: "combien de champagne commander",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )?(?:dois |doit )?(?:les |l equipe |les salaries )?(?:payer?|paye|sont payes)(?: l equipe| les salaries)? (?:plus|double)(?: cher)?",
    ),
    dite: /(?<= |^)(?:25 decembre|noel|1er janvier|jour de l an|ferie)(?= |$)/,
    question: "un jour ferie est paye double",
  },
  {
    mots: seule(
      "(?:et )?(?:c est |elle est |ca doit etre |je dois la |je la )?(?:declaree?|declarer|declare|imposable|soumise? a cotisations)(?: aux? impots?| a l urssaf)?",
    ),
    dite: /(?<= |^)primes?(?= |$)/,
    question: "une prime est declaree",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:la |l )?(?:jette|jeter|mets|vide|evacue) ou|(?:et )?ou (?:je |on )?(?:la |l )?(?:jette|jeter|mettre|vider)",
    ),
    dite: /(?<= |^)huile(?= |$)/,
    question: "ou jeter l huile usagee",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce )?(?:c est |que c est )?(?:obligatoire|une obligation)(?: de (?:la |le |les )?nettoyer?)?",
    ),
    dite: /(?<= |^)hottes?(?= |$)/,
    question: "nettoyage de la hotte obligatoire",
  },
  {
    mots: seule("(?:et )?(?:la |quelle est la )?(?:plus (?:vieille|ancienne))(?: (?:date|est))*(?: de)?(?: quand)?"),
    dite: /(?<= |^)factures?(?= |$)/,
    question: "la facture la plus ancienne a payer",
  },
  {
    mots: seule(
      "(?:et )?(?:pour )?(?:un |une |les |des |mon )?(?:mineure?s?|apprentie?s?(?: mineure?s?)?|moins de 18 ans|jeune de 1[67] ans)",
    ),
    dite: /(?<= |^)pauses?(?= |$)/,
    question: "pause d un salarie mineur",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:perds|perd|perdrais|perdrait|gagne|fais|rapporte) combien|(?:et )?combien (?:je |on )?(?:perds|perd|perdrais|perdrait)",
    ),
    dite: /(?<= |^)(?:arrete|arreter|stopper|abandonner)(?= |$).*(?<= |^)(midi|soir)(?= |$)/,
    question: (_, d) => `combien je fais le ${/(?<= )soir(?= |$)/.test(d) ? "soir" : "midi"}`,
  },
  {
    mots: seule(
      "(?:et )?(?:ca |cela )?(?:me |nous )?(?:coute|prend|prennent) combien(?: (?:de|en) (?:commissions?|frais))?|(?:et )?combien (?:de|en) (?:commissions?|frais)",
    ),
    dite: /(?<= |^)(?:tickets? resto\w*|titres? resto\w*|tickets? restaurants?)(?= |$)/,
    question: "commission des emetteurs de titres",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:le |la )?(?:loue|louer|achete|acheter)(?: ou (?:je |j |on )?(?:l |le |la )?(?:loue|louer|achete|acheter))",
    ),
    dite: /(?<= |^)(?:fours?|frigos?|congelateurs?|lave vaisselle|friteuses?|trancheuse|machine)(?= |$)/,
    question: "louer ou acheter du materiel",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:dois )?(?:previens|previent|prevenir|annonce|annoncer) (?:l equipe |les salaries |les employes )?(?:quand|combien de temps avant)|(?:et )?quand (?:je |on )?(?:dois )?(?:previens|prevenir) (?:l equipe|les salaries)",
    ),
    dite: /(?<= |^)(?:fermee?|fermer|ferme|fermeture)(?= |$)/,
    question: "prevenir l equipe d une fermeture",
  },
  {
    mots: seule("(?:et )?(?:ca |cela )?(?:fait |donne )?combien (?:par|sur|en) (?:an|annee|un an)"),
    dite: /(?<= |^)loyer(?= |$).*(?<= |^)(?:augment\w*|monte\w*)(?= |$).*%/,
    question: (_, d) => d,
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:il |elle |je |on )?(?:peut |peux |pourra |pourrais )?(?:reprendre|continuer|retravailler|revenir)(?: (?:a travailler|le travail|le service|quand))?",
    ),
    dite: /(?<= |^)(?:s est|vient de se|me suis|a) (?:\w+ )?(?:coupee?|couper|brulee?|bruler|entaillee?|ouverte?|tranchee?|ebouillantee?|blessee?)(?= |$)/,
    question: (_, d) =>
      /^(?:(?:\w+ ){1,3}s est|je me suis) coupee?(?: (?:au|a la|le|la) (?:doigt|main|pouce|index))?$/.test(d)
        ? "reprendre le service apres une petite coupure simple"
        : "reprendre apres une blessure",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:l |le |la |les )?(?:ecoule|vends|vend|vendre|ecouler) comment|(?:et )?comment (?:je |on )?(?:l |le |la |les )?(?:ecoule|vends|vend|vendre|ecouler)",
    ),
    dite: /(?<= |^)trop de (?:stock|vins?|bouteilles?)(?= |$)/,
    question: "ecouler un stock trop gros",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:c est |il est |ca fait )?(?:trop|beaucoup|trop cher|cher|normal|eleve|trop eleve)(?: pour moi| pour un restaurant)?",
    ),
    dite: /^(?!.*(?<= )(?:represente|pese|chiffre|ca|pour cent|pourcent\w*|part|cher)(?= |$)).*(?<= |^)loyer(?= |$)/,
    question: "mon loyer est trop cher",
  },
  // Tour 134.
  {
    mots: seule("(?:et )?si (?:je |on )ferme(?: ce jour(?: la)?)?"),
    dite: /(?<= |^)quel jour .*(?<= |^)(?:perds?|perd|moins d argent|deficit\w*)(?= |$)/,
    question: "fermer mon jour le plus faible",
  },
  {
    mots: seule(
      "(?:et )?(?:si je |je )?(?:lui |leur )?(?:donne |verse |fais )?(?:plutot )?une prime(?: a la place| plutot| a cote)?|(?:et )?une prime (?:c est|ce serait) mieux",
    ),
    dite: /(?<= |^)augment\w*(?= |$)/,
    question: "une prime au lieu d une augmentation",
  },
  {
    mots: seule(
      "(?:et )?(?:sinon )?(?:je |on )?(?:decale|repousse|retarde|paie|paye) (?:quoi|lesquelles?|qui)(?: en premier| d abord)?(?: sinon)?",
    ),
    dite: /(?<= |^)(?:a payer|assez|en banque|fournisseurs?)(?= |$)/,
    question: "decaler le paiement d une facture",
  },
  {
    mots: seule("(?:et )?(?:est ce que )?(?:c est |il est |elle est |il reste )?(?:encore |toujours )?sous garantie"),
    dite: /(?<= |^)(?:lave vaisselle|frigos?|refrigerateur|fours?|friteuse|congelateur|chambre froide|trancheuse|plancha|hotte|machine a cafe|climatisation)(?= |$)/,
    question: (_, d) =>
      `mon ${/(?<= |^)(?:lave vaisselle|frigos?|refrigerateur|fours?|friteuse|congelateur|chambre froide|trancheuse|plancha|hotte|machine a cafe|climatisation)(?= |$)/.exec(d)![0]} est encore sous garantie`,
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )(?:peux |peut )?(?:le |la |l )?(?:remplacer|remplace|embaucher(?: quelqu un)?)(?: par (?:quelqu un|un cdd|un extra))?",
    ),
    dite: /(?<= |^)(?:ne vient plus|n est pas venue?|sans nouvelles?|abandon\w*|disparue?)(?= |$)/,
    question: "remplacer un salarie apres un abandon de poste",
  },
  {
    mots: seule(
      "(?:et )?(?:ils? |on |l inspecteur )?(?:regarde(?:nt)?|verifie(?:nt)?|commence(?:nt)? par|controle(?:nt)?) (?:quoi|d abord quoi)(?: en premier| d abord)?",
    ),
    dite: /(?<= |^)(?:inspection|controle (?:d )?hygiene|inspecteur)(?= |$)/,
    question: "inspecteur il regarde quoi en premier",
  },
  {
    mots: seule("(?:et )?(?:je |on )risque(?:s)? quoi|(?:et )?(?:quels? sont )?les risques"),
    dite: /(?<= |^)(?:inspection|controle (?:d )?hygiene|inspecteur)(?= |$)/,
    question: "que risque un restaurant apres un controle d hygiene",
  },
  {
    mots: seule("(?:et )?(?:est ce que )?(?:j ai|on a) (?:les moyens|assez d argent|l argent)(?: pour)?"),
    dite: /(?<= |^)(?:ouvrir|racheter|reprendre) .*(?<= |^)(?:restaurant|local|affaire)(?= |$)/,
    question: "combien j ai en banque",
  },
  {
    mots: seule("(?:et )?(?:est ce que )?(?:je |on |il faut )(?:dois |doit )?(?:les )?declarer?(?: aux impots)?"),
    dite: /(?<= |^)pourboires?(?= |$)/,
    question: "les pourboires sont imposes",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )?(?:peux |peut |dois |doit )?(?:garder |jeter |servir )?(?:les |des |mes )?(?:legumes?|fruits?|salades?)",
    ),
    dite: /(?<= |^)(?:frigos?|chambre froide|refrigerateur)(?= |$).*(?<= |^)(?:pannes?|lachee?|arretee?|coupee?|marche plus)(?= |$)|(?<= |^)panne .*(?:frigo|chambre froide)/,
    question: "garder les legumes apres une panne de frigo",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )?(?:peux |peut |dois |doit )?(?:garder |jeter |servir )?(?:la |le |les |des |mes |ma )?(?:viandes?|poissons?|volailles?|poulets?|cremes?|laitages?|fromages?|oeufs?|charcuterie|sauces?)",
    ),
    dite: /(?<= |^)(?:frigos?|chambre froide|refrigerateur)(?= |$).*(?<= |^)(?:pannes?|lachee?|arretee?|coupee?|marche plus)(?= |$)|(?<= |^)panne .*(?:frigo|chambre froide)/,
    question: "garder la viande apres une panne de frigo",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:j ai le droit de |je peux |on peut )(?:l |le |la )?(?:obliger|forcer|imposer)(?: quand meme)?",
    ),
    dite: /(?<= |^)refuse .*dimanche(?= |$)/,
    question: "un salarie refuse de travailler le dimanche",
  },
  {
    mots: seule("(?:et )?il (?:ne |n )?(?:revient pas|est pas revenu|est jamais revenu|appelle pas|revient jamais)"),
    dite: /(?<= |^)oublie\w* (?:son|sa|ses|un|une)(?= |$)/,
    question: "un client a oublie son sac",
  },
  {
    mots: seule(
      "(?:et )?(?:il |elle |ils )(?:a |ont )?(?:appele|prevenu|appelle|appellent) (?:la police|les gendarmes|les flics)|(?:et )?la police est (?:venue|passee|la)",
    ),
    dite: /(?<= |^)voisins?(?= |$).*(?<= |^)(?:bruit|musique|terrasse|tapage)(?= |$)/,
    question: "un voisin a appele la police pour le bruit",
  },
  {
    mots: seule("(?:et )?(?:du coup )?(?:je |on )(?:fais|fait|dois faire) quoi"),
    dite: /(?<= |^)(?:pas pointe|oublie\w* (?:de |son )point\w*)(?= |$)/,
    question: "un salarie ne pointe pas",
  },
  {
    mots: seule(
      "(?:et )?(?:il |elle )(?:veut|voudrait|demande a) (?:tout |tous |les |toutes )(?:\\w+ ){0,4}(?:aout|juillet|d un coup|en meme temps)",
    ),
    dite: /(?<= |^)(?:conges?|vacances)(?= |$)/,
    question: "un salarie veut prendre tous ses conges en aout",
  },
  // Tour 135.
  {
    mots: seule("(?:et )?(?:est ce que )?(?:c est |ce serait |ca peut etre )?(?:dangereux|grave|risque|un danger)"),
    dite: /(?<= |^)(?:odeurs?|sent bizarre|sent mauvais|pue)(?= |$)/,
    question: "une odeur bizarre dans la cuisine",
  },
  {
    mots: seule(
      "(?:et )?(?:comment |quand )?(?:je |on )?(?:lui |leur )?(?:annonce|dis|previens|ecris|dit)(?: comment| quoi| quand)?|(?:et )?comment (?:lui |leur |le )?(?:annoncer|dire|prevenir)",
    ),
    dite: /(?<= |^)(?:changer|quitter|arreter) .*(?<= |^)fournisseur(?= |$)/,
    question: "annoncer a un fournisseur que je le quitte",
  },
  {
    mots: seule(
      "(?:et )?(?:mais )?(?:il |elle |le client )(?:a |ne |n )?(?:oublie|connait pas|a pas|sait pas|retrouve pas) (?:son |le |de )?(?:numero(?: de)? )?(?:siret|siren|numero de tva|tva)",
    ),
    dite: /(?<= |^)facture(?= |$)/,
    question: "le client a oublie son siret pour la facture",
  },
  {
    mots: seule(
      "(?:et )?(?:mais )?(?:le client|la cliente|les clients|il|elle|ils) (?:n a|n ont|a|ont) (?:pas|plus|rien) ?(?:de |d )?(?:liquide|especes|monnaie|autre carte|cash)?",
    ),
    dite: /(?<= |^)(?:machine a cartes?|tpe|terminal|lecteur de cartes?)(?= |$)/,
    question: "un client ne peut pas payer",
  },
  {
    mots: seule(
      "(?:et )?(?:mais )?(?:ca |elle |il |l huile |la friteuse )?(?:fume|fument|crame|brule|noircit)(?: (?:beaucoup|fort|de plus en plus|encore|toujours|maintenant))*",
    ),
    dite: /(?<= |^)(?:friteuse|huile|four|hotte|plaques?|poele|grill|plancha|toaster|prise)(?= |$)/,
    question: "la friteuse fume",
  },
  {
    mots: seule(
      "(?:et )?(?:par rapport |compare |comparee? )?(?:aux |a mes |a ceux des |chez les |chez mes |et les )(?:voisins?|concurrents?|autres(?: restaurants?)?)(?: du quartier)?",
    ),
    dite: /(?<= |^)(?:carte|prix|menu) .*(?<= |^)(?:chere?s?|eleves?)(?= |$)/,
    question: "quels sont les prix des concurrents",
  },
  {
    mots: seule(
      "(?:et )?(?:comment )?(?:je |on )(?:peux |peut )?(?:le |la )?(?:prouve|prouver|montre|montrer)(?: comment)?",
    ),
    dite: /(?<= |^)facture .*(?<= |^)(?:payee?|reglee?)(?= |$)/,
    question: "prouver que la facture est payee",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )(?:dois |doit |peux |peut )?(?:le |la )?(?:garde|garder|reprendre|prolonger|continuer)(?: avec (?:lui|elle))?(?: encore)?(?: un an)?",
    ),
    dite: /(?<= |^)(?:apprentie?|alternante?) .*(?<= |^)(?:examen|cap|bac|diplome|bts|bp)(?= |$)/,
    question: "mon apprenti a rate son examen",
  },
  {
    mots: seule(
      "(?:mais )?(?:et )?(?:c est |je crois que c est |c est surement |on dirait )?(?:un |une |mon |le )?(?:concurrent|faux avis|faux client|ancien salarie|jaloux)|(?:et )?(?:est ce que )?(?:je |on )?(?:peux |peut |comment )(?:je |le |l |les )?(?:faire )?(?:enlever|supprimer|retirer|effacer)",
    ),
    dite: /(?<= |^)avis(?= |$)/,
    question: "supprimer un faux avis d un concurrent",
  },
  {
    mots: seule(
      "(?:et )?(?:si )?(?:je |on )(?:la |le |l |les )?(?:congele|surgele|mets au congelateur)|(?:et )?(?:est ce que )?(?:je |on )(?:peux |peut )(?:la |le |l |les )?(?:congeler|surgeler)",
    ),
    dite: /(?<= |^)(?:garder|conserver|sauces?|soupes?|plats?|restes?|viande|fait maison)(?= |$)/,
    question: "je peux congeler une sauce",
  },
  {
    mots: seule(
      "(?:et )?(?:mais )?(?:les |mes |des )?clients? (?:se plaignent|ont froid|rale(?:nt)?|veulent partir|gelent)",
    ),
    dite: /(?<= |^)chauffage(?= |$)/,
    question: "les clients ont froid",
  },
  {
    mots: seule("(?:et )?(?:sur |pour )?(?:les |mes )?(entrees|desserts|boissons|vins|cocktails)"),
    dite: /(?<= |^)marges? (?:sur|des|de)(?= |$)/,
    question: (m) => `marge sur les ${m[1]}`,
  },
  // Tour 136.
  {
    mots: seule(
      "(?:et )?(?:du coup )?(?:je |on )(?:corrige|rattrape|fais|arrange|annule)(?: ca| la)? (?:comment|quoi)|(?:et )?comment (?:je |on )?(?:corrige|corriger|rattraper|annuler)(?: ca)?|de \\d+ ?(?:€|euros?)?",
    ),
    dite: /^(?=.*(?<= |^)caisse(?= |$)).*(?<= |^)(?:trompee?|erreur|\d+ ?(?:€|euros?))(?= |$)|^(?:et )?de \d+/,
    question: "corriger une erreur de caisse",
  },
  {
    mots: seule("(?:et )?(?:c est |c etait )?(?:qui|la faute de qui)(?: qui (?:a fait ca|a vole))?"),
    dite: /(?<= |^)(?:trou|manque|ecart|difference) .*(?<= |^)caisse(?= |$)/,
    question: "il manque de l argent dans la caisse",
  },
  {
    mots: seule(
      "(?:et )?(?:elle |il |la cliente |le client )(?:veut|demande|reclame|exige)(?: a ce)?(?: que)? (?:je |on )?(?:paie |paye |rembourse |payer )?(?:le |un )?(?:pressing|nettoyage|remboursement)",
    ),
    dite: /(?<= |^)(?:renverse\w*|tache\w*)(?= |$)/,
    question: "le pressing d un client tache",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:les |mes )?clients? (?:vont |risquent de )?(?:partir|fuir|raler|revenir|accepter)|(?:et )?(?:je |on )?(?:vais |va |risque de )?perdre des clients",
    ),
    dite: /(?<= |^)(?:augmenter|monter|hausse) .*(?<= |^)prix(?= |$)/,
    question: "si j augmente mes prix les clients vont partir",
  },
  {
    mots: seule(
      "(?:et )?comment (?:je |on )?(?:peux |peut )?(?:payer|paie|paye|depenser|depense) moins(?: cher)?|(?:et )?comment (?:la |le )?(?:baisser|reduire|diminuer)",
    ),
    dite: /(?<= |^)(?:electricite|energie|gaz|eau)(?= |$)/,
    question: "baisser ma facture d electricite",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )(?:peux |dois |lui )*(?:mets|donne|fais|mettre|donner|faire)(?: lui)? un avertissement",
    ),
    dite: /(?<= |^)(?:serveu\w+|salariee?|commis|cuisini\w+|equipe|plongeu\w+|barman|chef)(?= |$)/,
    question: "donner un avertissement a un serveur",
  },
  {
    mots: seule(
      "(?:et )?(?:mais )?(?:il |elle )(?:a |est )?(?:deja )?(?:travaille|commence|venue?)(?: hier| ce matin| deux jours| sans)?",
    ),
    dite: /(?<= |^)(?:contrat|dpae|declare\w*)(?= |$)/,
    question: "un extra a travaille sans contrat",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )(?:coupe|reduis|baisse|economise|gratte|enleve) (?:ou|quoi|sur quoi)|(?:et )?(?:ou|sur quoi) (?:je |on )?(?:coupe|couper|reduire|baisser|economiser)",
    ),
    dite: /(?<= |^)(?:masse salariale|personnel|salaires?|equipe)(?= |$)/,
    question: "comment reduire ma masse salariale",
  },
  {
    mots: seule(
      "(?:et )?(?:il manque |il me manque )(?:lesquelles?|quoi|qui)|(?:et )?(?:lesquelles?|quelles? factures?)(?: manquent?| il manque)?",
    ),
    dite: /(?<= |^)factures? .*(?<= |^)(?:arrivee?s?|recues?|manque\w*|toutes?)(?= |$)/,
    question: "quelles factures manquent",
  },
  {
    mots: seule(
      "(?:et )?(?:il |le livreur )(?:refuse|veut pas|ne veut pas)(?: de)? (?:les |la |le )?(?:rentrer|monter|descendre|porter|decharger)(?: .+)?",
    ),
    dite: /(?<= |^)(?:livreur|livraison|cartons?)(?= |$)/,
    question: "le livreur refuse de rentrer les cartons",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )(?:surveille|regarde|controle|suis) quoi(?: a distance| de loin| pendant ce temps)?|(?:et )?comment (?:je |on )?(?:surveille|suis|garde un oeil)(?: a distance| de loin)?",
    ),
    dite: /(?<= |^)(?:vacances|absente?|conges?|pars|voyage)(?= |$)/,
    question: "surveiller mon restaurant a distance",
  },
  {
    mots: seule("(?:et )?(?:en |la |sur la )(?:marge|benefice|rentabilite)(?: aussi)?"),
    dite: /(?<= |^)midi .*(?<= |^)soir(?= |$)|(?<= |^)soir .*(?<= |^)midi(?= |$)/,
    question: "la marge du midi et du soir",
  },
  {
    mots: seule(
      "(?:et )?(?:ca |cela )?(?:me |nous )?(?:coute|revient a|couterait) combien|(?:et )?combien (?:ca )?(?:me )?coute",
    ),
    dite: /(?<= |^)repas du personnel(?= |$)/,
    question: "combien coute un repas du personnel",
  },
  {
    mots: seule(
      "(?:et )?(?:il me faut |il faut )?combien (?:de |d )?(?:ventes?|ca|couverts?|chiffre)(?: en plus)?(?: il me faut| il faut| pour (?:le |la )payer)?|(?:et )?(?:ca fait )?combien de ventes(?: en plus)?",
    ),
    dite: /^(?:salaire minimum|smic)|(?<= |^)(?:embaucher|recruter|prendre) (?:un |une )/,
    question: "combien de ventes pour payer un salarie de plus",
  },
  // Tour 137.
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on |il faut )(?:dois |doit )?(?:le |les |l )?(?:congeler|congele|surgeler)(?: avant| d abord)?|(?:et )?(?:pendant )?combien (?:de temps|d heures)(?: (?:je|on|il faut|faut il) (?:le |la |les )?(?:congel\\w+|surgel\\w+|laisse\\w*))?|(?:et )?a (?:quelle temperature|combien)",
    ),
    dite: /(?<= |^)(?:poissons?|saumons?|thons?|sushis?|sashimis?|ceviches?|daurades?|dorades?|bars?|maquereaux?|harengs?|cabillauds?)(?= |$).*(?<= |^)(?:crue?s?|tartare|carpaccio)(?= |$)|(?<= |^)(?:crue?s?|tartare|carpaccio) (?:de )?(?:poissons?|saumons?|thons?|sushis?|sashimis?|ceviches?|daurades?|dorades?|bars?|maquereaux?|harengs?|cabillauds?)(?= |$)|(?<= |^)(?:sushis?|sashimis?|ceviches?)(?= |$)/,
    question: "servir du poisson cru",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )(?:le |la )?(?:fais|fait|mets|propose|facture) (?:a |ca )?(?:a )?combien(?: par (?:tete|personne))?|(?:et )?(?:a )?(?:combien|quel prix)(?: par (?:tete|personne))?",
    ),
    dite: /(?<= |^)devis(?= |$)/,
    question: "prix d un menu de groupe a proposer par personne",
  },
  {
    mots: seule(
      "(?:et )?(?:un |quel )?acompte(?: de)?(?: combien)?|(?:et )?(?:je |on )(?:demande|prends) (?:un |quel )acompte(?: de combien)?",
    ),
    dite: /(?<= |^)(?:devis|groupe|banquet|mariage)(?= |$)/,
    question: "quel acompte demander pour un groupe",
  },
  {
    mots: seule("(?:et )?(?:sans|avec|apres) (?:la |les |leur |leurs )?commissions?"),
    dite: /(?<= |^)(?:uber\w*|deliveroo|livraisons?|plateformes?|just eat)(?= |$)/,
    question: "commission uber eats",
  },
  {
    mots: seule(
      "(?:et )?(?:qui est |c est qui )?(?:la |le |qui )?(?:est )?(?:la |le )?(?:depuis le plus longtemps|plus anciene?|plus ancienne)",
    ),
    dite: /(?<= |^)(?:salariee?s?|equipe|personnes|cdi|effectif)(?= |$)/,
    question: "qui est le plus ancien dans l equipe",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on |il faut )(?:dois |doit )?(?:payer|paie|paye)(?: quelque chose| la sacem| pour ca)?",
    ),
    dite: /(?<= |^)(?:musique|radio|television|tele|concert)(?= |$)/,
    question: "je dois payer la sacem",
  },
  {
    mots: seule(
      "(?:et )?(?:mais )?(?:ils|elles|il|elle|les clients) (?:sont|est|etaient) (?:deja )?(?:partie?s?|loin)",
    ),
    dite: /(?<= |^)(?:encaisser|facturer|payer|addition)(?= |$)/,
    question: "un client est parti sans payer",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:le |mon )?fournisseur (?:me |nous )?(?:la |le )?(?:rembourse|reprend|echange)(?:ra)?|(?:et )?(?:je |on )(?:me |nous )?(?:fais |fait )?rembourse[r]?",
    ),
    dite: /(?<= |^)bouchonne(?= |$)/,
    question: "le vin bouchonne est rembourse par le fournisseur",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )(?:peux |peut )?(?:le |la )?(?:renvoyer|renvoie|mettre dehors|faire partir)(?: chez (?:lui|elle|eux))?",
    ),
    dite: /(?<= |^)(?:insult\w*|menac\w*|hurle\w*)(?= |$)/,
    question: "un salarie m a insulte",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )(?:les |le )?(?:trouve|recupere|cherche|sors) ou|(?:et )?ou (?:sont ils|je les trouve|les trouver)",
    ),
    dite: /(?<= |^)(?:tickets? z|clotures?)(?= |$)/,
    question: "ou sont mes tickets z",
  },
  {
    mots: seule(
      "(?:et )?comment (?:en |je |on )?(?:avoir|jeter|faire|perdre) moins|(?:et )?comment (?:les |le )?(?:eviter|reduire|baisser)",
    ),
    dite: /(?<= |^)(?:invendus?|pertes?|gaspill\w*|perds|poubelle|jette)(?= |$)/,
    question: "reduire le gaspillage",
  },
  {
    mots: seule(
      "(?:et )?(?:mais )?(?:je |on )(?:n ai |n a |ai |a )?(?:plus|pas) (?:de |assez de )?(?:places?|tables?)|(?:et )?(?:je |on )(?:fais|fait) quoi",
    ),
    dite: /(?<= |^)(?:reserve\w*|reservations?) .*(?<= |^)(?:meme heure|meme table|meme temps)(?= |$)/,
    question: "surbooking",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que |est ce qu )?(?:je |on )(?:peux|peut) (?:servir|ouvrir|travailler)(?: quand meme)?|(?:et )?(?:je |on )(?:fais|fait|sers|sert|cuisine|propose) quoi(?: a manger)?(?: ce soir| ce midi| aux clients)?",
    ),
    dite: /(?<= |^)gaz(?= |$).*(?<= |^)(?:marche|coupe|panne|plus)(?= |$)|(?<= |^)plus de gaz(?= |$)/,
    question: "cuisiner et servir sans gaz",
  },
  {
    mots: seule(
      "(?:et )?(?:je fais |on fait )?comment (?:(?:je|on) (?:fais|fait) )?(?:pour )?(?:descendre|baisser|passer|revenir|arriver|tomber)(?: (?:a|sous|en dessous de) \\d+(?: (?:pour cent|%))?.*)?",
    ),
    dite: /(?<= |^)(?:food cost|cout matiere|matieres?|marchandises)(?= |$)/,
    question: "comment faire baisser le cout des marchandises",
  },
  // Tour 138.
  {
    mots: seule(
      "(?:et )?(?:je |on )(?:peux |peut )?(?:negocie|negocier) (?:comment|quoi)|(?:et )?comment (?:je |on )?(?:peux |peut )?negocier?",
    ),
    dite: /(?<= |^)(?:fournisseurs?|augmente\w* (?:ses|leurs|les) prix|hausses?)(?= |$)/,
    question: "comment negocier avec un fournisseur",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )(?:fais|fait) quoi (?:ce soir|ce midi|pour le service|en attendant|jusque la)|(?:et )?(?:le |la )?(?:reparateur|plombier|depanneur|technicien) (?:vient|passe|arrive) .+",
    ),
    dite: /(?<= |^)(?:lave vaisselle|plonge|vaisselle)(?= |$)/,
    question: "laver la vaisselle a la main",
  },
  {
    mots: seule("(?:et )?le moins|(?:et )?(?:laquelle|lesquelles) (?:se vend(?:ent)? )?le moins"),
    dite: /(?<= |^)boissons?(?= |$)/,
    question: "quelles sont les boissons qui se vendent le moins",
  },
  {
    mots: seule(
      "(?:et )?(?:a )?quel prix (?:je |on )(?:le |la )?(?:vends?|mets?|fais|fait|propose)|(?:et )?(?:je |on )(?:le |la )(?:vends?|mets?|fais|fait|propose) (?:a )?combien",
    ),
    dite: /(?<= |^)(?:reveillon|menu (?:special|unique|de fete)|soiree)(?= |$)/,
    question: "comment calculer le prix d un menu",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )(?:demande|prends?|dois demander|peux demander)(?: un| des)? (?:acomptes?|arrhes)(?: de combien)?|(?:et )?un acompte",
    ),
    dite: /(?<= |^)(?:reveillon|menu (?:special|unique|de fete)|soiree|calculer le prix d un menu)(?= |$)/,
    question: "quel acompte demander pour un groupe",
  },
  {
    mots: seule("(?:et )?(?:apres|une fois) (?:les |la )?(?:salaires?|paies?|payes?)(?: payes?)?"),
    dite: /(?<= |^)(?:salaires?|paies?)(?= |$)/,
    question: "est ce que j ai assez pour payer les salaires",
  },
  {
    mots: seule(
      "(?:et )?(?:c est |ca fait )?(?:combien|quoi) (?:normalement|en general|d habitude|le normal)|(?:et )?(?:c est quoi |quel est )?(?:le |la )?(?:normale?|moyenne|repere)",
    ),
    dite: /(?<= |^)(?:electricite|energie|gaz)(?= |$)/,
    question: "l energie c est quel pourcentage normalement",
  },
  {
    mots: seule(
      "(?:et )?(?:jusqu a|a|au) (?:combien|maximum|max)|(?:et )?(?:c est )?(?:quoi |quel )?(?:le |est le )?(?:maximum|plafond|max)",
    ),
    dite: /(?<= |^)(?:payer|paie|paye) .*(?<= |^)(?:liquide|especes)(?= |$)/,
    question: "payer un extra en liquide",
  },
  {
    mots: seule(
      "(?:et )?comment (?:je |on |j )?(?:encaisse|encaisser|fais payer|fait payer|faire payer)(?: les clients)?|(?:et )?(?:j |on )encaisse comment",
    ),
    dite: /(?<= |^)(?:caisse|wifi|internet|terminal|tpe)(?= |$)/,
    question: "la caisse ne marche plus",
  },
  {
    mots: seule(
      "(?:et )?(?:ca |cela )(?:pue|sent mauvais|sent fort)(?: dehors| devant| derriere)?|(?:et )?(?:j appelle qui|qui appeler|je fais quoi)",
    ),
    dite: /(?<= |^)(?:poubelles?|ordures)(?= |$)/,
    question: "les poubelles n ont pas ete ramassees",
  },
  // Tour 139.
  {
    mots: seule(
      "(?:et )?(?:je |on )(?:le |la |les )?(?:note|ecris|signale|enregistre|marque) ou|(?:et )?(?:je |on )(?:le |la |les )?(?:refuse|renvoie)(?: au fournisseur)?",
    ),
    dite: /(?<= |^)(?:livreur|livree?s?|livraison|recue?s?)(?= |$).*(?<= |^)(?:sent|odeur|pue|abime\w*|pourri\w*|ouverts?|chaud)(?= |$)/,
    question: "refuser une livraison",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )(?:suis|est|sommes) obligee? (?:d accepter|de dire oui|de signer)|(?:et )?(?:je |on )(?:peux |peut |dois )(?:refuser|accepter|dire non)|(?:et )?(?:ca |cela )(?:me |nous )?coute combien",
    ),
    dite: /(?<= |^)rupture conventionnelle(?= |$)/,
    question: "rupture conventionnelle",
  },
  {
    mots: seule(
      "(?:et )?(?:du coup )?(?:je |on )(?:fais |fait )?(?:regle|corrige|change|arrange|comment|quoi)(?: comment| quoi)?(?: pour .+)?|(?:et )?comment (?:je |on )?(?:regler|regle|corriger|corrige|eviter|arranger)(?: ca| le probleme)?",
    ),
    dite: /(?<= |^)(?:salee?s?|fades?|epicee?s?|sel)(?= |$)/,
    question: "trop de sel dans les plats",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce qu )?(?:il |elle )(?:a |en a )?(?:le )?droit|(?:et )?(?:je |on )(?:peux |peut )?(?:refuser|l interdire|dire non|l empecher)",
    ),
    dite: /(?<= |^)(?:deux emplois|(?:deuxieme|second|autre) (?:travail|emploi|boulot|job)|travailler? ailleurs)(?= |$)/,
    question: "cumuler deux emplois",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )(?:peux |peut )?(?:lui )?(?:retire|enleve|coupe|baisse|deduis|retirer|enlever|deduire) (?:de l argent |quelque chose )?(?:du |son |sur (?:son |le )?|de son |le )?(?:salaire|paie|paye)",
    ),
    dite: /(?<= |^)(?:retards?|absent\w*|casse\w*|erreurs?)(?= |$)/,
    question: "retenue sur salaire pour un retard",
  },
  {
    mots: seule(
      "(?:et )?(?:ca |cela )?(?:change|modifie) quoi(?: pour .+)?|(?:et )?(?:il faut |je fais )?(?:quoi|comment)",
    ),
    dite: /(?<= |^)(?:35|39) heures(?= |$)/,
    question: "passer de 39 heures a 35 heures",
  },
  {
    mots: seule("(?:et )?(?:pour |sur |avec )(?:la |une |ma )?terrasse"),
    dite: /(?<= |^)(?:licence|alcool|biere|vin)(?= |$)/,
    question: "autorisation de terrasse",
  },
  {
    mots: seule(
      "(?:et )?(?:pour )?(?:les |mes |le |mon )?(?:frigos?|chambre froide|congelateurs?|congelo)(?: alors| du coup)?|(?:et )?(?:je |on )jette quoi",
    ),
    dite: /(?<= |^)(?:coupure|panne) (?:\w+ )?(?:d electricite|de courant|electrique)(?= |$)|(?<= |^)plus d electricite(?= |$)/,
    question: "coupure de courant et produits froids",
  },
  {
    mots: seule(
      "(?:et )?(?:celui|ceux|lequel|lesquels) (?:qui )?(?:me |nous )?(?:fait|font) perdre(?: de l argent)?|(?:et )?(?:celui|ceux|lequel|lesquels) (?:qui )?(?:me |nous )?(?:rapporte|rapportent) le moins",
    ),
    dite: /(?<= |^)plats?(?= |$)/,
    question: "quels plats rapportent le moins",
  },
  // Tour 140.
  {
    mots: seule(
      "(?:et )?(?:je |on )(?:peux |peut )?(?:augmenter?|monter?) de combien|(?:et )?(?:de )?combien (?:je |on )(?:peux |peut |dois |pourrais )(?:les )?(?:augmenter|monter)",
    ),
    dite: /(?<= |^)prix(?= |$).*(?<= |^)(?:bas|haut|faibles?|augment\w*|bons?)(?= |$)/,
    question: "de combien je peux augmenter mes prix",
  },
  // Tour 141.
  {
    mots: seule(
      "(?:et )?(?:s |si )?(?:il |elle |ils |le client )(?:ne )?(?:refuse(?:nt)? de|veut pas|veulent pas) (?:partir|sortir|s en aller)|(?:et )?s il (?:refuse de|ne veut pas) (?:partir|sortir)",
    ),
    dite: /(?<= |^)clients?(?= |$)/,
    question: "un client refuse de partir",
  },
  {
    mots: seule("(?:et )?(?:jusqu a quelle heure|jusqu a quand|a quelle heure (?:je |on )(?:coupe|arrete|ferme))"),
    dite: /(?<= |^)musique(?= |$).*(?<= |^)(?:terrasse|dehors)(?= |$)|(?<= |^)terrasse(?= |$).*(?<= |^)musique(?= |$)/,
    question: "jusqu a quelle heure la terrasse peut rester ouverte",
  },
  {
    mots: seule(
      "(?:et )?(?:pour |avec )?(?:un |les |le )?(?:chiens?|animal|animaux) (?:guides?|d assistance|d aveugle)",
    ),
    dite: /(?<= |^)(?:chiens?|animal|animaux)(?= |$)/,
    question: "je peux refuser un chien guide",
  },
  // Tour 142.
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:les |mes |un |mon |ils |l )?(?:cuisiniers?|salaries?|serveurs?|equipe|employes?)? ?(?:peuvent |peut |ont le droit de |a le droit de )(?:refuser|arreter|s arreter)(?: de)?(?: travailler| bosser)?",
    ),
    dite: /(?<= |^)(?:degres?|chaleur|chaud|canicule)(?= |$)/,
    question: "droit de retrait",
  },
  {
    mots: seule(
      "(?:et )?(?:comment (?:je |on )?(?:l |la )(?:ameliorer?|augmenter?|monter|remonter)|comment (?:je |on )?(?:fais |fait )?pour (?:l |la )(?:ameliorer|augmenter|remonter))",
    ),
    dite: /(?<= |^)(?:note|avis|etoiles?)(?= |$)/,
    question: "comment ameliorer ma note google",
  },
  {
    mots: seule("(?:et )?(?:est ce que )?(?:je |on )(?:peux |peut |dois |doit )?(?:porter?|deposer?|depose) plainte"),
    dite: /(?<= |^)(?:vol\w*|agress\w*|insult\w*|menac\w*|casse\w*|frapp\w*)(?= |$)/,
    question: "porter plainte",
  },
  {
    mots: seule("(?:et )?(?:pour )?(?:la |les |une )?(?:cigarettes? electroniques?|vapoteuses?|vape)"),
    dite: /(?<= |^)(?:fumer|fume|cigarettes?|tabac)(?= |$)/,
    question: "la cigarette electronique est autorisee",
  },
  // Tour 143.
  {
    mots: seule("(?:et )?(?:ca |il |elle )(?:recommence|ressaute|saute encore|resaute)(?: tout le temps| encore)?"),
    dite: /(?<= |^)(?:compteur|disjonct\w*|plombs?|fusibles?|courant)(?= |$)/,
    question: "le disjoncteur saute",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:lui |leur )?(?:demande|prends?|reclame) (?:combien|quoi) (?:d |de |comme )?(?:arrhes|acompte)|(?:et )?(?:combien|quel montant) (?:d |de |pour l |pour les )?(?:arrhes|acompte)",
    ),
    dite: /(?<= |^)(?:groupe|\d+ personnes|\d+ couverts|privatis\w*)(?= |$)/,
    question: "demander un acompte a un groupe",
  },
  {
    mots: seule("(?:et )?(?:pour )?(?:le |du )?(?:son|audio)|(?:et )?(?:avec )?(?:un |le |les )?micros?"),
    dite: /(?<= |^)(?:film\w*|cameras?|videosurveillance)(?= |$)/,
    question: "les cameras enregistrent le son",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce qu )?(?:il |elle )(?:verra|voit|va voir|pourra voir|aura acces a|peut voir) (?:a )?(?:tout|mes chiffres|les chiffres|les salaires)",
    ),
    dite: /(?<= |^)(?:utilisat\w*|acces|membres?|collegue|invit\w*)(?= |$)/,
    question: "qui voit mes chiffres",
  },
  {
    mots: seule("(?:et )?(?:c est quoi )?(?:la )?(?:marge )?nette"),
    dite: /(?<= |^)(?:c est quoi|definition|veut dire|qu est ce que)(?= |$).*(?<= |^)brute?(?= |$)/,
    question: "c est quoi la marge nette",
  },
  // « Une soupe à 6 € me coûte 1,20 € », puis « et si je la vends 7 € ? » : la même marge, au nouveau prix.
  {
    mots: seule(
      "(?:et )?(?:si )?(?:je |on )(?:la |le |les )(?:vends?|passe|mets|monte) (?:a )?(\\d+(?:,\\d+)?) ?(?:€|euros?)",
    ),
    dite: /(?<= |^)a \d+(?:,\d+)? ?(?:€|euros?) .*(?<= )coute (\d+(?:,\d+)?) ?(?:€|euros?)/,
    question: (m, derniere) => `un plat a ${m[1]} € qui me coute ${/(?<= )coute (\d+(?:,\d+)?)/.exec(derniere)![1]} €`,
  },
  // Tour 144.
  {
    mots: seule(
      "(?:et |mais )?(?:est ce que )?(?:je |on )(?:signe|dois signer|peux signer|accepte)(?: quand meme| le bon| la livraison| ou pas)*",
    ),
    dite: /(?<= |^)(?:manque\w*|livraison|livreur|cartons?)(?= |$)/,
    question: "il manque des produits dans une livraison",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce qu )?(?:il |elle )?(?:peut |a le droit de |pour )?(?:servir|vendre|sert)(?: de)? (?:l |du |de l |des )?(?:alcool|vin|biere|cocktails?)",
    ),
    dite: /(?<= |^)(?:apprentie?|mineure?s?|1[4-7] ans|stagiaire)(?= |$)/,
    question: "un mineur peut servir de l alcool",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce qu )?(?:ils? |elles? |on )(?:peut |peuvent |a le droit de |ont le droit de )(?:me |nous |le |tout )?fermer(?: le restaurant| mon restaurant| l etablissement)?",
    ),
    dite: /(?<= |^)(?:hygiene|controle\w*|inspect\w*|dd[ct]?s?pp|sanitaires?)(?= |$)/,
    question: "les services d hygiene peuvent fermer mon restaurant",
  },
  {
    mots: seule(
      "(?:et |mais )?(?:il |elle |ils )?(?:dit |disent |trouve )?(?:que |qu )?(?:c |ce |le plat |son plat )?(?:etait |est )(?:trop )?froid",
    ),
    dite: /(?<= |^)(?:clients?|clientes?|table)(?= |$)/,
    question: "un client dit que le plat etait froid",
  },
  {
    mots: seule("(?:et )?en vendant (?:plus|davantage) (?:de |d )([a-z]{3,}(?: [a-z]{3,})?)"),
    dite: /(?<= |^)(?:gagner|gagne|benefice|marge|rentab\w*)(?= |$)/,
    question: (m) => `comment vendre plus de ${m[1]}`,
  },
  {
    mots: seule(
      "(?:et )?(?:moi )?(?:j en suis (?:ou|a combien)|je suis (?:ou|a combien)|je me situe ou|chez moi|le mien|et moi|moi)(?: moi)?",
    ),
    dite: /(?<= |^)(?:ratio|part|poids|pourcentage)(?= |$).*(?<= |^)(?:personnel|salaires?|masse salariale|equipe)(?= |$)/,
    question: "ma masse salariale en pourcentage du ca",
  },
  {
    mots: seule("(?:et )?(?:a |en |pour un )?(?:temps partiel|mi temps)"),
    dite: /(?<= |^)coute un (?:salarie|serveur|cuisinier|employe)(?= |$)/,
    question: (_, derniere) => derniere,
  },
  // Tour 145.
  {
    mots: seule(
      "(?:et |mais )?(?:le service (?:est |commence |ouvre )?dans .+|(?:j |on )ouvre dans .+|les clients arrivent(?: .+)?)",
    ),
    dite: /(?<= |^)(?:cles?|serrure|verrou)(?= |$)/,
    question: "la serrure est bloquee",
  },
  {
    mots: seule(
      "(?:et |mais )?(?:est ce qu )?(?:il |elle )(?:veut |peut |insiste pour )?(?:continuer?|reprendre|reprend|rester?|revenir)(?: a| de| le)?(?: travailler| travail| son service| service| bosser)?",
    ),
    dite: /(?<= |^)(?:brul\w*|coup(?:e|ee|ure)|blesse\w*|tombee?|malaise)(?= |$)/,
    question: "mon cuisinier s est brule il peut reprendre le travail",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:trouve|prends?|appelle|commande (?:a|chez)) qui(?: a la place| d autre)?|(?:et )?(?:qui |quel fournisseur )(?:je |on )?(?:prends?|trouve|appelle)?(?: a la place| d autre)",
    ),
    dite: /(?<= |^)fournisseurs?(?= |$)/,
    question: "comment trouver un nouveau fournisseur",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )(?:peux |peut )(?:en |l |la )?(?:changer|resilier|partir|quitter)(?: d assurance| d assureur)?",
    ),
    dite: /(?<= |^)assur(?:ance|ances|eur)(?= |$)/,
    question: "changer d assurance",
  },
  {
    mots: seule(
      "(?:et )?(?:je |on )?(?:previens |dois |doit |faut |il faut )?(?:qui )?(?:prevenir|previens|avertir)(?: qui)?",
    ),
    dite: /(?<= |^)(?:ferme|fermer|fermeture|fermons)(?= |$)/,
    question: "qui prevenir quand je ferme pour conges",
  },
  {
    mots: seule("(?:et )?(?:pour )?(?:les |mes |l )(?:salaries?|equipe|employes?|serveurs?)"),
    dite: /(?<= |^)(?:ferme|fermer|fermeture|fermons)(?= |$)/,
    question: "je peux imposer les conges pendant la fermeture",
  },
  // Tour 146.
  {
    mots: seule(
      "(?:et |mais )?(?:s |si )(?:il |elle )(?:fait|a) (?:quand meme )?(?:une |sa )?(?:reaction|crise)(?: allergique)?",
    ),
    dite: /(?<= |^)allerg\w*(?= |$)/,
    question: "un client fait une reaction allergique",
  },
  {
    mots: seule("(?:et )?(?:pour )?(?:une |la |les )?(?:ddm|dluo)(?: depassee?)?"),
    dite: /(?<= |^)(?:dlc|perimee?s?|depassee?s?)(?= |$)/,
    question: "que faire d un produit dont la ddm est depassee",
  },
  {
    mots: seule("(?:et )?(?:pour |sur )?(?:le |les |du )?(vins?|boissons?|bieres?|cocktails?)"),
    dite: /(?<= |^)(?:coefficient|coef|coeff)(?= |$)/,
    question: (m) => `quel coefficient pour le ${m[1]}`,
  },
  {
    mots: seule("(?:et |mais )?(?:s |si )?(?:il |elle |mon salarie )(?:refuse|ne veut pas|veut pas)(?: de changer)?"),
    dite: /(?<= |^)(?:horaires?|planning)(?= |$)/,
    question: "un salarie refuse son nouvel horaire",
  },
  {
    mots: seule(
      "(?:et )?(?:il |elle )(?:doit |va )?(?:m |me |nous )?(?:envoyer|envoie|donner|donne|fournir) (?:quoi|quel papier|quels papiers)",
    ),
    dite: /(?<= |^)arrets?(?= |$)/,
    question: "un salarie doit envoyer son arret de travail",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce qu )?(?:il |on )?(?:me )?(?:faut|besoin d) (?:il )?(?:faire )?(?:un |d un )?contrat(?: ecrit)?",
    ),
    dite: /(?<= |^)extras?(?= |$)/,
    question: "il faut un contrat pour un extra",
  },
  // Tour 147.
  {
    mots: seule(
      "(?:et )?(?:l |il |elle )?(?:un |une )?(?:a |ont |en est venu a |s est )(?:frappe|tape|cogne|gifle|pousse)(?: l| un| une)?(?: autre)?",
    ),
    dite: /(?<= |^)(?:disput\w*|bagarre\w*|conflit|battent|s engueul\w*)(?= |$)/,
    question: "un salarie a frappe un autre salarie",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )(?:dois |doit )?(?:le |la )?(?:payer?|paie|paye|declarer?)(?: cet essai)?",
    ),
    dite: /(?<= |^)essai(?= |$)/,
    question: "il faut payer un essai avant embauche",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )(?:dois |doit |vais )?(?:le |la |les )?(?:declarer?|signaler?|prevenir)(?: quelqu un| a qui)?|(?:et )?(?:je |on )(?:previens|appelle) qui",
    ),
    dite: /(?<= |^)(?:malades?|intoxication|intoxiquee?s?)(?= |$)/,
    question: "declarer une intoxication alimentaire",
  },
  {
    mots: seule("(?:et )?(?:pour )?(?:les |le |mes )?(?:vins?|boissons?|menus?|allergenes)"),
    dite: /(?<= |^)affich\w* .*prix(?= |$)/,
    question: "je dois afficher mes prix dehors",
  },
  {
    mots: seule(
      "(?:et )?(?:ca |il )(?:vaut|coute) (?:combien|quoi)|(?:et )?(?:combien (?:ca |il )?vaut|a quel prix)(?: il)?",
    ),
    dite: /(?<= |^)(?:racheter|rachat|vendre|reprendre) .*(?:fonds|restaurant|affaire)(?= |$)/,
    question: "combien vaut mon restaurant",
  },
  {
    mots: seule(
      "(?:et |mais )?(?:s |si )?(?:il |elle |ils )(?:part|partent|s en va|s en vont|s enfuit|est parti|sont partis|se sauve)(?: sans payer| quand meme)?",
    ),
    dite: /(?<= |^)(?:refus\w*|veut pas|veulent pas) .*(?:payer|regler)(?= |$)/,
    question: "un client part sans payer",
  },
  // Tour 148.
  {
    mots: seule(
      "(?:et |mais )?(?:de |d |pour |a |si je lui donne )?(\\d+) ?(?:€|euros?)(?: (?:de plus|par mois|brut|net))*(?: (?:ca |cela )?(?:me |nous )?(?:coute|fait|revient a?) ?(?:quoi|combien)?)?",
    ),
    dite: /(?<= |^)augmentation(?= |$)/,
    question: (m) => `combien coute une augmentation de ${m[1]} €`,
  },
  {
    mots: seule("(?:et )?(?:c est |ca fait )?(?:combien )?(?:en )?net|(?:et )?(?:c est |ca fait )combien (?:en )?net"),
    dite: /(?<= |^)smic(?= |$)/,
    question: "estimation du net au smic",
  },
  {
    mots: seule(
      "(?:et |mais )?(?:avec |de |a )?(?:moins |une remise de )?(\\d+) ?(?:%|pour ?cent)(?: de (?:remise|reduction|moins))?(?: (?:est ce que )?(?:je |on )(?:gagne|perds?|m en sors)(?: encore| toujours| de l argent)?)?",
    ),
    dite: /(?<= |^)(?:promo\w*|remise|reduction)(?= |$)/,
    question: (m) => `si je baisse mes prix de ${m[1]} % je dois vendre combien en plus`,
  },
  {
    mots: seule(
      "(?:et )?(?:je |il |elle )?(?:dois |a droit a |prend )?(?:lui |leur )?(?:donner |donne )?combien de jours?(?: de conges?)?",
    ),
    dite: /(?<= |^)(?:deces|decede\w*|enterrement|obseques|deuil|perdu un proche)(?= |$)/,
    question: "un salarie a perdu un proche",
  },
  {
    mots: seule(
      "(?:et )?(?:je |il |elle )?(?:dois |a droit a |prend )?(?:lui |leur )?(?:donner |donne )?combien de jours?(?: de conges?)?",
    ),
    dite: /(?<= |^)(?:mari\w*|pacs\w*)(?= |$)/,
    question: "conge mariage combien de jours",
  },
  {
    mots: seule("(?:et )?(?:dans |sous |avec )?(?:quel delai|combien de temps)|(?:et )?avant quand"),
    dite: /(?<= |^)visites? medicales?(?= |$)/,
    question: "delai de la visite medicale",
  },
  {
    mots: seule("(?:meme )?(?:s il |si il |s elle |si elle )?(?:il |elle )?(?:a|n a que) (1[2-7]) ans"),
    dite: /(?<= |^)(?:embauch\w*|recrut\w*|faire travailler)(?= |$)/,
    question: (m) => `je peux embaucher un jeune de ${m[1]} ans`,
  },
  {
    mots: seule(
      "(?:je |on )?(?:le |la |les )?(?:relance|appelle|dis quoi|fais quoi)(?: comment| quand)?|comment (?:je )?(?:le |la )?relancer?",
    ),
    dite: /(?=.*(?<= |^)(?:fournisseurs?|livreurs?|livraisons?|commande)(?= |$)).*(?:pas livre|pas encore livre|pas arrive|pas venu|pas passe|en retard)/,
    question: "ma livraison n est pas arrivee",
  },
  {
    mots: seule(
      "(?:a partir de |jusqu a )(?:combien|quelle temperature|quel degre|combien de degres)(?: \\w+){0,4}|(?:c est quoi |quelle est )?la (?:limite|temperature maximale|temperature max)",
    ),
    dite: /(?<= |^)(?:chaud|chaleur|canicule)(?= |$)(?!.*(?:frigo|plat|bain))/,
    question: "il fait trop chaud en cuisine",
  },
  {
    mots: seule("comment (?:je |on |faire pour )?(?:la |l )?(?:remonter?|ameliorer?|augmenter?|monter?)"),
    dite: /(?=.*(?<= |^)(?:note|avis|etoiles?)(?= |$))(?!.*(?<= |^)(?:hygiene|salariee?s?)(?= |$))/,
    question: "comment ameliorer ma note google",
  },
  {
    mots: seule(
      "(?:je (?:le |la |les |l )?(?:paie|paye|dois payer|verse) )?(?:quand|a quelle date|avant quand)(?: (?:ca|c est))?",
    ),
    dite: /(?<= |^)impots?(?= |$)(?!.*locaux)/,
    question: "quand payer l impot sur les societes",
  },
  {
    mots: seule(
      "(?:est ce qu )?(?:ils? |elles? )?(?:les |va les |vont les |peut les |peuvent les )?(?:perd|perdent|perdre|perdus?|sont perdus?|reporte\\w*)(?: (?:a la fin|sinon|apres))?",
    ),
    dite: /(?<= |^)conges?(?= |$)/,
    question: "les conges non pris sont perdus",
  },
  {
    mots: seule("(?:a |chez )qui(?: (?:je |on )?(?:le |la |les |l )?(?:commande|achete|prends))?"),
    dite: /combien (?:de |d )([a-z]+) (?:est ce que )?(?:je |on |il faut )(?:commande|achete|prends|dois commander|commander)/,
    question: (_m, d) => `chez qui j achete le ${/combien (?:de |d )([a-z]+) /.exec(d)![1]}`,
  },
  {
    mots: seule(
      "(?:je |on |il )?(?:dois |doit |faut )?(?:lui )?(?:donner |donne |remettre |faut )?(?:quoi comme papiers?|quels? (?:papiers?|documents?)(?: \\w+){0,3})",
    ),
    dite: /(?<= |^)extras?(?= |$)/,
    question: "les papiers d un extra",
  },
  {
    mots: seule("(?:comment )?(?:je |on )?(?:lui )?(?:fais|faire|fait) (?:lui )?signer (?:son|le|un) contrat"),
    dite: /(?<= |^)(?:ajout\w*|embauch\w*|recrut\w*|nouveau|nouvelle) (?:\w+ ){0,2}(?:salariee?|serveu\w+|cuisini\w+|employee?|extra|personne)(?= |$)/,
    question: "comment faire signer un contrat",
  },
  {
    mots: seule(
      "(?:je |on )?(?:peux |peut )?(?:le |la |les )?(?:mets|met|mettre|propose|proposer|vends|vendre|sers|servir) (?:a la carte )?au verre",
    ),
    dite: /(?<= |^)(?:vins?|champagne)(?= |$)/,
    question: "proposer du vin au verre a la carte",
  },
  {
    mots: seule(
      "(?:je |on )?(?:peux |peut )?(?:quand meme )?(?:le |la |les )?(?:cuire|cuisiner|cuis|garder)(?: quand meme| bien| longtemps)?(?: (?:ca|c est) (?:suffit|bon))?",
    ),
    dite: /(?=.*(?<= |^)(?:viandes?|poissons?|poulets?|volailles?|produits?|crevettes?|saumon|thon|steaks?|boeuf|porc|agneau)(?= |$)).*(?<= |^)(?:sent|sentent|odeur|pue|douteu\w+|bizarre|couleur)(?= |$)/,
    question: "cuire quand meme un produit douteux",
  },
  // Tour 150. « Je peux m'offrir un four ? », puis « et en leasing ? ».
  {
    mots: seule(
      "(?:en |par |avec un |un )?(?:leasing|location|credit bail|credit|plusieurs fois|louant)(?: c est (?:mieux|possible))?",
    ),
    dite: /(?<= |^)(?:acheter|achete|offrir|payer|moyens)(?= |$).*(?:\d|four|frigo|machine|camion|scooter|materiel)/,
    question: "je peux prendre un materiel en leasing",
  },
  {
    mots: seule("(?:avec |sans |hors )(?:les |mes )?(?:charges|cotisations)(?: (?:comprises?|sociales|patronales))?"),
    dite: /(?=.*(?<= |^)heure(?= |$)).*(?<= |^)cou(?:te|tent|t)(?= |$)/,
    question: "combien coute une heure de travail avec les charges",
  },
  {
    mots: seule(
      "(?:il |elle |l inspecteur )?(?:demande|veut|reclame|regarde|exige)(?: (?:a voir|voir))? (?:les |mes |nos |des |le |la )?(?:plannings?|contrats?|registres?|papiers?|documents?|bulletins?|heures?|horaires?|fiches? de paie)(?: .+)?",
    ),
    dite: /(?<= |^)(?:inspecteur|inspectrice|inspection|controle)(?: \w+)? (?:du |de )(?:travail|l urssaf)(?= |$)/,
    question: "montrer les plannings a l inspecteur du travail",
  },
  {
    mots: seule(
      "(?:je (?:peux |dois )?)?(?:le |la |lui |leur )?(?:fais |faire )?(?:payer?|rembourser?|retirer?)(?: (?:sur sa paie|la casse|de son salaire|ca))?|qui paie|c est (?:a lui|a moi) de payer",
    ),
    dite: /(?=.*(?<= |^)(?:salariee?|serveu\w+|cuisini\w+|commis|plongeu\w+|employee?|chef|barman|extra|apprentie?)(?= |$)).*(?<= |^)(?:casse|abime|perdu|detruit|bousille)(?= |$)/,
    question: "faire payer la casse a un salarie",
  },
  {
    mots: seule(
      "(?:a )?combien (?:je )?(?:le |la |lui )?(?:paie|paye|payer|donne|donner|propose|proposer)(?: je)?|(?:a )?quel salaire|(?:je )?(?:le |la )?paie combien",
    ),
    dite: /(?<= |^)(?:embaucher?|recruter?|cherche|prendre) (?:un |une )(?:nouveau |nouvelle )?(?:cuisini\w+|chef|cheffe|serveu\w+|commis|plongeu\w+|barman|barmaid|second|patissi\w+|pizzaiolo|salariee?|manager)(?= |$)/,
    question: "quel salaire proposer a un cuisinier",
  },
  {
    mots: seule(
      "(?:la |le |les |l )?(?:viandes?|poissons?|poulets?|produits?|tout|c)(?: est| sont| etait)? (?:encore |toujours |tout )*(?:froide?s?|frais|fraiche?s?|dure?s?|congelee?s?|gelee?s?|molle?s?|mou|decongelee?s?)(?: .+)?",
    ),
    dite: /(?=.*(?<= |^)(?:congelateurs?|congelo|frigos?|chambre froide)(?= |$)).*(?<= |^)(?:degivre\w*|panne|arrete\w*|coupe\w*|eteint\w*|lache|marche|decongel\w*)(?= |$)/,
    question: "je jette tout ce qu il y a dans le frigo",
  },
  // Tour 151. « Une prime de Noël ? », puis « ça me coûterait combien 200 € chacun ? ».
  {
    mots: seule(
      "(?:a |ca |me |coute |couterait |fait |ferait |combien |pour |si je donne )*(\\d+) ?(?:€|euros?) (?:chacun|chacune|par personne|a chacun|a tous|a tout le monde|par tete)(?: (?:ca )?(?:me )?(?:coute|couterait|fait|ferait) combien)?",
    ),
    dite: /(?<= |^)primes?(?= |$)/,
    question: (m) => `combien coute une prime de ${m[1]} € pour toute l equipe`,
  },
  {
    mots: seule("(?:c est |est ce que c est |je suis )?(?:obligatoire|oblige|obligee|une obligation)"),
    dite: /(?<= |^)primes? de (?:noel|fin d annee)(?= |$)/,
    question: "la prime de noel est obligatoire",
  },
  {
    mots: seule("(?:et )?comment (?:je )?(?:m |s )?(?:organise|y prendre|y prends|fais|faire|prepare)(?: ca)?"),
    dite: /(?<= |^)inventaire(?= |$)/,
    question: "comment faire un inventaire",
  },
  {
    mots: seule(
      "(?:c est )?(?:quand|quelle semaine)(?: est ce que)?(?: (?:ca |c est |je |j )?(?:me )?(?:coute le moins(?: cher)?|perds? le moins|le moins cher|le mieux|la meilleure|la moins chere|choisir|je choisis|prendre|fermer))?",
    ),
    dite: /(?<= |^)fermer (?:une |1 )semaine (?:en|au mois de) (?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?= |$)/,
    question: (_m, derniere) =>
      `semaine la plus faible en ${/(?:en|mois de) (janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?= |$)/.exec(derniere)![1]}`,
  },
  {
    mots: seule(
      "(?:les |mes |le |mon |la )?(?:frigos?|congelateurs?|chambre froide|produits?|viandes?)? ?(?:ca |ils |il )?(?:tien(?:t|nent)|dure(?:nt)?|reste(?:nt)? froids?) (?:combien de temps|combien d heures|longtemps)|combien de temps (?:tiennent |tient |ca tient ?)?(?:les |mes |le |mon )?(?:frigos?|congelateurs?|produits?)?",
    ),
    dite: /(?<= |^)(?:coupure (?:de |d )(?:courant|electricite)|panne (?:de |d )(?:courant|electricite)|plus (?:de |d )(?:courant|electricite))(?= |$)/,
    question: "combien de temps un frigo tient sans courant",
  },
  {
    mots: seule(
      "(?:quand (?:est ce qu )?)?(?:il |elle )(?:peut |va |doit )?(?:retourne|retourner|reprend|reprendre|revient|revenir|continue|continuer)(?: (?:au |le |son |a )?(?:travail|travailler|boulot|service|poste))?(?: quand)?",
    ),
    dite: /(?<= |^)(?:s est (?:coupee?|brulee?|blessee?|fait mal|ouvert)|est (?:blessee?|tombee?)|accident du travail)(?= |$)/,
    question: "reprise du travail apres un accident",
  },
  {
    mots: seule(
      "(?:je |on |ca )?(?:risque|risques) (?:quoi|combien|la fermeture)|(?:que |qu est ce que |quoi )(?:je |on )?risque(?: je| t on)?|(?:quels? |les )risques?|(?:ils |on )?(?:peuvent|peut) (?:me )?fermer",
    ),
    dite: /(?<= |^)controle (?:d hygiene|sanitaire)(?= |$)|^le controle est passe/,
    question: "que risque t on apres un controle d hygiene rate",
  },
  {
    mots: seule("(?:tous|toute l equipe|tout le monde|tous les salaries|combien de personnes)"),
    dite: /(?=.*(?<= |^)(?:former|formation)(?= |$)).*(?<= |^)(?:hygiene|haccp)(?= |$)/,
    question: "formation hygiene obligatoire",
  },
  {
    mots: seule("(?:ca fait |depuis )(?:\\d+|un|deux|trois|quatre|cinq|plusieurs|une) (?:jours?|semaines?)"),
    dite: /(?<= |^)(?:repond (?:plus|pas)|decroche (?:plus|pas)|vient plus|injoignable|sans nouvelles?)(?= |$)/,
    question: "abandon de poste",
  },
  // Tour 152. « Des huîtres », puis « combien de jours ? ».
  {
    mots: seule("(?:pendant |ca se garde |elles se gardent |on les garde )?combien de (?:jours|temps)|jusqu a quand"),
    dite: /(?<= |^)huitres?(?= |$)/,
    question: "conserver des huitres vivantes",
  },
  {
    mots: seule(
      "(?:il |je )?(?:faut|dois|peux|demande)(?: il)? (?:demander |prendre |leur demander )?(?:un acompte|des arrhes)(?: (?:de )?combien)?|(?:un )?acompte(?: de)? combien",
    ),
    dite: /(?<= |^)(?:tables?|groupes?|reservations?) (?:de |d )\d+(?= |$)|(?<= |^)groupes?(?= |$)/,
    question: "demander un acompte pour un groupe",
  },
  {
    mots: seule(
      "(?:il |elle )?(?:peut |a le droit de )?(?:travailler|travaille|finir|servir)? ?(?:le soir|tard|la nuit|apres 22 ?h|apres minuit)|jusqu a quelle heure(?: .+)?",
    ),
    dite: /(?<= |^)(?:1[4-7] ans|mineure?s?)(?= |$)/,
    question: "un mineur peut travailler le soir",
  },
  {
    mots: seule(
      "(?:avec )?quel(?:le)?s? (?:sont les )?(?:regles?|precautions?|conditions?|obligations?)|(?:il )?faut faire quoi|je dois faire quoi",
    ),
    dite: /(?<= |^)(?:poissons? crus?|sushis?|tartares?|carpaccios?|ceviche)(?= |$)/,
    // La viande crue n'a pas les règles du poisson ; sans produit nommé, les deux sont dites (CA15-257).
    question: (_m, derniere) => {
      const viande = /(?<= |^)(?:boeuf|viandes?|veau|cheval|agneau)(?= |$)/.test(derniere);
      const poisson =
        /(?<= |^)(?:poissons?|sushis?|ceviche|saumon|thon|bar|dorade|daurade|saint jacques|crustaces?)(?= |$)/.test(
          derniere,
        );
      return viande === poisson
        ? "tartare de viande ou de poisson"
        : viande
          ? "servir un tartare de viande"
          : "servir du poisson cru";
    },
  },
  {
    mots: seule(
      "(?:comment )?(?:je |on )?(?:fais |fait )?(?:comment )?(?:pour |j |je )?(?:encaisser?|faire payer|payer|paient|paye)(?: (?:les clients|quand meme|comment))*",
    ),
    dite: /(?<= |^)(?:terminal|tpe|lecteur de carte|machine a carte|carte bleue)(?= |$)/,
    question: "le terminal de paiement ne marche plus",
  },
  {
    mots: seule(
      "(?:je |on )?(?:peux |peut |dois )?(?:l |le |la )?(?:obliger?|forcer?|sanctionner?|imposer?)(?: a venir)?|(?:il |elle )(?:a |en a )?(?:le )?droit",
    ),
    dite: /^obliger un salarie a travailler un jour ferie$/,
    question: "obliger un salarie a travailler un jour ferie",
  },
  // « Mon congélateur est en panne », puis « je garde la viande ? » : quoi garder ou jeter, et non un prix.
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )(?:garde|jette|sers|peux garder|peux servir|peut garder|peut servir|dois jeter|doit jeter) (?:quand meme )?(?:la |le |les |l |mes |ma |mon )?(?:viandes?|poissons?|poulets?|produits?|glaces?|sauces?|legumes?|cremes?|desserts?|fromages?|surgeles?|tout)",
    ),
    dite: /(?<= |^)(?:frigos?|refrigerateurs?|chambres? froides?|vitrines?)(?: [a-z]+){0,2} (?:en panne|ne marche plus|casse|hs|arrete)/,
    question: "la chambre froide est en panne depuis ce matin je jette quoi",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )(?:garde|jette|sers|peux garder|peux servir|peut garder|peut servir|dois jeter|doit jeter) (?:quand meme )?(?:la |le |les |l |mes |ma |mon )?(?:viandes?|poissons?|poulets?|produits?|glaces?|sauces?|legumes?|cremes?|desserts?|fromages?|surgeles?|tout)",
    ),
    dite: /(?<= |^)(?:congelateurs?|congelos?)(?: [a-z]+){0,2} (?:en panne|(?:ne )?(?:marche|fonctionne) (?:plus|pas)|casse|hs|arrete|lache|mort)/,
    question: "des surgeles ont commence a fondre",
  },
  // « Quel plat est le moins rentable ? », puis « par quoi le remplacer ? ».
  {
    mots: seule(
      "(?:et )?(?:par quoi (?:je |on )?(?:le |la |les )?(?:remplacer?|remplace)|(?:je |on )(?:le |la |les )(?:remplace|remplacerais) par quoi|(?:je |on )mets quoi a la place)",
    ),
    dite: /(?<= |^)(?:plats?|desserts?|entrees?|carte|rentables?|vire|retir\w*)(?= |$)/,
    question: "remplacer un plat de la carte par quoi",
  },
  {
    mots: seule(
      "(?:et )?(?:du coup )?(?:je |on )(?:le |la |les )(?:vire|enleve|retire|garde|supprime)(?: ou pas| de la carte)?",
    ),
    dite: /(?<= |^)(?:plats?|desserts?|entrees?)(?= |$).*(?<= |^)(?:moins|pire|rentables?)(?= |$)/,
    question: "retirer un plat qui se vend mal",
  },
  // Tour 196. « Un allergique aux noix ce soir », puis « je fais attention à quoi ? » : la règle, jamais la liste des choses à faire.
  {
    mots: seule(
      "(?:et )?(?:du coup |alors )?(?:(?:je |on )(?:fais|fait|dois faire|doit faire) (?:gaffe |attention )?(?:a )?quoi|(?:je |on )(?:le |la |lui )?(?:sers|sert|propose|prepare) (?:quoi|comment)|(?:c est )?dangereux)",
    ),
    dite: /(?<= |^)(?:allergi\w+|intoleran\w+)(?= |$)/,
    question: "un client est allergique aux noix",
  },
  // Tour 196. « J'ai reçu une facture que je comprends pas », puis « je la conteste comment ? », « je dois la payer quand même ? ».
  {
    mots: seule(
      "(?:et )?(?:comment )?(?:(?:je |on )(?:la )?(?:conteste|refuse|discute)(?: comment)?|(?:je |on )(?:dois|doit|peux|peut) (?:quand meme )?(?:la |ne pas la )(?:payer|contester|refuser|regler)(?: quand meme| en attendant)?)",
    ),
    dite: /(?<= |^)(?:contester une facture|facture (?:que je|bizarre|fausse|trop chere))(?= |$)/,
    question: "contester une facture",
  },
  // Tour 196. « Combien je paie d'électricité ? », puis « comment en consommer moins ? » : les gestes, et non le guide du stock.
  {
    mots: seule(
      "(?:et )?(?:comment )?(?:(?:je |on )(?:fais|fait) (?:comment )?pour )?(?:en )?(?:consommer moins|baisser|reduire|economiser)(?: (?:ca|la facture|la note))?(?: comment)?",
    ),
    dite: /(?<= |^)(?:electricite|energie|gaz|courant)(?= |$)/,
    question: "comment baisser ma facture d electricite",
  },
  // Tour 196. « J'ai plus de tomates », puis « je remplace par quoi ? », « qui peut me livrer ? ».
  {
    mots: seule(
      "(?:et )?(?:du coup )?(?:je |on )(?:le |la |les |l )?(?:remplace|mets|sers) (?:par )?quoi(?: a la place)?",
    ),
    dite: /(?<= |^)(?:(?:plus|manque|a court|rupture) (?:de |d )?\w+|fini\w*)(?= |$)/,
    question: "remplacer un produit qui manque",
  },
  {
    mots: seule(
      "(?:et )?qui (?:peut|pourrait) (?:me |nous )?(?:livrer|depanner)(?: (?:aujourd hui|ce soir|maintenant|vite|en urgence))?",
    ),
    dite: /(?<= |^)(?:(?:j ai|on a|y a|il y a) plus (?:de |d )\w+|remplacer un produit qui manque)(?= |$)/,
    question: "j ai plus de tomates",
  },
  // Tour 196. « Je peux me payer ce mois-ci ? », puis « et si je prends plus ? ».
  {
    mots: seule("(?:et )?si (?:je |on )(?:me |m en )?(?:prends?|verse|paie|sors) (?:plus|davantage|moins)"),
    dite: /(?<= |^)(?:me (?:payer|verser))(?= |$)/,
    question: (_, d) => d,
  },
  // Tour 196. « Quel est le salaire minimum d'un cuisinier ? », puis « et avec de l'expérience ? », « les repas c'est en plus ? ».
  {
    mots: seule(
      "(?:et )?(?:avec de l experience|s il a de l experience|s il est experimente|s il a \d+ ans d experience|pour un (?:confirme|experimente|debutant))",
    ),
    dite: /(?<= |^)(?:smic|salaire minimum|minimum)(?= |$)/,
    question: "grille des salaires hcr",
  },
  {
    mots: seule("(?:et )?les repas (?:c est |ils sont |sont )?(?:en plus|compris|inclus|comptes?)"),
    dite: /(?<= |^)(?:smic|salaire\w*|minimum|hcr)(?= |$)/,
    question: "repas du personnel obligatoire",
  },
  // Tour 196. « Mon stock de vin vaut combien ? », puis « j'en ai trop », « je fais une promo ? » : jamais la masse salariale.
  {
    mots: seule(
      "(?:et )?(?:du coup )?(?:(?:je |j |on )en (?:ai|a) (?:beaucoup )?trop|(?:je |on )(?:fais|fait) (?:quoi )?(?:une promo\w*|une offre|du trop))",
    ),
    dite: /(?<= |^)(?:stock)(?= |$)/,
    question: "ecouler un stock qui dort",
  },
  // Tour 196. « Qui a oublié de pointer ? », puis « ça change sa paie ? ».
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:ca (?:change|baisse|joue sur)|c est (?:retire|enleve) (?:de|sur)) (?:sa |leur |la |le )?(?:paie|salaire|fiche de paie)",
    ),
    dite: /(?<= |^)(?:point\w+)(?= |$)/,
    question: "un pointage oublie",
  },
  // Tour 196. « Augmenter mon chiffre de 10 % », puis « c'est faisable ? », « je m'y prends comment ? ».
  {
    mots: seule(
      "(?:et )?(?:c est (?:faisable|possible|realiste|jouable)|(?:comment )?(?:je m y|on s y) prends?(?: comment)?|(?:je |on )commence par quoi)",
    ),
    dite: /(?<= |^)(?:vendre plus)(?= |$)/,
    question: "comment vendre plus",
  },
  // Tour 196. « Combien de clients il me faut demain ? », puis « on en attend combien ? ».
  {
    mots: seule(
      "(?:et )?(?:(?:on |j )en (?:attends?|prevois|prevoit|aura) combien|combien (?:on |j )en (?:attends?|aura|prevoit))",
    ),
    dite: /(?<= |^)(?:(?:clients?|couverts?) .*demain|demain .*(?:clients?|couverts?))(?= |$)/,
    question: "couverts prevus demain",
  },
  // Tour 196. « Y a des souris dans la réserve », puis « j'appelle qui ? ».
  {
    mots: seule("(?:et )?(?:du coup )?(?:(?:j |on )appelle qui|qui (?:j |on )appelle|il faut appeler qui)"),
    dite: /(?<= |^)(?:souris|rats?|cafards?|blattes?|mites?|nuisibles?)(?= |$)/,
    question: "y a des souris dans la reserve",
  },
  // Tour 196. « Deux salariés se disputent », puis « et si ça va plus loin ? » : jamais une prévision de ventes.
  {
    mots: seule(
      "(?:et )?(?:si )?(?:ca |ils )(?:(?:va|vont) (?:plus loin|trop loin|mal finir|se battre)|degenere\\w*|(?:en )?viennent aux mains|se battent|tourne mal)",
    ),
    dite: /(?<= |^)(?:disput\w+|conflit|engueul\w+|s entendent (?:pas|plus))(?= |$)/,
    question: "deux salaries se sont battus",
  },
  // Tour 196. « Je déclare quoi ce mois-ci ? », puis « c'est à payer quand ? », « et si je suis en retard ? ».
  {
    mots: seule("(?:et )?(?:c est |ca se |il faut |je dois )?(?:a payer|paie|payer|pour|regler) (?:ca )?quand"),
    dite: /(?<= |^)echeances(?= |$)/,
    question: "mes prochaines echeances fiscales",
  },
  {
    mots: seule("(?:et )?si (?:je |on )(?:suis|est|paie|paye|declare) (?:en retard|trop tard)"),
    dite: /(?<= |^)(?:echeances|urssaf|cotisations)(?= |$)/,
    question: "payer l urssaf en retard",
  },
  // Tour 196. « Je veux vendre le restaurant », « il vaut combien ? », puis « par où je commence ? ».
  {
    mots: seule("(?:et )?(?:par ou |par quoi )?(?:je |on )commence(?: par (?:ou|quoi))?"),
    dite: /(?<= |^)(?:(?:vendre|vaut|valeur|vend\w*) .*(?:restaurant|resto|affaire|fonds)|(?:restaurant|resto|affaire|fonds) .*(?:vaut|valeur))(?= |$)/,
    question: "par ou commencer pour vendre le restaurant",
  },
  // Tour 196. « Tu peux m'envoyer le résumé par mail ? », puis « et tous les lundis ? ».
  {
    mots: seule(
      "(?:et )?(?:tous les (?:lundis?|mardis?|mercredis?|jeudis?|vendredis?|samedis?|dimanches?|jours|matins|soirs|mois)|chaque (?:lundi|jour|matin|soir|semaine|mois)|toutes les semaines)",
    ),
    dite: /(?<= |^)(?:(?:envoyer?|envoie\w*|recevoir) .*mail)(?= |$)/,
    question: (_, d) => d,
  },
  // Tour 196. « La commission d'hygiène passe demain », puis « je prépare quoi ce soir ? », « le personnel doit savoir quoi ? ».
  {
    mots: seule(
      "(?:et )?(?:(?:je |on )(?:prepare|range|verifie|fais|fait|montre|sors) quoi(?: (?:ce soir|avant|d ici la|demain))?|(?:le personnel|l equipe|les salaries|ils) (?:il |ils |elle )?(?:doit|doivent) (?:savoir|dire|faire) quoi)",
    ),
    dite: /(?<= |^)(?:preparer un controle d hygiene|commission d hygiene)(?= |$)/,
    question: "preparer un controle d hygiene",
  },
  // Tour 196. « Mes dépenses inutiles ? », puis « je commence par laquelle ? ».
  {
    mots: seule("(?:et )?(?:je |on )(?:commence|attaque) par (?:laquelle|lequel|quoi|ou)"),
    dite: /(?<= |^)reduire mes depenses(?= |$)/,
    question: "ou reduire mes depenses",
  },
  // Tour 197. « Le gaz sent bizarre », puis « je sors tout le monde ? », « quand est-ce qu'on peut rentrer ? » : la consigne, jamais un guide ni des ventes.
  {
    mots: seule(
      "(?:et )?(?:(?:je |on )(?:sors?|fais sortir|fait sortir|evacue)(?: tout le monde| les clients| l equipe)?|(?:quand|a partir de quand) (?:est ce qu |est ce que )?(?:on |je )?(?:peut |peux |pourra )?(?:rentrer|revenir|rouvrir|rentre|reprendre)(?: dedans| le service)?|(?:on |je )(?:peut|peux) (?:rentrer|revenir|rouvrir|reprendre)(?: quand)?)",
    ),
    dite: /(?<= |^)(?:gaz)(?= |$)/,
    question: "odeur de gaz",
  },
  // Tour 197. « Mon loyer pèse trop lourd », puis « ça devrait être combien ? », « je peux le renégocier ? ».
  {
    mots: seule(
      "(?:et )?(?:ca |il )(?:devrait|doit) (?:etre|faire|peser) (?:de )?combien(?: maximum| normalement)?|(?:et )?combien (?:ca |il )(?:devrait|doit) (?:etre|faire|peser)",
    ),
    dite: /(?<= |^)(?:loyer)(?= |$)/,
    question: "mon loyer est trop eleve",
  },
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )(?:peux |peut |dois )?(?:le |la )?(?:re)?negocie(?:r)?(?: comment| avec le proprietaire)?",
    ),
    dite: /(?<= |^)(?:loyer|bail)(?= |$)/,
    question: "renegocier mon loyer",
  },
  // Tour 197. « Il veut une augmentation », puis « je peux lui donner combien ? », « ça me coûterait combien ? », « et si je refuse ? ».
  {
    mots: seule(
      "(?:et )?(?:(?:(?:je |on )(?:peux |peut )?(?:lui )?(?:donne|donner|accorde|accorder|propose|proposer|mets|mettre) combien)|combien (?:je |on )(?:peux |peut )?(?:lui )?(?:donne|donner)|si (?:je |on )(?:refuse|dis non|dit non|peux pas|ne peux pas)|(?:je |on )(?:peux|peut) (?:refuser|dire non))",
    ),
    dite: /(?<= |^)(?:augmentation)(?= |$)/,
    question: (_, d) => (/^cout|combien coute/.test(d) ? "un salarie veut une augmentation" : d),
  },
  {
    mots: seule(
      "(?:et )?(?:ca |cela )?(?:me |nous )?(?:coute|couterait|coutera|revient|reviendrait) combien(?: en vrai| charges comprises| par mois| au total)?",
    ),
    dite: /(?<= |^)(?:augmentation)(?= |$)/,
    question: "combien coute une augmentation de 100 euros",
  },
  // Tour 197. « Le lave-vaisselle a rendu l'âme », puis « un neuf ça vaut combien ? ».
  {
    mots: seule(
      "(?:et )?(?:un |une )(?:neuf|neuve|nouveau|nouvelle|autre)(?: machine| appareil)? (?:ca )?(?:vaut|coute|revient a|fait) combien|(?:et )?combien (?:ca )?coute (?:un |une )(?:neuf|neuve|nouveau|nouvelle|autre)",
    ),
    dite: /(?<= |^)(?:panne|appareil|machine|vaisselle|four|frigo|lave \w+|marche plus)(?= |$)/,
    question: "prix d un lave vaisselle",
  },
  // Tour 197. « Et si je fermais le dimanche ? », puis « je préviens l'équipe comment ? ».
  {
    mots: seule(
      "(?:et )?(?:du coup )?(?:comment )?(?:je |on )(?:previens|previent|annonce(?: ca)? a) l equipe(?: comment| quand)?",
    ),
    dite: /(?<= |^)(?:ferm\w+|planning|horaires?)(?= |$)/,
    question: "prevenir l equipe d un changement de planning",
  },
  // Tour 197. « Je dois embaucher pour l'été », puis « à partir de quand je cherche ? ».
  {
    mots: seule(
      "(?:et )?(?:a partir de quand |quand |quand est ce que )(?:je |on )(?:cherche|recrute|commence|m y mets)(?: a chercher)?|(?:et )?(?:je |on )(?:prends|cherche|recrute|embauche) combien de (?:personnes|gens|monde)|(?:et )?combien de (?:personnes|saisonniers|gens)",
    ),
    dite: /(?<= |^)(?:embaucher .*(?:ete|saison\w*)|saisonnier)(?= |$)/,
    question: "embaucher en contrat saisonnier",
  },
  // Tour 197. « Mon plat le plus rentable ? », puis « je peux monter son prix ? ».
  {
    mots: seule(
      "(?:et )?(?:(?:je |on )(?:peux |peut |dois )?(?:monter|augmenter|monte|augmente) (?:son|le|leur) prix)",
    ),
    dite: /(?<= |^)(?:plats?|desserts?|carte)(?= |$)/,
    question: "augmenter le prix d un plat",
  },
  // Tour 197. « Combien il me reste après avoir payé tout le monde ? », puis « ça suffit pour janvier ? » : la banque, et non les ventes prévues.
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:ca |c est )(?:suffit|suffira|suffisant|tient|assez) pour (?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|le mois prochain)",
    ),
    dite: /(?<= |^)(?:reste|banque|tresorerie|argent)(?= |$)/,
    question: (m) => `ai je assez en banque pour tenir jusqu a fin ${m[0].split(" pour ")[1]!.replace(/^le /, "")}`,
  },
  // Tour 197. « Je peux le congeler ? », puis « et le vendre comme frais ? » : une tromperie, et non les charges.
  {
    mots: seule(
      "(?:et )?(?:je peux |on peut )?(?:le |la |les )?(?:vendre|servir|ecrire|mettre) (?:comme |en )?(?:du |des |de la )?(?:produits? )?(?:frais|fraiches?)",
    ),
    dite: /(?<= |^)(?:de|re)?(?:congel\w+|surgel\w+)(?= |$)/,
    question: "je peux servir du surgele",
  },
  // Tour 199. « Combien de réservations annulées ? », puis « je peux demander un acompte ? » : celui du client.
  // La question arrive déjà récrite pour un salarié (`SALARIE_DITES`), d'où la seconde forme.
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )(?:peux |peut |pourrais? )?(?:demander?|prendre|prends|prend) (?:un acompte|des acomptes|des arrhes)|je veux un acompte sur mon salaire",
    ),
    dite: /(?<= |^)(?:reservations?|resas?|annul\w+|groupe|tables?)(?= |$)/,
    question: "demander un acompte a un groupe",
  },
  // Tour 199. « Mon fournisseur a augmenté », puis « ou je change ? ».
  {
    mots: seule(
      "(?:et |ou )?(?:si )?(?:je |on )(?:change|le quitte|en change|en prends un autre|vais voir ailleurs)(?: de fournisseur)?",
    ),
    dite: /(?<= |^)(?:fournisseurs?)(?= |$)/,
    question: "changer de fournisseur",
  },
  // Tour 199. « Qui fait le plus d'heures sup ? », puis « je peux les donner en repos ? ».
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )(?:peux |peut )?(?:les |le )?(?:donner?|recuperer|rendre|transformer) (?:en )?(?:repos|recup|recuperation)",
    ),
    dite: /(?<= |^)(?:heures? sup\w*|supplementaires?|en fait le plus)(?= |$)/,
    question: "payer ou recuperer les heures supplementaires",
  },
  // Tour 199. « Le congélateur s'est arrêté cette nuit », puis « je garde quoi ? », « et les glaces ? » : jamais la marge.
  {
    mots: seule(
      "(?:et )?(?:(?:je |on )(?:garde|jette|sauve|peux garder|peut garder) quoi|(?:les |la |le )(?:glaces?|viandes?|poissons?|legumes|pain|surgeles)(?: (?:je |on )(?:les |la |le )?(?:garde|jette))?)",
    ),
    dite: /(?<= |^)(?:congel\w+|frigos?|chambre froide)(?= |$)/,
    question: "un congelateur en panne que garder",
  },
  // Tour 199. « J'ai une réunion avec la banque demain », puis « je prépare quels chiffres ? », « ils vont me demander quoi ? ».
  {
    mots: seule(
      "(?:et )?(?:(?:je |on )(?:prepare|montre|apporte|amene|donne) (?:quoi|quels? (?:chiffres?|papiers?|documents?))|(?:ils |il |elle )(?:vont |va )(?:me |nous )?(?:demander|regarder|vouloir) quoi)",
    ),
    dite: /(?<= |^)(?:banqu\w+)(?= |$)/,
    question: "preparer un rendez vous avec la banque",
  },
  // Tour 199. « Un ticket annulé bizarre », puis « qui l'a fait ? », « ça arrive souvent ? ».
  {
    mots: seule("(?:et )?(?:qui (?:l a|a) fait(?: ca)?|c est qui)"),
    dite: /(?<= |^)(?:tickets?|annul\w+)(?= |$)/,
    question: "qui annule le plus de tickets",
  },
  {
    mots: seule("(?:et )?(?:ca |c est )(?:arrive |deja arrive |est arrive )?(?:souvent|combien de fois|frequent)"),
    dite: /(?<= |^)(?:tickets?|annul\w+)(?= |$)/,
    question: "annulations de tickets",
  },
  // Tour 199. « Mon commis s'est ouvert le doigt », puis « je remplis quoi comme papier ? » : la déclaration, jamais les documents du restaurant.
  {
    mots: seule(
      "(?:et )?(?:(?:je |on )(?:remplis|remplit|envoie|fais|fait) (?:quoi comme papiers?|quels? papiers?)|(?:il faut |faut )?quels? papiers?(?: (?:je |on )(?:remplis|remplit|envoie|fais|fait))?)",
    ),
    dite: /(?<= |^)(?:accident|bless\w+|ouvert|coupee?|brulee?|tombee?|doigt|main|travailler)(?= |$)/,
    question: "declarer un accident du travail",
  },
  // Tour 199. « 35 couverts le midi », puis « on en est où ? », « comment j'y arrive ? ».
  {
    mots: seule("(?:et )?(?:on |j )en est? ou|(?:et )?ou (?:on |j )en est?"),
    dite: /(?<= |^)(?:clients le midi)(?= |$)/,
    question: "combien de couverts le midi",
  },
  {
    mots: seule("(?:et )?(?:comment )?(?:j |on )y arrive(?: comment)?"),
    dite: /(?<= |^)(?:couverts le midi)(?= |$)/,
    question: "comment avoir plus de clients le midi",
  },
  // Tour 200. « Un client veut son argent », puis « je suis obligé ? », « et s'il insiste ? » : jamais un guide de prix.
  {
    mots: seule(
      "(?:et )?(?:(?:est ce que )?(?:je |on )(?:suis|est) (?:vraiment )?obligee?(?: de (?:le )?rembourser)?|(?:si |s )?(?:il|elle|le client) insiste)",
    ),
    dite: /(?<= |^)(?:rembours\w+|clients?.*(?:argent|froid|brulee?|cheveu|plat))(?= |$)/,
    question: "rembourser un client",
  },
  // Tour 200. « La hotte fait du bruit », puis « ça peut attendre lundi ? », « qui la répare ? » : jamais des ventes ni l'équipe du jour.
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:ca |on )peut attendre(?: (?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|demain|la semaine prochaine|un peu))?",
    ),
    dite: /(?<= |^)(?:hotte|frigos?|four|machine|lave \w+|friteuse|fuite|panne|appareil|gaz|fumee|feu|bruit|chauffage|clim\w*)(?= |$)/,
    question: (_, d) => d,
  },
  {
    mots: seule("(?:et )?qui (?:la |le |les |peut (?:la |le |les )?)?(?:repare|reparer|depanne|depanner)(?: ca)?"),
    dite: /(?<= |^)(?:hotte|frigos?|four|machine|lave \w+|friteuse|fuite|panne|gaz|fumee|feu|bruit|chauffage|clim\w*)(?= |$)/,
    question: (_, d) => (dangerDit(d) ? d : "qui appeler pour reparer un appareil"),
  },
  // Tour 200. « Le stagiaire arrive demain », puis « il lui faut quoi comme papiers ? », « je le paie ? ».
  {
    mots: seule(
      "(?:et )?(?:(?:il |elle |je )?(?:lui |me )?faut (?:quoi comme papiers?|quels papiers?)|(?:il |elle )(?:signe|apporte|ramene) quoi)",
    ),
    dite: /(?<= |^)(?:stagiaires?|stage)(?= |$)/,
    question: "accueillir un stagiaire",
  },
  {
    mots: seule("(?:et )?(?:est ce que )?(?:je |on )(?:dois |doit )?(?:le |la |les )?(?:paie|paye|payer)(?: combien)?"),
    dite: /(?<= |^)(?:stagiaires?|stage)(?= |$)/,
    question: "payer un stagiaire",
  },
  // Tour 200. « Un collègue sent l'alcool », puis « je le renvoie chez lui ? », « je le paie pour la journée ? ».
  {
    mots: seule(
      "(?:et )?(?:est ce que )?(?:je |on )(?:(?:peux |peut |dois |doit )?(?:le |la )(?:renvoie|renvoyer|vire|virer|fais rentrer|laisse (?:travailler|partir|conduire)|paie|paye|payer)(?: (?:chez (?:lui|elle)|pour la journee|quand meme|sa journee))?|fais quoi)",
    ),
    dite: /(?<= |^)(?:ivre|alcool|drogue\w*|bourree?|soul|saoul)(?= |$)/,
    // « Un client ivre est inconscient », puis « je fais quoi ? » : le massage cardiaque, et non un salarié ivre.
    question: (_, d) =>
      dangerDit(d) || petitAccident(d) || /(?<= |^)clients?/.test(d) ? d : "un salarie est ivre au travail",
  },
  // Tour 200. « Le contrôle a mis une remarque », puis « j'ai combien de temps ? », « ils reviennent quand ? » : jamais la trésorerie.
  {
    mots: seule(
      "(?:et )?(?:(?:j ai |on a )combien de temps(?: pour (?:corriger|regler|reparer|refaire)(?: ca)?)?|(?:ils |il |elle |l inspecteur )(?:reviennent|revient|repassent|repasse|vont revenir|va revenir) quand|(?:je |on )risque quoi)",
    ),
    dite: /(?<= |^)(?:controle d hygiene|controle hygiene|controle sanitaire)(?= |$)/,
    question: "apres un controle d hygiene",
  },
  // Tour 200. « Les gens commandent plus de dessert », puis « je fais quoi pour en vendre ? ».
  {
    mots: seule(
      "(?:et )?(?:(?:je |on )(?:fais|fait) (?:quoi|comment) pour en vendre(?: plus)?|comment (?:j |on |je )?en vend(?:s|re)?(?: plus)?)",
    ),
    dite: /(?<= |^)(?:desserts?|vins?|entrees?|cafes?|boissons?|cocktails?)(?= |$)/,
    question: "vendre plus de desserts",
  },
  // Tour 200. « J'ai oublié les températures », puis « je mets quoi dans le registre ? », « je risque une amende ? ».
  {
    mots: seule(
      "(?:et )?(?:(?:je |on )(?:mets|met|note|ecris|marque) quoi(?: dans le (?:registre|cahier|tableau))?|(?:est ce que )?(?:je |on )risque (?:une amende|quoi|quelque chose))",
    ),
    dite: /(?<= |^)(?:(?:oubli\w+|pas fait).*(?:temperatures?|releves?|controles?)|(?:temperatures?|releves?).*oubli\w+|releves? oublies?)(?= |$)/,
    question: "releve oublie je mets quoi dans le registre",
  },
  // Tour 200. « On me propose Uber Eats », puis « ils prennent combien ? ».
  {
    mots: seule("(?:et )?(?:ils |elle |il |ca )(?:prennent|prend|gardent) (?:combien|quoi)(?: de commission)?"),
    dite: /(?<= |^)(?:uber\w*|deliveroo|just eat|plateforme|livraison)(?= |$)/,
    question: "commission uber eats",
  },
  // Tour 200. « Il me reste combien de viande ? », puis « je commande quand ? ».
  {
    mots: seule("(?:et )?(?:je |on )(?:commande|recommande|dois commander) quand"),
    dite: /(?<= |^)(?:(?:reste|stock).*(?:viandes?|poissons?|legumes|pains?|lait|boeuf|poulets?|vins?|bieres?|farine|oeufs|fromages?|cafes?))(?= |$)/,
    question: "quand commander la viande",
  },
  {
    mots: seule("(?:et )?(?:est ce que )?(?:ca |c est )(?:vaut le coup|vaut la peine|rentable|interessant)"),
    dite: /(?<= |^)commission uber eats(?= |$)/,
    question: "on me propose uber eats",
  },
  {
    mots: seule("(?:et )?(?:(?:je |on )(?:fais|fait) quoi(?: pour)?(?: (?:ce midi|ce soir|le service))?)"),
    dite: /(?<= |^)livraison n est pas arrivee(?= |$)/,
    question: "ma livraison n est pas arrivee",
  },
  {
    mots: seule("(?:et )?(?:je |on )(?:dois )?(?:la )?(?:paie|paye|payer)(?: quand meme)?"),
    dite: /(?<= |^)livraison n est pas arrivee(?= |$)/,
    question: "payer une livraison incomplete",
  },
];
/** « Je fais quoi ? », « et là ? », « c'est grave ? » après un danger : toujours la consigne de ce danger. */
const QUE_FAIRE = seule(
  "(?:et |alors |mais )?(?:la |maintenant )?(?:(?:je |on )(?:dois |doit )?(?:fais|fait|faire) (?:quoi|comment)|quoi faire|que faire|qu est ce que (?:je |on )(?:fais|fait))(?: (?:maintenant|la|alors|en attendant))?|(?:et )?(?:la|maintenant)|(?:et )?(?:est ce que )?c est grave",
);

export function relireApresUneRegle(texte: string, derniere: string): string | null {
  if (QUE_FAIRE.test(texte) && dangerDit(derniere)) return derniere;
  for (const x of APRES_UNE_REGLE) {
    const m = x.mots.exec(texte);
    if (m && x.dite.test(derniere)) return typeof x.question === "string" ? x.question : x.question(m, derniere);
  }
  return null;
}

export function relireSuite(texte: string, avant: Avant): string | null {
  if (!avant.sujets.length) return null;
  // « CA hier soir », puis « le ticket moyen ? » : celui du soir, que la liste ci-dessous sait garder.
  const unService = /(?<= |^)(?:midi|soir)(?= |$)/.test(avant.question) && /(?:couverts|ticket moyen)$/.test(texte);
  if (avant.quand && CHIFFRE_SEUL.test(texte) && !unService) return `et ${texte}`;
  for (const s of SUITES) {
    if (s.apres && !s.apres.includes(avant.sujets[0]!)) continue;
    // La question gardée perd parfois des mots (« assez de monde ») : celle qui vient d'être écrite les a encore.
    if (s.dite && !s.dite.test(avant.question) && !(s.ecrite && s.dite.test(avant.derniere ?? ""))) continue;
    const m = s.mots.exec(texte);
    const q = m && s.question(avant, m);
    if (q) return q;
  }
  return null;
}
