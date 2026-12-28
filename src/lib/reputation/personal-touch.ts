/**
 * Phrase personnalisée d'une réponse d'avis (v0.569, demande du porteur du 18/12/2026 : « que les réponses soient
 * personnalisées par rapport à l'avis laissé par le client »). Entièrement déterministe, sans IA payante : ALTAIR repère
 * dans le texte de l'avis ce dont parle le client (service, plats, attente…) et si chaque passage est un compliment ou un
 * reproche, puis écrit une phrase qui y répond. La tournure change d'un avis à l'autre (choisie à partir du texte), pour
 * que deux réponses ne se ressemblent pas mot pour mot.
 */
import { EVERYDAY_FOOD, EVERYDAY_PLACE, EVERYDAY_SERVICE } from "./theme-words";
import type { ReviewTheme } from "./rules";

type Lang = "fr" | "en";

/** Ce qu'on remercie, quand ce n'est pas le même mot que ce qu'on regrette (« ravis que l'attente vous ait plu »). */
const PRAISE_PHRASE: Record<Lang, Partial<Record<ReviewTheme, string>>> = {
  fr: { attente: "la rapidité" },
  en: { attente: "the prompt service" },
};

const PHRASE: Record<Lang, Record<ReviewTheme, string>> = {
  fr: {
    service: "le service",
    attente: "l'attente",
    cuisine: "les plats",
    prix: "les prix",
    quantite: "les portions",
    ambiance: "l'ambiance",
    proprete: "la propreté",
    reservation: "la réservation",
  },
  en: {
    service: "the service",
    attente: "the wait",
    cuisine: "the food",
    prix: "the prices",
    quantite: "the portions",
    ambiance: "the atmosphere",
    proprete: "cleanliness",
    reservation: "the booking",
  },
};

/** Mots des thèmes (sans accents), repris de la liste des thèmes : un passage qui en contient un parle de ce thème. */
const THEME_WORDS: Record<ReviewTheme, readonly string[]> = {
  service: [
    ...EVERYDAY_SERVICE,
    "waitress",
    "waiters",
    "owner",
    "owners",
    "hostess",
    "waitstaff",
    "service",
    "serveur",
    "serveurs",
    "serveuse",
    "serveuses",
    "accueil",
    "accueillant",
    "accueillante",
    "accueillants",
    "personnel",
    "equipe",
    "aimable",
    "aimables",
    "souriant",
    "souriants",
    "souriante",
    "souriantes",
    "sympathique",
    "sympathiques",
    "sympa",
    "sympas",
    "desagreable",
    "desagreables",
    "impoli",
    "impolis",
    "impolie",
    "staff",
    "waiter",
    "friendly",
    "rude",
  ],
  attente: [
    "waiting",
    "forever",
    "fast",
    "quick",
    "prompt",
    "attente",
    "attendu",
    "attendre",
    "long",
    "longue",
    "longs",
    "longues",
    "lent",
    "lente",
    "lents",
    "lentes",
    "lenteur",
    "rapide",
    "rapides",
    "rapidement",
    "retard",
    "oublie",
    "slow",
    "wait",
    "waited",
  ],
  cuisine: [
    ...EVERYDAY_FOOD,
    "pasta",
    "pizza",
    "chicken",
    "fish",
    "salad",
    "lamb",
    "beef",
    "pork",
    "duck",
    "risotto",
    "sauce",
    "coffee",
    "salty",
    "meal",
    "meals",
    "dish",
    "dishes",
    "dinner",
    "lunch",
    "breakfast",
    "steak",
    "fries",
    "soup",
    "bread",
    "burger",
    "flavour",
    "flavours",
    "flavor",
    "flavors",
    "salee",
    "plat",
    "plats",
    "nourriture",
    "cuisine",
    "delicieux",
    "delicieuse",
    "delicieuses",
    "savoureux",
    "savoureuse",
    "savoureuses",
    "gout",
    "fade",
    "fades",
    "tiede",
    "tiedes",
    "repas",
    "froid",
    "froide",
    "froids",
    "froides",
    "cuisson",
    "cuit",
    "cuits",
    "cuite",
    "cuites",
    "frais",
    "fraiche",
    "fraiches",
    "dessert",
    "desserts",
    "entree",
    "entrees",
    "viande",
    "viandes",
    "poisson",
    "poissons",
    "food",
    "tasty",
    "delicious",
  ],
  prix: [
    "pricing",
    "value",
    "prix",
    "cher",
    "chere",
    "chers",
    "cheres",
    "addition",
    "tarif",
    "tarifs",
    "abordable",
    "expensive",
    "price",
    "prices",
    "cheap",
    "pricey",
    "overpriced",
  ],
  quantite: [
    "portion",
    "portions",
    "quantite",
    "copieux",
    "copieuse",
    "copieuses",
    "genereux",
    "genereuse",
    "genereuses",
    "faim",
  ],
  ambiance: [
    ...EVERYDAY_PLACE,
    "setting",
    "terrace",
    "vibe",
    "vibes",
    "decoration",
    "ambiance",
    "cadre",
    "decor",
    "deco",
    "bruit",
    "bruyant",
    "bruyante",
    "musique",
    "calme",
    "chaleureux",
    "chaleureuse",
    "terrasse",
    "atmosphere",
    "noisy",
    "cosy",
    "music",
    "loud",
  ],
  proprete: [
    "toilets",
    "restroom",
    "restrooms",
    "spotless",
    "proprete",
    "propre",
    "sale",
    "sales",
    "salete",
    "toilettes",
    "wc",
    "hygiene",
    "dirty",
    "clean",
  ],
  // « table » et « complet » seuls (« une bonne table », « petit déjeuner complet ») ne parlent pas de la réservation.
  reservation: ["reservation", "reserve", "booking"],
};

/** Mots de négation ou d'excès : seuls, ils ne font pas un reproche (« pas d'attente », « je n'ai pas attendu »). */
const NEGATION = ["pas", "ne", "n", "trop", "jamais", "rien", "not", "never"];

const NEGATIVE = [
  "corse",
  "corses",
  "corsee",
  "corsees",
  "surgele",
  "surgeles",
  "surgelee",
  "surgelees",
  "industriel",
  "industriels",
  "industrielle",
  "industrielles",
  "rechauffe",
  "rechauffes",
  "rechauffee",
  "rechauffees",
  "decu",
  "decue",
  "decus",
  "decues",
  "decevant",
  "decevante",
  "dommage",
  "mauvais",
  "mauvaise",
  "froid",
  "froide",
  "long",
  "longue",
  "lent",
  "lente",
  "lenteur",
  "sale",
  "sales",
  "bruyant",
  "bruyante",
  "moyen",
  "moyenne",
  "fade",
  "tiede",
  "oublie",
  "oubliee",
  "impoli",
  "desagreable",
  "horrible",
  "nul",
  "nulle",
  "retard",
  "cher",
  "chere",
  "regret",
  "helas",
  "malheureusement",
  "bemol",
  "deception",
  "catastrophique",
  "infect",
  "infecte",
  "immangeable",
  "minuscule",
  "minuscules",
  "bad",
  "slow",
  "cold",
  "rude",
  "dirty",
  "noisy",
  "expensive",
  "disappointed",
  "disappointing",
  "poor",
  // Pluriels et reproches courants : sans eux, « plats froids » à 4 ★ passait pour un compliment.
  "mauvaises",
  "froids",
  "froides",
  "longs",
  "longues",
  "lents",
  "lentes",
  "moyens",
  "moyennes",
  "fades",
  "tiedes",
  "chers",
  "cheres",
  "impolis",
  "desagreables",
  "horribles",
  "nuls",
  "nulles",
  "infects",
  "infectes",
  "glacial",
  "glaciale",
  "deplorable",
  "deplorables",
  "mediocre",
  "mediocres",
  "lamentable",
  "arrogant",
  "arrogante",
  "arrogants",
  "arnaque",
  "awful",
  "worst",
  "overpriced",
  "pricey",
  "expeditif",
  "expeditive",
  "expeditifs",
  "perfectible",
  "average",
  "bland",
  "stale",
  "soggy",
  "overcooked",
  "undercooked",
  "tasteless",
  "mou",
  "mous",
  "molle",
  "molles",
  "caoutchouteux",
  "caoutchouteuse",
  "pateux",
  "pateuse",
];
const POSITIVE = [
  "regal",
  "regale",
  "regales",
  "regalee",
  "regalees",
  "gentillesse",
  "bienveillance",
  "bienveillant",
  "bienveillante",
  "bienveillants",
  "professionnalisme",
  "bon",
  "bonne",
  "bons",
  "bonnes",
  "excellent",
  "excellente",
  "super",
  "top",
  "delicieux",
  "delicieuse",
  "parfait",
  "parfaite",
  "genial",
  "geniale",
  "adore",
  "aime",
  "merci",
  "aimable",
  "chaleureux",
  "chaleureuse",
  "rapide",
  "rapidement",
  "copieux",
  "copieuse",
  "genereux",
  "genereuse",
  "frais",
  "fraiche",
  "sympa",
  "sympathique",
  "accueillant",
  "accueillante",
  "souriant",
  "souriante",
  "recommande",
  "bravo",
  "magnifique",
  "joli",
  "jolie",
  "beau",
  "belle",
  "charmant",
  "charmante",
  "savoureux",
  "savoureuse",
  "incroyable",
  "ravi",
  "ravie",
  "agreable",
  "propre",
  "calme",
  "abordable",
  "good",
  "great",
  "excellent",
  "perfect",
  "delicious",
  "tasty",
  "friendly",
  "lovely",
  "amazing",
  "clean",
  "cosy",
  "fast",
  "quick",
  "nice",
  "adorable",
  "adorables",
  "impeccable",
  "impeccables",
  "attentionne",
  "attentionnee",
  "attentionnes",
  "efficace",
  "efficaces",
  "excellents",
  "excellentes",
  "parfaits",
  "parfaites",
  "delicieuses",
  "savoureuses",
  "copieuses",
  "genereuses",
  "agreables",
  "aimables",
  "souriants",
  "souriantes",
  "accueillants",
  "sympas",
  "sympathiques",
  "rapides",
  "belles",
  "propres",
  "gentil",
  "gentille",
  "gentils",
  "gentilles",
  "superbe",
  "sublime",
  "exceptionnel",
  "exceptionnelle",
  "raffine",
  "raffinee",
  "soigne",
  "soignee",
  "attentif",
  "attentifs",
  "attentive",
  "attentives",
  "serviable",
  "serviables",
  "dynamique",
  "incredible",
  "fantastic",
  "wonderful",
  "awesome",
  "divine",
  "superb",
  "loved",
  "enjoyed",
  "welcoming",
  "reasonable",
  "cozy",
  "decent",
  "kind",
  "patient",
  "convivial",
  "conviviale",
  "professionnel",
  "professionnelle",
  "professionnels",
];
/** Tournures négatives qui veulent dire du bien (en plus de « pas cher », « jamais déçu », reconnues par `NOT_BAD`). */
const POSITIVE_PHRASES = [
  " bien mange ",
  " mange bien ",
  " petits soins ",
  " pas mal ",
  " rien a redire ",
  " rien a reprocher ",
  " pas d attente ",
  " sans attente ",
  " aucune attente ",
  " pas attendu ",
  " sans attendre ",
  " no wait ",
  " not have to wait ",
  " never had to wait ",
  " not wait ",
  " aucun bemol ",
  " sans bemol ",
  " pas de bemol ",
];
/** Excès et manques : un vrai reproche, même dans un avis de 4 ou 5 étoiles. */
const NEGATIVE_PHRASES = [
  " pas bien mange ",
  " pas regal",
  " mal mange ",
  " mange mal ",
  " immangeable",
  " trop salee ",
  " trop cuit ",
  " trop cuite ",
  " trop cuits ",
  " trop de bruit ",
  " trop d attente ",
  " trop attendu ",
  " pas mal d attente ",
  " pas assez ",
  " trop peu ",
  " laisse a desirer ",
  " laissent a desirer ",
  " laissait a desirer ",
  " laissaient a desirer ",
  " a revoir ",
  " a ameliorer ",
  " a rafraichir ",
  " a renover ",
  " a nettoyer ",
  " tout sauf ",
  " hors de prix ",
  " trop sale ",
  // « Terrible » seul est un compliment en français parlé, « pas terrible » un reproche.
  " pas terrible ",
  " terrible service ",
  " terrible food ",
  " terrible staff ",
  // Tour 43 : reproches sans mot négatif, remerciés jusque-là comme des compliments à 4 ★.
  " en dessous ",
  " en baisse ",
  " plus maintenant ",
  " trop rapide ",
  " trop vite ",
  " too loud ",
  " room for improvement ",
  " coup de peinture ",
  " coup de neuf ",
  // Tour 84 : « laissé sur ma faim » est une déception, pas une remarque sur les portions.
  " sur ma faim ",
  " sur notre faim ",
  " sur sa faim ",
];
/** Reproches sur un prix ou une portion, que les mots seuls ne montrent pas (« le prix est élevé », « portions petites »). */
const NEGATIVE_PATTERNS = [
  / (?:took|taking|takes|waited|wait) (?:[a-z]+ )?(?:forever|ages) /,
  / (?:prix|tarifs?|addition) (?:[a-z]+ ){0,3}(?:elevee?s?|excessi(?:fs?|ves?)|exageree?s?|exorbitante?s?|abusi(?:fs?|ves?)|gonflee?s?|salee) /,
  / portions? (?:[a-z]+ ){0,3}(?:petites?|maigres?|chiches?|legeres?|ridicules?) /,
  / petites? portions? /,
  // « Un peu sec », « un peu juste », « a bit dry » : un reproche poli.
  / (?:un peu|trop|assez|a bit|a little|too) (?:trop |plus |too )?(?:sec|seche|secs|seches|dure?s?|juste?s?|gras|grasses?|fortes?|forts?|molle?s?|justes|limite|lourde?s?|dry|salty|tough|greasy|bland|small|loud) /,
  / (?:prix|tarifs?|qualite) (?:[a-z]+ ){0,2}(?:baisse|augmentent|grimpe)e?s? /,
  / prix (?:[a-z]+ ){0,2}augmentee?s? /,
  / lack(?:s|ed|ing)? /,
  // « 5 étoiles si le service avait été plus rapide », « j'aurais aimé un accueil plus souriant ».
  / si (?:[a-z]+ ){1,4}(?:avait|avaient|etait|etaient) (?:[a-z]+ ){0,2}(?:plus|moins|meilleure?s?) /,
  / aurai(?:s|t|ent|ons) (?:bien )?(?:aime|prefere|voulu|souhaite) (?:une? |des |de |du |que |plus )/,
  / meriterai(?:t|ent) | aurai(?:t|ent) merite /,
  / pourrai(?:t|ent) etre (?:[a-z]+ )?(?:plus|moins|mieux|meilleure?s?) | could (?:be|have been) (?:[a-z]+ )?(?:better|quicker|faster|warmer|friendlier|bigger|cleaner|quieter|more) /,
  / laiss\w* (?:un peu |vraiment |parfois )?a desirer /,
  // « Le bruit de la rue gâche un peu la terrasse », sans retenir « rien n'a gâché la soirée ».
  /(?<! rien ne| rien n a| rien n est venu| pas) gach(?:e|ent|ait|aient|ee?s?|er) /,
  / (?:est|sont|reste|restent) a (?:travailler|revoir|ameliorer) /,
  / prices? (?:[a-z]+ ){0,3}(?:high|steep) | high prices? /,
  / (?<!(?:not|never|without) )(?:had to|have to) wait | long wait | wait was (?:[a-z]+ )?long | waited (?:[a-z]+ )?(?:an?|half|\d+) /,
  / (?:small|tiny|smaller) portions? | portions? (?:[a-z]+ ){0,3}(?:small|tiny|smaller) /,
  / (?:pretty|quite|very|so|really) (?:loud|noisy) /,
  / if (?:[a-z]+ ){1,4}(?:was|were|had been) (?:[a-z]+ ){0,2}(?:faster|quicker|better|warmer|friendlier|bigger|cheaper|cleaner|quieter|more|less) /,
  /(?<! (?:ne|n)) manqu(?:e|ent|ait|aient) (?!de rien)(?:un peu |cruellement |clairement |vraiment )?d(?:e|u)? /,
];
/** Une réserve annoncée (« sauf les toilettes », « malgré l'attente ») regrette ce qu'elle nomme, même sans mot négatif. */
const RESERVE =
  /^ (?:sauf|hormis|excepte|malgre|meme si|seule?s? (?:le|la|les|l)|a cause d(?:u|e|es)|except|despite|shame about) /;
/** « Mieux que le voisin où le service est lent » : le reproche vise un autre restaurant. */
const COMPARED = / (?:mieux|meilleure?s?) que | contrairement a | better than /;
/** « Cher mais ça les vaut » : le client ne se plaint pas du prix. */
const WORTH = / (?:les? vaut|le valent|les valent|vaut le coup|justifiee?s?|le meritent?|worth it|worth every) /;

const ADVERB =
  "(?:(?:tres|trop|si|assez|aussi|vraiment|du tout|ete|etait|des plus|very|so|that|too|at all|de|d|etre) )*";
/** « pas bon », « pas très aimable » : un compliment nié est un reproche. */
const NOT_GOOD = new RegExp(` (?:pas|ni|aucune?|not) ${ADVERB}(?:${POSITIVE.join("|")}) `);
/** « pas trop long », « jamais déçus » : un reproche nié est un compliment. */
const NOT_BAD = new RegExp(
  ` (?:pas|jamais|moins|aucune?|aucunement|sans|impossible|not|never) ${ADVERB}(?:${NEGATIVE.join("|")}) `,
);

/** Un plat « trop sale » tapé sans accent parle du sel, sauf quand le passage parle vraiment de propreté. */
const DIRT =
  / (?:toilettes?|wc|sols?|tables?|salles?|verres?|assiettes?|couverts?|vaisselle|nappes?|hygiene|proprete) /;

/**
 * Texte d'un avis pour la recherche de mots : minuscules sans accents, entouré d'espaces. « salé » devient « salee »
 * (cuisine) avant de perdre son accent, pour ne jamais être lu comme « sale » (propreté) ; « au long de » est retiré
 * (« tout au long du repas » ne parle pas d'attente).
 */
export function reviewPlain(s: string): string {
  const p = ` ${s
    .toLowerCase()
    .normalize("NFC")
    .replace(/(?<!\p{L})salé(?:e|s|es)?(?!\p{L})/gu, "salee")
    .replace(/œ/g, "oe")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()} `
    .replace(/ au long /g, " ")
    // « Didn't have to wait » : la négation collée au verbe se lit comme « not ».
    .replace(/ (is|are|was|were|do|does|did|has|had|have|would|could)n t (?=[a-z])/g, " $1 not ");
  return DIRT.test(p) ? p : p.replace(/ trop sales? /g, " trop salee ");
}

/**
 * Mots qui nomment un lieu ou une tournure, pas le sujet de l'avis (tour 43) : « près des toilettes », « à côté de la
 * cuisine », « l'entrée du restaurant », « musique trop forte à mon goût », « cher par rapport aux plats ».
 */
const NOT_A_TOPIC =
  / (?:(?:pres|cote|proche|face|devant|derriere|loin|vue) (?:de la|de l|des|du|a la|aux|a l|sur la|sur l) (?:toilettes|wc|cuisines?|entree)|(?:a|vers|des|de) l entree(?! (?:au|aux|a la|et|ou|le|la|puis|jusqu) )|(?:trouver|trouve|refuse|refusee|chercher|cherche) l entree|sur (?:ma|notre|sa) faim|entree (?:du|de la|de l|de ce|de cette|de votre) (?:restaurant|resto|salle|bar|brasserie|bistrot|etablissement|immeuble)|cuisine ouverte|(?:a|au) (?:mon|notre|son|leur) gout|a (?:mes|nos) gouts|par rapport (?:au|aux|a la|a l) [a-z]+|(?:next to|near|by) the (?:toilets?|kitchen))(?= )/g;
/** « Addition salée », « note salée » : le prix, pas le sel. */
const SALTY_BILL =
  / (addition|note|facture|prix|tarifs?) ((?:(?:un peu|tres|trop|bien|assez|plutot|est|etait) )*)salee(?= )/g;
export const withoutPlaces = (p: string): string => p.replace(NOT_A_TOPIC, " ").replace(SALTY_BILL, " $1 $2elevee");

const has = (p: string, words: readonly string[]) => words.some((w) => p.includes(` ${w} `));
const count = (p: string, words: readonly string[]) => words.filter((w) => p.includes(` ${w} `)).length;

/**
 * Passages de l'avis : phrases, coupées aussi sur « mais » / « but » (« plats délicieux mais service lent ») et avant
 * « seul bémol », « dommage », « malheureusement » (« très bon repas, seul bémol le bruit »).
 */
function clauses(text: string): string[] {
  return text
    .normalize("NFC")
    .replace(/(?<!\p{L})dommage,? (?:car|parce qu(?:e |['’]))/giu, " ; ")
    .split(
      /[.!?;\n]+|,\s*(?=(?:tout )?le reste\s)|\s(?:mais|but|par contre|cependant|however)\s|(?<!(?:pas de|aucun|sans|zéro)\s)(?<!\p{L})(?=(?:(?:seul|petit|unique)\s+)*b[ée]mol(?!\p{L})|(?:dommage|hélas|malheureusement)(?!\p{L}))|(?<!tout\s)(?<!\p{L})(?=(?:sauf|hormis|excepté|malgré|même si|seule?s? l(?:e|a|es)|à cause d(?:u|es|e)|except|despite|shame about)\s|seule?s? l['’])/iu,
    )
    .flatMap(parts)
    .map((c) => c.trim())
    .filter(Boolean);
}

const FEELING = [...NEGATIVE, ...POSITIVE];
const aboutTheme = (p: string) => (Object.keys(THEME_WORDS) as ReviewTheme[]).some((t) => has(p, THEME_WORDS[t]));
/**
 * Coupe aussi sur une virgule ou « et » quand chaque morceau parle d'un sujet ET porte son propre jugement (« service au top,
 * plat un peu trop salé ») : sinon un seul reproche faisait s'excuser aussi de ce qui est complimenté.
 */
function parts(clause: string): string[] {
  if (COMPARED.test(reviewPlain(clause))) return [clause];
  // « Malgré le monde, service rapide » : la réserve s'arrête à la virgule.
  const comma = clause.indexOf(",");
  if (comma > 0 && RESERVE.test(reviewPlain(clause.slice(0, comma))))
    return [clause.slice(0, comma), ...parts(clause.slice(comma + 1))];
  const out: string[] = [];
  const judged = (x: string) => {
    const p = reviewPlain(x);
    return (
      aboutTheme(p) &&
      (has(p, FEELING) ||
        [...NEGATIVE_PHRASES, ...POSITIVE_PHRASES].some((n) => p.includes(n)) ||
        // « Service correct, desserts industriels » : le service n'est pas le reproche (tour 89).
        / correcte?s? /.test(p) ||
        NEGATIVE_PATTERNS.some((n) => n.test(p)))
    );
  };
  for (const piece of clause.split(/(,\s*|\s(?:et|and)\s)/iu)) {
    const last = out[out.length - 1];
    if (last !== undefined && !(judged(piece) && judged(last))) out[out.length - 1] = last + piece;
    else out.push(piece);
  }
  return out;
}

export type ReviewFeel = { praised: ReviewTheme[]; regretted: ReviewTheme[] };

/**
 * Un passage de l'avis : compliment, reproche, ou rien de sûr (null, on n'en parle pas dans la réponse). Un passage neutre
 * suit la note (4-5 ★ : aimé, 1-2 ★ : regretté). Une simple négation ne suffit jamais à y voir un reproche dans un bon
 * avis, ni un compliment dans un avis de 3 ★ ou moins.
 */
function feelOf(p: string, rating: number): "good" | "bad" | null {
  if (NEGATIVE_PHRASES.some((x) => p.includes(x)) || NEGATIVE_PATTERNS.some((x) => x.test(p))) return "bad";
  const goodPhrase = POSITIVE_PHRASES.some((x) => p.includes(x)) || NOT_BAD.test(p);
  if (!goodPhrase && NOT_GOOD.test(p)) return "bad";
  const neg = goodPhrase ? 0 : count(p, NEGATIVE);
  const pos = count(p, POSITIVE) + (goodPhrase ? 1 : 0);
  const negation = !goodPhrase && has(p, NEGATION);
  if (neg && COMPARED.test(p)) return null;
  if (RESERVE.test(p)) return pos > neg ? null : "bad";
  if (neg > pos) return "bad";
  // Un compliment dans un avis de 1 ★ est presque toujours ironique (« bravo pour l'accueil ») : on ne remercie pas.
  if (rating <= 1 && pos > neg) return null;
  if (rating >= 4) {
    if (pos > neg) return "good";
    // « Bon restaurant, accueil perfectible » : autant de bien que de mal, on ne remercie de rien de précis.
    if (neg) return null;
    // Ni compliment ni reproche : « l'addition arrive un peu tard » à 4 ★ n'est pas « ravis que les prix vous aient plu ».
    if (negation || (pos < 1 && DOUBT.test(p))) return null;
    return pos || rating === 5 || NICE.test(p) ? "good" : null;
  }
  if (pos > neg && !negation) return "good";
  return rating <= 2 ? "bad" : null;
}

/** « Long comptoir en zinc », « froid dehors mais chaleureux dedans » : ni attente, ni plat froid. */
const WAITING =
  / (?:service|attente|attendu|attendre|temps|delai|commande|servis?|trop|tres|peu|minutes?|heures?|plats?) /;
const COLD_WEATHER = / (?:dehors|exterieur|hiver|terrasse|salle|faisait|fait) /;
const COLD_FOOD = / (?:plats?|viande|poisson|cuisine|assiettes?|repas|entrees?|desserts?|servie?s?) /;
/** « Addition un peu corsée » : seul le prix peut être corsé en mal ; une cuisine corsée (ou corse) est un compliment (tour 92). */
const STEEP_BILL =
  / (?:additions?|notes?|factures?|prix|tarifs?|douloureuse) (?:(?:est|sont|etait|etaient|reste|restent|un|peu|poil|assez|tres|trop|plutot|bien|vraiment|parfois|franchement|quand|tout|de|meme) ){0,5}corsee?s? /;
/** « Aucun plat surgelé », « sans rien d'industriel » : dire que ce n'en est pas n'est pas un reproche (tour 92). */
const NO_FACTORY =
  / (?:aucune?|zero|sans|rien|loin|ni|pas|jamais|plus|point) (?:(?:de|des|d|du|les|le|la|l|un|une|rien|ici|trop|produits?|plats?|desserts?|frites|sauces?|legumes|viandes?|poissons?|trucs?|choses?) ){0,4}(?:surgele|industriel(?:le)?|rechauffe)e?s? /g;
/** « Industriel » n'est un reproche que pour ce qui se mange, jamais pour un décor (tour 92). */
const FACTORY_FOOD =
  / (?:plats?|cuisine|nourriture|desserts?|patisseries?|gateaux?|tartes?|tiramisus?|fondants?|mousses?|glaces?|cremes?|sauces?|frites|pains?|buns?|viandes?|steaks?|poissons?|burgers?|pizzas?|pates?|soupes?|entrees?|legumes|fromages?|produits?|gouts?|repas|crepes?|gaufres?|croissants?|viennoiseries?|jus|surgeles?) (?:[a-z]+ ){0,4}industriel(?:le)?s? /;
const INDUSTRIAL_LOOK =
  / (?:styles?|decors?|deco|decorations?|esprit|look|design|cadre|lieu|endroit|salles?|ambiances?|atmosphere|loft|batiments?|sites?|friche|quartier|zone|esthetique|architecture|mobilier|luminaires?|touches?) (?:[a-z]+ ){0,3}industriel(?:le)?s? /;

function withoutFalseFriends(p: string, rating: number): string {
  let out = p
    .replace(/ cold (?=(?:beers?|drinks?|wines?|cocktails?|water) )/g, " ")
    // « Le plat n'est jamais arrivé trop vite » : le contraire d'un reproche (tour 89).
    .replace(/ (?:jamais|pas) (?:[a-z]+ ){0,2}trop (?:vite|rapides?|rapidement) /g, " ")
    // « OK for a quick bite », « une pause rapide » : le repas est court, le service n'est pas complimenté (tour 91).
    .replace(/ quick (?=(?:bite|lunch|stop|drink|meal|snack|dinner|coffee|break|visit|stopover) )/g, " ")
    .replace(/ (pause|halte|escale|passage|visite) rapide /g, " $1 ")
    // « Worried it would be noisy but it was quiet » : une crainte démentie n'est pas un reproche (tour 91).
    .replace(
      / (?:worried|afraid|feared|concerned) (?:[a-z]+ ){1,3}(?:would|might|could) be (?:[a-z]+ ){0,2}?(?=(?:but|it|and) |$)/g,
      " ",
    )
    // « Malgré notre retard » : c'est le client qui était en retard, pas le service (tour 84).
    .replace(/ (?:notre|mon|nos) (?:[a-z]+ )?retards? /g, " ")
    .replace(
      / (on|nous|je|j) (?:est|sommes|suis|etions|etait|etais)(?: arrivee?s?)? (?:[a-z]+ ){0,2}en retard /g,
      " $1 ",
    );
  // « Loin des desserts industriels », « qui réchauffe le cœur » : des compliments (tour 92).
  out = out
    .replace(NO_FACTORY, " ")
    .replace(
      / rechauffe(?:nt)? (?=(?:le|les|la|l|nos|vos|mon|notre) (?:c(?:oe|œ)urs?|ames?|corps|ambiance|atmosphere) )/g,
      " ",
    );
  if (!STEEP_BILL.test(out)) out = out.replace(/ corsee?s? /g, " ");
  // « Note corsée pour deux entrées » : le reproche est le prix, pas les entrées (tour 93).
  else
    out = out
      .replace(/ notes? (?=(?:[a-z]+ ){0,5}corsee?s? )/g, " addition ")
      .replace(/ (corsee?s?) (?:pour|vu) (?:[a-z0-9]+ ){1,4}/g, " $1 ");
  if (!FACTORY_FOOD.test(out) || INDUSTRIAL_LOOK.test(out)) out = out.replace(/ industriel(?:le)?s? /g, " ");
  if (rating >= 4 && !WAITING.test(out)) out = out.replace(/ long(?:ue)? /g, " ");
  if (COLD_WEATHER.test(out) && !COLD_FOOD.test(out)) out = out.replace(/ froide? /g, " ");
  return out;
}
/** « Quartier sympa », « endroit accueillant » : c'est le lieu qui plaît, pas forcément l'équipe. */
const PLACE =
  / (?:cadre|quartier|endroit|adresse|restaurant|resto|lieu|terrasse|salle|deco|decoration|decor|bar|bistrot|brasserie|cafe|cartes?|vins?|musique|moment|soiree|brunch|concept|vue|ambiance|place|prix) (?:[a-z]+ ){0,3}(?:sympas?|sympathiques?|accueillante?s?|desagreables?|friendly) | (?:sympas?|sympathiques?) (?:petite? )?(?:cadre|quartier|endroit|adresse|restaurant|resto|lieu|terrasse|salle|deco|bar|bistrot|brasserie|moment|soiree) | friendly (?:place|restaurant|spot|neighbou?rhood) /;
const PLACE_WORDS = / (?:sympas?|sympathiques?|accueillante?s?|desagreables?|friendly)(?= )/g;
/** « Un peu long pour le dessert » regrette l'attente, pas le dessert. */
const WAITED =
  / (?:long|longue|longs|longues|lent|lente|lents|lentes|attente|attendu|attendre|retard|tard|slow|wait|waited|forever|ages) /;
const SLOW_WORDS = [
  "long",
  "longue",
  "longs",
  "longues",
  "lent",
  "lente",
  "lents",
  "lentes",
  "lenteur",
  "retard",
  "slow",
];
const FOOD_FAULT = NEGATIVE.filter((w) => !SLOW_WORDS.includes(w));
/** « L'addition arrive tard » parle du service, pas des prix. */
const LATE_BILL =
  / addition (?:[a-z]+ ){0,4}(?:arrivee?|attendre|attendu|tard|long|longue|venir|venue) | (?:attendu|attendre|attente) (?:[a-z]+ ){0,3}addition /;
/** Compliments moins courants : à 4 ★, un passage sans mot de jugement n'est remercié que s'il en contient un. */
const NICE =
  / (?:de qualite|petits soins|au rendez vous|en or|maison|fraicheur|maitrisee?s?|regal|delices?|bonheur|sourire|gentillesse|qualites?|bien|mieux|meilleure?s?|corrects?|correctes?|raisonnables?|imbattables?|doux|facile|facilement|conseils?|worth|best|huge|generous|warm|helpful|attentive|reasonable|superb|fantastic|wonderful) /;
/** Réserve ou souhait : ce passage n'est jamais remercié s'il ne contient pas un vrai compliment. */
const DOUBT =
  / (?:un peu|moins|si|juste|presque|seulement|aurai(?:s|t|ent)|pourrai(?:t|ent)|serai(?:t|ent)|a bit|little|if|would|could|should|only|forgot|though) /;

/** « Service rapide mais froid » parle de l'accueil, pas d'un plat froid. */
const STAFF = / (?:service|accueil|personnel|equipe|serveurs?|serveuses?) /;
/** « 45 minutes pour deux burgers » : l'attente, même sans la nommer. */
const LONG_WAIT =
  / (?:[3-9]\d|1\d\d|une heure|1 ?h|deux heures|2 ?h) ?(?:min|mn|minutes?)? pour (?:avoir|etre|recevoir|voir|une?|deux|trois|des|nos|mon|ma|mes) /;
/** On ne remercie pour la rapidité que si le client en parle : « un peu d'attente » n'est pas un compliment. */
const FAST = / (?:rapides?|rapidement|rapidite|vite|prompt|promptly|fast|quick|quickly) /;
const NO_WAIT = / (?:pas|sans|aucune|no|peu) (?:d )?(?:attente|attendu|attendre|wait) /;
const SOME_WAIT = / un peu (?:trop )?(?:d attente|attendu|long|longue|lent|lente) /;
const EASY = / (?:facile|facilement|simple|pratique|easy) /;
const CLEAN = / (?:propres?|proprete|impeccables?|nickel|clean|spotless) /;
const QUIET = / (?:sans|pas de|peu de|aucun) bruit /;
const PLEASANT_PLACE = THEME_WORDS.ambiance.filter((w) => !["bruit", "bruyant", "bruyante", "noisy"].includes(w));
function reallyPraised(t: ReviewTheme, p: string): boolean {
  if (t === "attente") return !SOME_WAIT.test(p) && (FAST.test(p) || NO_WAIT.test(p) || NOT_BAD.test(p));
  // « Personnel sympathique, toilettes au sous-sol » : nommer les toilettes n'est pas louer la propreté.
  if (t === "proprete") return CLEAN.test(p);
  if (t === "reservation") return EASY.test(p);
  if (t === "ambiance") return has(p, PLEASANT_PLACE) || QUIET.test(p) || NOT_BAD.test(p);
  return true;
}

/** À 3 ★ ou moins, « cadre joli, cuisine correcte sans plus » ne remercie que pour le cadre : chaque virgule est jugée à part. */
const praisedApart = (clause: string, t: ReviewTheme): boolean =>
  clause.split(",").some((piece) => {
    const p = reviewPlain(piece);
    return has(p, THEME_WORDS[t]) && has(p, POSITIVE);
  });

/** « Cuisine correcte sans plus, joli cadre » : le passage tiède n'est jamais remercié, le reste de la phrase oui. */
const LUKEWARM = / (?:sans plus|nothing special|rien de special|rien d exceptionnel|rien d extraordinaire) /;
const onlyLukewarm = (clause: string, t: ReviewTheme): boolean => {
  if (!LUKEWARM.test(reviewPlain(clause))) return false;
  return !clause.split(",").some((piece) => {
    const p = reviewPlain(piece);
    return has(p, THEME_WORDS[t]) && !LUKEWARM.test(p);
  });
};

/** Ce que le client a aimé et regretté, thème par thème. */
export function reviewFeel(text: string | null, rating: number): ReviewFeel {
  const praised = new Set<ReviewTheme>(),
    regretted = new Set<ReviewTheme>();
  if (!text?.trim()) return { praised: [], regretted: [] };
  let before = "";
  for (const c of clauses(text)) {
    const p = withoutFalseFriends(reviewPlain(c), rating);
    let topics = withoutPlaces(STAFF.test(before + p) && !COLD_FOOD.test(p) ? p.replace(/ froide?s? /g, " ") : p);
    if (PLACE.test(p) && !STAFF.test(p)) topics = topics.replace(PLACE_WORDS, " ");
    if (/ trop (?:rapide|vite) /.test(p)) topics = topics.replace(/ rapide /g, " ");
    if (LATE_BILL.test(p)) topics = topics.replace(/ addition /g, " attente ");
    if (WAITED.test(topics) && !has(p, FOOD_FAULT) && !has(p, POSITIVE))
      topics = topics.replace(/ (?:plats?|desserts?|entrees?|repas|food|meals?|dish|dishes)(?= )/g, " ");
    before = p;
    if (rating <= 3 && LONG_WAIT.test(p)) regretted.add("attente");
    const themes = (Object.keys(THEME_WORDS) as ReviewTheme[]).filter((t) => has(topics, THEME_WORDS[t]));
    if (!themes.length) continue;
    const feel = feelOf(p, rating);
    for (const t of themes) {
      if (t === "attente" && SOME_WAIT.test(p)) regretted.add(t);
      else if (feel === "good") {
        if (reallyPraised(t, p) && !onlyLukewarm(c, t) && (rating > 3 || praisedApart(c, t))) praised.add(t);
      } else if (feel === "bad") regretted.add(t);
    }
  }
  if (
    rating >= 4 &&
    / vaut (?:[a-z]+ )?(?:l attente|d attendre|le coup d attendre) | worth the wait | (?:so|well|totally|really) worth it /.test(
      reviewPlain(text),
    )
  )
    regretted.delete("attente");
  if (rating >= 4 && WORTH.test(reviewPlain(text))) regretted.delete("prix");
  for (const t of regretted) praised.delete(t);
  return { praised: [...praised].slice(0, 3), regretted: [...regretted].slice(0, 3) };
}

const joinFr = (xs: string[]) =>
  xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} et ${xs[xs.length - 1]}`;
const joinEn = (xs: string[]) =>
  xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;

/** Choix stable d'une tournure à partir du texte de l'avis (même avis : même phrase). */
function pick<T>(variants: readonly T[], seed: string): T {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return variants[h % variants.length]!;
}

/**
 * Phrase personnalisée (vide si l'avis n'a pas de texte ou ne parle d'aucun thème reconnu) : un remerciement sur ce que
 * le client a aimé, et des excuses sur ce qu'il a regretté.
 */
export function personalTouch(r: { rating: number; text: string | null }, lang: Lang = "fr"): string {
  const { praised, regretted } = reviewFeel(r.text, r.rating);
  if (!praised.length && !regretted.length) return "";
  const seed = r.text ?? "";
  const P = PHRASE[lang];
  const out: string[] = [];
  if (praised.length) {
    // « The service and the prompt service » : le service rapide dit déjà les deux (tour 91).
    const said = lang === "en" && praised.includes("attente") ? praised.filter((t) => t !== "service") : praised;
    const x = (lang === "en" ? joinEn : joinFr)(said.map((t) => PRAISE_PHRASE[lang][t] ?? P[t]));
    const plural = said.length > 1 || /^(les|the) /.test(x);
    out.push(
      lang === "en"
        ? pick(
            [
              `We are delighted you enjoyed ${x}.`,
              `Your comments about ${x} mean a lot to us.`,
              `It means a lot that ${x} stood out for you.`,
            ],
            seed,
          )
        : pick(
            [
              `Nous sommes ravis que ${x} vous ${plural ? "aient" : "ait"} plu.`,
              `Vos mots sur ${x} nous touchent beaucoup.`,
              `Cela nous fait très plaisir que vous ayez apprécié ${x}.`,
            ],
            seed,
          ),
    );
  }
  if (regretted.length) {
    const x = (lang === "en" ? joinEn : joinFr)(regretted.map((t) => P[t]));
    out.push(
      lang === "en"
        ? pick(
            [
              `We are sorry about ${x}: it has been noted and we are working on it.`,
              `Your comment about ${x} has been passed on to the team so we can do better.`,
              `Thank you for telling us about ${x}; we are taking it seriously.`,
            ],
            `${seed}!`,
          )
        : pick(
            [
              `Nous sommes désolés pour ${x} : c'est noté et nous y travaillons.`,
              `Votre remarque sur ${x} est bien transmise à l'équipe pour faire mieux.`,
              `Merci de nous avoir signalé ce qui n'allait pas pour ${x} : nous le prenons très au sérieux.`,
            ],
            `${seed}!`,
          ),
    );
  }
  return out.join(" ");
}

/**
 * Glisse la phrase personnalisée dans une réponse type : à la place du marqueur {perso} s'il est présent, sinon après le
 * premier paragraphe (ou la première phrase quand la réponse tient en un paragraphe).
 */
export function insertTouch(body: string, touch: string): string {
  if (body.includes("{perso}"))
    return (
      body
        .split("{perso}")
        .join(touch)
        .replace(/[ \t]{2,}/g, " ")
        // Rien à dire de personnel : ni espace en fin de ligne, ni grand vide entre deux paragraphes.
        .replace(/[ \t]+$/gm, "")
        .replace(/\n{3,}/g, "\n\n")
        .trim()
    );
  if (!touch) return body;
  const paras = body.split(/\n\s*\n/);
  if (paras.length > 1) return [paras[0], touch, ...paras.slice(1)].join("\n\n");
  const m = /[.!?…](\s+)/.exec(body);
  if (!m) return `${body} ${touch}`;
  const at = m.index + 1;
  return `${body.slice(0, at)} ${touch}${body.slice(at)}`;
}
