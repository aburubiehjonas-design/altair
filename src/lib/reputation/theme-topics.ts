/**
 * Sujets des avis pour l'analyse « Ce dont parlent vos clients » (tour 87, C21-241). Les mots des réponses automatiques sont
 * prudents exprès : un avis « Un cheveu dans mon assiette » ou « Des cafards dans la salle » n'y parle d'aucun sujet, donc
 * « Propreté » restait vide au tableau, dans la liste filtrée et au rapport du mois. Ces tournures ne servent qu'à compter :
 * elles ne changent pas une réponse envoyée à un client.
 *
 * Texte comparé : `reviewPlain` (minuscules, sans accents ni ponctuation, entouré d'espaces). Langues étrangères : seulement
 * des mots qui ne veulent rien dire d'autre en français.
 */
type Topic = "service" | "attente" | "cuisine" | "prix" | "quantite" | "ambiance" | "proprete" | "reservation";

const TOPICS: Record<Topic, RegExp> = {
  proprete:
    / (?:graillon|fourmis|rouge a levres|disgusting|(?:sentait|sent|puait|pue) (?:mauvais|l egout|la friture|le graillon|l urine)|puait|pue|moucherons?|(?:sols?|table|nappe|banquette|menus?|cartes?|chaises?) (?:qui )?colle(?:nt)?|(?:mal|pas|jamais) (?:lavee?s?|nettoyee?s?|debarrassee?s?)|(?:nappes?|verres?|couverts?|assiettes?|serviettes?|banquettes?|menus?) (?:\w+ )?(?:tachee?s?|graisseu(?:x|ses?)|gras|grasse?s?)|nauseabonde?s?|(?:mauvaises?|sales?) odeurs?|(?:pleine?s? de|des) miettes|poussieres?|poussiereu(?:x|ses?)|stains?|smelly|baratas|scarafaggi|cheveux? dans|poils? dans|cafards?|blattes?|souris (?:dans|qui|sous|en|morte)|rats|un rat|mouches? dans|moucherons|insectes?|asticots?|vers? dans (?:ma|mon|la|le) (?:salade|plat|viande|poisson)|moisi[es]?|moisissures?|crasseu(?:x|ses?)|crasse|degueulasses?|poisseu(?:x|ses?)|collante?s|odeurs? d (?:egouts?|urine)|couverts? sales?|verres? sales?|intoxications?|malpropre|insalubres?|hair in|cockroach(?:es)?|filthy|sticky|mouldy|moldy|sucio|sucia|suciedad|limpio|limpia|limpieza|cucarachas?|sporco|sporca|pulito|pulita|pulizia|scarafagg[io]|schmutzig(?:e[rns]?)?|dreckig(?:e[rns]?)?|sauber(?:e[rns]?)?|sauberkeit|sujo|suja|limpeza|vieze|schoon) /,
  service:
    / (?:(?:aucun|pas (?:un|de)|ni|sans) bonjour|(?:aucun|pas (?:un|de)|sans) (?:regard|merci|au revoir)|personne n est venue?|(?:prendre|pris) (?:la|notre|ma|nos) commandes?|commandes? (?:jamais|mal) prises?|presses? de partir|mis(?:es)? dehors|(?:se faire|etes|sommes) servi(?:e?s)?|froideur|au telephone|hotesses?|serveuses?|garcons? (?:de (?:cafe|salle)|(?:tres )?(?:charmants?|sympas?|serviables?|desagreables?))|equipes|patrons|chef est venue?|sourires?|bonne humeur|malpolie?s?|arrogante?s?|hautaine?s?|mepris\w*|ignores?|irrespectueu\w+|aux petits soins|commande oubliee|oublie (?:ma|mon|mes|notre|nos|la|une|un|de)|erreurs? de commande|trompee?s? de|waitresses|server|servers|attentive|welcoming|kind|helpful|servicio|camarer[oa]s?|amables?|atencion|personale|camerier[ei]|cameriera|gentilissim[oi]|accoglienza|cortesi?|bedienung|freundlich(?:e[rns]?)?|unfreundlich(?:e[rns]?)?|kellner(?:in)?|servico|atendimento|simpatic[oa]s?|bediening|vriendelijke?|personeel) /,
  attente:
    / (?:quarts? d heure (?:pour|avant)|trois quarts d heure|servie?s? en (?:\d+|cinq|dix|quinze|vingt|trente)|partir sans (?:avoir )?(?:mange|manger|ete servis)|partis sans (?:avoir )?(?:mange|manger|ete servis)|(?:une |1 )?(?:demi heure|heure et demie|bonne heure)|(?:apres|bout de) (?:(?:plus de|pres de) )?(?:\d+|une|deux|trois) ?(?:h|heures?|min|mn|minutes)|relancer|relances?|(?:commande|plats?) (?:qui )?n(?:e| en) (?:arrive|vien)\w+|(?:\d+ ?h(?:eures?)?(?: ?\d+)?|(?:une|deux|trois) heures?) (?:pour|avant d) (?:avoir|etre|recevoir|nos)|\d+ ?(?:min|mn|minutes) (?:pour|avant)|interminables?|patienter|patiente|(?:toujours|jamais|enfin) (?:servis|arrives?)|minutes (?:for|before)|hours? (?:for|before)|esperar|esperamos|espera|lentos?|atesa|attesa|aspettat[oi]|aspettare|lentissim[oi]|gewartet|wartezeit|warten|schnelle?|demorad[oa]|demora|esperamos|wachten|gewacht|wachttijd) /,
  cuisine:
    / (?:infecte?s?|tendres? a souhait|gigots?|agneau|raviolis?|ravioles?|legumes|caoutchou\w+|le menu|semelle|gouteu(?:x|ses?)|(?:pas|mal|peu) cuite?s?|sec(?:s|he|hes)?(?: et| comme)|trop sucree?s?|trop gras(?:se)?|bien mangee?s?|reheated|frozen|brunchs?|croissants?|cafe (?:froid|tiede|infect|bon|delicieux|excellent)|assiettes? bien garnies?|garnies?|dine|dejeune|gastronomi\w+|menu du (?:jour|midi|soir)|formule du (?:jour|midi|soir)|vegetariens?|vegetariennes?|vegans?|sans gluten|insipides?|sans saveur|saveurs?|ecoeurante?s?|ecoeure\w*|surgeles?|surgelees?|industriel(?:le|s|les)?|rechauffee?s?|brulee?s?|carbonisee?s?|trop cuite?s?|pas assez cuite?s?|avariee?s?|perimee?s?|tapas|sushis?|ramen|kebabs?|glaces|cocktails?|menu was|undercooked|overcooked|bland|yummy|comida|platos?|rico|rica|riquisim[oa]|sabros[oa]s?|delicios[oa]s?|postres?|cibo|piatt[io]|mangiato|buonissim[oaie]|squisit[oaie]|dolci|essen|lecker(?:e[rns]?)?|gerichte?|geschmack|vorspeise|nachtisch|pratos|saboros[oa]s?|sobremesas?|eten|lekkere?|gerechten?) /,
  prix: / (?:(?:c est|pur|vrai) (?:du )?vol|racket|(?:la )?note (?:qui )?(?:pique|elevee|salee)|(?:pique|piquante?) (?:un peu )?a l addition|\d+ (?:le|la|les) (?:verre|plat|burger|menu|formule|bouteille|cafe|cocktail|dessert|pinte|biere|part)s?|(?:argent|euros?) (?:jetes?|perdus?)|caro|cara|zu teuer|couteu(?:x|ses?)|\d+ ?(?:euros?|e) (?:le|la|les|un|une|pour)|abuses?|arnaques?|surfacture\w*|surcotee?s?|exorbitante?s?|excessifs?|bon marche|facture|compte deux fois|supplements?|overpriced|pricey|prices|rip off|bill|precios?|carisim[oa]|barat[oa]s?|cuenta|prezz[io]|economic[oa]|conto|teuer|preise?|preis leistung\w*|gunstig|rechnung|precos?|conta|duur|prijzen|prijs) /,
  quantite:
    / (?:c est peu|finit pas son assiette|(?:pas|jamais) fini (?:mon|ma|mes|notre|nos) (?:assiettes?|plats?)|chiche(?:s|ment)?|rations?|ventre vide|(?:a )?(?:moitie|presque|quasi) vides?|reste sur (?:ma|notre) faim|trois frites|bien servie?s?|(?:petite|minuscule|grosse|belle|enorme)s? (?:portions?|quantites?|assiettes?)|minuscules?|encore faim|assiettes? (?:bien )?garnies?|generous|huge portions?|small portions?|porciones|racion(?:es)?|abundantes?|abbondant[ei]|porzion[ei]|portionen|porcoes|porties) /,
  ambiance:
    / (?:brouhaha|vacarme|glauque|intimiste|bonne ambiance|(?:les )?uns sur les autres|lumieres?|eclairage|(?:pas|peu) (?:un )?(?:endroit |lieu )?intimes?|s entend(?:re|ait)? (?:pas|plus|parler)|lighting|crowded|cramped|trop de bruit|tables? (?:trop |tres |bien |un peu )*(?:serrees?|collees?|proches?|rapprochees?)|entasses?|vue sur|bien (?:situe|situee|place|placee)|emplacement|vetuste|(?:fait|faisait|avait|avions|avons eu) (?:trop |tres |un peu )?(?:froid|chaud(?! au coeur))|clim|climatisation|jardin|patio|conviviale?s?|convivialite|soiree jazz|concert|noise|loud|view|cozy|decor|ambiente|ruido|ruidos[oa]|terraza|vistas|atmosfera|rumoros[oa]|terrazza|laut|gemutlich(?:e[rns]?)?|terrasse|barulho|esplanada|sfeer|gezellige?) /,
  reservation:
    / (?:resa|resas|double reservation|reserver|reservee?s?|reservations|booked|reservar|reserva|reservas|prenotat[oa]|prenotazion[ei]|prenotare|reserviert|reservierung|gereserveerd|reservering|reservado) /,
};

/** Mots qui trompent le compte : une formule d'amitié n'est pas un prix, une salle froide n'est pas un plat. */
const NOT_THIS: Partial<Record<Topic, RegExp>> = {
  prix: / (?:chere?s? (?:amis?|amies?|paul|monsieur|madame|equipe|tous|toutes|client\w*)|chere?s? a (?:mon|notre|nos|mes) coeurs?) /g,
  attente: / (?:(?:avons|avait|ai|on a) attendu (?:longtemps )?ce (?:moment|jour)|(?:de )?longue date|long du) /g,
  cuisine:
    / (?:(?:fait|faisait|avait|avions|avons eu) (?:trop |tres |un peu )?froid|(?:accueil|hotesse|serveur|serveuse|personnel|patron|patronne|ambiance|salle) (?:tres |trop |plutot |assez |un peu |est |etait )*froide?) /g,
};

const CODES = Object.keys(TOPICS) as Topic[];

/** Texte sans les tournures trompeuses d'un sujet. */
export const withoutLookalikes = (p: string, code: Topic): string => {
  const re = NOT_THIS[code];
  return re ? p.replace(re, "  ") : p;
};
/** Sujets reconnus par une tournure (texte déjà passé par `reviewPlain`). */
export const topicsTold = (p: string): readonly Topic[] => CODES.filter((c) => TOPICS[c].test(withoutLookalikes(p, c)));
