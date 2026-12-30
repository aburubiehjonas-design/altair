import { cleNom } from "@/lib/format/sans-accent";
/**
 * Image automatique de chaque produit (v0.203, demandes du porteur du 05/12/2026 : « je rajoute des tomates, il y a déjà
 * l'image de la tomate », puis « image des vrais produits pas logo ») : aucune saisie. Le nom du produit (puis sa famille)
 * est rapproché d'un mot connu ; la vraie photo de ce mot vient de Wikipédia (route `/produits/photo/<mot>`, mise en cache),
 * et l'illustration livrée avec ALTAIR (`public/produits/*.webp`, Microsoft Fluent Emoji, licence MIT) sert de secours.
 * Seuls les logos des fournisseurs restent déposés par l'établissement.
 */
import { valeurDe } from "@/lib/format/dictionnaire";

/** Mots-clés (sans accents, minuscules ; `|` = ou ; mot entier, pluriel accepté) → illustration. Du plus précis au plus général. */
const RULES: ReadonlyArray<readonly [string, string]> = [
  // Couverts d'abord (bug porteur 19/12, v0.619) : « Cuillère à café » montrait une tasse de café.
  ["cuillere|fourchette|couteau|couvert", "fork-and-knife-with-plate"],
  // Avant les poissons : « Éponge raie » n'en est pas un (C03-252).
  ["eponge|lavette|microfibre", "sponge"],
  // Couleurs et parfums d'un article de table : « Nappe figue », « Bougie grenade ».
  ["nappe|bougie|set de table|chemin de table", "takeout-box"],
  ["gel douche|shampoing", "soap"],
  // « Chocolat au lait » était rangé en crèmerie, à cause du mot « lait » (25/12/2026).
  ["chocolat au lait|chocolat lait", "chocolate-bar"],
  // « Sucre glace » était rangé avec les glaces, « Fond de veau » avec les viandes (C03-252).
  ["sucre glace", "candy"],
  ["fonds? de (?:veau|volaille|boeuf|canard)|fumet de poisson", "jar"],
  // « Araignée de porc » est un morceau de viande, pas un crabe (C03-387).
  ["araignees? de (?:porc|boeuf|veau|cochon)", "cut-of-meat"],
  // Il ne se mange pas : rangé en épicerie à cause du mot « sel ».
  ["sels? (?:pour |d |de )?(?:lave[ -]vaisselle|adoucisseur|regenerant)", "soap"],
  ["glacon|glace pilee", "ice"],
  ["glace|sorbet|creme glacee", "soft-ice-cream"],
  ["champagne|cremant|prosecco|cava|mousseux", "bottle-with-popping-cork"],
  [
    "vin|bordeaux|bourgogne|chablis|sancerre|merlot|chardonnay|sauvignon|pinot|syrah|cotes du|beaujolais|muscadet|riesling|grenache|cabernet",
    "wine-glass",
  ],
  ["biere|ipa|lager|pils|stout|fut|kronenbourg|heineken|leffe|grimbergen|1664|affligem|desperados|corona", "beer-mug"],
  [
    "whisky|whiskey|rhum|vodka|gin|cognac|armagnac|calvados|tequila|mezcal|liqueur|pastis|ricard|aperol|campari|martini|porto|spritz|get 27|cointreau|baileys|jagermeister|bourbon|spiritueux|vieille prune",
    "tumbler-glass",
  ],
  ["sirop|cocktail|mojito|grenadine|monin", "tropical-drink"],
  ["cafe|expresso|espresso|capsule", "hot-beverage"],
  ["the|tisane|infusion|matcha|rooibos", "teacup-without-handle"],
  ["eau|evian|vittel|perrier|badoit|san pellegrino|cristaline|volvic|contrex|wattwiller|chateldon", "potable-water"],
  [
    "jus|soda|coca|limonade|orangina|schweppes|tonic|ice tea|fanta|sprite|pepsi|redbull|red bull|ginger beer|nectar|smoothie",
    "cup-with-straw",
  ],
  ["huile|vinaigre", "jar"],
  ["patate douce", "roasted-sweet-potato"],
  ["pommes? de terre|patate|grenaille|charlotte|bintje|frite", "potato"],
  ["frites", "french-fries"],
  ["tomate", "tomato"],
  ["carotte", "carrot"],
  ["aubergine", "eggplant"],
  ["concombre|cornichon", "cucumber"],
  ["poivron", "bell-pepper"],
  ["piment|harissa|tabasco|espelette", "hot-pepper"],
  ["brocoli|chou-fleur|chou fleur", "broccoli"],
  ["salade|laitue|roquette|mesclun|mache|batavia|frisee|sucrine|endive", "green-salad"],
  ["epinard|chou|blette|poireau|kale|celeri|fenouil|artichaut|asperge|courgette|haricot vert", "leafy-green"],
  ["champignon|cepe|girolle|morille|shiitake|truffe", "brown-mushroom"],
  ["oignon|echalote|ciboule", "onion"],
  ["ail", "garlic"],
  ["gingembre", "ginger-root"],
  ["mais", "ear-of-corn"],
  ["petit pois|pois|feve|edamame", "pea-pod"],
  ["haricot|lentille|pois chiche|flageolet", "beans"],
  ["avocat", "avocado"],
  ["olive", "olive"],
  [
    "basilic|persil|coriandre|menthe|ciboulette|aneth|thym|romarin|estragon|laurier|herbe|sauge|origan|verveine",
    "herb",
  ],
  ["pomme", "red-apple"],
  ["poire", "pear"],
  ["peche|nectarine|abricot", "peach"],
  ["cerise|griotte", "cherries"],
  ["fraise", "strawberry"],
  ["framboise|myrtille|cassis|mure|groseille|fruits rouges", "blueberries"],
  ["raisin", "grapes"],
  ["banane", "banana"],
  ["ananas", "pineapple"],
  ["mangue", "mango"],
  ["kiwi", "kiwi-fruit"],
  ["melon", "melon"],
  ["pasteque", "watermelon"],
  ["citron vert|citron|lime|yuzu", "lemon"],
  ["orange|clementine|mandarine|pamplemousse|agrume", "tangerine"],
  ["noix de coco|coco", "coconut"],
  ["chataigne|marron", "chestnut"],
  ["cacahuete|arachide|noisette|amande|noix|pistache|cajou|pecan", "peanuts"],
  ["homard|langouste", "lobster"],
  ["crabe|araignee|tourteau", "crab"],
  ["crevette|gambas|langoustine|scampi", "shrimp"],
  [
    "huitre|moule|coquillage|saint-jacques|saint jacques|palourde|bulot|coque|bigorneau|oursin|praire|petoncle",
    "oyster",
  ],
  ["calamar|encornet|seiche|poulpe|poulpe", "squid"],
  [
    "saumon|thon|cabillaud|bar |loup|dorade|daurade|sole|merlu|lieu|colin|truite|maquereau|sardine|anchois|turbot|lotte|poisson|haddock|eglefin|merlan|rouget|espadon|hareng|barbue|filets? de bar|bar de ligne|limande|raie|sandre|brochet|omble|anguille|carrelet|plie|(?:filets?|dos) de julienne|congre|tarama|surimi",
    "fish",
  ],
  ["lardon|bacon|poitrine fumee|pancetta", "bacon"],
  ["poulet|volaille|dinde|canard|pintade|caille|chapon|coquelet|magret|foie gras|cuisse", "chicken"],
  [
    "jambon|saucisse|saucisson|chorizo|charcuterie|rillette|pate de|terrine|coppa|bresaola|mortadelle|chipolata|merguez|andouille|andouillette|boudin",
    "meat-on-bone",
  ],
  [
    "boeuf|bœuf|veau|agneau|porc|filet|entrecote|bavette|onglet|steak|viande|cote|faux-filet|rumsteak|joue|paleron|hampe|carpaccio|egrene|hache|tartare|souris|gigot|epaule|echine|travers|tournedos|chateaubriand|mouton|gibier|cerf|sanglier|lapin",
    "cut-of-meat",
  ],
  ["oeuf|œuf", "egg"],
  ["lait|creme liquide|creme fraiche|creme epaisse|creme", "glass-of-milk"],
  ["beurre", "butter"],
  [
    "fromage|comte|emmental|gruyere|parmesan|mozzarella|burrata|chevre|roquefort|camembert|brie|feta|ricotta|mascarpone|reblochon|raclette|cheddar|tomme|beaufort|gorgonzola|mimolette|cantal|pecorino|stracciatella",
    "cheese-wedge",
  ],
  ["yaourt|yogourt|fromage blanc|skyr", "custard"],
  ["baguette", "baguette-bread"],
  ["croissant|viennoiserie|pain au chocolat", "croissant"],
  ["pain|brioche|bun|toast|focaccia|ciabatta", "bread"],
  ["pizza", "pizza"],
  ["pate|spaghetti|tagliatelle|penne|linguine|fusilli|rigatoni|lasagne|gnocchi|ravioli|nouille", "spaghetti"],
  ["riz|risotto|arborio|basmati", "cooked-rice"],
  ["farine|ble|semoule|quinoa|boulgour|polenta|avoine|cereale", "sheaf-of-rice"],
  ["sucre|caramel|bonbon|confiserie", "candy"],
  ["chocolat|cacao|praline|nutella", "chocolate-bar"],
  ["miel", "honey-pot"],
  ["gateau|tarte|patisserie|dessert", "shortcake"],
  ["biscuit|cookie|sable|speculoos|palet", "cookie"],
  ["sel|fleur de sel", "salt"],
  ["poivre|epice|curry|paprika|cumin|cannelle|muscade|safran|curcuma|vanille|badiane|cardamome", "jar"],
  ["sauce|ketchup|mayonnaise|moutarde|soja|bouillon|fond|pesto|confiture|conserve|coulis", "jar"],
  ["essuie|papier|serviette|sopalin|bobine|rouleau", "roll-of-paper"],
  [
    "savon|liquide vaisselle|detergent|lessive|degraissant|desinfectant|javel|nettoyant|produit vaisselle|tablette lave",
    "soap",
  ],
  ["sac poubelle|poubelle|sac a dechet", "wastebasket"],
  ["gant|film|aluminium|barquette|boite|gobelet|couvert|paille|emballage|carton|sachet|pot", "takeout-box"],
  // Produits courants jamais reconnus, donc sans famille ni TVA à l'import (C03-252). En dernier : aucun nom déjà rangé ne change.
  ["pignon|graines? de (?:sesame|courge|tournesol|chia|lin|pavot)|sesame", "peanuts"],
  [
    "navet|panais|topinambour|rutabaga|betterave|radis|salsifis|cardon|oseille|cresson|scarole|trevise|chicoree|pissenlit|pourpier|pak choi|pak choy|bok choy|potimarron|butternut|citrouille|potiron|courge|patisson|ratte|cebette|citronnelle|cerfeuil|manioc|igname|gombo|crosne",
    "leafy-green",
  ],
  ["pleurote|trompette de la mort|pied de mouton", "brown-mushroom"],
  ["prune|pruneau|quetsche|mirabelle|reine claude", "peach"],
  [
    "figue|papaye|litchi|lychee|grenade|fruits? de la passion|kumquat|coing|rhubarbe|datte|goyave|physalis|carambole|kaki|pitaya|nefle",
    "red-apple",
  ],
  [
    "rognon|jarret|gite|macreuse|rumsteck|osso bucco|osso buco|gesier|chevreuil|biche|faisan|pigeon|tripes",
    "cut-of-meat",
  ],
  [
    "faisselle|petit suisse|bleu d auvergne|bleu de bresse|bleu des causses|fourme|saint nectaire|munster|morbier|epoisses|livarot|pont l eveque|maroilles|saint marcellin|ossau iraty|manchego|gouda|edam|halloumi",
    "cheese-wedge",
  ],
  ["chantilly", "glass-of-milk"],
  ["cassonade|vergeoise", "candy"],
  ["maizena|fecule|tapioca|chapelure|panko", "sheaf-of-rice"],
  ["nuoc mam|capre|wasabi|algue|nori|tofu|seitan|tahini|houmous|miso|tempeh", "jar"],
  ["tortilla|feuilles? de brick|galettes? de riz", "bread"],
  [
    "jack daniels?|absolut|havana club|bombay sapphire|bacardi|smirnoff|grey goose|hendricks?|tanqueray|johnnie walker|chivas|ballantines?|jameson|captain morgan|chartreuse|suze|pernod|malibu|kahlua|disaronno|jose cuervo|patron silver",
    "tumbler-glass",
  ],
  // Noms courants encore sans famille (C03-387).
  ["rosette|salami|speck|guanciale|cervelas|knack|pastrami|lard|mettwurst", "meat-on-bone"],
  ["nugget(?!s? (?:vegeta|vegan|de fromage|de ble))|cordons? bleus?|poularde|poule", "chicken"],
  ["bar (?:entier|sauvage|d elevage|portion)", "fish"],
  ["potatoes|rostis?", "potato"],
  ["combava", "lemon"],
  ["ras el hanout|zaatar|sumac|garam masala|colombo|bicarbonate|pectine|herbes de provence", "jar"],
  ["deca|decafeine", "hot-beverage"],
  ["(?:pastilles?|poudre) (?:pour )?lave[ -]vaisselle", "soap"],
  ["pics? (?:a|en|de) (?:brochettes?|bois|bambou)|cure[ -]dents?", "takeout-box"],
];

/** Mot entier, pluriel en s ou x accepté (« tomates », « choux ») ; « gin » ne prend pas « gingembre ». */
const COMPILED = RULES.map(([kw, icon]) => [new RegExp(`(^|[^a-z0-9])(${kw})(s|x)?($|[^a-z0-9])`), icon] as const);

/** Illustration par catégorie d'achat quand ni le nom ni la famille ne parlent. */
const BY_CATEGORY: Record<string, string> = {
  food: "fork-and-knife-with-plate",
  beverage: "beverage-box",
  cleaning_maintenance: "soap",
};
const DEFAULT_ICON = "takeout-box";

/** Minuscules, sans accents ni ligatures, ponctuation remplacée par des espaces. */
export function normalizeProductName(s: string): string {
  return `${s
    .toLowerCase()
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9 -]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()}`;
}

// Mémoire des noms déjà reconnus (v0.666, page Commander) : ~900 produits passaient toutes les règles à chaque ouverture.
// Fonction pure (même texte, même résultat) ; la mémoire se vide au-delà de 20 000 noms.
const MATCHED = new Map<string, { icon: string; word: string } | null>();
function matchRule(text: string | null | undefined): { icon: string; word: string } | null {
  if (!text) return null;
  const hit = MATCHED.get(text);
  if (hit !== undefined) return hit;
  const n = normalizeProductName(text).trim();
  let found: { icon: string; word: string } | null = null;
  for (const [re, icon] of COMPILED) {
    const m = re.exec(n);
    if (m) {
      found = { icon, word: m[2]! };
      break;
    }
  }
  if (MATCHED.size >= 20_000) MATCHED.clear();
  MATCHED.set(text, found);
  return found;
}
const match = (text: string | null | undefined) => matchRule(text)?.icon ?? null;
/** Illustration trouvée dans un texte (nom ou famille), ou null si aucun mot n'est connu. */
export const knownProductIcon = match;

/** Seul un mot reconnu par les règles peut être cherché en photo, jamais un texte libre (ni nom de produit, ni donnée du restaurant). */
export function isPhotoWord(word: string): boolean {
  return /^[a-z0-9 -]{2,40}$/.test(word) && matchRule(word)?.word === word;
}

/** Recherche Wikipédia d'un mot ambigu (« bar » le poisson, pas le débit de boissons). */
const PHOTO_QUERY: Record<string, string> = {
  bar: "Bar (poisson)",
  the: "Thé",
  sel: "Sel alimentaire",
  eau: "Eau minérale",
  pate: "Pâtes alimentaires",
  fond: "Fond de sauce",
  coco: "Noix de coco",
  lime: "Citron vert",
  orange: "Orange (fruit)",
  cafe: "Café (boisson)",
  vin: "Vin",
  mais: "Maïs",
  peche: "Pêche (fruit)",
  glace: "Crème glacée",
  gin: "Gin",
  fut: "Fût de bière",
  lait: "Lait",
  creme: "Crème fraîche",
  ble: "Blé tendre",
  avocat: "Avocat (fruit)",
  olive: "Olive",
  sole: "Sole (poisson)",
  loup: "Bar (poisson)",
  lieu: "Lieu jaune",
  colin: "Merlu",
  cote: "Côte de bœuf",
  filet: "Filet de bœuf",
  souris: "Souris d'agneau",
  joue: "Joue de bœuf",
  rouleau: "Essuie-tout",
  serviette: "Serviette en papier",
  film: "Film alimentaire",
  carton: "Boîte en carton",
  pot: "Bocal",
  gant: "Gant jetable",
  boite: "Boîte de conserve",
  sachet: "Sachet",
  paille: "Paille (boisson)",
  gite: "Gîte à la noix",
  macreuse: "Paleron",
  ratte: "Ratte du Touquet",
  grenade: "Grenade (fruit)",
  datte: "Datte",
  raie: "Raie (poisson)",
  plie: "Plie (poisson)",
  prune: "Prune (fruit)",
  figue: "Figue",
  kaki: "Kaki (fruit)",
  cardon: "Cardon (légume)",
  pigeon: "Pigeonneau",
};
export function photoQuery(word: string): string {
  return PHOTO_QUERY[word] ?? word;
}

/** Mot du nom (ou de la famille) qui sert à chercher la vraie photo du produit, null si rien n'est reconnu. */
export function productPhotoWord(name: string, family?: string | null): string | null {
  return matchRule(name)?.word ?? matchRule(family)?.word ?? null;
}

/** Nom de l'illustration du produit (sans chemin). */
export function productIcon(name: string, family?: string | null, category?: string | null): string {
  return match(name) ?? match(family) ?? (category ? valeurDe(BY_CATEGORY, category) : undefined) ?? DEFAULT_ICON;
}

/** Illustration de secours (fichier livré avec ALTAIR). */
export function productIllustration(name: string, family?: string | null, category?: string | null): string {
  return `/produits/${productIcon(name, family, category)}.webp`;
}

/**
 * Image du produit, toujours définie (jamais à ajouter à la main) : la vraie photo trouvée sur Wikipédia pour le mot reconnu
 * (`/produits/photo/<mot>`, v0.203), sinon l'illustration.
 */
export function productImage(
  name: string,
  family?: string | null,
  category?: string | null,
  ownPhotoId?: string | null,
): string {
  // Photo déposée par le restaurant (v0.208) : elle passe avant tout.
  // Photothèque ALTAIR (v0.368, « lib:<id> ») : photo partagée par l'administration ALTAIR, au nom du produit.
  if (ownPhotoId?.startsWith("lib:")) return `/produits/phototheque/${encodeURIComponent(ownPhotoId.slice(4))}`;
  if (ownPhotoId) return `/media/${ownPhotoId}`;
  const word = productPhotoWord(name, family);
  // « ?v=2 » (v0.239) : les photos détourées remplacent celles déjà gardées par les navigateurs.
  return word ? `/produits/photo/${encodeURIComponent(word)}?v=2` : productIllustration(name, family, category);
}

/** Toutes les illustrations utilisées (contrôle par test : chaque fichier existe). */
export const PRODUCT_ICONS: readonly string[] = [
  ...new Set([...RULES.map(([, i]) => i), ...Object.values(BY_CATEGORY), DEFAULT_ICON]),
];

const FAMILY_OF: Record<string, string> = {};
const FAMILIES: [string, string[]][] = [
  [
    "Fruits et légumes",
    [
      "tomato",
      "carrot",
      "potato",
      "roasted-sweet-potato",
      "eggplant",
      "cucumber",
      "bell-pepper",
      "hot-pepper",
      "broccoli",
      "green-salad",
      "leafy-green",
      "brown-mushroom",
      "onion",
      "garlic",
      "ginger-root",
      "ear-of-corn",
      "pea-pod",
      "avocado",
      "olive",
      "herb",
      "red-apple",
      "pear",
      "peach",
      "cherries",
      "strawberry",
      "blueberries",
      "grapes",
      "banana",
      "pineapple",
      "mango",
      "kiwi-fruit",
      "melon",
      "watermelon",
      "lemon",
      "tangerine",
      "coconut",
      "chestnut",
    ],
  ],
  ["Viandes et volailles", ["cut-of-meat", "chicken"]],
  ["Charcuterie", ["bacon", "meat-on-bone"]],
  ["Poissons et fruits de mer", ["fish", "shrimp", "crab", "lobster", "oyster", "squid"]],
  ["Crèmerie", ["egg", "glass-of-milk", "butter", "cheese-wedge", "custard"]],
  ["Boulangerie", ["baguette-bread", "croissant", "bread"]],
  ["Surgelés et glaces", ["soft-ice-cream", "ice"]],
  [
    "Épicerie",
    [
      "beans",
      "spaghetti",
      "cooked-rice",
      "sheaf-of-rice",
      "candy",
      "chocolate-bar",
      "honey-pot",
      "salt",
      "jar",
      "peanuts",
      "shortcake",
      "cookie",
      "pizza",
      "french-fries",
    ],
  ],
  [
    "Boissons",
    [
      "wine-glass",
      "beer-mug",
      "tumbler-glass",
      "tropical-drink",
      "hot-beverage",
      "teacup-without-handle",
      "potable-water",
      "cup-with-straw",
      "bottle-with-popping-cork",
    ],
  ],
  ["Hygiène et entretien", ["roll-of-paper", "soap", "sponge", "wastebasket", "takeout-box"]],
];
for (const [f, icons] of FAMILIES) for (const i of icons) FAMILY_OF[i] = f;
const BY_WEIGHT = new Set(["Fruits et légumes", "Viandes et volailles", "Charcuterie", "Poissons et fruits de mer"]);

/** Unité de stock lue dans une colonne « Unité » de mercuriale (KG, Lt, Pce, Btl…), null si illisible. */
export function unitFromText(raw: string | null | undefined): string | null {
  const u = (raw ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z]/g, "");
  if (!u) return null;
  const map: Record<string, string> = {
    kg: "kg",
    kilo: "kg",
    kilos: "kg",
    kilogramme: "kg",
    g: "g",
    gr: "g",
    gramme: "g",
    grammes: "g",
    l: "L",
    lt: "L",
    ltr: "L",
    litre: "L",
    litres: "L",
    cl: "cl",
    p: "pièce",
    pc: "pièce",
    pce: "pièce",
    pcs: "pièce",
    piece: "pièce",
    pieces: "pièce",
    u: "pièce",
    un: "pièce",
    unite: "pièce",
    ut: "pièce",
    uv: "pièce",
    bt: "bouteille",
    // « Bte » est une boîte, pas une bouteille (C03-364) : lu avec les autres contenants (`file-unit.ts`).
    btl: "bouteille",
    bouteille: "bouteille",
    bouteilles: "bouteille",
    colis: "colis",
    col: "colis",
    cs: "colis",
    carton: "carton",
    crt: "carton",
    ct: "carton",
    botte: "botte",
    bottes: "botte",
    fut: "fût",
    futs: "fût",
    lot: "lot",
  };
  return valeurDe(map, u) ?? null;
}

/**
 * Noms que leur mot le plus connu range ailleurs (C12-405) : « Eau de javel » était une boisson, « Côtes de Provence » une viande,
 * « Tomates pelées » un légume frais au kilo. Lus avant les illustrations, qui ne changent pas. La première règle qui convient gagne.
 */
const SHEET_FIRST = (
  [
    [
      "eaux? (?:de javel|oxygenee|demineralisee|distillee)|detartrants?|liquides? de rincage|balais?|serpillieres?|gels? hydroalcooliques?|desodorisants?",
      "Hygiène et entretien",
    ],
    [
      "verres? (?:a|ballon)|verrerie|assiettes? (?:plates?|creuses?|a|carton|jetables?|en)|tire bouchons?|allumettes|sacs? (?:kraft|cabas|papier)|moules? a (?:gateaux?|tartes?|cakes?|manque|muffins?|madeleines?)|boites? (?:a )?pizzas?|cartons? (?:a )?pizzas?",
      "Hygiène et entretien",
    ],
    [
      "vinaigres?|vinaigrettes?|sauces?|moutardes?|(?:laits?|cremes?) de coco|cremes? de marrons?|confitures?|marmelades?|compotes?|coulis|purees? de (?:fruits?|mangues?|framboises?|fraises?|passions?|marrons?)|concentres? de tomates?|tomates? (?:pelees?|sechees?|concassees?|confites?)|passata|soupes?|veloutes?|gaspachos?|fumets?|bisques?|bouillons?|fonds? de|sirops? d erable|pates? de fruits?|eaux? de (?:fleurs?|rose)|caviar d aubergines?|tapenades?|choucroutes?|cassoulets?|rouleaux? de printemps|levures?|gelatines?|fruits secs|raisins secs|popcorn|chips|croutons?",
      "Épicerie",
    ],
    [
      "tartes?|tartelettes?|eclairs?|choux? a la creme|paris brest|tiramisus?|panna cotta|cheesecakes?|brownies?|muffins?|madeleines?|macarons?",
      "Épicerie",
    ],
    ["haricots? (?:verts?|beurre|plats?)", "Fruits et légumes"],
    ["caviars?|oeufs? de (?:lump|saumon|truite)", "Poissons et fruits de mer"],
    ["thes? glaces?", "Boissons"],
    [
      "cremes? de (?:cassis|mures?|peches?|framboises?|violettes?|cacao|menthe|figues?|chataignes?)|eaux? de vie|limoncello|amaretto|vermouths?|absinthe|grappa|cidres?|sangria|kombuchas?|citronnades?",
      "Boissons",
    ],
    [
      "cotes? (?:de |d )(?:provence|bourg|blaye|gascogne|duras|beaune|nuits|thau|jura|auvergne|bergerac)|roses? (?:de provence|de loire|d anjou|de tavel)|coteaux? (?:du|de|d)|medoc|haut medoc|saint emilion|st emilion|pomerol|margaux|pauillac|pouilly|picpoul|gewurztraminer|chateauneuf|gigondas|vacqueyras|crozes hermitage|sauternes|meursault|pommard|blancs? de (?:blancs|noirs)",
      "Boissons",
    ],
  ] as const
).map(([words, family]) => [new RegExp(`(^|[^a-z0-9])(${words})($|[^a-z0-9])`), family] as const);
/** « Cabillaud sauce vierge » reste un poisson : une sauce ou une soupe ne compte alors qu'en tête du nom. */
const WITH_SAUCE = new Set(["Viandes et volailles", "Poissons et fruits de mer", "Charcuterie", "Crèmerie"]);
function sheetFamily(name: string, byIcon: string | null): string | undefined {
  // « Pommes à compote », « Tomates à sauce » : ce qu'on en fait, pas ce que c'est.
  const plain = normalizeProductName(name)
    .replace(/-/g, " ")
    .replace(/ (?:a|pour) (?:compote|tarte|sauce|soupe|confiture|cidre)s?(?![a-z0-9])/g, "");
  for (const [re, family] of SHEET_FIRST) {
    const m = re.exec(plain);
    if (m && !(family === "Épicerie" && m.index > 0 && WITH_SAUCE.has(byIcon ?? ""))) return family;
  }
  return undefined;
}
/** Boissons qui s'achètent au paquet ou au kilo, jamais à la bouteille. */
const DRY_DRINKS = new Set(["hot-beverage", "teacup-without-handle"]);

/**
 * Fiche d'un produit créé depuis une mercuriale (v0.206) : famille, catégorie d'achat et unité devinées d'après le nom
 * (et la colonne « Unité » du fichier quand elle existe). Toujours modifiables ensuite sur la fiche produit.
 */
export function guessProductSheet(
  name: string,
  fileUnit?: string | null,
): { family: string | null; category: "food" | "beverage" | "cleaning_maintenance"; unit: string } {
  const icon = match(name);
  const byIcon = icon ? (FAMILY_OF[icon] ?? null) : null;
  const said = sheetFamily(name, byIcon);
  const family = said ?? byIcon;
  const category =
    family === "Boissons" ? "beverage" : family === "Hygiène et entretien" ? "cleaning_maintenance" : "food";
  const bottled = family === "Boissons" && (said !== undefined || !DRY_DRINKS.has(icon ?? ""));
  const unit = unitFromText(fileUnit) ?? (bottled ? "bouteille" : family && BY_WEIGHT.has(family) ? "kg" : "pièce");
  return { family, category, unit };
}

/** Icône de chaque famille (pastilles de catégorie de « Commander », v0.208) : illustration livrée avec ALTAIR. */
const FAMILY_ICON: Record<string, string> = {
  "Fruits et légumes": "carrot",
  "Viandes et volailles": "cut-of-meat",
  Charcuterie: "bacon",
  "Poissons et fruits de mer": "fish",
  Crèmerie: "cheese-wedge",
  Boulangerie: "baguette-bread",
  "Surgelés et glaces": "ice",
  Épicerie: "jar",
  Boissons: "wine-glass",
  "Hygiène et entretien": "soap",
  // v0.419 (demande du porteur) : deux catégories à part entière, avec leur propre icône.
  "Vins et champagne": "bottle-with-popping-cork",
  "Vins et champagnes": "bottle-with-popping-cork",
  Consommables: "roll-of-paper",
};
/** Clé d'une famille (sans accents, casse ni ponctuation) : sert aussi aux icônes choisies par l'administration ALTAIR (v0.308). */
// Nom écrit dans un autre alphabet : ses propres lettres, sinon toutes ces catégories partageaient une clé vide (C03-197).
export const familyKey = (family: string) => normalizeProductName(family) || cleNom(family);
/** Icônes de famille choisies par l'administration ALTAIR (clé de famille → nom d'illustration). */
export type FamilyIconMap = Readonly<Record<string, string>>;

/**
 * Images de catégorie fournies par le porteur (v0.367, 12/12/2026 : « les images à stocker pour ceux qui auront des catégories,
 * utilisées et mises automatiquement ») : `public/produits/categories/<fichier>.webp`, 256 × 256. Nom d'icône : `categorie-<fichier>`.
 * Chaque catégorie de ce nom (ou d'un nom proche listé ici) la reçoit d'office ; le restaurant peut toujours en choisir une autre.
 */
const CATEGORY_IMAGES: [file: string, names: string[]][] = [
  [
    "boissons",
    ["Boissons", "Boisson", "Vins", "Vins et alcools", "Alcools", "Cave", "Bières", "Softs", "Boissons sans alcool"],
  ],
  ["boulangerie", ["Boulangerie", "Pain", "Pains", "Viennoiseries", "Boulangerie viennoiserie"]],
  ["charcuterie", ["Charcuterie", "Charcuteries", "Salaisons"]],
  [
    "cremerie",
    [
      "Crèmerie",
      "Crèmerie fromages",
      "Crèmerie et fromages",
      "Produits laitiers",
      "Fromages",
      "BOF",
      "Œufs et produits laitiers",
    ],
  ],
  ["desserts", ["Desserts", "Pâtisserie", "Pâtisseries", "Desserts et pâtisseries"]],
  ["epicerie", ["Épicerie", "Épicerie sèche", "Épicerie salée", "Épicerie sucrée"]],
  ["fruits-et-legumes", ["Fruits et légumes", "Fruits & légumes", "Légumes", "Fruits", "Primeur", "Primeurs"]],
  ["hygiene-et-entretien", ["Hygiène et entretien", "Hygiène", "Entretien", "Produits d'entretien", "Droguerie"]],
  [
    "poissons-et-fruits-de-mer",
    ["Poissons et fruits de mer", "Poissons", "Poisson", "Fruits de mer", "Marée", "Poissonnerie"],
  ],
  ["surgeles-et-glaces", ["Surgelés et glaces", "Surgelés", "Surgelé", "Glaces", "Produits surgelés"]],
  [
    "viandes-et-volailles",
    ["Viandes et volailles", "Viandes", "Viande", "Volailles", "Boucherie", "Boucherie volaille"],
  ],
];
const CATEGORY_IMAGE_OF = new Map(
  CATEGORY_IMAGES.flatMap(([file, names]) => names.map((n) => [normalizeProductName(n), `categorie-${file}`] as const)),
);
/** Noms d'icône des images de catégorie (proposés en premier dans le choix d'icône). */
export const CATEGORY_IMAGE_ICONS: readonly string[] = CATEGORY_IMAGES.map(([file]) => `categorie-${file}`);
/** Image de catégorie livrée avec ALTAIR pour ce nom de famille, sinon null. */
export const categoryImageIcon = (family: string): string | null =>
  CATEGORY_IMAGE_OF.get(normalizeProductName(family)) ?? null;
/** Adresse d'une icône : image de catégorie (`categorie-…`, WebP) ou illustration (SVG). */
export const iconSrc = (icon: string) =>
  icon.startsWith("categorie-")
    ? `/produits/categories/${icon.slice("categorie-".length)}.webp`
    : `/produits/${icon}.webp`;

/**
 * Nom de l'icône d'une famille : l'image de catégorie livrée avec ALTAIR pour ce nom (v0.367), sinon celle choisie par
 * l'administration ALTAIR, sinon l'illustration déduite du nom.
 */
export function familyIconName(family: string, chosen?: FamilyIconMap | null): string {
  const image = categoryImageIcon(family);
  if (image) return image;
  const picked = chosen?.[familyKey(family)];
  if (picked) return picked;
  const key = Object.keys(FAMILY_ICON).find((k) => familyKey(k) === familyKey(family));
  return key ? FAMILY_ICON[key]! : productIcon(family);
}
export function familyIcon(family: string, chosen?: FamilyIconMap | null): string {
  return iconSrc(familyIconName(family, chosen));
}
