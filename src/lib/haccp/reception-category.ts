/**
 * Catégorie de contrôle à réception (seuil de température) devinée depuis le nom et la famille d'un produit acheté (v0.250) :
 * la réception d'une commande propose alors la température à relever pour chaque produit frais ou surgelé, sans saisie de
 * catégorie. Le nom passe avant la famille ; rien de reconnu (ou produit non alimentaire) : « ambiant », sans température.
 */
import { normalizeProductName } from "@/lib/purchasing/product-images";
import { strictColdCategories, type ReceptionCategory } from "./rules";

const RULES: readonly [string, ReceptionCategory][] = [
  ["surgele|surgelee|surgelees|surgeles|congele|congelee|congelees|congeles|surgelation|iqf", "surgele"],
  ["glace|glaces|creme glacee|sorbet|esquimau", "glace"],
  ["hache|hachee|farce|chair a saucisse|tartare|carpaccio|merguez|chipolata|saucisse", "viande_hachee"],
  [
    "poisson|poissons|maree|saumon|cabillaud|thon|bar|dorade|daurade|sole|lieu|merlu|lotte|turbot|truite|maquereau|sardine|colin|crevette|gambas|langoustine|homard|crabe|moule|huitre|coquillage|crustace|saint jacques|calamar|encornet|seiche|poulpe|bulot|fruits de mer|aile de raie|raie",
    "poisson",
  ],
  // Avant « viande » et « volaille » : les abats ont leur propre maximum (3 °C, arrêté du 21/12/2009).
  [
    "abat|abats|foie de veau|foie de boeuf|foie de porc|foie d agneau|rognon|ris de veau|ris d agneau|tripe|langue de boeuf",
    "abats",
  ],
  ["volaille|volailles|poulet|poularde|pintade|canard|magret|dinde|caille|coquelet|lapin|chapon", "volaille"],
  [
    "boucherie|viande|viandes|boeuf|veau|porc|agneau|mouton|entrecote|bavette|onglet|faux filet|rumsteck|filet mignon|cote de|cotelette|epaule|gigot|jarret|joue|foie|travers|poitrine|lardon|lardons|jambon|charcuterie|saucisson|chorizo|pancetta|bacon",
    "viande",
  ],
  ["plat cuisine|plats cuisines|traiteur|plat prepare|lasagne|quiche|sandwich", "plat_prepare"],
  [
    "cremerie|cremeries|produits laitiers|lait|laitier|creme|beurre|fromage|fromages|yaourt|yaourts|camembert|brie|roquefort|reblochon|gruyere|gouda|cheddar|mozzarella|burrata|ricotta|mascarpone|comte|emmental|parmesan|chevre|feta|faisselle|fromage blanc",
    "laitier",
  ],
  [
    "4e gamme|4eme gamme|5e gamme|salade lavee|mesclun|jeunes pousses|oeuf liquide|ovoproduit|blanc d oeuf|jaune d oeuf|pate fraiche|pates fraiches",
    "frais",
  ],
];
const COMPILED = RULES.map(([kw, c]) => [new RegExp(`(^|[^a-z0-9])(${kw})(s|x)?($|[^a-z0-9])`), c] as const);

function match(text: string | null | undefined): ReceptionCategory | null {
  if (!text) return null;
  const n = normalizeProductName(text);
  for (const [re, c] of COMPILED) if (re.test(n)) return c;
  return null;
}

/** Se garde à température ambiante, même si son nom contient « lait », « thon » ou « veau » (contre-audit CA01-01). */
const AMBIANT =
  /\b(uht|coco|cacahuetes?|cacao|chocolat (au lait|blanc|noir)|lait (en poudre|concentre|d (amande|avoine)|de (soja|riz))|creme (de (marrons?|cassis)|balsamique)|nuoc mam|bieres?|fonds? de (veau|volaille)|fumets?|bouillons?|sauce)\b/;
/** Conserves : « Thon en boîte », « Sardines à l'huile ». Un fromage vendu dans sa boîte reste au froid. */
const CONSERVE =
  /\b(conserves?|boites?|bocal|bocaux|appertise(e|s|es)?|a l huile|au naturel|seche(e|s|es)?|deshydrate(e|s|es)?)\b/;
/** Poisson fumé, œufs de poisson, terrine : au froid, sans le seuil du poisson cru. */
const TRANSFORME = /\b(fume(e|s|es)?|oeufs? de|terrines?|rillettes?)\b/;

/**
 * Le nom seul. Viande hachée et poisson suivent la même règle que la réception HACCP (`strictColdCategories`) : une liste
 * séparée oubliait le merlan ou l'églefin et demandait 2 °C pour du persil haché.
 */
function matchName(name: string): ReceptionCategory | null {
  const n = normalizeProductName(name);
  const rule = match(name);
  if (AMBIANT.test(n) || (rule !== "laitier" && CONSERVE.test(n))) return "ambiant";
  const strict = strictColdCategories([name]);
  if (strict.includes("poisson")) return "poisson";
  if (strict.includes("viande_hachee")) return "viande_hachee";
  if (TRANSFORME.test(n) && strictColdCategories([n.replace(TRANSFORME, "")]).includes("poisson")) return "frais";
  if (/\btarama\b|\bhaches? vegeta(l|ux)\b/.test(n)) return "frais";
  if (rule === "poisson") return matchAfter(n, "poisson");
  // « Persil haché », « Farce de légumes », « Haché végétal » : hachés, mais sans viande.
  if (rule === "viande_hachee" && (/\bhachee?s?\b/.test(n) || SANS_VIANDE.test(n)))
    return matchAfter(n, "viande_hachee");
  return rule;
}
const SANS_VIANDE = /\b(legumes?|champignons?|epinards?|vegetal(e|es)?|vegetariens?|vegetariennes?|soja|tofu)\b/;
/** Règle suivante quand la première ne convient pas (« Merlan de bœuf » est une viande). */
function matchAfter(n: string, skip: ReceptionCategory): ReceptionCategory | null {
  return COMPILED.find(([re, c]) => c !== skip && re.test(n))?.[1] ?? null;
}

/** Catégorie de contrôle à réception d'un produit acheté ; « ambiant » pour un produit non alimentaire ou non reconnu. */
export function guessReceptionCategory(
  name: string,
  family?: string | null,
  category?: string | null,
): ReceptionCategory {
  if (category && category !== "food") return "ambiant";
  // Surgelé dans le nom ou la famille l'emporte (« Frites surgelées », famille « Surgelés »).
  const frozen = [name, family].map(match).find((c) => c === "surgele" || c === "glace");
  return frozen ?? matchName(name) ?? match(family) ?? "ambiant";
}
