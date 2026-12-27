import { nommeLeSujet } from "./lexique";
import { normaliser } from "./texte";

/**
 * « Je prépare quoi ? », « ça dure combien de temps ? », « ça change quoi ? » juste après une règle du métier
 * (IA.LTAIR, audit 360°, tour 93) : aucun mot ne nomme un autre sujet, la question parle donc de la règle qui vient d'être dite.
 */
const LIAISON = new Set(
  (
    "attendant attendre continuer continue service ouvrir ouvre fermer ferme nettoyer reparer accueillir clients prend prendre leur du coup et mais donc alors ok d accord ca cela c est il elle ils elles on je j tu nous vous lui leur le la l les en y me m se s ce n ne ni " +
    "pas plus moins sont etait sera serait ete a ai ont au aux un une que qu quoi comment combien quand ou qui pourquoi quel quelle quels quelles " +
    "de d du temps delai delais fois maximum max minimum vraiment aussi maintenant apres avant tout suite meme si pour sans avec grave urgent " +
    "change changer dure durer prepare preparer fais fait faire faut doit doivent dois devrais peux peut pouvoir oblige obligee obligatoire legal legale " +
    "autorise interdit risque risquer refuse refuser accepte accepter dis dit dire demande demander note noter envoie envoyer garde garder jette jeter " +
    "appelle appeler previens prevenir montre montrer cherche trouve trouver commence commencer marche arrive sert servir utilise utiliser " +
    "soumis imposable gratuit cher suffit suffisant normal bien mieux possible necessaire"
  ).split(" "),
);
/** « On a fait combien ? », « qui est là ? » : une vraie question sur les chiffres ou l'équipe, malgré des mots courants. */
const AUTRE_SUJET =
  /(?<= |^)(?:(?:j ai|on a|nous avons|ai je|a t on) (?:\w+ )?fait|qui est la|je dois combien|on doit combien|combien (?:je|on|nous) (?:dois|doit|devons|fais|fait|faisons))(?= |$)/;

const IMPOSABLE = /(?<= |^)(?:soumis|soumise) (?:aux?|a l|a la) (?:charges|cotisations|impots?|tva)(?= |$)/;

export function renvoieALaRegle(ecrit: string): boolean {
  const mots = ecrit.replace(IMPOSABLE, "soumis").split(" ");
  return mots.length <= 10 && !AUTRE_SUJET.test(ecrit) && mots.every((m) => LIAISON.has(m));
}

/** « Je peux… », « il doit… », « je lui dois… », sans dire de quoi : la suite d'une conversation. */
const SANS_SUJET =
  /^(?:(?:et|mais|alors|donc|du coup) )*(?:est ce que )?(?:je|on|il|elle|ils|elles) (?:(?:le|la|les|l|lui|leur|en|y|ne) )*(?:peux|peut|peuvent|dois|doit|doivent|risque|risquent)(?= |$)/;
const PARLE_D_ARGENT =
  /(?<= |^)(?:argent|banque|compte|treso\w*|solde|sous|pay\w*|regl\w*|achet\w*|invest\w*|cash|tenir|tient|finir|depens\w*|decouvert|virements?|prelev\w*|financ\w*|permettre|moyens|euros?|factur\w*|fournisseurs?|echeances?|combien)(?= |$)|\d/;
/** Une suite sans sujet tombée par hasard sur la banque, les factures ou un guide lointain : mieux vaut dire qu'on n'a pas compris. */
export const reponseAuHasard = (ecrit: string, b: { sujet: string; certitude: string }): boolean =>
  SANS_SUJET.test(ecrit) &&
  ((b.sujet === "page" && b.certitude === "partielle") ||
    (["tresorerie", "a_payer"].includes(b.sujet) && !PARLE_D_ARGENT.test(ecrit)));

/** « Il… », « c'est… », « je le… », « … avec ? » : la phrase parle de ce qui vient d'être dit. */
const PARLE_DE_LUI =
  /^(?:(?:et|mais|alors|donc|du coup|est ce que|est ce qu|comment|quand|pourquoi|combien|ou) )*(?:(?:il|elle|ils|elles) (?!(?:(?:me|nous|te|lui|leur|n|ne) )?(?:faut|reste|manque|y|pleut|fait (?:chaud|froid|beau))(?= |$))|(?:c est|c|cela) |ca (?=(?:coute\w*|marche|fait|va|vaut|me|nous|se|s|sert|change|prend|dure|compte|suffit|peut|doit|risque|arrive|depend|represente|rapporte|m|n|ne)(?= |$))|(?:je|on|tu|nous) (?:(?:ne|n) )?(?:le|la|les|l|lui|leur|en|y) )|(?<= )(?:avec|dedans|dessus|aussi)$/;
/** Des mots qui nomment un sujet ailleurs, mais pas ici : « il gagne combien », « je le paie ». */
const PAS_UN_SUJET =
  /(?<= |^)(?:(?:il|elle|ils|elles) gagne(?:nt)?|(?:le|la|les|l|lui|leur) (?:paie|paye|dois|compte|faire|fais)|(?:peux|peut|dois|doit) (?:en )?faire|ca(?= (?:coute\w*|marche|fait|va|vaut|me|nous|se|s|sert|change|prend|dure|compte|suffit|peut|doit|risque|arrive|depend|represente|rapporte|m|n|ne)(?= |$)))(?= |$)/g;

/**
 * Après une règle du métier, « il ne répond pas » ou « je peux en faire une sauce avec ? » ne nomme aucun autre sujet :
 * une réponse tirée de la banque, du planning ou d'un guide lointain serait du hasard.
 */
export function suiteEgaree(ecrit: string, b: { sujet: string; titre: string; certitude: string }): boolean {
  if (ecrit.split(" ").length > 10 || !PARLE_DE_LUI.test(ecrit)) return false;
  if (b.titre === "Je n'ai pas compris") return true;
  const reste = ecrit.replace(PAS_UN_SUJET, "");
  // Un mot du titre est dans la question : « il a besoin d'une visite médicale » et « Visites médicales ».
  const titre = normaliser(b.titre).split(" ");
  if (reste.split(" ").some((m) => m.length > 4 && titre.some((t) => t.slice(0, 5) === m.slice(0, 5)))) return false;
  if (b.sujet === "page") return true;
  return nommeLeSujet(reste, b.sujet) === false;
}

/** « Je fais quoi ? », « je prépare quoi ? » : la règle répond en entier. */
export const demandeLesGestes = (ecrit: string): boolean =>
  /^(?:et )?en attendant$|(?<= |^)(?:fais|fait|faire|prepare|preparer|commence|commencer) (?:quoi|comment)(?= |$)|(?<= |^)(?:que|quoi|comment) (?:je |on |dois je )?(?:dois |doit |peux |peut )?(?:faire|fais|preparer|commencer)(?= |$)/.test(
    ecrit,
  );
