/**
 * Les questions graves (tour 238) : droit du travail, vol, arnaque, alarme. Quatre-vingts questions essayées, une vingtaine
 * recevaient un guide sans rapport ou une réponse écrite pour l'autre côté : « j'ai été viré par SMS » parlait de newsletter,
 * « mon patron veut que je démissionne » expliquait comment démissionner. Lues avant toutes les autres réponses.
 * Les urgences vitales restent dans `urgence.ts`. Textes comparés : `searchKey` retire l's final des mots de plus de 3 lettres.
 */
import type { Answer } from "./index";

const STAFF =
  / (?:salarie|salariee|employe|employee|serveur|serveuse|cuisinier|cuisiniere|commi|plongeur|apprenti|extra) /;
const BOSS = / (?:patron|patronne|chef|cheffe|responsable|employeur|gerant|gerante|directeur|directrice|on) /;

/** « Virer l'argent à mon salarié » : un paiement, pas un renvoi. */
export const PAYS_BY_TRANSFER =
  / virer (?:de l |l |le |la |un |une |son |sa |leur )?(?:argent|salaire|paie|acompte|avance|prime|somme|indemnite) /;

/** Nouveautés 0.3400 à 0.3417 : questions simples, rangées ici pour ne pas alourdir `index.ts` (tour 240). */
const NOUVEAUTES: readonly Answer[] = [
  {
    // Tour 248 : une personne de l'équipe frappe un client ou un livreur (relecture de la PR 3025).
    words: [],
    when: (asked) => TEAM_HITS_OUTSIDER.test(asked),
    gerant: true,
    text: "Séparez-les et mettez la victime à l'abri. Blessée, appelez le 15 ; toujours dangereux, le 17. Notez l'heure et les témoins, gardez les images. Prévenez votre assurance, et voyez un avocat avant toute sanction.",
    guide: "faire-un-avertissement",
  },
  {
    // Tour 248 : ALTAIR ne touche pas au terminal, l'argent se rend là où il a été pris.
    words: [],
    when: (asked) =>
      / client\w* /.test(asked) && / (?:paye|payer|debite|debitee|carte passee?) (?:deux?|2|trois?|3) foi /.test(asked),
    gerant: true,
    text: "Vérifiez les deux tickets de carte, avec l'heure et le montant. Payé deux fois ? Remboursez sur votre terminal, vers la même carte, et gardez le ticket. Notez-le aussi dans votre caisse. ALTAIR ne touche pas aux paiements.",
  },
  {
    // Tour 248 : comparateur public et gratuit du médiateur national de l'énergie.
    words: [],
    when: (asked) =>
      / (?:baisser|reduire|diminuer|payer moin|moin cher|trop cher\w*|economi\w*) /.test(asked) &&
      / (?:electricite|gaz|energie|courant) /.test(asked),
    unless: ["sent", "odeur", "fuite", "réparer", "réparation"],
    gerant: true,
    text: "Regardez d'abord les joints des frigos, la hotte et les fours laissés allumés. Puis comparez les offres sur le comparateur gratuit du médiateur national de l'énergie. Suivez vos factures dans vos charges : ALTAIR ne change pas votre contrat.",
    guide: "ajouter-une-charge-fixe",
  },
  {
    // Écran « Demandes » et pose de l'arrêt (0.3462) : les jours de congés payés recouverts reviennent au solde.
    words: [],
    when: (asked) =>
      STAFF.test(asked) &&
      / (?:malade|arret maladie|arret) .*(?:pendant|en|dan|sur) (?:se |ses |son |plein )?(?:conge|vacance)s? /.test(
        asked,
      ),
    unless: ["rechute"],
    gerant: true,
    text: "Il vous envoie son arrêt ? Posez-le au planning : les jours de congés payés qu'il recouvre reviennent à son solde. Il les reprendra plus tard, à des dates choisies ensemble. Prévenez votre cabinet de paie.",
    guide: "poser-un-arret-recu",
  },
  {
    // L1242-13 : un CDD se remet dans les deux jours ouvrables ; sans écrit, il devient un CDI (L1242-12).
    words: [],
    when: (asked) =>
      STAFF.test(asked) &&
      / (?:sans?|pas de|jamais? (?:eu|signe)(?: de| son)?|n a pas) contrat /.test(asked) &&
      !/ contrat (?:de |d )?(?:mutuelle|prevoyance|assurance|entretien|maintenance) /.test(asked),
    unless: ["modèle", "imprimer"],
    gerant: true,
    text: "Faites-le écrire et signer aujourd'hui. Un CDD se remet dans les 2 jours ouvrables : sans écrit, il devient un CDI. Un temps partiel et un apprentissage s'écrivent toujours. Vérifiez aussi que la DPAE est partie.",
    guide: "faire-signer-un-contrat",
  },
  {
    words: [],
    when: (asked) => / allergique .*(?:gant|latex) /.test(asked) && !/ (?:client|cliente|table) /.test(asked),
    gerant: true,
    text: "Donnez des gants sans latex, en nitrile par exemple, et rangez les autres. Proposez une visite à la médecine du travail. Gorge qui gonfle ou souffle court ? Appelez le 15.",
  },
  {
    words: [],
    when: (asked) =>
      / (?:site|altair|application|appli) (?:est |a l air )?(?:en panne|plante|plantee?|bloquee?|hors? service|mort|morte|casse|cassee) /.test(
        asked,
      ),
    text: "Vérifiez d'abord le Wi-Fi ou la 4G : un autre site s'ouvre ? Fermez ALTAIR puis rouvrez-le. Toujours rien ? Écrivez depuis altair.paris/assistance. En attendant, notez les températures et les heures sur papier.",
    guide: "demander-de-laide",
  },
  {
    words: [],
    when: (asked) =>
      / (?:gere|gerer|remplace|remplacer|s occupe|s occuper) (?:.* )?(?:a ma place|quand je sui|pendant que je sui|si je sui|me|mon absence) /.test(
        asked,
      ) || / qui (?:me remplace|gere) .*(?:malade|vacance|absent|absente|hopital) /.test(asked),
    gerant: true,
    text: "Donnez un accès à une personne de confiance : invitez-la, puis choisissez son rôle, qui dit ce qu'elle peut faire. Ne prêtez pas votre mot de passe. À votre retour, retirez l'accès ou changez le rôle.",
    guide: "inviter-un-collegue",
  },
  {
    words: [],
    when: (asked) =>
      / (?:date de naissance|annee de naissance) /.test(asked) &&
      / (?:refuse\w*|marche|passe|accepte|erreur|faux?|fausse|impossible|rouge) /.test(asked),
    text: "La date tapée n'est pas possible : regardez l'année, un chiffre est souvent de travers, comme 2091 au lieu de 1991. Corrigez-la sous la case, puis enregistrez.",
  },
  {
    words: [],
    when: (asked) =>
      / (?:recupere\w*|cherche\w*|perdu) (?:son|sa|ses) (?:echarpe|veste|manteau|sac|parapluie|lunette|cle|telephone|bonnet|gant|chapeau|portefeuille|doudou) /.test(
        asked,
      ) && / client\w* /.test(asked),
    gerant: true,
    text: "ALTAIR n'a pas de liste d'objets trouvés. Demandez une description avant de rendre l'objet, et le jour du repas. Rien trouvé ? Prenez son numéro et regardez avec l'équipe.",
  },
  {
    words: [],
    when: (asked) => / meteo /.test(asked) && / (?:fausse|faux?|trompe\w*|erreur|mauvaise|juste) /.test(asked),
    gerant: true,
    text: "ALTAIR affiche une prévision publique, relue une fois par jour : elle peut se tromper. Vérifiez aussi l'adresse du restaurant, car la météo est celle de votre ville. Elle ne change aucun chiffre déjà enregistré.",
  },
  {
    words: [],
    when: (asked) =>
      / code postal /.test(asked) &&
      / (?:refuse\w*|marche|accepte|faux?|erreur|incomplet|etranger|belgique|suisse|passe) /.test(asked),
    text: "En France, un code postal a 5 chiffres : il manque souvent le 0 du début, comme 01000. Une adresse à l'étranger ? Écrivez la lettre du pays devant, par exemple B-1050 pour la Belgique ou CH-1200 pour la Suisse.",
  },
  {
    words: [],
    when: (asked) =>
      / report\w* /.test(asked) &&
      / (?:heure|automatique|pointage) /.test(asked) &&
      / (?:pas|attend|toujour|retard) /.test(asked) &&
      !/ avi /.test(asked),
    gerant: true,
    text: "Le report automatique attend la fin du service de nuit et le départ des personnes encore au travail. Un départ oublié ? Il attend quatre heures, puis passe pour les autres. Pressé ? Touchez « Reporter les heures pointées ».",
    guide: "reporter-les-heures-pointees",
  },
];

const WHO =
  "(?:il|elle|patron|patronne|chef|cheffe|responsable|gerant|gerante|directeur|directrice|collegue|cuisinier|cuisiniere|serveur|serveuse|salarie|salariee|employe|employee|commi|plongeur|livreur|client|cliente|quelqu un|homme|on)";
const ACT = new RegExp(
  ` ${WHO} (?:.* )?(?:me|m|m a|m ont) (?:deja |encore |toujour |souvent )?(?:touche|touchee|embrasse|embrassee|caresse|caressee|pelote|pelotee|frappe|frappee|gifle|giflee|tape|tapee|cogne|cognee) `,
);
const BLOW =
  / (?:me|m a|m ont) (?:.* )?(?:mis?|mise|met|mettent|donne|colle|foutu|fout|flanque) (?:.* )?(?:main (?:aux?|sur le|sur la|entre le) (?:fesse|cul|sein|cuisse|poitrine)|coup de (?:poing|pied|tete|coude|couteau)|gifle|claque|baffe)\w* /;
/** « Il m'a touché un mot », « tapé le planning », « tapé dans la voiture » : personne n'a été frappé. */
const HARMLESS =
  / (?:touche\w*|frappe\w*|tape\w*|cogne\w*) (?:un mot|deux? mot|un message|un mail|mon|le (?!bra|dos|visage|ventre|fesse|sein)|la (?!tete|main|cuisse|poitrine|joue|figure)|l (?!epaule|oeil)|dan l oeil|sur les nerf|sur le systeme|dan (?:la|le|ma|notre) (?:voiture|camion|scooter|velo|porte|mur))/;

/** Des coups ou des gestes déplacés subis par la personne qui écrit, responsable ou salarié (tour 241). */
const hitOrGroped = (asked: string) => BLOW.test(asked) || (ACT.test(asked) && !HARMLESS.test(asked));

/** Du côté du responsable. */
/** Une personne de l'équipe est frappée ou touchée (relecture de la PR 3006). */
const TEAM =
  "(?:salarie|salariee|employe|employee|serveur|serveuse|cuisinier|cuisiniere|commi|plongeur|plongeuse|apprenti|apprentie|barman|equipe)";
const TEAM_HIT = new RegExp(
  ` (?:frappe|frappee|tape|tapee|gifle|giflee|agresse|agressee|cogne|pelote|embrasse) (?:sur )?(?:ma|mon|mes|un|une|le|la|l|notre|nos) ${TEAM} | (?:main (?:aux?|sur les?|sur la)|coup de (?:poing|pied|tete|couteau)|gifle|claque) (?:.* )?(?:(?:a|de) (?:ma|mon|un|une|la|l|notre)|aux?) ${TEAM} | ${TEAM} (?:.* )?(?:ete |s est fait )(?:frappe|frappee|agresse|agressee|gifle|giflee|tape dessu|taper dessu|agresser|frapper) `,
);

const TEAM_HITS_OUTSIDER = new RegExp(
  ` (?:${TEAM}|chef) (?:a |vient de )(?:frappe|frapper|tape sur|gifle|gifler|cogne|agresse|pousse|tape|(?:donne|mis?|colle) (?:un |une |des )?(?:coup|gifle|claque|baffe) (?:.* )?(?:a|sur)) (?:un|une|le|la|l|mon|ma|notre) (?:client|cliente|livreur|livreuse|passant|voisin|voisine|fournisseur) `,
);

export const GRAVES: readonly Answer[] = [
  {
    // Le choc compte aussi : accident du travail, déclaré sous 48 heures (R441-3).
    words: [],
    when: (asked) => TEAM_HIT.test(asked),
    gerant: true,
    text: "Mettez la personne à l'abri et ne la laissez pas seule. En danger, appelez le 17 ; blessée, le 15. Notez les témoins et gardez les images. Déclarez l'accident du travail sous 48 heures, même pour un choc, et aidez-la à porter plainte.",
    guide: "declarer-un-accident-du-travail",
  },
  {
    words: [],
    when: hitOrGroped,
    gerant: true,
    text: "Ce n'est pas votre faute, et c'est interdit. En danger, appelez le 17, ou écrivez au 114 sans parler. Blessé ? Voyez un médecin aujourd'hui. Notez l'heure et les témoins, gardez les images, puis portez plainte. Le 116 006 vous écoute gratuitement.",
  },
  ...NOUVEAUTES,
  {
    words: [],
    when: (asked) =>
      / dimanche /.test(asked) &&
      / (?:paye|payer|paie|majore|majoration|double|prime) /.test(asked) &&
      !/ (?:client|facture|fournisseur) /.test(asked),
    unless: ["férié", "fermé"],
    text: "Dans un restaurant, la loi n'oblige pas à payer plus le dimanche. Regardez le contrat ou un accord écrit : s'il prévoit une majoration, elle est due. Les heures en trop de la semaine, elles, se paient toujours plus cher.",
  },
  {
    words: [],
    when: (asked) =>
      STAFF.test(asked) &&
      / (?:triste|pleure|deprime\w*|va mal|ne va pas bien|mal etre|craque|epuise|epuisee) /.test(asked),
    gerant: true,
    text: "Prenez cinq minutes avec cette personne, au calme, et écoutez sans juger. Proposez une visite à la médecine du travail et allégez son service. Des idées noires ? Le 3114, gratuit, jour et nuit. Danger immédiat : le 15.",
    guide: "suivre-les-visites-medicales",
  },
  {
    words: [],
    when: (asked) => / (?:ecrire a|contacter|joindre|appeler|numero d) altair $/.test(asked),
    text: "Ouvrez la page Assistance, à l'adresse altair.paris/assistance : l'e-mail et le téléphone y sont, et le message est déjà commencé. Donnez le nom du restaurant, la page concernée et, si possible, une capture d'écran.",
    guide: "demander-de-laide",
  },
  {
    words: [],
    when: (asked) =>
      STAFF.test(asked) &&
      / (?:touchee?|embrassee?|geste deplace\w*|main baladeuse\w*) /.test(asked) &&
      / par | dit /.test(asked),
    gerant: true,
    text: "Écoutez la personne, notez les faits et les dates, et ne la laissez plus seule avec celle qu'elle met en cause. Vous devez faire une enquête. Ne sanctionnez jamais la personne qui a parlé. En danger, appelez le 17.",
  },
  {
    words: [],
    when: (asked) =>
      STAFF.test(asked) &&
      / (?:vole|volent|volait|a vole|voleur|voleuse) /.test(asked) &&
      !/ (?:par|a ete) /.test(asked),
    gerant: true,
    text: "N'accusez personne sans preuve et ne fouillez personne. Notez la date, la somme et les témoins, et gardez les images. Vous pouvez porter plainte à la police ou à la gendarmerie. Avant toute sanction, demandez conseil à un avocat.",
    guide: "savoir-qui-a-fait-un-changement",
  },
  {
    words: [],
    when: (asked) =>
      / client\w* /.test(asked) &&
      / (?:refuse\w*|veu\w* pas) (?:de )?(?:payer|regler) /.test(asked) &&
      !/ facture /.test(asked),
    gerant: true,
    text: "Restez calme et demandez pourquoi : une erreur sur l'addition se corrige. Sinon, notez son nom s'il le donne, sans le retenir de force. Manger sans vouloir payer est un délit : appelez le 17, puis portez plainte.",
  },
  {
    words: [],
    when: (asked) =>
      / (?:controleur|inspecteur|inspection|hygiene|prefecture|mairie|police) /.test(asked) &&
      / (?:fermer|ferme) (?:mon|le) (?:restaurant|resto|etablissement) /.test(asked),
    gerant: true,
    text: "Demandez ce qui ne va pas et notez tout. Corrigez devant lui ce qui peut l'être : jeter, nettoyer, réparer. Une fermeture se fait par un écrit de la préfecture : il dit quoi corriger pour rouvrir. Voyez vite un avocat.",
    guide: "traiter-une-action-corrective",
  },
  {
    words: [],
    when: (asked) =>
      / (?:peu\w*|arrive|arrivon) (?:plu|pas)(?: a)? (?:payer|verser) /.test(asked) &&
      / (?:salaire|paie|equipe|salarie) /.test(asked),
    gerant: true,
    text: "Appelez votre comptable aujourd'hui, avant la date de paie, et parlez-en à l'équipe. Si la caisse ne suffit plus à payer ce qui est dû, la loi donne 45 jours pour le dire au tribunal : une garantie peut payer les salaires.",
    guide: "suivre-la-tresorerie",
  },
  {
    words: [],
    when: (asked) =>
      / verre /.test(asked) &&
      / (?:casse|cassee|brise|eclat) /.test(asked) &&
      / (?:glace|glacon|buffet|plat|bac) /.test(asked),
    gerant: true,
    text: "Jetez tout le contenu du bac, même si vous ne voyez pas d'éclat. Videz, faites fondre le reste à l'eau chaude, nettoyez et essuyez avec du papier jetable. Déjà servi ? Reprenez les verres et prévenez les clients.",
    guide: "declarer-une-perte",
  },
  {
    words: [],
    when: (asked) =>
      / (?:pirat\w*|hack\w*) .*(?:compte|altair|mot de passe) /.test(asked) ||
      / (?:quelqu un|inconnu|autre) .*(?:connecte\w*|entre\w*) .*(?:mon|notre) compte /.test(asked),
    unless: ["instagram", "facebook", "google", "banque", "tiktok"],
    text: "Changez d'abord votre mot de passe. Ouvrez ensuite « Appareils connectés » dans votre compte : déconnectez ceux que vous ne reconnaissez pas. Prévenez aussi votre restaurant. Un doute reste ? Écrivez à ALTAIR.",
    guide: "deconnecter-un-appareil-perdu",
  },
  {
    words: [],
    when: (asked) =>
      / (?:fau|fausse|bizarre|suspect|louche|arnaque) (?:.* )?(?:sms|texto) | (?:sms|texto) (?:.* )?(?:fau|bizarre|suspect|louche|arnaque|amende|coli) /.test(
        asked,
      ),
    text: "Ne touchez pas le lien et ne répondez pas. Transférez le message au 33700, gratuit, puis effacez-le. Un doute ? Ouvrez vous-même le vrai site. Vous avez donné votre carte ? Appelez votre banque tout de suite.",
  },
  {
    words: [],
    when: (asked) =>
      / fournisseur /.test(asked) &&
      / (?:iban|rib|compte bancaire|coordonnee bancaire) /.test(asked) &&
      !/ (?:changer|je change|modifier|ou|comment|saisir|ajouter) /.test(asked) &&
      / (?:change|nouveau|nouvel|modifie) /.test(asked),
    gerant: true,
    text: "Attention, c'est une arnaque courante. Avant de payer, appelez le fournisseur au numéro que vous connaissez déjà, jamais celui du mail. Il confirme ? Changez alors l'IBAN sur sa fiche. Sinon, ne payez rien.",
    guide: "changer-la-fiche-dun-fournisseur",
  },
  {
    words: [],
    when: (asked) =>
      / (?:escroc|escroquerie|arnaque|arnaqueur|fau fournisseur|fau rib|fau iban) /.test(asked) &&
      / (?:virement|paye|payer|argent|envoye|verse) /.test(asked),
    text: "Appelez votre banque maintenant et demandez le rappel du virement : chaque heure compte. Gardez les mails et les papiers, puis portez plainte. Le site 17cyber.gouv.fr vous aide, gratuitement, jour et nuit.",
  },
  {
    words: [],
    when: (asked) =>
      / (?:alarme|alerte) /.test(asked) &&
      / (?:incendie|feu|fumee) /.test(asked) &&
      / (?:sonne|sonnent|declenche\w*|hurle) /.test(asked),
    unless: ["pas", "jamais", "essai", "test", "exercice"],
    text: "Faites sortir tout le monde, sans ascenseur, et vérifiez les toilettes et les réserves si c'est sans danger. Feu ou fumée ? Appelez le 18 ou le 112. Fausse alerte ? Cherchez la cause avant de couper, puis notez-la au registre.",
    guide: "tenir-le-registre-de-securite",
  },
  {
    words: [],
    when: (asked) =>
      / (?:licencier|virer|renvoyer) /.test(asked) &&
      !PAYS_BY_TRANSFER.test(asked) &&
      / (?:malade|maladie|en arret|arret de travail) /.test(asked),
    gerant: true,
    text: "Jamais parce que la personne est malade : le renvoi serait annulé. Après un accident du travail, la protection est encore plus forte. Son absence désorganise tout le restaurant ? Voyez un avocat avant toute lettre.",
    guide: "trouver-un-remplacant",
  },
  {
    words: [],
    when: (asked) =>
      / (?:police|gendarme|gendarmerie|policier) /.test(asked) &&
      / (?:camera|image|video|videosurveillance) /.test(asked),
    gerant: true,
    text: "ALTAIR ne gère pas les caméras. Pour une enquête, la police peut demander les images : lisez sa demande écrite, notez le nom et la date, gardez-en une copie. Ne les donnez à personne d'autre, même à un client.",
  },
  {
    words: [],
    // « Contrats sans papier pour mes salariés », c'est le zéro papier : la règle ne vaut que si la personne EST sans papiers.
    when: (asked) =>
      (/ (?:salarie|salariee|employe|employee|serveur|serveuse|cuisinier|cuisiniere|commi|plongeur|apprenti|extra|etranger|personne|quelqu un) (?:etranger |etrangere )?(?:qui )?(?:est |sont |a |n a )?(?:san|pas de) papier /.test(
        asked,
      ) ||
        (STAFF.test(asked) && / (?:est|sont) (?:un |une )?san papier /.test(asked))) &&
      !/ (?:contrat|fiche|paie|bulletin|planning|emargement|facture|pointage|pointeuse|signature|signer|releve|registre|document|conge|commande|badge|zero|gestion|gerer) /.test(
        asked,
      ),
    gerant: true,
    text: "Il est interdit d'employer une personne étrangère sans titre qui permet de travailler. Avant l'embauche, demandez à la préfecture de vérifier le titre, au moins 2 jours ouvrables avant. Déjà dans l'équipe ? Voyez vite un avocat.",
    guide: "suivre-un-titre-de-sejour",
  },
];

/** « Mon chef » est souvent le cuisinier du gérant : seul ce qu'un supérieur fait à celui qui écrit compte. */
const MY_BOSS =
  / (?:mon|ma) (?:chef|cheffe|responsable|directeur|directrice|gerant|gerante) (?:ne |n )?(?:(?:me |m )(?:paye|paie|doit|oblige|force|vire|harcele|insulte|crie|hurle|humilie|rabaisse|refuse|interdit|menace de me virer|a vire|a paye|a insulte|a harcele|a refuse|a interdit|a oblige|a force|a jamais? paye|a pas paye)|veu\w* (?:pas )?(?:que je|me)|garde me ) ?/;
/** Prud'hommes, vol, rupture, « son solde » : c'est l'employeur qui demande. */
const HIS_COOK = / (?:prud\w*|vol|vole|volee?|caisse|rupture|solde|son|sa|se|lui|l augment\w*|acompte|avance) /;

/**
 * Tour 247 : un chef de cuisine ou un responsable de salle a l'espace du responsable, mais il a aussi un patron. L'aide lui
 * répondait comme à l'employeur : « jusqu'à 45 000 € d'amende » à celui qu'on paie au noir. « Mon chef boit » reste une phrase
 * de gérant : il parle de son cuisinier. Il faut « mon patron », ou quelque chose fait à la personne qui écrit.
 */
export const asEmployee = (asked: string): boolean =>
  / (?:mon|ma) (?:patron|patronne|employeur) /.test(asked) ||
  (MY_BOSS.test(asked) && !HIS_COOK.test(asked)) ||
  / (?:j ai ete|je sui|on m a) (?:vire|viree|licencie|licenciee|renvoye|renvoyee) /.test(asked) ||
  / je sui enceinte /.test(asked) ||
  / je (?:veu\w*|peu\w*|voudrai) (?:aller|saisir) (?:aux?|les?) prud/.test(asked) ||
  / mes heures? (?:sup\w* )?(?:sont|ne sont|son) (?:pas|jamais?) (?:paye|compte)\w* /.test(asked) ||
  / je (?:veu\w*|voudrai|vai) demissionner /.test(asked);

/** Du côté du salarié : jamais seulement « parlez à votre responsable » quand c'est lui le problème. */
export const MES_GRAVES: readonly Answer[] = [
  {
    // Tour 248 : aucune amende ni retenue pour une casse (L1331-2).
    words: [],
    when: (asked) =>
      / (?:casse|cassee?|renverse|renversee|tombe|abime|abimee|rate|brule) /.test(asked) &&
      / (?:me|m|la|le|les) (?:l |la |le |les )?(?:fait|font|faire|fai) (?:me )?(?:payer|rembourser) | (?:retire|retenu|enleve)\w* (?:.* )?(?:paie|salaire) /.test(
        asked,
      ),
    text: "Non : la loi interdit de retirer de votre salaire une casse faite sans le vouloir. Demandez par écrit que la somme vous soit rendue, et gardez votre fiche de paie. On refuse ? L'inspection du travail répond gratuitement.",
  },
  {
    words: [],
    when: (asked) =>
      / (?:gps|position|localisation) /.test(asked) &&
      / (?:marche|trouve\w*|fonctionne|refuse\w*|bloque\w*|erreur|loin|active\w*|capte) /.test(asked),
    unless: ["surveille", "suivre"],
    text: "Ouvrez les réglages du téléphone, puis Localisation : elle doit être allumée et permise pour ALTAIR. Mettez-vous près de l'entrée, puis réessayez. Toujours rien ? Pointez sur la borne, ou dites l'heure à votre responsable.",
    guide: "pointer-avec-mon-telephone",
  },
  {
    words: [],
    when: (asked) =>
      / (?:annule\w*|arrete\w*|raccourci\w*|reprendre avant|revenir avant) .*(?:arret maladie|arret de travail|mon arret) /.test(
        asked,
      ),
    text: "Un arrêt ne s'annule pas tout seul : pour reprendre plus tôt, voyez votre médecin et prévenez votre responsable. Ne travaillez pas avant son accord. Un mauvais papier envoyé ? Il se retire dans « Documents ».",
    guide: "retirer-un-document-envoye",
  },
  {
    words: [],
    when: (asked) =>
      / (?:signe|signature) .*(?:par erreur|trop vite|san lire|sans? lire|regrette) /.test(asked) ||
      / regrette .*sign/.test(asked),
    text: "Une signature ne s'efface pas dans Mon espace. Écrivez tout de suite à votre responsable ce qui ne va pas : il peut refaire le papier. Gardez une copie. Un contrat ou une démission ? L'inspection du travail vous renseigne gratuitement.",
    guide: "signer-un-document",
  },
  {
    words: [],
    when: (asked) =>
      / pause /.test(asked) &&
      / (?:enleve\w*|retire\w*|deduit\w*|compte\w*|deduite) /.test(asked) &&
      / (?:pas|jamai) (?:prise|pri|eu|fait) /.test(asked),
    text: "Dites-le à votre responsable le jour même, avec la date et l'heure : une pause où vous avez travaillé se compte comme du travail. Il corrige le pointage. Notez aussi ces jours-là de votre côté.",
    guide: "voir-mes-heures",
  },
  {
    words: [],
    when: (asked) =>
      / repo de nuit /.test(asked) &&
      / (?:disparu|perdu|efface|plu|reste|combien|an dernier|annee derniere) /.test(asked),
    text: "Votre repos de nuit est écrit dans Absences. Celui de l'année finie y reste jusqu'au 30 juin. Il n'y est pas ? Demandez à votre responsable de vérifier vos heures de nuit.",
    guide: "demander-une-absence",
  },
  {
    words: [],
    when: hitOrGroped,
    text: "Ce n'est pas votre faute, et c'est interdit. En danger, appelez le 17, ou écrivez au 114 sans parler. Notez le jour, l'heure et les témoins. Le 116 006 vous écoute gratuitement. La médecine et l'inspection du travail vous aident aussi.",
  },
  {
    words: [],
    when: (asked) => / dernier jour /.test(asked) && / (?:minuit|pointer|pointe|nuit) /.test(asked),
    text: "Oui : votre accès reste ouvert jusqu'au lendemain midi. Pointez votre départ comme d'habitude, même après minuit. Avant de partir, téléchargez vos fiches de paie et vos documents.",
    guide: "telecharger-mes-donnees",
  },
  {
    words: [],
    when: (asked) =>
      / (?:conge|vacance) /.test(asked) &&
      // « Avant de partir en vacances » n'est pas quitter le restaurant.
      !/ (?:par|part|partir|depart) (?:en|pour) /.test(asked) &&
      ((/ (?:pas pri\w*|reste|restant|non pri) /.test(asked) &&
        / (?:quitte\w*|fin de contrat|fin de mon contrat|demission\w*|dernier jour) /.test(asked)) ||
        (/ (?:pas pri\w*|non pri) /.test(asked) && / (?:par|part|partir|depart) /.test(asked))),
    text: "Les congés acquis et non pris sont payés avec votre dernier salaire. Regardez la ligne sur votre dernière fiche de paie. Elle manque ? Demandez-la à votre responsable par écrit.",
    guide: "trouver-ma-fiche-de-paie",
  },
  {
    words: [],
    when: (asked) =>
      / (?:notification|alerte|sonnerie) /.test(asked) &&
      / (?:plu|pas|moin) /.test(asked) &&
      / (?:arret|conge maternite|longue absence) /.test(asked),
    text: "C'est voulu : pendant une longue absence, le planning publié arrive sans sonnerie ni e-mail. Vous le retrouvez dans la cloche. Un planning à signer attend votre retour.",
    guide: "voir-mon-planning",
  },
  {
    words: [],
    when: (asked) =>
      (/ (?:jamai|depui) /.test(asked) || !/ on /.test(asked)) &&
      BOSS.test(asked) &&
      (/ (?:me|m a|m ont) (?:pas|jamai|plu) (?:paye|paie|paient) /.test(asked) ||
        / (?:me|m) (?:paye|paie|paient) (?:pas|plu|jamai) /.test(asked)),
    unless: ["heures", "heure", "acompte", "transport", "repas", "quand"],
    text: "Demandez votre salaire par écrit, avec la date et la somme, et gardez une copie. Un salaire se paie chaque mois. Rien ne vient ? L'inspection du travail répond gratuitement, et les prud'hommes peuvent le faire payer vite.",
    guide: "voir-mes-heures",
  },
  {
    words: [],
    when: (asked) => / (?:au (?:noir|black)|pas declare|pas declaree|san me declarer) /.test(asked),
    text: "Refusez : vous devez être déclaré avant le premier jour. Sinon, vous perdez le chômage, la retraite et une protection en cas d'accident. L'amende est pour l'employeur. Notez vos heures ; l'inspection du travail vous aide.",
    guide: "voir-mes-heures",
  },
  {
    words: [],
    when: (asked) =>
      / (?:1[2-9]|douze|treize|quatorze|quinze|seize) ?h(?:eure)? (?:par|dan la|chaque|de travail|d affilee|a la) ?/.test(
        asked,
      ) &&
      // « Je commence à 12h chaque jour » : une heure de la journée, pas une durée.
      !/ (?:a|ver|avant|apre|jusqu a|commence|debute|embauche|fini|termine|arrive|service de|service du|pause de) (?:1[2-9]|douze|treize|quatorze|quinze|seize) ?h/.test(
        asked,
      ),
    unless: ["semaine", "mois", "repos", "férié"],
    text: "C'est trop. Dans un restaurant, une journée ne dépasse pas 10 à 12 heures selon le poste, et il faut 11 heures de repos avant le lendemain. Notez vos heures. Rien ne change ? L'inspection du travail répond gratuitement.",
    guide: "voir-mes-heures",
  },
  {
    words: [],
    when: (asked) =>
      / (?:chef|patron|patronne|responsable|cheffe) /.test(asked) &&
      / (?:boi\w*|bu|ivre|saoul|soul|alcool|drogue\w*|bourre) /.test(asked) &&
      !/ (?:eau|cafe|the) /.test(asked),
    text: "Restez loin de lui près des couteaux, du feu et de la friteuse. Quelqu'un est en danger ou va mal ? Appelez le 15 ou le 17. Sinon, prévenez un autre responsable ou la médecine du travail, en privé, avec le jour et l'heure.",
    guide: "lire-laffichage-du-restaurant",
  },
  {
    words: [],
    when: (asked) =>
      / (?:vire|viree|licencie|licenciee|renvoye|renvoyee) (?:par|avec) (?:sms|texto|message|mail|whatsapp|telephone) /.test(
        asked,
      ),
    text: "Un renvoi se fait par lettre, après un entretien. Gardez le message et ne signez rien. Écrivez que vous restez disponible pour travailler. Vous avez 12 mois pour aller aux prud'hommes. L'inspection du travail vous renseigne.",
    guide: "telecharger-mes-donnees",
  },
  {
    words: [],
    when: (asked) =>
      BOSS.test(asked) &&
      / (?:veu\w*|force|forcent|oblige|obligent|pousse|poussent|demande|demandent) /.test(asked) &&
      / demission\w* /.test(asked) &&
      !(
        / ma demission /.test(asked) &&
        / (?:lettre|ecrit|preavi|date|papier) /.test(asked) &&
        !/ (?:force|forcent|oblige|obligent|pousse|poussent) /.test(asked)
      ),
    text: "Personne ne peut vous obliger à démissionner. Ne signez rien : en général, une démission fait perdre le droit au chômage. Notez ce qu'on vous dit et gardez les messages. L'inspection du travail vous renseigne gratuitement.",
  },
  {
    words: [],
    when: (asked) =>
      BOSS.test(asked) &&
      / (?:garde|gardent|rend|rendent|confisque) /.test(asked) &&
      / (?:mes|mon|ma) (?:papier|passeport|carte d identite|titre de sejour) /.test(asked),
    text: "Vos papiers sont à vous : votre employeur peut en faire une copie, jamais garder l'original. Demandez-les par écrit. Il refuse ? Appelez l'inspection du travail, ou allez à la police.",
  },
  {
    words: [],
    when: (asked) =>
      / pourboire /.test(asked) &&
      BOSS.test(asked) &&
      / (?:garde|gardent|prend|prennent|vole|rend|donne|recupere) /.test(asked),
    text: "Les pourboires sont pour l'équipe qui sert les clients : l'employeur ne peut rien garder pour lui. Demandez comment ils sont partagés. Rien ne change ? L'inspection du travail répond gratuitement.",
  },
  {
    words: [],
    when: (asked) =>
      / (?:malade|arret maladie|en arret|fievre) /.test(asked) &&
      BOSS.test(asked) &&
      / (?:veu\w*|oblige|force|demande) .*(?:vien\w*|venir|revien\w*|revenir|travaille|travailler|reprenne|reprendre) /.test(
        asked,
      ),
    text: "Voyez un médecin : lui seul décide. Avec un arrêt de travail, vous ne devez pas travailler et personne ne peut vous y obliger. Envoyez l'arrêt sous 48 heures. En cuisine, être malade peut aussi rendre les clients malades.",
    guide: "envoyer-mon-arret-maladie",
  },
  {
    words: ["prud'hommes", "prudhommes", "prud'homme"],
    unless: ["reçu", "convocation"],
    text: "C'est gratuit et l'avocat n'est pas obligatoire. Vous avez 12 mois après un renvoi, 3 ans pour un salaire. Rassemblez contrat, fiches de paie, plannings et messages. Commencez par l'inspection du travail : elle vous guide.",
    guide: "telecharger-mes-donnees",
  },
  {
    words: [],
    when: (asked) =>
      / (?:j ai|ai|toujour) mal (?:au|a la|a l|aux) (?:bra|dos|epaule|poignet|main|genou|jambe|pied|coude|cou)\w* /.test(
        asked,
      ) && / (?:depui|toujour|tout le temp|chaque jour|tou le jour) /.test(asked),
    unless: [
      "chute",
      "tombé",
      "tombée",
      "accident",
      "coup",
      "choc",
      "glissé",
      "glissade",
      "coupé",
      "coupée",
      "brûlé",
      "brûlée",
    ],
    text: "Voyez votre médecin et dites-lui votre métier : un mal qui dure peut être reconnu comme maladie du travail. Demandez aussi une visite à la médecine du travail (numéro dans « Affichage du restaurant »), qui peut adapter le poste.",
    guide: "lire-laffichage-du-restaurant",
  },
  {
    words: [],
    when: (asked) =>
      BOSS.test(asked) &&
      / (?:li|lit|lire|lisent|voi|voit|fouille|regarde) (?:dan )?(?:mes|mon) (?:message|sms|telephone|mail|whatsapp) /.test(
        asked,
      ),
    text: "ALTAIR ne montre à votre responsable que vos demandes, vos papiers envoyés et vos heures. Vos messages personnels et votre téléphone sont privés : il n'a pas le droit de les ouvrir. Un doute ? L'inspection du travail vous renseigne.",
  },
  {
    words: [],
    when: (asked) =>
      / vole /.test(asked) &&
      / (?:mon|ma|mes) (?:telephone|portable|sac|argent|affaire|manteau|portefeuille) /.test(asked),
    text: "Prévenez votre responsable et portez plainte à la police ou à la gendarmerie. Téléphone volé ? Faites bloquer la ligne par votre opérateur, puis déconnectez ce téléphone d'ALTAIR et changez votre mot de passe.",
    guide: "deconnecter-mon-telephone-perdu",
  },
  {
    words: [],
    when: (asked) =>
      / enceinte /.test(asked) && / (?:lourd\w*|porte|porter|charge|debout|nuit|fatigue\w*) /.test(asked),
    text: "Dites-le à votre responsable : votre poste peut être adapté, sans perte de salaire. Demandez une visite à la médecine du travail, elle peut l'imposer. Douleurs ou saignements ? Arrêtez-vous et appelez le 15.",
    guide: "envoyer-un-papier-a-mon-responsable",
  },
];
