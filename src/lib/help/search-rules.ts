/**
 * Règles de l'aide quand la ressemblance des mots ne suffit pas (tour 51) : une blessure a un délai légal, un geste sans
 * retour ne se propose pas à la place d'un autre, et un appareil de la maison n'est pas celui du restaurant.
 * Règles pures. `asked` est la question passée par `searchKey` (sans accents ni pluriels), une espace de chaque côté.
 */
import { searchKey } from "@/lib/search/pages";

/** Un des mots, tel que `searchKey` l'écrit. */
const oneOf = (words: string) =>
  `(?:${words
    .split(", ")
    .map((w) => searchKey(w))
    .join("|")})`;

/** « S'est coupé » se dit d'une personne seule ; « s'est ouvert » ou « a cassé » demandent une partie du corps. */
const HURT_ALONE = oneOf(
  "brûlé, brûlée, coupé, coupée, blessé, blessée, entaillé, entaillée, cogné, cognée, piqué, piquée, électrocuté, électrocutée, ébouillanté, ébouillantée",
);
const HURT = oneOf(
  "brûlé, brûlée, coupé, coupée, blessé, blessée, entaillé, entaillée, cogné, cognée, piqué, piquée, cassé, cassée, tordu, tordue, foulé, foulée, ouvert, ouverte, coincé, coincée, écrasé, écrasée, fracturé, fracturée, démis, luxé, luxée, bloqué, bloquée, arraché, arrachée",
);
const BODY = oneOf(
  "main, doigt, pouce, bras, jambe, pied, cheville, poignet, genou, dos, tête, œil, yeux, épaule, coude, visage, orteil, nez, front, avant-bras, cou, hanche, tibia, cuisse, mollet, talon, paume, ventre, lèvre, oreille, menton, crâne, nuque, ongle, peau",
);
/** Des mots qui ne se disent que d'une personne. */
const ALWAYS = oneOf(
  "brûlure, blessure, fracture, entorse, blessé, blessée, malaise, évanoui, évanouie, électrocuté, électrocutée, ébouillanté, ébouillantée, aux urgences, à l'hôpital, points de suture, s'est fait mal, s'est faite mal, me suis fait mal, me suis faite mal, luxation, commotion, perdu connaissance, tour de reins, fait renverser, fait mordre, mordu, mordue, hémorragie, coup de couteau, en ambulance, coupure profonde, bout de doigt, dans l'œil, dans les yeux, claquage, crise cardiaque, renversée par, renversé par, claqué un muscle, dérapé sur, décharge électrique, égratignure, égratignures",
);
const FALL = oneOf("tombé, tombée, glissé, glissée, chuté, trébuché, trébuchée, chute, dérapé, saigne, saignait");
const SOMEONE = oneOf(
  "il, elle, je, quelqu'un, salarié, salariée, employé, employée, serveur, serveuse, cuisinier, cuisinière, commis, chef, cheffe, second, plongeur, plongeuse, apprenti, apprentie, barman, barmaid, extra, stagiaire, collègue, équipier, équipière, runner, pizzaiolo, pâtissier, pâtissière, livreur, saisonnier, saisonnière, alternant, alternante",
);

const LINK = "(?:(?:est|sui|etait|ete|bien|encore|a|ai) )*";
const hurtHimself = new RegExp(` (?:s|me|m) ${LINK}${HURT_ALONE} `);
const hurtBody = new RegExp(` (?:s|me|m|a|ai) ${LINK}${HURT} `);
/** « Les doigts brûlés ». */
const bodyHurt = new RegExp(` ${BODY} ${HURT} `);
const body = new RegExp(` ${BODY} `);
const always = new RegExp(` ${ALWAYS} `);
const hurtBy = / (?:recu|pri|renverse|tombe) .*sur (?:les?|la|se|son|sa|mon|ma) /;
/** « La friteuse m'a brûlé ». */
const hurtMe = new RegExp(` m (?:a|ont) ${HURT_ALONE} `);
/** « Karim s'est planté un couteau dans la main » : n'importe quel verbe, avec une partie du corps. */
const wound =
  / (?:coupure|entaille|plaie|eclat|verre|couteau|huile|eau bouillante) (?:\w+ )*(?:au|a la|dans? les?|dans? la|sur la|sur les?) /;
const itself = / (?:s est|me sui) (?!lave|rase|tatoue|coiffe|fait tatouer)/;
/** « Le chef a mal au dos », « accident de vélo en allant au travail ». */
const ache = / a (?:tre )?mal (?:au|a la|a l|aux|a son|a sa) /;
const trip = / accident .*(?:allant|venant|rentrant|trajet|boulot|travail|chemin) /;
/** « Les pompiers l'ont emmené », pas « les pompiers passent jeudi ». */
const taken = / (?:pompier|samu|ambulance) .*(?:emmene|cherche|embarque|transporte|pour (?:un|une|mon|ma|le|la)) ?/;
/** « Accident d'un employé », « mon commis a eu un accident » ; « le registre des accidents » ne nomme personne. */
const accident = new RegExp(
  ` accident (?:grave )?(?:(?:d|de|du|chez|pour) )?(?:(?:un|une|mon|ma|le|la|notre) )?${SOMEONE.replace(/il\|elle\|je\|/, "")} | (?:a|ai) (?:eu|fait) un (?:grave )?accident | accident (?:en|dans? la|dans? le) (?:cuisine|salle|cave|bar|escalier) `,
);
const fall = new RegExp(` ${FALL} `);
/** « J'ai glissé sur le carrelage », pas « j'ai glissé une erreur dans la commande ». */
const iFell = / j ai (?:glisse|trebuche|derape|chute)(?: et | sur | dans? (?:la|le|les) | en | $)/;
const someone = new RegExp(` ${SOMEONE} `);
/** Un client blessé n'est pas un accident du travail, et ces mots-là parlent d'autre chose. */
const notWork = new RegExp(
  ` ${oneOf("accès, client, cliente, clients, risques, duerp, prévention, extincteur, extincteurs, numéro, numéros, téléphone, prix, vente, ventes, chiffre, alarme, revenu, revenue, reprend, reprise, corriger, combien, annuler, liste, visite, affiche, affichage, contrôle, commission, internet, courant, électricité, caisse s'est, veau, bœuf, porc, agneau, cochon, vendu, vendue, marge, menu, recette, CA")} `,
);
/** « Le frigo, il s'est coupé » : c'est l'appareil. */
const thing = new RegExp(
  ` ${oneOf("frigo, congélateur, four, imprimante, tablette, connexion, wifi, réseau, écran, lumière, hotte, machine, chambre froide, friteuse, stock, note, steak, viande, assiette, plat, chiffre d'affaires")} (?:.* )?(?:s|est|a|sont) `,
);
const SMALL = new RegExp(
  ` ${oneOf("petit, petite, léger, légère, bénin, bénigne, registre, trousse, pansement, pansements, égratignure, sans arrêt, sans gravité, pas grave, noter, écrire, imprimer")} `,
);

/**
 * Les deux seules tournures qui retirent la consigne de secours. Elles décrivent la phrase ENTIÈRE : « mon chef ne me répond
 * pas, il est par terre » ou « on m'a piqué mon sac et je saigne » gardent la consigne, comme tout mot inconnu (CA17-10).
 */
const HELLO =
  "(?:(?:bonjour|salut|bonsoir|aide|et|mais|si|que|quoi|faire|depuis|ce|cette|hier|matin|midi|soir|nuit) )*";
/** « On m'a piqué la tablette » : un vol, et non une piqûre. */
export const stolen = new RegExp(
  `^ ${HELLO}(?:on|quelqu un|il|elle|un client|un salarie|un employe) (?:(?:m|me|nou|nous|lui|leur) )?a pique (?:\\w+ ){0,2}(?:tablette|telephone|portable|ordinateur|ordi|ipad|caisse|argent|recette|pourboire|sac|portefeuille|veste|manteau|velo|scooter|cle|carte|bouteille|materiel|affaire)s? ${HELLO}(?:(?:au|du|dans|le|la|l|restaurant|cuisine|salle|bar|vestiaire|reserve|bureau) )*$`,
);
/** « Mon chef ne me répond pas » : au téléphone ou par message. « Le chef ne répond pas », tout court, reste une urgence. */
export const unreachable =
  /^ (?:bonjour )?(?:mon|ma|le|la|notre) (?:chef|cheffe|responsable|patron|patronne|manager|directeur|directrice|fournisseur|livreur|comptable|reparateur|depanneur|plombier) (?:ne |n )?(?:(?:me|nous?|m) repond (?:pas|jamais?)(?: (?:au telephone|a me(?:s)? (?:appel|message|mail|sms)s?|sur whatsapp))?|repond (?:pas|jamais?) (?:au telephone|a me(?:s)? (?:appel|message|mail|sms)s?|sur whatsapp)) $/;

/** « Un salarié s'est brûlé », « le commis s'est ouvert la main » : quelqu'un de l'équipe s'est fait mal. */
export function someoneHurt(asked: string): "petit" | "oui" | null {
  // « Tombé amoureux », « tombé d'accord », « tombée sur un avis » : personne n'est par terre (tour 257).
  if (notWork.test(asked) || stolen.test(asked) || / tombe(?:e|s|es)? (?:amoureu\w*|d accord|enceinte) /.test(asked))
    return null;
  const hurt =
    always.test(asked) ||
    taken.test(asked) ||
    ((hurtBody.test(asked) || bodyHurt.test(asked)) && body.test(asked)) ||
    (!thing.test(asked) && hurtHimself.test(asked) && someone.test(asked)) ||
    (!thing.test(asked) &&
      fall.test(asked) &&
      someone.test(asked) &&
      !/ (?:en panne|malade|enceinte|shift|planning|horaire|photo|fichier) /.test(asked)) ||
    hurtMe.test(asked) ||
    iFell.test(asked) ||
    trip.test(asked) ||
    accident.test(asked) ||
    (ache.test(asked) && someone.test(asked) && body.test(asked)) ||
    ((hurtBy.test(asked) || wound.test(asked) || itself.test(asked)) && body.test(asked.replace(" a la main ", " ")));
  return hurt ? (SMALL.test(asked) ? "petit" : "oui") : null;
}

/** La déclaration a 48 heures : pour une blessure, elle sort toujours, avec le registre des petites blessures à côté. */
export const HURT_GUIDES = ["declarer-un-accident-du-travail", "tenir-le-registre-de-securite"] as const;

const ERASE = / (?:supprim|effac|resili|clotur|detrui|ferm)\w* /;
const MY_ACCOUNT =
  / (?:mon|notre|le|ce|tout mon) (?:compte|profil)(?: altair| client altair| (?:du|de mon|de notre|de ce|d un) (?:restaurant|resto|etablissement|entreprise|societe))?(?: (?:definitivement|pour toujour|maintenant|entierement|completement))* $/;

/** « Supprimer définitivement mon compte » : le compte ALTAIR, pas un restaurant ni le compte d'un réseau. */
export const erasesAccount = (asked: string): boolean => ERASE.test(asked) && MY_ACCOUNT.test(asked);

/** Un geste sans retour ne sort en premier que si la question nomme ce qu'il efface. */
export const NO_RETURN: Readonly<Record<string, RegExp>> = {
  "supprimer-un-restaurant":
    / (?:restaurant|resto|etablissement|societe|entreprise|brasserie|bistrot|bar|cafe|pizzeria|creperie|boutique|adresse|site|enseigne|affaire|fond) /,
  "effacer-les-donnees-dun-client": / (?:client|cliente|convive|habitue|rgpd|coordonnee|fiche|personnelle) /,
};

const ABOUT_ALTAIR =
  / (?:altair|logiciel|application|appli|site|abonn\w*|desabonn\w*|mandat|sepa|acce|bloque\w*|gratuit\w*|essai|iban|rib|(?:ma|notre) carte bancaire|moyen de paiement|autorisation|prelevement (?:refuse|signe)\w*|impaye) /;
/** Payer ALTAIR n'est pas payer l'URSSAF, ni encaisser un client : ces guides demandent un mot sur le logiciel. */
export const ALTAIR_BILLING: Readonly<Record<string, RegExp>> = {
  "gerer-son-abonnement": ABOUT_ALTAIR,
  "regler-une-facture-altair": ABOUT_ALTAIR,
};

/** Tour 256. Recopier une publication, ou changer les horaires sur Facebook : seulement si la question en parle. */
export const SOCIAL_ONLY: Readonly<Record<string, RegExp>> = {
  "recopier-une-publication":
    / (?:publication|publi|publier|post|poster|photo|insta|instagram|facebook|fb|story|storie|reseau\w*) /,
  "changer-les-horaires-sur-facebook":
    / (?:facebook|fb|face) .*(?:heure|horaire|ferme\w*|ouver\w*|ouvre\w*|jour|telephone|numero|adresse|mail|a jour) | (?:heure|horaire|ferme\w*|ouver\w*|ouvre\w*|jour|telephone|numero|mail) .*(?:facebook|fb|face) /,
};

const HOME_THING =
  / (?:machine a laver|lave linge|seche linge|aspirateur|tele|television|canape|lit|frigo|frigidaire|four|lave vaisselle|congelateur|chaudiere|cuisine|salon|jardin|baignoire|douche|evier|chauffage|climatisation|robinet) (?:\w+ ){0,3}(?:(?:de|a) la maison|chez (?:moi|nou)|(?:de|dan) (?:mon|notre) (?:appartement|appart|salon|logement)) /;

/** « La machine à laver de la maison » : un appareil personnel, sans guide ici. */
export const atHome = (asked: string): boolean =>
  HOME_THING.test(asked) && !/ (?:alerte|temperature|surveill\w*|voir|suivre) /.test(asked);

const LINK_WORDS = "(?:(?:mon|ma|me|le|la|ce|cette|un|une|l) )?";
const LEFT = "(?:quitt|ferm|sorti|parti|chang|cliqu|eteint|plant|coup|recharg|retour)\\w*";
const SAVE = "(?:enregistr|sauvegard|sauv)\\w*";
const WRITTEN = "(?:texte|saisie|formulaire|brouillon|modification|changement|page|ecran|appli|application)";
/** « J'ai fermé la page sans sauver mon texte », « j'ai oublié de sauvegarder ». */
const leftUnsaved = new RegExp(
  ` ${LEFT} (?:\\w+ )*(?:san|avant|pa|oublie) (?:\\w+ ){0,3}${SAVE} (?:$|${LINK_WORDS}${WRITTEN} )| pa ${SAVE} (?:\\w+ ){0,3}${LEFT} `,
);
const forgotSave = new RegExp(` oublie (?:de|d) ${SAVE} (?:$|${LINK_WORDS}(?:${WRITTEN}|recette|fiche|commande) )`);
/** « Tout ce que j'avais écrit a disparu ». */
const lostWords =
  / (?:perdu|disparu|parti|efface|envole|retrouver?|recuperer?|reprendre) (?:\w+ )*ce que j \w+ (?:\w+ ){0,3}(?:ecri\w*|tap\w*|rempli\w*|saisi\w*|commenc\w*) | ce que j \w+ (?:\w+ )?(?:ecri\w*|tap\w*|rempli\w*|saisi\w*|commenc\w*) (?:\w+ )*(?:perdu|disparu|parti|efface|envole|plus? la) /;
const textGone = / (?:texte|saisie|formulaire|brouillon) (?:\w+ ){0,4}(?:disparu|perdue?|efface|vide|envole|plus? la) /;
/** Une saisie sans réseau, un fichier ou le texte d'un PDF ont leur propre guide. */
const otherLoss =
  / (?:reseau|internet|wifi|connexion|livraison|reception|pdf|document|contrat|salaire|donnee|compte|vente|menu|erreur) /;

/** Page quittée ou fermée avant l'enregistrement : la personne cherche ce qu'elle avait écrit. */
export const lostText = (asked: string): boolean =>
  !otherLoss.test(asked) && [leftUnsaved, forgotSave, lostWords, textGone].some((r) => r.test(asked));

/** « Le planning », « planning de la semaine prochaine » : sans verbe, c'est d'abord le faire, pas l'imprimer. */
export const PLAIN_SUBJECT: Readonly<Record<string, RegExp>> = {
  "faire-le-planning": /^ (?:(?:le|mon|un|du|notre) )?planning(?: de)? $/,
};

/** « Qui est là ce soir ? », « on est combien demain ? » : rien que des petits mots, et pourtant la question est claire. */
export const whoIsOn = (asked: string): boolean =>
  / (?:qui (?:est|sera|etait|serait) (?:la|present|de service)|(?:on|nou) (?:est|sera|somme) combien|combien (?:on|nou) (?:est|sera|somme)) (?:(?:ce|le|a|au|en|pour|hier|demain|aujourd|hui|soir|midi|matin|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|salle|cuisine|service) )*$/.test(
    asked,
  );

/** « Un client a glissé dans la salle » : ni un accident du travail, ni une intoxication. */
export const customerHurt = (asked: string): boolean =>
  / (?:un|une|le|la|mon|ma|notre) client\w* (?:\w+ ){0,3}(?:gliss\w*|tombe|chut\w*|bless\w*|brule|coupe|cogne) /.test(
    asked,
  ) && !/ (?:malade|note|avi|commande|contrat|salarie|serveur\w*|cuisinier\w*) /.test(asked);

/**
 * « Je finis à 23h et je reprends à 7h » : la nuit est courte. « Je finis à 15h et je reprends à 18h » est une coupure dans la
 * même journée : les 11 heures de repos ne la concernent pas (contre-audit CA17-09).
 */
export function restOverNight(asked: string): boolean {
  if (/ (?:coupure|pause|meme jour|meme journee|midi) /.test(asked)) return false;
  const m =
    / (?:finis?|finit|finissent|termine|terminent|sor|sort|ferme) (?:\w+ ){0,6}?(minuit|\d{1,2})\w* .*?(?:reprend|recommence|commence|ouvre) (?:\w+ ){0,6}?(minuit|\d{1,2})/.exec(
      asked,
    );
  if (!m) return false;
  const hour = (x: string) => (x === "minuit" ? 0 : Number(x));
  const [end, start] = [hour(m[1]!), hour(m[2]!)];
  return end < 6 || start < end || / (?:lendemain|demain) /.test(asked);
}

/** « Le chef n'a pas validé la commande » ou « mon repos » : seules les heures restent comptées (contre-audit CA17-09). */
export const hoursNotApproved = (asked: string): boolean =>
  / (?:heure|pointage|semaine|badgeage) /.test(asked) &&
  !/ (?:repo|conge|demande|absence|vacance|planning|echange) /.test(asked) &&
  / (?:pa|pas|plu|jamai|toujours?) (?:\w+ )?(?:valide|validee|approuve|approuvee|accepte|acceptee) /.test(asked);

/** « Je veux renvoyer mon serveur » : un licenciement. « Renvoyer chez lui » un malade, ou un contrat, non (CA17-09). */
export const dismisses = (asked: string): boolean =>
  / renvoyer (?:un|une|mon|ma|me|mes|ce|cet|cette|le|la|l) (?:salarie|serveu|cuisinier|cuisiniere|commi|plongeu|employe|apprenti|barman|barmaid|chef|second|extra|equipier|equipiere|runner)\w* /.test(
    asked,
  ) &&
  !/ (?:chez|maison|malade|fievre|contrat|papier|document|planning|invitation|message|mail|lien|code) /.test(asked);

/** « Bonjour », « aide moi », « je comprends rien » : la phrase entière, sans sujet. La personne ne sait pas par où commencer. */
export const lostNewcomer = (asked: string): boolean =>
  /^ (?:(?:bonjour|salut|bonsoir|coucou|svp|s il vous? plait|s il te plait|merci) )*(?:(?:aidez?|aider) (?:moi|nous?)|help|j ai besoin d aide|besoin d aide|je (?:ne |n y |y )?(?:comprends?|sais?) (?:rien|pas)(?: du tout| a altair)?|je sais? pas quoi faire|je ne sais? pas quoi faire|je sai pas quoi faire|je (?:suis?) nul(?:le)?(?: en informatique| avec (?:les ordinateurs?|l ordinateur|internet))?|c est (?:trop |tre |tres? )?complique(?: pour moi)?|(?:je dois? faire|je doi faire|on fait|je fais?|je fai) quoi|(?:je )?commence(?:r)? par (?:ou|quoi)|quoi faire(?: en premier)?|comment ca marche|bonjour|salut|bonsoir|coucou) $/.test(
    asked,
  );

/** Tour 190 : « mon collègue fume dans la cuisine » : une cigarette. Toute la phrase doit le dire, un mot de plus garde l'alerte. */
export const SMOKER =
  /^ (?:(?:il y a|y a|j ai|mon|ma|mes|un|une|des|le|la|les|l) )*(?:collegue|chef|cuisinier|cuisiniere|commis?|plongeur|serveur|serveuse|barman|patron|patronne|responsable|apprenti|salarie|client|cliente|personne|quelqu un)s? (?:qui )?(?:fume|fument)(?: (?:une|des|sa|cigarettes?|dans?|en|a|devant|la|le|les|l|cuisine|reserve|vestiaire|toilette|porte|salle|interieur|cour|service|pendant|souvent|toujours?))* $/;

/**
 * Contre-audit de la PR 2825 : « l'imprimante fume », « ma tablette fume », « le chef fume, l'huile fume ». La chose doit être
 * le sujet du verbe : « la vitrine pour le saumon fumé », « à la caisse un client fume » et « vestiaire interdit de fumer » ne
 * sont pas des alertes. Pas de lieu dans la liste : une personne y fume plus souvent qu'un appareil.
 */
const THING =
  "(?:imprimante|tablette|ordinateur|ecran|tele|television|telephone|portable|chargeur|batterie|terminal|caisse|borne|machine|cafetiere|bouilloire|micro onde|grille pain|toaster|lave vaisselle|lave linge|chambre froide|radiateur|chauffage|climatisation|clim|ventilateur|lampe|ampoule|neon|spot|multiprise|rallonge|fil|cable|moteur|robot|mixeur|trancheur|congelateur|vitrine|poele|cheminee|conduit|poubelle|carton|torchon|huile|graisse|salamandre|plancha|plaque|parasol(?: chauffant)?)s?";
export const THING_SMOKES = new RegExp(
  ` ${THING} (?:(?:a cafe|(?:de la|du|de|d|des) (?:cuisine|caisse|bar|salle|comptoir|bureau|friture|friteuse|chef|restaurant|cuisson)) )?` +
    "(?:(?:qui|chauffe et|se met(?:tent)? a|commence(?:nt)? a|(?:est|sont) en train de|s est mise? a|encore|beaucoup) )*" +
    "(?:(?:fume|fument|fumer|fumait|brule|brulent|crame|flambe) |(?:a|ont) (?:fume|brule|crame) |(?:fait|font|fais) des etincelle)" +
    "|^ (?:ca|tout) fume(?: (?:partout|beaucoup|dan|dans|la|cuisine|salle|reserve))* $",
);

/**
 * Le lieu est lui-même le sujet : « la réserve fume », « ça a fumé dans la réserve », « quelque chose fume derrière le bar ».
 * Toute la phrase doit le dire : « dans la réserve, Karim fume » est une cigarette.
 */
const PLACE =
  "(?:reserve|cave|vestiaire|cuisine|salle|toilette|bureau|local|local poubelle|local technique|couloir|escalier|plafond|mur|toit|toiture|faux plafond|sous sol|grenier|bar|comptoir|terrasse|restaurant|resto|tableau electrique|compteur|prise|hotte|gaine|cour|garage|placard|reserve seche|porte|parquet|store|rideau)s?";
const SMOKING =
  "(?:(?:fume|fument|fumait|brule|brulent|crame|flambe)|(?:a|ont) (?:fume|brule|crame)|(?:est|sont) en train de (?:fumer|bruler|cramer)|se met(?:tent)? a (?:fumer|bruler))";
const WHERE = `(?:dan|dans|derriere|sou|sous|sur|pre de|a cote de|au dessus de|vers|devant|au|en|a|du) (?:(?:la|le|les|l|de|du|notre|mon|ma|bas|haut|fond) )*${PLACE}`;
const LATELY =
  "(?:beaucoup|encore|fort|un peu|partout|maintenant|vite|aide moi|aidez moi|au secour|au secours|a l aide|que faire|je fais quoi|je fai quoi|on fait quoi)";
export const PLACE_SMOKES = new RegExp(
  `^ (?:(?:vite|au secour|au secours|alerte|urgent|attention|chef|bonjour|il y a|y a|j ai|on a) )*` +
    `(?:(?:(?:la|le|les|l|ma|mon|notre|une?) )?${PLACE} (?:(?:de|du|des|d) (?:la |l )?(?:cuisine|restaurant|resto|bar|salle|cave|fond|haut|bas) )?(?:qui )?${SMOKING}` +
    `|(?:(?:il y a |y a )?(?:quelque chose|un truc|un machin|un appareil) (?:qui )?|ca |cela )${SMOKING}(?: beaucoup| encore| fort)? ${WHERE}` +
    `|${WHERE} (?:(?:il y a |y a )?(?:quelque chose|un truc) (?:qui )?|ca )${SMOKING})` +
    `(?: ${LATELY})* $`,
);

/**
 * « Saumon fumé », « lardons fumés », « truite fumée » : le mot perd son accent dans la clé de recherche et devenait une fumée.
 * Écrit sans accent, le doute garde l'alerte. « Le four a fumé » reste une fumée.
 */
export const withoutSmokedFood = (q: string): string =>
  q
    .replace(/(^|\s)(a|ont|avait|avaient)(\s+)fumé(?=[\s,.!?]|$)/gi, "$1$2$3fume")
    .replace(/(^|\s)fumés?(?=[\s,.!?]|$)/gi, "$1")
    .replace(
      /(^|\s)((?:truite|saucisse|poitrine|viande|dinde|échine|mozzarella|sauce|bière|aubergine|crème|anguille|volaille|côte)s?)\s+fumées?(?=[\s,.!?]|$)/gi,
      "$1$2",
    );
