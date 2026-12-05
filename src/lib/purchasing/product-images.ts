/**
 * Image automatique de chaque produit (v0.203, demandes du porteur du 05/12/2026 : « je rajoute des tomates, il y a déjà
 * l'image de la tomate », puis « image des vrais produits pas logo ») : aucune saisie. Le nom du produit (puis sa famille)
 * est rapproché d'un mot connu ; la vraie photo de ce mot vient de Wikipédia (route `/produits/photo/<mot>`, mise en cache),
 * et l'illustration livrée avec ALTAIR (`public/produits/*.svg`, Microsoft Fluent Emoji, licence MIT) sert de secours.
 * Seuls les logos des fournisseurs restent déposés par l'établissement.
 */

/** Mots-clés (sans accents, minuscules ; `|` = ou ; mot entier, pluriel accepté) → illustration. Du plus précis au plus général. */
const RULES: ReadonlyArray<readonly [string, string]> = [
  ["glacon|glace pilee", "ice"],
  ["glace|sorbet|creme glacee", "soft-ice-cream"],
  ["champagne|cremant|prosecco|cava|mousseux", "bottle-with-popping-cork"],
  ["vin|bordeaux|bourgogne|chablis|sancerre|merlot|chardonnay|sauvignon|pinot|syrah|cotes du|beaujolais|muscadet|riesling|grenache|cabernet", "wine-glass"],
  ["biere|ipa|lager|pils|stout|fut|kronenbourg|heineken|leffe|grimbergen|1664|affligem|desperados|corona", "beer-mug"],
  ["whisky|whiskey|rhum|vodka|gin|cognac|armagnac|calvados|tequila|mezcal|liqueur|pastis|ricard|aperol|campari|martini|porto|spritz|get 27|cointreau|baileys|jagermeister|bourbon|spiritueux", "tumbler-glass"],
  ["sirop|cocktail|mojito|grenadine|monin", "tropical-drink"],
  ["cafe|expresso|espresso|capsule", "hot-beverage"],
  ["the|tisane|infusion|matcha|rooibos", "teacup-without-handle"],
  ["eau|evian|vittel|perrier|badoit|san pellegrino|cristaline|volvic|contrex|wattwiller|chateldon", "potable-water"],
  ["jus|soda|coca|limonade|orangina|schweppes|tonic|ice tea|fanta|sprite|pepsi|redbull|red bull|ginger beer|nectar|smoothie", "cup-with-straw"],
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
  ["basilic|persil|coriandre|menthe|ciboulette|aneth|thym|romarin|estragon|laurier|herbe|sauge|origan|verveine", "herb"],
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
  ["huitre|moule|coquillage|saint-jacques|saint jacques|palourde|bulot|coque", "oyster"],
  ["calamar|encornet|seiche|poulpe|poulpe", "squid"],
  ["saumon|thon|cabillaud|bar |loup|dorade|daurade|sole|merlu|lieu|colin|truite|maquereau|sardine|anchois|turbot|lotte|poisson|haddock|eglefin|merlan|rouget|espadon|hareng|barbue", "fish"],
  ["lardon|bacon|poitrine fumee|pancetta", "bacon"],
  ["poulet|volaille|dinde|canard|pintade|caille|chapon|coquelet|magret|foie gras|cuisse", "chicken"],
  ["jambon|saucisse|saucisson|chorizo|charcuterie|rillette|pate de|terrine|coppa|bresaola|mortadelle|chipolata|merguez|andouill", "meat-on-bone"],
  ["boeuf|bœuf|veau|agneau|porc|filet|entrecote|bavette|onglet|steak|viande|cote|faux-filet|rumsteak|joue|paleron|hampe|carpaccio|egrene|hache|tartare|souris|gigot|epaule|echine|travers|tournedos|chateaubriand|mouton|gibier|cerf|sanglier|lapin", "cut-of-meat"],
  ["oeuf|œuf", "egg"],
  ["lait|creme liquide|creme fraiche|creme epaisse|creme", "glass-of-milk"],
  ["beurre", "butter"],
  ["fromage|comte|emmental|gruyere|parmesan|mozzarella|burrata|chevre|roquefort|camembert|brie|feta|ricotta|mascarpone|reblochon|raclette|cheddar|tomme|beaufort|gorgonzola|mimolette|cantal|pecorino|stracciatella", "cheese-wedge"],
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
  ["savon|liquide vaisselle|detergent|lessive|degraissant|desinfectant|javel|nettoyant|produit vaisselle|tablette lave", "soap"],
  ["eponge|lavette|microfibre", "sponge"],
  ["sac poubelle|poubelle|sac a dechet", "wastebasket"],
  ["gant|film|aluminium|barquette|boite|gobelet|couvert|paille|emballage|carton|sachet|pot", "takeout-box"],
];

/** Mot entier, pluriel en s ou x accepté (« tomates », « choux ») ; « gin » ne prend pas « gingembre ». */
const COMPILED = RULES.map(([kw, icon]) => [new RegExp(`(^|[^a-z0-9])(${kw})(s|x)?($|[^a-z0-9])`), icon] as const);

/** Illustration par catégorie d'achat quand ni le nom ni la famille ne parlent. */
const BY_CATEGORY: Record<string, string> = { food: "fork-and-knife-with-plate", beverage: "beverage-box", cleaning_maintenance: "soap" };
const DEFAULT_ICON = "takeout-box";

/** Minuscules, sans accents ni ligatures, ponctuation remplacée par des espaces. */
export function normalizeProductName(s: string): string {
  return `${s.toLowerCase().replace(/œ/g, "oe").replace(/æ/g, "ae").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9 -]+/g, " ").replace(/\s+/g, " ").trim()}`;
}

function matchRule(text: string | null | undefined): { icon: string; word: string } | null {
  if (!text) return null;
  const n = normalizeProductName(text).trim();
  for (const [re, icon] of COMPILED) { const m = re.exec(n); if (m) return { icon, word: m[2]! }; }
  return null;
}
const match = (text: string | null | undefined) => matchRule(text)?.icon ?? null;

/** Seul un mot reconnu par les règles peut être cherché en photo, jamais un texte libre (ni nom de produit, ni donnée du restaurant). */
export function isPhotoWord(word: string): boolean {
  return /^[a-z0-9 -]{2,40}$/.test(word) && matchRule(word)?.word === word;
}

/** Recherche Wikipédia d'un mot ambigu (« bar » le poisson, pas le débit de boissons). */
const PHOTO_QUERY: Record<string, string> = {
  bar: "Bar (poisson)", the: "Thé", sel: "Sel alimentaire", eau: "Eau minérale", pate: "Pâtes alimentaires", fond: "Fond de sauce",
  coco: "Noix de coco", lime: "Citron vert", orange: "Orange (fruit)", cafe: "Café (boisson)", vin: "Vin", mais: "Maïs", peche: "Pêche (fruit)",
  glace: "Crème glacée", gin: "Gin", fut: "Fût de bière", lait: "Lait", creme: "Crème fraîche", ble: "Blé tendre", avocat: "Avocat (fruit)",
  olive: "Olive", sole: "Sole (poisson)", loup: "Bar (poisson)", lieu: "Lieu jaune", colin: "Merlu", cote: "Côte de bœuf", filet: "Filet de bœuf",
  souris: "Souris d'agneau", joue: "Joue de bœuf", rouleau: "Essuie-tout", serviette: "Serviette en papier", film: "Film alimentaire",
  carton: "Boîte en carton", pot: "Bocal", gant: "Gant jetable", boite: "Boîte de conserve", sachet: "Sachet", paille: "Paille (boisson)",
};
export function photoQuery(word: string): string { return PHOTO_QUERY[word] ?? word; }

/** Mot du nom (ou de la famille) qui sert à chercher la vraie photo du produit, null si rien n'est reconnu. */
export function productPhotoWord(name: string, family?: string | null): string | null {
  return matchRule(name)?.word ?? matchRule(family)?.word ?? null;
}

/** Nom de l'illustration du produit (sans chemin). */
export function productIcon(name: string, family?: string | null, category?: string | null): string {
  return match(name) ?? match(family) ?? (category ? BY_CATEGORY[category] : undefined) ?? DEFAULT_ICON;
}

/** Illustration de secours (fichier livré avec ALTAIR). */
export function productIllustration(name: string, family?: string | null, category?: string | null): string {
  return `/produits/${productIcon(name, family, category)}.svg`;
}

/**
 * Image du produit, toujours définie (jamais à ajouter à la main) : la vraie photo trouvée sur Wikipédia pour le mot reconnu
 * (`/produits/photo/<mot>`, v0.203), sinon l'illustration.
 */
export function productImage(name: string, family?: string | null, category?: string | null): string {
  const word = productPhotoWord(name, family);
  return word ? `/produits/photo/${encodeURIComponent(word)}` : productIllustration(name, family, category);
}

/** Toutes les illustrations utilisées (contrôle par test : chaque fichier existe). */
export const PRODUCT_ICONS: readonly string[] = [...new Set([...RULES.map(([, i]) => i), ...Object.values(BY_CATEGORY), DEFAULT_ICON])];
