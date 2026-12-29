import { searchKey } from "@/lib/search/pages";

/**
 * Tour 219 : les questions d'avant de toucher un bouton (« est-ce que le client est prévenu ? », « qui le voit ? »,
 * « est-ce que je perds ses fiches de paie ? »). Un guide dit comment faire ; ici, la réponse commence par oui ou non.
 * Les motifs lisent la question passée par `searchKey` : sans accent, et sans « s » ni « x » à la fin d'un mot long.
 */
export type Before = {
  /** Tous doivent se trouver dans la question. */ asks: readonly RegExp[];
  text: string;
  guide?: string;
};

/** « Est-ce que… », « si je… », « qui voit… », « que se passe-t-il… » : la question porte sur la suite, pas sur le geste. */
const BEFORE =
  / (?:(?:il|elle|equipe|salarie) (?:recoi\w*|est prevenu\w*)|est ce qu\w*|es ce qu\w*|esque|si (?:je|j|on|un|une|il|elle|mon|ma|le|la)|qui (?:peut |pourra )?(?:voi[rt]|lire|lit|voient)|qu est ce qui se passe|que se passe|il se passe quoi|ca fait quoi|je (?:peu|pourrai|perd)|peur|risque\w*|m entrainer|c est visible|ca se voit) /;
const SEE = / (?:voi[tr]|voient|visible|lit|lire|lisent|sait|savent|acce) /;
const TOLD =
  / (?:prevenu\w*|previen\w*|recoi\w*|recevoir|message|mail|notification|notif|alerte|sait|savent|averti\w*) /;
const LOSE = / (?:perd\w*|efface\w*|disparai\w*|disparu\w*|garde\w*|reste\w*|casse\w*|retrouve\w*) /;
const DROP = / (?:supprim\w*|efface\w*|enleve\w*|retire\w*|archiv\w*|vire\w*) /;
const BACK = / (?:revenir|arriere|annuler|changer|modifier|corriger|defaire|deverrouiller|recuperer) /;
const NEXT = / (?:se passe|ca fait quoi|consequence\w*) /;
const either = (...r: readonly RegExp[]) => new RegExp(r.map((x) => x.source).join("|"));

const STAFF = / (?:salarie|salariee|equipe|employe|employee|serveur|serveuse|cuisinier|personnel|collegue) /;
const BOSS = / (?:patron|patronne|responsable|chef|manager|gerant|directeur|directrice) /;

const PLANNING_SEEN =
  "Tant que la semaine n'est pas publiée, l'équipe ne voit rien. Dès que vous touchez « Publier », chaque salarié qui a un accès à ALTAIR est prévenu et voit ses horaires.";
const EACH_ACCESS =
  "Chacun voit seulement ce que son accès permet. Avec « Mon planning » seul, un salarié voit ses horaires, ses heures, ses papiers et sa paie à lui : jamais vos chiffres, vos prix d'achat ni le salaire des autres.";
const NO_TRIAL =
  "Il n'y a pas de mode d'essai : ce que vous enregistrez compte vraiment. Mais vous pouvez préparer sans risque. Un planning non publié et un brouillon restent chez vous, et une newsletter s'essaie avec « M'envoyer un test ».";

/** « Supprimer un shift d'un serveur », « le retirer du planning de demain » : un horaire part, pas la personne (CA17-19). */
const OFF_PLANNING =
  / (?:supprim|efface|enleve|retire|vire)\w* (?:(?:(?!salarie|employe|serveu|cuisin|equipe|collegue)\S+ ){0,2}(?:shift|horaire|service|creneau) |(?:\S+ ){1,3}(?:du|de la) (?:planning|semaine) )/;

/** Dans l'ordre : la plus précise d'abord. */
export const BEFORE_ACTING: readonly Before[] = [
  {
    asks: [OFF_PLANNING, either(STAFF, / (?:planning|shift|horaire) /)],
    text: "Seul cet horaire part : le salarié reste dans l'équipe, avec ses papiers. Touchez l'horaire dans le planning, puis « Supprimer ». S'il quitte vraiment le restaurant, enregistrez plutôt son départ.",
    guide: "supprimer-des-shifts-en-masse",
  },
  {
    asks: [DROP, STAFF, / (?:planning|horaire|shift|service) /],
    text: "Ses services déjà prévus après son dernier jour ne partent pas tout seuls. En enregistrant son départ, ALTAIR vous les montre : touchez « Libérer ces jours au planning » dans ses contrats, puis donnez-les à quelqu'un d'autre.",
    guide: "enregistrer-un-depart",
  },
  {
    asks: [DROP, / acce /, TOLD],
    text: "Un salarié qui a des papiers dans ALTAIR reçoit un e-mail : son accès est fermé. Les autres personnes ne reçoivent rien. Dites-le vous-même avant. Ce qu'il a fait dans ALTAIR reste écrit.",
    guide: "retirer-un-acces",
  },
  {
    asks: [DROP, STAFF, either(LOSE, NEXT)],
    text: "Ses papiers ne sont pas perdus. Dès qu'il a un contrat, un pointage ou un document, ALTAIR garde sa fiche et ses fiches de paie : la loi le demande. Il est parti ? Enregistrez son départ au lieu de le supprimer.",
    guide: "enregistrer-un-depart",
  },
  {
    asks: [DROP, / fournisseur /, either(LOSE, NEXT)],
    text: "Vous gardez ses commandes et ses factures passées. Mais supprimer efface ses prix, sans retour. Pour seulement ne plus le voir, archivez-le : « Réactiver ce fournisseur » le remet.",
    guide: "archiver-un-fournisseur",
  },
  {
    asks: [DROP, / (?:produit|article|ingredient) /, either(LOSE, NEXT, / (?:recette|fiche) /)],
    text: "Vos recettes ne sont pas cassées. Un produit s'archive : ALTAIR nomme d'abord les recettes qui l'utilisent, et ses anciens achats restent. Une erreur ? « Restaurer » le remet.",
    guide: "retirer-un-produit",
  },
  {
    asks: [DROP, / (?:frigo|congelateur|chambre froide|equipement) /, either(LOSE, NEXT)],
    text: "Ses anciens relevés restent dans les registres. Il revient en service ? Touchez « Retirés », puis « Réactiver ».",
    guide: "retirer-un-frigo",
  },
  {
    asks: [/ (?:planning|horaire) (?:de|du|des) (?:(?:se|le|l|autre) )*(?:autre|collegue|equipe) /, STAFF, SEE],
    text: "Oui, une fois la semaine publiée. Dans Mon espace, « L'équipe » montre à chacun les horaires de toute l'équipe. Il ne voit ni les salaires, ni les papiers des autres.",
    guide: "publier-le-planning",
  },
  {
    asks: [
      / (?:chang|modifi|corrig|decal)\w* /,
      / (?:horaire|planning|shift|service|semaine) /,
      / (?:hier|passe\w*|finie|fini|terminee|derniere) /,
      either(TOLD, SEE),
    ],
    text: "Oui, mais sans sonnerie : il le lit dans la cloche de son espace. S'il avait signé ces horaires, ALTAIR lui demande de les relire et de signer à nouveau.",
    guide: "faire-signer-le-planning",
  },
  {
    asks: [/ (?:chang|modifi|corrig|decal)\w* /, / (?:horaire|planning|shift|service) /, either(TOLD, SEE)],
    text: "Oui, si la semaine est publiée et s'il a un accès à ALTAIR. Pour aujourd'hui, l'alerte part 3 minutes après votre dernier changement. Pour un autre jour, il faut 10 minutes ou plus. C'est urgent ? Appelez-le aussi.",
    guide: "publier-le-planning",
  },
  { asks: [/ planning /, STAFF, either(SEE, TOLD)], text: PLANNING_SEEN, guide: "publier-le-planning" },
  {
    asks: [/ publi\w* /, either(STAFF, / planning /), either(TOLD, NEXT)],
    text: PLANNING_SEEN,
    guide: "publier-le-planning",
  },
  {
    asks: [
      either(STAFF, / (?:comptable|associe|associee|qui) /),
      SEE,
      / (?:salaire|paie|chiffre|marge|benefice|prix?|tout|ca|compte|resultat) /,
    ],
    text: EACH_ACCESS,
    guide: "changer-les-acces-dun-collegue",
  },
  {
    asks: [/ (?:annul\w*) /, / commande /, / (?:envoye\w*|partie|passee|fournisseur) /],
    text: "Oui, dans ALTAIR. Mais le fournisseur n'est pas prévenu tout seul : appelez-le aussitôt, surtout si la livraison est pour demain.",
    guide: "annuler-une-commande",
  },
  {
    asks: [/ commande /, / valide\w* /, / (?:part|partir|partie|envoye\w*|tout de suite|aussitot) /],
    text: "Oui, si le bouton dit « Valider et envoyer » : le bon part tout de suite par e-mail au fournisseur. Il dit « Valider la commande » ? Rien ne part : ce fournisseur n'a pas d'adresse e-mail, donnez-lui le bon vous-même.",
    guide: "passer-une-commande",
  },
  {
    asks: [/ fournisseur /, either(SEE, TOLD), / (?:refus\w*|ecart|livraison|reception|manqu\w*) /],
    text: "Non. Ce que vous notez à la livraison reste dans ALTAIR. Le fournisseur l'apprend quand vous l'appelez, ou quand une demande d'avoir lui est envoyée.",
    guide: "demander-un-avoir",
  },
  {
    asks: [/ (?:avis?|google) /, / (?:repon\w*) /, either(SEE, / (?:tout le monde|public|publique) /)],
    text: "Oui. Une réponse publiée sur Google est lue par tout le monde, pas seulement par ce client. Relisez-la avant de toucher « Publier sur Google ». Vous regrettez ? Vous pouvez la retirer.",
    guide: "retirer-une-reponse-de-google",
  },
  {
    asks: [/ (?:reservation|table) /, / (?:annul\w*|refus\w*) /, TOLD],
    text: "Oui, par e-mail, s'il a donné son adresse et si l'heure n'est pas passée. Sinon, rien ne lui est envoyé : appelez-le. ALTAIR vous dit lequel des deux avant que vous confirmiez.",
    guide: "changer-ou-annuler-une-reservation",
  },
  {
    asks: [
      / (?:publication|post|photo) /,
      / (?:part|partir|en ligne|publie\w*) /,
      / (?:tout de suite|aussitot|immediatement|directement) /,
    ],
    text: "Non. Elle part à l'heure prévue, une fois que vous avez touché « Valider ». Si cette heure est déjà passée, elle part dès que vous validez.",
    guide: "valider-une-publication",
  },
  {
    asks: [/ (?:newsletter|campagne) /, / (?:tou|tout|toute|combien|qui) /],
    text: "Non, seulement aux clients qui ont accepté de recevoir vos messages. Le bouton « Envoyer à » dit combien ils sont. Attention : un e-mail parti ne se reprend pas.",
    guide: "envoyer-une-newsletter",
  },
  {
    asks: [/ (?:releve|temperature) /, / (?:modifi\w*|corrig\w*|chang\w*|annul\w*|faux?) /, SEE],
    text: "Oui. Un relevé ne s'efface jamais : le faux reste visible, marqué « Annulé », avec votre raison. C'est normal, et c'est ce qu'un contrôleur attend.",
    guide: "annuler-un-releve-faux",
  },
  {
    asks: [/ (?:controleur|inspecteur|inspection) /, SEE],
    text: "Il lit seulement le dossier que vous lui ouvrez, pour les dates choisies, et il ne peut rien changer. Un problème noté avec ce que vous avez fait pour le corriger joue plutôt en votre faveur.",
    guide: "donner-un-acces-au-controleur",
  },
  {
    asks: [/ (?:conge|absence|demande) /, / (?:refus\w*|accept\w*) /, TOLD],
    text: "Oui. Il reçoit votre réponse, que vous acceptiez ou que vous refusiez. Ajoutez un mot si vous refusez : il le lira avec la réponse.",
    guide: "repondre-a-une-absence",
  },
  {
    asks: [/ (?:pointage|heure) /, / (?:corrig\w*|chang\w*|modifi\w*) /, TOLD],
    text: "Oui. Il voit une notification dans ALTAIR avec le jour corrigé, et l'heure juste dans ses heures. S'il n'a pas d'accès à ALTAIR, dites-le-lui.",
    guide: "corriger-un-pointage",
  },
  {
    asks: [/ prix? /, / caisse /, / (?:chang\w*|modifi\w*) /],
    text: "Non. ALTAIR ne touche jamais à votre caisse. Changez le prix dans ALTAIR pour la marge, et aussi dans la caisse pour le ticket.",
    guide: "changer-le-prix-dun-plat",
  },
  {
    asks: [/ (?:deconnect\w*|debranch\w*|delie\w*) /, / pennylane /],
    text: "Rien n'est supprimé dans Pennylane. ALTAIR efface seulement les pièces qu'il y avait lues ; les factures saisies ici restent. Vous changez d'avis ? Remettez une clé : tout est relu.",
    guide: "deconnecter-pennylane",
  },
  {
    asks: [/ (?:pennylane|comptabilite) /, / (?:modifi\w*|chang\w*|ecri\w*|touche\w*) /],
    text: "Non, pas tout seul. ALTAIR lit Pennylane pour vos chiffres. Il n'y écrit que si vous touchez vous-même un bouton qui le dit.",
    guide: "relier-pennylane",
  },
  {
    asks: [/ (?:pay\w*|virement|regle|regler) /, / facture /, / (?:tout seul|seul|automatique\w*|argent) /],
    text: "Non. ALTAIR ne fait jamais de virement et ne touche pas à votre argent. Il montre ce qui est à payer ; le paiement se fait dans Pennylane ou à votre banque.",
    guide: "voir-les-factures-a-payer",
  },
  {
    asks: [/ altair /, SEE, / (?:me|mes|donnee|nos|chiffre|salarie) /],
    text: "Vos données ne sont montrées à aucun autre restaurant. L'équipe ALTAIR peut ouvrir votre compte pour vous aider, et c'est toujours écrit dans votre journal, avec la raison.",
    guide: "savoir-qui-a-fait-un-changement",
  },
  {
    asks: [/ inventaire /, / valid\w* /, BACK],
    text: "Non : un inventaire validé reste comme il est. Une erreur ? Refaites un comptage des seuls produits faux, ALTAIR repart de ce nouveau comptage.",
    guide: "corriger-un-inventaire-valide",
  },
  {
    asks: [/ (?:verrouill\w*) /, BACK],
    text: "Oui. Touchez « Déverrouiller » et écrivez pourquoi. Corrigez, puis renvoyez le fichier à la comptable : l'ancien ne serait plus juste.",
    guide: "verrouiller-le-mois-de-paie",
  },
  {
    asks: [/ mot de passe /, / (?:deconnect\w*|autre|ferme\w*) /, / chang\w* /],
    text: "Vos autres appareils sont déconnectés de votre compte et demandent le nouveau mot de passe. Vos collègues ne voient aucune différence : chacun a son propre compte.",
    guide: "changer-son-mot-de-passe",
  },
  {
    asks: [/ (?:ferme|quitte|sor\w*) /, / (?:page|onglet|application|altair) /, LOSE],
    text: "Souvent oui, si vous n'avez pas enregistré. Une commande, une facture, une fiche technique ou un comptage propose de reprendre. Ailleurs, le texte peut être perdu : enregistrez avant de quitter.",
    guide: "retrouver-un-texte-non-enregistre",
  },
  {
    asks: [/ (?:internet|reseau|wifi|wi fi) /, either(LOSE, NEXT, / travail /)],
    text: "Pas pour les gestes de cuisine : températures, nettoyage et listes de contrôle restent sur l'appareil et partent au retour du réseau. Laissez l'application ouverte. Pour le reste, attendez le réseau avant d'enregistrer.",
    guide: "travailler-sans-wifi",
  },
  {
    asks: [/ publier /, either(NEXT, / (?:clique\w*|touche|appuie) /)],
    text: "Cela dépend de la page. Dans le planning, l'équipe est prévenue et voit ses horaires. Sur un avis, votre réponse devient visible de tous sur Google. Pour préparer sans que personne ne voie, enregistrez sans publier.",
  },
  {
    asks: [SEE, / (?:ce que je fai|ce que j ai fait|mes action) /],
    text: "Le journal garde qui a fait quoi, et quand. Seules les personnes qui ont ce droit peuvent l'ouvrir : vous le réglez dans leurs accès.",
    guide: "savoir-qui-a-fait-un-changement",
  },
  {
    asks: [/ (?:m entrainer|entrainement|essai|tester) /, / (?:compte|envoy\w*|rien|risque|faux?|vrai) /],
    text: NO_TRIAL,
  },
  {
    asks: [/ (?:peur|risque|casser) /, / (?:casser|efface\w*|betise|tromper|erreur|perdre|bloquer|supprimer) /],
    text: "Regardez le nom du bouton. « Envoyer », « Publier » et « Valider et envoyer » font partir quelque chose. « Supprimer » demande de confirmer et dit ce qui sera perdu. Le reste se corrige presque toujours.",
    guide: "savoir-qui-a-fait-un-changement",
  },
  {
    asks: [/ (?:revenir|recuperer|annuler) /, / (?:supprim\w*|efface\w*) /],
    text: "Cela dépend. Ce qui est archivé ou retiré se remet, depuis la même page. Ce que vous avez supprimé après un message « sans retour » ou « définitivement » ne revient pas. Dans le planning, « Annuler » défait la dernière action.",
    guide: "savoir-qui-a-fait-un-changement",
  },
];

export const MY_BEFORE_ACTING: readonly Before[] = [
  {
    asks: [BOSS, SEE, / (?:ou je sui|ma position|localis\w*|me suit|me suivre) /],
    text: "Non. Le téléphone demande votre position seulement au moment où vous pointez. ALTAIR garde la distance jusqu'au restaurant, jamais l'endroit où vous êtes.",
    guide: "pointer-avec-mon-telephone",
  },
  {
    asks: [BOSS, SEE, / (?:connect\w*|connexion) /],
    text: "Il peut voir la date de votre dernière connexion. Il ne voit pas les pages que vous regardez.",
  },
  {
    asks: [STAFF, SEE, / (?:arret|maladie|malade) /],
    text: "Non. Votre arrêt arrive sur votre fiche : votre responsable et les personnes qui gèrent les papiers le voient, personne d'autre. Vos collègues ne voient ni le papier, ni la raison.",
    guide: "envoyer-mon-arret-maladie",
  },
  {
    asks: [STAFF, SEE, / (?:numero|telephone|adresse) /],
    text: "Non. La liste de vos collègues montre votre nom et votre poste, jamais votre numéro ni votre adresse.",
    guide: "voir-la-liste-de-mes-collegues",
  },
  {
    asks: [BOSS, TOLD, / (?:retard|pas pointe) /],
    text: "Oui. Si vous n'avez pas pointé un quart d'heure après le début, ALTAIR peut vous le rappeler et le dire à votre responsable. Appelez-le avant : c'est toujours mieux reçu.",
    guide: "prevenir-dun-retard",
  },
  {
    asks: [BOSS, TOLD, / (?:retire\w*|annul\w*) /, / (?:demande|conge|absence) /],
    text: "Sa demande à traiter disparaît, mais il ne reçoit pas de message pour vous. S'il comptait déjà sur votre absence, dites-le-lui.",
    guide: "retirer-ma-demande",
  },
  {
    asks: [BOSS, SEE, / (?:document|papier) /],
    text: "Il voit ceux que vous lui envoyez, vos contrats et vos fiches de paie : c'est votre dossier au restaurant. Vos collègues ne le voient pas.",
    guide: "envoyer-un-papier-a-mon-responsable",
  },
  {
    asks: [/ (?:rib|iban|compte bancaire) /, / chang\w* /, TOLD],
    text: "Oui. Vous demandez la correction, votre responsable la reçoit et change le numéro. Vérifiez avec lui avant la prochaine paie.",
    guide: "changer-mes-coordonnees",
  },
  {
    asks: [/ sign\w* /, / (?:revenir|arriere|annuler|changer d avis?) /],
    text: "Non, une signature ne s'enlève pas. Lisez le document en entier avant, et prenez votre temps. Vous avez signé trop vite ? Parlez-en tout de suite à votre responsable.",
    guide: "signer-un-document",
  },
  {
    asks: [/ (?:supprim\w*|desinstall\w*|efface\w*) /, / (?:application|appli|app) /, LOSE],
    text: "Non. Vos fiches de paie, vos horaires et vos papiers restent dans votre compte. Réinstallez l'application et connectez-vous : tout est là.",
    guide: "trouver-ma-fiche-de-paie",
  },
  {
    asks: [
      / (?:quitte|par|part|demission\w*|m en vai|fin de contrat) /,
      / (?:fiche|paie|bulletin|document|papier) /,
      LOSE,
    ],
    text: "Téléchargez-les avant votre dernier jour : après, votre accès peut être fermé. Elles restent au restaurant, et vous pouvez toujours les demander. Gardez-les toute votre vie.",
    guide: "trouver-ma-fiche-de-paie",
  },
  {
    asks: [/ pointe\w* /, / (?:erreur|trompe\w*|par accident|trop tot) /],
    text: "Ce n'est pas grave. Vous ne pouvez pas l'effacer vous-même : dites-le à votre responsable, il corrige l'heure et vous le verrez dans vos heures.",
    guide: "voir-mes-heures",
  },
];

/** La réponse à une question d'avant de toucher ; `null` si la question demande autre chose, un « comment » par exemple. */
export function beforeActing(written: string, list: readonly Before[] = BEFORE_ACTING): Before | null {
  const asked = ` ${searchKey(written)} `;
  if (/ (?:comment|ou trouver|ou est) /.test(asked) || !BEFORE.test(asked)) return null;
  return list.find((b) => b.asks.every((r) => r.test(asked))) ?? null;
}

/** Mots d'une question qui montre l'écran du doigt : aucun ne dit de quoi on parle. */
const POINTING =
  /^(?:|ca|cela|c|est|ce|cet|cette|ci|la|le|il|elle|on|que|qu|quoi|pourquoi|veu[tl]?|veulent|dire|signifie|comprend|comprendre|je|j|ai|ne|n|pas|et|mais?|bonjour|svp|exactement|truc|machin|chose|mot|terme|message|notification|notif|mail|email|e|alerte|recu|rouge|affiche|ecrit)$/;
const MEANS = / (?:(?:veu[tl]?|veulent) dire|signifie|c est quoi|comprend pas c\w*|pourquoi (?:j ai recu|je recoi)) /;

/** « Ça veut dire quoi ? », « que veut dire ce message ? » : rien à chercher, l'aide demande le mot au lieu de deviner (tour 222). */
export function emptyMeaning(written: string, mine = false): { text: string; guide?: string } | null {
  const asked = ` ${searchKey(written)} `;
  if (asked.length > 90 || !MEANS.test(asked) || !asked.split(" ").every((w) => POINTING.test(w))) return null;
  if (/ (?:notification|notif|mail|email|alerte) /.test(asked))
    return {
      text: "Recopiez son titre ici, tel qu'il est écrit : l'aide vous dira pourquoi vous l'avez reçu et quoi faire.",
    };
  if (/ (?:message|rouge|affiche) /.test(asked))
    return {
      text: "Recopiez ici la phrase affichée, mot pour mot : l'aide vous dira ce qu'elle veut dire et quoi faire.",
      guide: "comprendre-un-message-derreur",
    };
  return {
    text: `Écrivez aussi le mot que vous voyez à l'écran. Par exemple : « que veut dire ${mine ? "en vérification" : "sans commande sur ma facture"} ».`,
  };
}
