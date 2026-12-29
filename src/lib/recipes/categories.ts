/**
 * Catégories des fiches techniques (v0.221, demande du porteur du 06/12/2026 : « placer les fiches techniques avec des
 * catégories sauces et condiments, entrée, plat, salades, pizzas, pâtes, crêpes, viennoiseries… tout d'un restaurant avec
 * des icônes »). Liste complète d'un restaurant créée d'office pour chaque organisation, modifiable (nom, icône, ordre,
 * ajout, suppression). Une fiche sans catégorie choisie est rangée automatiquement d'après son nom puis son type : aucune
 * saisie n'est nécessaire.
 *
 * Icônes : Microsoft Fluent Emoji (licence MIT, `public/produits/LICENCE.txt`), servies depuis `public/produits/*.webp` (dessinées depuis le `.svg` du même nom par `scripts/icones-webp.mjs`).
 */
import { normalizeProductName } from "@/lib/purchasing/product-images";
import { valeurDe } from "@/lib/format/dictionnaire";

export type DefaultRecipeCategory = { key: string; name: string; icon: string };

/** Ordre d'une carte de restaurant : de l'apéritif aux boissons, les préparations de base à la fin. */
export const DEFAULT_RECIPE_CATEGORIES: readonly DefaultRecipeCategory[] = [
  { key: "aperitifs", name: "Apéritifs et tapas", icon: "olive" },
  { key: "entrees", name: "Entrées", icon: "fork-and-knife-with-plate" },
  { key: "soupes", name: "Soupes", icon: "pot-of-food" },
  { key: "salades", name: "Salades", icon: "green-salad" },
  { key: "plats", name: "Plats", icon: "shallow-pan-of-food" },
  { key: "viandes", name: "Viandes", icon: "cut-of-meat" },
  { key: "volailles", name: "Volailles", icon: "poultry-leg" },
  { key: "poissons", name: "Poissons et fruits de mer", icon: "fish" },
  { key: "burgers", name: "Burgers", icon: "hamburger" },
  { key: "sandwichs", name: "Sandwichs et wraps", icon: "sandwich" },
  { key: "pizzas", name: "Pizzas", icon: "pizza" },
  { key: "pates", name: "Pâtes", icon: "spaghetti" },
  { key: "riz", name: "Riz et risottos", icon: "curry-rice" },
  { key: "vegetarien", name: "Végétarien", icon: "broccoli" },
  { key: "accompagnements", name: "Accompagnements", icon: "french-fries" },
  { key: "crepes", name: "Crêpes et galettes", icon: "pancakes" },
  { key: "brunch", name: "Petit-déjeuner et brunch", icon: "cooking" },
  { key: "fromages", name: "Fromages", icon: "cheese-wedge" },
  { key: "desserts", name: "Desserts", icon: "shortcake" },
  { key: "patisseries", name: "Pâtisseries", icon: "cupcake" },
  { key: "glaces", name: "Glaces et sorbets", icon: "soft-ice-cream" },
  { key: "viennoiseries", name: "Viennoiseries", icon: "croissant" },
  { key: "boulangerie", name: "Pains", icon: "baguette-bread" },
  { key: "boissons-chaudes", name: "Boissons chaudes", icon: "hot-beverage" },
  { key: "boissons-fraiches", name: "Boissons fraîches", icon: "cup-with-straw" },
  { key: "cocktails", name: "Cocktails", icon: "cocktail-glass" },
  { key: "vins", name: "Vins", icon: "wine-glass" },
  { key: "bieres", name: "Bières", icon: "beer-mug" },
  { key: "sauces", name: "Sauces et condiments", icon: "jar" },
  { key: "preparations", name: "Préparations de base", icon: "cooking" },
];

/** Icônes proposées au choix (toutes livrées dans `public/produits`). */
export const RECIPE_CATEGORY_ICONS: readonly string[] = [
  "fork-and-knife-with-plate",
  "shallow-pan-of-food",
  "pot-of-food",
  "bowl-with-spoon",
  "steaming-bowl",
  "cooking",
  "green-salad",
  "leafy-green",
  "broccoli",
  "olive",
  "cheese-wedge",
  "egg",
  "bacon",
  "cut-of-meat",
  "meat-on-bone",
  "poultry-leg",
  "chicken",
  "fish",
  "shrimp",
  "lobster",
  "oyster",
  "crab",
  "squid",
  "sushi",
  "bento-box",
  "dumpling",
  "hamburger",
  "hot-dog",
  "sandwich",
  "stuffed-flatbread",
  "taco",
  "burrito",
  "falafel",
  "pizza",
  "spaghetti",
  "curry-rice",
  "cooked-rice",
  "french-fries",
  "potato",
  "pancakes",
  "waffle",
  "croissant",
  "bagel",
  "bread",
  "baguette-bread",
  "shortcake",
  "birthday-cake",
  "cupcake",
  "pie",
  "doughnut",
  "cookie",
  "custard",
  "chocolate-bar",
  "candy",
  "soft-ice-cream",
  "strawberry",
  "red-apple",
  "jar",
  "honey-pot",
  "hot-pepper",
  "herb",
  "hot-beverage",
  "teacup-without-handle",
  "teapot",
  "glass-of-milk",
  "cup-with-straw",
  "bubble-tea",
  "tropical-drink",
  "cocktail-glass",
  "tumbler-glass",
  "wine-glass",
  "bottle-with-popping-cork",
  "beer-mug",
  "potable-water",
  "takeout-box",
];

export const DEFAULT_RECIPE_CATEGORY_ICON = "fork-and-knife-with-plate";
export const recipeCategoryIconUrl = (icon: string | null | undefined) =>
  `/produits/${icon && RECIPE_CATEGORY_ICONS.includes(icon) ? icon : DEFAULT_RECIPE_CATEGORY_ICON}.webp`;

/**
 * Mots du nom d'une fiche → catégorie (mots sans accents, `|` = ou, mot entier, pluriel accepté). Le mot trouvé le plus tôt
 * dans le nom l'emporte (« Sauce bolognaise » → sauces, « Pâtes sauce tomate » → pâtes), puis le plus long
 * (« Salade de fruits » → desserts).
 */
const RULES: ReadonlyArray<readonly [string, string]> = [
  [
    "sauce|vinaigrette|mayonnaise|mayo|aioli|rouille|pesto|ketchup|moutarde|coulis|condiment|chutney|tapenade|bearnaise|hollandaise|beurre blanc|beurre maitre d hotel|gremolata|chimichurri|salsa|tzatziki|marinade|caramel beurre sale|creme anglaise|ganache",
    "sauces",
  ],
  [
    "fond|fumet|bouillon de base|pate brisee|pate sablee|pate feuilletee|pate a pizza|pate a crepe|pate a choux|creme patissiere|appareil|mise en place|preparation",
    "preparations",
  ],
  ["crepe|galette|blini|pancake", "crepes"],
  ["pizza|calzone|focaccia", "pizzas"],
  [
    "pates|spaghetti|tagliatelle|penne|linguine|lasagne|ravioli|raviole|gnocchi|carbonara|bolognaise|fusilli|rigatoni|tortellini|macaroni|farfalle|orecchiette|pappardelle|cannelloni|conchiglie",
    "pates",
  ],
  ["risotto|riz|paella|biryani|poke", "riz"],
  ["burger|cheeseburger|hamburger", "burgers"],
  [
    "sandwich|croque monsieur|croque madame|croque|wrap|panini|bagel|club|kebab|tacos|burrito|hot dog|pan bagnat|baguette garnie",
    "sandwichs",
  ],
  ["salade|cesar|caesar|coleslaw|taboule", "salades"],
  ["salade de fruits|tarte tatin|pain perdu", "desserts"],
  ["soupe|veloute|potage|gaspacho|gazpacho|bouillon|consomme|bisque|minestrone|pho|ramen", "soupes"],
  [
    "croissant|pain au chocolat|chocolatine|brioche|chausson|pain aux raisins|viennoiserie|kouign amann",
    "viennoiseries",
  ],
  ["pain|baguette|fougasse|ciabatta", "boulangerie"],
  [
    "glace|sorbet|granite|creme glacee|coupe glacee|affogato|banana split|dame blanche|cafe liegeois|chocolat liegeois",
    "glaces",
  ],
  [
    "tarte|eclair|macaron|cookie|muffin|cake|gateau|financier|madeleine|cheesecake|brownie|paris brest|mille feuille|choux|chou a la creme|religieuse|opera|fraisier|canele|cupcake|donut|beignet|baba|savarin|forêt noire|foret noire|entremets|sable|tartelette|clafoutis|far breton|kouglof",
    "patisseries",
  ],
  [
    "dessert|mousse|tiramisu|creme brulee|fondant|moelleux|panna cotta|ile flottante|oeufs a la neige|profiterole|creme caramel|riz au lait|crumble|cafe gourmand|the gourmand|verrine sucree|compote|soufle|souffle|flan|creme dessert|pavlova|charlotte|vacherin|nougat glace|parfait",
    "desserts",
  ],
  [
    "cocktail|mocktail|mojito|spritz|margarita|pina colada|caipirinha|daiquiri|negroni|sangria|punch|cosmopolitan|moscow mule|bloody mary|americano|old fashioned|gin tonic|sour|virgin",
    "cocktails",
  ],
  [
    "cafe|expresso|espresso|cappuccino|latte|macchiato|noisette|allonge|ristretto|the|chocolat chaud|infusion|tisane|matcha|chai|irish coffee|vin chaud|grog",
    "boissons-chaudes",
  ],
  [
    "vin|verre de vin|champagne|cremant|prosecco|kir|bordeaux|bourgogne|chablis|sancerre|cotes du rhone|beaujolais|muscadet|pichet",
    "vins",
  ],
  ["biere|pression|demi|pinte|ipa|lager|stout|panache|monaco|picon", "bieres"],
  [
    "jus|limonade|citronnade|soda|smoothie|milkshake|milk shake|eau|ice tea|the glace|cola|coca|sirop|diabolo|orangeade|ginger beer|kombucha|virgin",
    "boissons-fraiches",
  ],
  [
    "oeuf|oeufs|omelette|brunch|petit dejeuner|granola|porridge|tartine|avocado toast|pancakes|french toast|egg|benedict|bowl",
    "brunch",
  ],
  [
    "fromage|plateau de fromages|assiette de fromages|camembert|chevre chaud|raclette|fondue|tartiflette|mont d or",
    "fromages",
  ],
  [
    "planche|tapas|houmous|hummus|guacamole|nachos|olives|accras|croquette|chips|gressin|charcuterie|antipasti|mezze|bruschetta|crostini|arancini|nems|samoussa|tempura|edamame|gyoza|toast",
    "aperitifs",
  ],
  [
    "entree|terrine|foie gras|carpaccio|burrata|ceviche|tataki|oeuf mayo|veloute|rillettes|escargot|gravlax|tartare de saumon|tartare de thon|bouchee|feuillete|quiche|tarte salee|gratinee|oeufs? (?:durs? )?mayonnaise|oeufs? mimosa|oeufs? cocotte|tarte (?:fine )?(?:aux?|a la|a l) (?:poireau|legume|tomate|oignon|epinard|courgette|asperge|champignon|chevre|thon|saumon|fromage(?! blanc)|maroilles?|moutarde)|cake (?:sale|aux? (?:olive|jambon|legume|chorizo))",
    "entrees",
  ],
  [
    "frites|puree|gratin dauphinois|gratin|legumes|haricots verts|ratatouille|potatoes|pommes sautees|pommes grenaille|poelee|riz pilaf|semoule|polenta|ecrase|wok de legumes",
    "accompagnements",
  ],
  [
    "poulet|volaille|canard|magret|confit de canard|dinde|pintade|chapon|supreme|cuisse|aiguillette|caille|coquelet|nuggets|tenders|wings",
    "volailles",
  ],
  [
    "poisson|saumon|cabillaud|thon|bar|loup|dorade|daurade|sole|moule|moules|crevette|gambas|saint jacques|homard|langoustine|calamar|seiche|poulpe|lieu|merlu|truite|fruits de mer|huitre|bouillabaisse|fish|sushi|maki|sashimi|lotte|turbot|colin|maquereau|sardine|crabe|brandade|aile de raie|raie|bulot",
    "poissons",
  ],
  [
    "steak|entrecote|boeuf|bavette|onglet|cote de|faux filet|rumsteck|tartare|agneau|souris d agneau|gigot|veau|blanquette|porc|travers|ribs|filet mignon|cotelette|saucisse|andouillette|boudin|jarret|joue|bourguignon|pot au feu|hachis parmentier|tajine|couscous|chili con carne|navarin|epaule|carre d agneau|rognon|ris de veau|tete de veau|parmentier|lasagne",
    "viandes",
  ],
  [
    "vegetarien|vegan|vegetal|tofu|seitan|tempeh|falafel|buddha|legumineuses|lentilles|pois chiches|curry de legumes|dahl|dal",
    "vegetarien",
  ],
];
const COMPILED = RULES.map(([kw, key]) => [new RegExp(`(^|[^a-z0-9])(${kw})(s|x)?(?=$|[^a-z0-9])`), key] as const);

/** Type de fiche (`recipes.course`) → catégorie quand le nom ne dit rien. */
const BY_COURSE: Record<string, string> = {
  entree: "entrees",
  plat: "plats",
  dessert: "desserts",
  boisson: "boissons-fraiches",
  accompagnement: "accompagnements",
  preparation: "preparations",
};

/** Catégorie par défaut (clé) d'une fiche d'après son nom puis son type. Toujours une clé de `DEFAULT_RECIPE_CATEGORIES`. */
export function guessRecipeCategoryKey(name: string, course?: string | null): string {
  const n = ` ${normalizeProductName(name)} `;
  let best: { pos: number; len: number; key: string } | null = null;
  for (const [re, key] of COMPILED) {
    const m = re.exec(n);
    if (!m) continue;
    const pos = m.index + m[1]!.length;
    const len = m[2]!.length;
    if (!best || pos < best.pos || (pos === best.pos && len > best.len)) best = { pos, len, key };
  }
  // Une préparation de base reste rangée avec les préparations, sauf une sauce (ou une pâte, un fond) reconnue par son nom.
  if (course === "preparation" && best?.key !== "sauces") return "preparations";
  if (best) return best.key;
  return valeurDe(BY_COURSE, course ?? "") ?? "plats";
}

export type RecipeCategoryRef = { id: string; key: string | null; name: string; icon: string };

/** Catégorie effective d'une fiche : celle choisie, sinon celle devinée (si elle existe encore dans l'organisation), sinon aucune. */
export function effectiveRecipeCategory<C extends RecipeCategoryRef>(
  recipe: { name: string; course: string; categoryId: string | null },
  categories: readonly C[],
): { category: C | null; guessed: boolean } {
  if (recipe.categoryId) {
    const chosen = categories.find((c) => c.id === recipe.categoryId);
    if (chosen) return { category: chosen, guessed: false };
  }
  const key = guessRecipeCategoryKey(recipe.name, recipe.course);
  return { category: categories.find((c) => c.key === key) ?? null, guessed: true };
}
