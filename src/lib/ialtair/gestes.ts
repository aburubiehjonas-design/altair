/**
 * Questions qui demandent un geste ou racontent un événement, et non un chiffre (audit 360°, tour 39) : « comment j'ajoute
 * un fournisseur ? », « un salarié s'est coupé », « je veux donner une prime ». IA.LTAIR répondait par le chiffre le plus
 * proche, alors que l'Aide a déjà un guide pas à pas. Il donne ici les étapes du guide, sans les réécrire.
 */
import { searchHelp, type HelpGuide } from "@/lib/help";
import type { IntentionId } from "./intentions";

const mots = (re: string) => new RegExp(`(?<= |^)(?:${re})(?= |$)`);

/** « Comment je fais pour… », « que faire si… », « où je saisis… ». */
const COMMENT =
  /^(?:et |mais )?(?:comment (?!(?:tu|vous|ca|va|vont|se|s|sont|est|a|ont|evolue\w*|marche\w*|calcul\w*|etai\w*)(?= |$)|.*(?<= )dpae(?= |$))|ou (?:je |on |puis je |est ce que je |dois je |faut il )(?:(?:peux|dois|vais) )?(?:saisi\w*|note\w*|ajout\w*|chang\w*|modifi\w*|regl\w*|declar\w*|cree\w*|enregistr\w*|met\w*|rentre\w*|trouve|retrouve|vois|voir|trouver))|^(?:que|quoi) (?:repondre|dire|ecrire) (?:a|au|aux) |^ou (?:est|sont|se trouve\w*|trouver|retrouver) (?:passee?s? )?(?:mon|ma|mes|le|la|les|une?) |(?<= )comment (?:je|on|faire)(?= |$)(?! (?:le |la |les |l )?calcul)|(?<= |^)(?:que faire|quoi faire|je fais quoi|on fait quoi|qu est ce qu(?:e je| on) (?:fais|fait|dois faire|doit faire)|(?:comment|quoi) reagir)$/;

/** « Je veux donner une prime » : une envie d'agir. « Je veux savoir… » demande un chiffre. */
const ENVIE =
  /^(?:je|on|nous) (?:(?:veu[xt]|voudrais|voudrait|voulons|aimerais|aimerait|souhaite|vais|va) )(?!(?:augmenter|monter|baisser|diminuer) (?:tous )?(?:mes|les|nos) prix de \d)(?!(?:tout |juste |bien |aussi )*(?:savoir|connaitre|voir|comprendre|comparer|avoir|etre|gagner|vendre|faire (?:combien|\d)|regarder|analyser|suivre|un|une|le|la|les|des|mon|ma|mes|\d)(?= |$))(?:l |le |la |les |lui |leur |s |se |m |me )?[a-z]+(?:er|ir|re)(?= |$)/;

/** Un événement qui appelle un geste : accident, grossesse, départ, perte, livraison incomplète. */
const EVENEMENTS: readonly RegExp[] = [
  mots(
    "s est (?:coupee?|brulee?|blessee?|fait mal|tordue? .*)|est tombee? (?!en panne|a |sous)|accidents? (?:d[eu]|au) travail",
  ),
  mots(
    "enceinte|(?:en |un )?(?:arret (?:maladie|de travail))|demission\\w*|sans nouvelles?|ne (?:vient|veut) plus venir",
  ),
  mots(
    "part (?:a la retraite|en retraite)|(?:veut|va) (?:partir|quitter|demissionner)|quitte (?:l equipe|le restaurant)",
  ),
  mots(
    "(?:ai|a|avons) perdu (?:son|sa|mon|ma|le|la|les|ses|mes) (?:telephone|tablette|mot de passe|badge|codes?|acces|cles?)",
  ),
  mots("(?:ai|a|avons) (?:recu|ete livree?s?) (?:moins|trop|pas assez|un produit|des produits|une facture en double)"),
  mots(
    "(?:livraison|livre|livres|commande) .*(?:abimee?s?|incomplete?|pourrie?s?|casse\\w*|pas (?:frais|bonne?|conforme))",
  ),
  mots("(?:reclame|redemande|relance)\\w* .*deja (?:payee?|reglee?)"),
  mots(
    "(?:besoin d|cherche|appeler|trouver) (?:une? )?(?:plombier|electricien|serrurier|depanneur|frigoriste|chauffagiste|vitrier)",
  ),
  mots("trop de stock|stock qui dort"),
  // Une personne demande, refuse ou oublie quelque chose.
  /^(?:(?:un|une|mon|ma|mes|le|la|les|des) )(?:clients?|clientes?|salariee?s?|serveu\w+|cuisini\w+|commis|plongeu\w+|employee?s?|fournisseurs?|livreurs?|comptable|proprietaire|bailleur|banque|banquier|inspect\w+|mairie|voisins?|controleur) (?:me |m |nous |ne |se |s |n )?(?:veu(?:t|lent)|demandent?|reclament?|refusent?|plaint|plaignent|a (?:oublie|refuse|vole|casse|demande)|conteste\w*|insulte\w*)(?= |$)/,
  // Un appareil ou une liaison qui ne répond plus.
  mots(
    "(?:ne|n) (?:se |s )?(?:chauffe|allume|demarre|imprime|refroidit|remonte|synchronise|connecte|repond|affiche|arrive|arrivent)(?:nt)? (?:plus|pas)",
  ),
  mots(
    "facture .*(?:(?:est|etait) (?:plus|trop) chere|fausse|erreur|pas le bon prix)|(?:deux|2) fois la (?:meme )?facture",
  ),
];
/** Une demande de compte garde son chiffre, même avec ces mots : « combien d'arrêts maladie cette année ? ». */
const COMPTE = mots(
  "combien|quel\\w*|quoi|qui|quand|lequel|laquelle|pourquoi|nombre|total|liste|y a t il|est ce que|depuis (?:janvier|l an)|cette annee|cout\\w*|moyens?|\\d+(?:[.,]\\d+)?(?: ?(?:e|euros?))",
);

export const demandeUnCompte = (dit: string) => COMPTE.test(dit);

/** « Pourquoi mon stock est faux ? », « pourquoi je ne vois pas mes ventes ? » : une chose à régler. */
const POURQUOI =
  /^pourquoi (?:je ne (?:vois|trouve|recois|peux|retrouve) (?:pas|plus)|(?:mon|ma|mes|le|la|les) (?:\w+ ){1,3}(?:est|sont) (?:faux|fausses?|vides?|bloquee?s?|grisee?s?|negatifs?))(?= |$)/;

export type Geste = "comment" | "envie" | "evenement";
/** « Mon coût matière est à 41 %, je fais quoi ? » : un taux donné se compare au repère, aucun guide ne le juge. */
const TAUX_DONNE =
  /(?<= |^)(?:cout matieres?|couts? matieres?|food cost|masse salariale|ratio\w*|loyer) .*\d ?(?:%|pour ?cents?)/;
/** La question demande-t-elle un geste ? `dit` est la question telle qu'elle est écrite, sans accents. */
export function gesteDemande(dit: string): Geste | null {
  if (TAUX_DONNE.test(dit)) return null;
  // « Mes ventes baissent, je fais quoi ? » : les chiffres d'abord, et non un guide d'écran.
  if (/^(?:mes |les |nos |mon |le |ma |la )?(?:ventes|ca|chiffre|marge|benefice) baiss/.test(dit)) return null;
  if (COMMENT.test(dit) || POURQUOI.test(dit)) return "comment";
  if (COMPTE.test(dit)) return null;
  // « Imprime le planning » : ALTAIR n'imprime pas à votre place, il montre comment faire.
  if (/^(?:imprime\w*|sors|sort) (?:moi )?(?:le |mon |les )?plannings?(?= |$)/.test(dit)) return "comment";
  if (EVENEMENTS.some((re) => re.test(dit))) return "evenement";
  return ENVIE.test(dit) ? "envie" : null;
}

/** Un chiffre ou un bilan répond mieux que le guide de la page : « comment baisser ma masse salariale ? ». */
const RESTE_CHIFFRE = new Set<IntentionId>(["rentabilite", "compte_rendu", "connexions", "resultat"]);
export const gardeSonChiffre = (sujets: readonly IntentionId[]) => !!sujets[0] && RESTE_CHIFFRE.has(sujets[0]);

/** « Où je note une perte ? », « j'ai jeté 3 kg de poisson, je le note où ? » : une casse à écrire, et non un résultat négatif. */
export const noterUnePerte = (texte: string): boolean =>
  /(?<= |^)(?:not\w+|declar\w+|saisi\w*|enregistr\w+|ecri\w+|inscri\w+|mets?|mettre|rentr\w+)(?= |$)/.test(texte) &&
  /(?<= |^)(?:pertes?|casses?|gaspillages?|(?:ai|a|avons|ont|est|sont) (?:jete|casse|perdu|renverse|perime)e?s?)(?= |$)/.test(
    texte,
  ) &&
  !/(?<= |^)(?:combien|quel\w*|qui|total|hier|semaine|mois|declarees|notees|enregistrees)(?= |$)/.test(texte);

/** Ces guides renvoient à IA.LTAIR ou à la recherche : ils tourneraient en rond ici. */
const EN_ROND = new Set(["demander-un-chiffre", "trouver-une-page"]);

/** Guides de l'Aide qui répondent, le meilleur d'abord. Rien si un mot de la question leur échappe. */
export function guidesPour(
  question: string,
  guides: readonly HelpGuide[],
  /** Mots que l'Aide n'a pas à connaître : les prénoms de l'équipe. */
  noms: (mot: string) => boolean = () => false,
): HelpGuide[] {
  // « Répondre à un avis » en vise un seul, pas l'envoi groupé des réponses en retard.
  const cherche = question.replace(
    /(repondre a (?:un|mon|cet|l)) avis(?: (?:positif|google))?(?= |$)(?! client)/,
    "$1 avis client",
  );
  const trouve = searchHelp(cherche, guides, 3);
  if (trouve.offTopic || trouve.missing || trouve.unknown.some((m) => !noms(m))) return [];
  const utiles = trouve.guides.filter((g) => !EN_ROND.has(g.slug));
  // « Comment imprimer le planning ? » : le geste du gérant avant celui du salarié, sauf s'il parle de ses propres horaires.
  const pourSoi = /\bmes (?:horaires|heures|cong|bulletins|fiches)|\bmon planning\b/i.test(question);
  return pourSoi
    ? utiles
    : [...utiles.filter((g) => g.area !== "salarie"), ...utiles.filter((g) => g.area === "salarie")];
}
