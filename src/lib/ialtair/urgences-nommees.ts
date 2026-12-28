/**
 * Une urgence dite avec un prénom, de l'équipe ou non (audit 360°, CA15-214) : « Karim ne bouge plus ». En français, une chose
 * prend un article (« le frigo ne répond plus ») ; un mot seul en tête de phrase, juste avant un signe grave, est quelqu'un,
 * sauf s'il est dans la liste des choses que l'on nomme aussi sans article.
 */
import { FAMILLE } from "./personnes-dites";
import { mots } from "./regles-dites";

/** Ce qui peut venir avant le prénom : un cri, un doute, un lieu, un moment. */
const AVANT =
  "(?:(?:vite|au secours|a l aide|aide|aidez (?:moi|nous)|help|sos|urgent|urgence|alerte|attention|bonjour|bonsoir|salut|non|oui|et|mais|donc|alors|euh|mince|merde|putain|mon dieu|je crois (?:que|qu)|on dirait (?:que|qu)|il y a|y a|il faut m aider|c est (?!pas)|(?:en|dans la|a la|au|dans le|a l) (?:cuisine|salle|bar|cave|plonge|reserve|vestiaires?|terrasse|comptoir|etage|bureau|couloir|cour|passe)|tout a l heure|a l instant|maintenant|hier(?: soir)?|ce (?:matin|midi|soir)|aujourd hui|soudain|d un coup|pendant le service) )*";

/** Des mots en tête de phrase qui ne sont jamais un prénom : petits mots, chiffres suivis, produits, appareils, services. */
const PAS_UN_PRENOM =
  "je|j|tu|on|il|elle|ils|elles|nous|vous|ca|ce|c|cela|ceci|ci|se|s|ne|n|me|m|te|t|y|en|et|ou|mais|donc|or|ni|car|si|qu|que|qui|quoi|quand|comment|pourquoi|combien|quel\\w*|lequel|laquelle|lesquels|lesquelles|est|sont|suis|sommes|etes|ai|as|a|ont|avons|avez|etait|etaient|avait|sera|tout|tous|toute|toutes|rien|aucun|aucune|personne|plus|pas|jamais|encore|toujours|deja|trop|tres|bien|mal|moins|peu|beaucoup|vraiment|meme|non|oui|ok|merci|svp|stp|le|la|les|l|un|une|des|du|de|d|au|aux|mon|ma|mes|ton|ta|tes|son|sa|ses|notre|nos|votre|vos|leur|leurs|cet|cette|ces|chaque|plusieurs|quelques|certains?|certaines?|autre|autres|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|\\d+|celui|celle|ceux|celles|dans|sur|sous|avec|sans|pour|par|chez|entre|depuis|pendant|avant|apres|vers|hors|hier|demain|aujourd|hui|matin|midi|soir|nuit|semaines?|mois|annees?|an|jours?|heures?|week|end|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|janvier|fevrier|mars|juin|juillet|aout|septembre|octobre|novembre|decembre" +
  "|ca|chiffres?|affaires|ventes?|vendu\\w*|recettes?|marges?|benefices?|resultats?|tresorerie|banques?|caisses?|couverts?|tickets?|paniers?|moyenne?s?|clients?|clientele|reservations?|resas?|commandes?|livraisons?|livreurs?|fournisseurs?|factures?|achats?|stocks?|inventaires?|prix|cout\\w*|food|cost|charges?|loyer|salaires?|paies?|primes?|masse|tva|urssaf|impots?|budget|objectifs?|productivite|frequentation|activite|service|services|planning|plannings?|equipe|equipes|horaires?|conges?|absences?|contrats?|dpae|avis|site|page|application|appli|app|logiciel|internet|wifi|reseau|reseaux|connexion|ordinateur|ordi|pc|mac|ecran|tablette|tablettes|telephone|telephones|portable|imprimante|terminal|tpe|alarme|alarmes|sonde|sondes|badgeuse|pointeuse|compta|comptable|comptabilite|expert|proprietaire|bailleur|mairie|prefecture|assurance|assureur|avocat|syndic|plombier|electricien|depanneur|technicien|boucher|boulanger|poissonnier|maraicher|brasseur|grossiste|sav" +
  "|altair|ialtair|ia|pennylane|cashpad|google|gmail|instagram|insta|facebook|tiktok|whatsapp|uber|eats|deliveroo|just|eat|thefork|fourchette|tripadvisor|zenchef|metro|transgourmet|sysco|pomona|promocash|brake|episaveurs|passionfroid|terreazur|edf|engie|enedis|grdf|orange|sfr|free|bouygues|stripe|sumup|zettle|paypal|amazon|lightspeed|zelty|innovorder|popina|tiller|square|sunday|malou|choco|resy|opentable|sevenrooms|guestonline|pepsi|coca|cola|orangina|schweppes|perrier|evian|vittel|badoit|volvic|cristaline|ricard|pastis|heineken|leffe|kronenbourg|grimbergen|desperados|affligem|stella|corona|martini|campari|aperol|nespresso|lavazza|nutella|ketchup|mayo|traqfood|combo|skello|sacem" +
  "|frigos?|frigidaires?|congelateurs?|congelos?|refrigerateurs?|chambres?|vitrines?|fours?|fourneaux?|friteuses?|plaques?|pianos?|grills?|planchas?|hottes?|extraction|ventilation|clim|climatisation|chauffage|chaudiere|chauffe|eau|gaz|electricite|courant|lumieres?|lampes?|lave|vaisselle|plonge|machines?|cafetiere|percolateur|moulin|trancheuse|robot|mixeur|batteur|hachoir|micro|ondes|evier|lavabo|toilettes|wc|portes?|serrures?|rideaux?|fenetres?|vitres?|enseigne|terrasse|parasols?|plafond|toit|murs?|sol|escalier|ascenseur|tables?|chaises?|banquettes?|verres?|assiettes?|vaisselles?|couteaux?|poubelles?|benne|voiture|camion|scooter|velo" +
  "|viandes?|poissons?|poulets?|volailles?|boeuf|porc|veau|agneau|canard|steaks?|burgers?|frites?|pizzas?|pates?|riz|pains?|baguettes?|farine|sucre|sel|huile|beurre|creme|lait|oeufs?|fromages?|legumes?|fruits?|salades?|tomates?|oignons?|patates?|sauces?|soupes?|desserts?|glaces?|gateaux?|mousses?|tartes?|entrees?|plats?|menus?|formules?|cartes?|cafes?|thes?|vins?|bieres?|sodas?|cocktails?|bouteilles?|boissons?|saumon|thon|crevettes?|huitres?|moules?|jambon|charcuterie|stock|produits?|marchandises?|cuisine|salle|bar|restaurant|resto|commerce|boite|entreprise|societe|marche|economie|concurrence|concurrents?|quartier|rue|travaux|greve|meteo|pluie|chaleur|neige";
const PRENOM = `(?!(?:${PAS_UN_PRENOM}) )[a-z]{2,}`;

/** Le début d'un signe : le verbe qui suit le prénom. Les règles d'urgence disent ensuite si c'est grave. */
const SIGNE =
  "(?:ne |n |s |se |est |etait |a |fait |fais |va |vient |devient |reste |menace |veut |parle |tremble|saigne|vomi|suffoque|etouffe|convulse|respire|repond |reagit |bouge |tousse|titube|delire|git |agonise|perd |tombe |tient |peut |arrive |souffre|dort |transpire|crie |hurle |gonfle|enfle|chute |glisse |manque |sont |ont |(?:repond|reagiss|boug|respir|parl|saign|trembl|vomiss|suffoqu)ent)";
const NOMMEE = new RegExp(
  `^${AVANT}(?:(?:m|mr|mme|mlle) |(?:mon|ma|mes|notre|nos|le|la|son|sa) (?=(?:${FAMILLE}) ))?(${PRENOM}(?: (?:et )?${PRENOM}){0,2}?) (?:il |elle |qui )?(?=${SIGNE})`,
);

/** « Karim ne bouge plus » : « une personne ne bouge plus ». Rien quand la phrase commence par une chose ou un article. */
export function personneNommee(texte: string): string | null {
  const m = NOMMEE.exec(`${texte} `);
  return m ? `une personne ${auSingulier(texte.slice(m[0].length))}`.trim() : null;
}

/** « S'est brûlé », « s'est coupé » : dit d'une personne nommée, sans autre détail (CA15-215). */
export const S_EST_BRULE = mots("(?:s est|vient de se) (?:\\w+ )?(?:brulee?|bruler|ebouillantee?|ebouillanter)");
export const S_EST_BLESSE = mots(
  "(?:s est|vient de se) (?:\\w+ )?(?:coupee?|couper|entaillee?|ouverte?|pincee?|cognee?|cogner|tordue?|cassee?|foulee?|blessee?|blesser|fait mal|faire mal|electrocutee?|piquee?|plantee?|ecrasee?|coincee?)",
);
/** Des signes que la règle générale lit d'habitude plus tard, après le nom des salariés. */
export const VA_MAL = mots(
  "malaises?|delire|vomit|(?:recu|pris) (?:un )?(?:gros |mauvais )?(?:coup|choc)(?: \\w+){0,3} (?:tete|crane|front|nuque|visage)|(?:gonfle|enfle) (?:du |au |de la |de partout|a vue)(?: ?\\w+)?",
);
export const PAS_UN_MAL = mots(
  "combien|en stock|en rupture|ruptures?|livraison|rayon|depuis (?:un|une|deux|trois|\\d+|quelques|plusieurs|des) (?:mois|semaines?|ans?|annees?)|cheveux|ongles?|barbe|coiffeur|du monde|des autres|de (?:l equipe|tout)|la parole|parole|au bureau|a (?:l idee|la lecture)|chez (?:lui|elle)|les ailes|le courant|ouverte? a (?:moi|nous|lui|elle)|tombee? (?:de fatigue|(?:un|le) (?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche))",
);

/** « Ne se réveillent pas », « sont tombés » : les règles sont écrites au singulier. */
export const auSingulier = (texte: string) =>
  texte
    .replace(/(?<= |^)sont(?= )/g, "est")
    .replace(/(?<= |^)ont(?= )/g, "a")
    .replace(/(?<= |^)vont(?= )/g, "va")
    .replace(/(?<= |^)reagissent(?= |$)/g, "reagit")
    .replace(/(?<= |^)vomissent(?= |$)/g, "vomit")
    .replace(/(?<= |^)(repond|sent)ent(?= |$)/g, "$1")
    .replace(/(?<= |^)(reveill|boug|respir|relev|lev|parl|saign|trembl|suffoqu|etouff|convuls)ent(?= |$)/g, "$1e")
    .replace(/(?<= |^)(tombe|effondre|ecroule|evanoui|blesse|coupe|brule|inconscient|allonge)e?s(?= |$)/g, "$1");

/** Plusieurs personnes sans nom, avec un signe qui n'a pas d'autre sens : « deux clients ne se réveillent pas ». */
export const PLUSIEURS_AU_PLUS_MAL = mots(
  "se reveillent (?:pas|plus)|respirent (?:pas|plus|mal)|reagissent (?:pas|plus)|se relevent (?:pas|plus)|sont (?:evanouie?s|inconsciente?s|par terre|au sol)|se sont (?:evanouie?s|effondree?s|ecroulee?s)|suffoquent|convulsent",
);

/** « La trancheuse a pris la manche de Léa », « une étagère est tombée sur Karim » : le prénom en fin de phrase (CA15-230). */
export const personneALaFin = (texte: string): string | null => {
  const m = new RegExp(
    `^(.*(?<= )(?:tombee?s?|ecroulee?s?|effondree?s?|renversee?s?|basculee?s?|bascule|coincee?|ecrasee?|happee?|attrapee?|pris)(?: sur)?) (${PRENOM})$`,
  ).exec(`${texte}`);
  return m && !new RegExp(`^(?:${PAS_UN_PRENOM})$`).test(m[2]!) ? `${m[1]} une personne` : null;
};
