/**
 * Catégorie de contrôle à réception (seuil de température) devinée depuis le nom et la famille d'un produit acheté (v0.250) :
 * la réception d'une commande propose alors la température à relever pour chaque produit frais ou surgelé, sans saisie de
 * catégorie. Le nom passe avant la famille ; rien de reconnu (ou produit non alimentaire) : « ambiant », sans température.
 */
import { normalizeProductName } from "@/lib/purchasing/product-images";
import type { ReceptionCategory } from "./rules";

const RULES: readonly [string, ReceptionCategory][] = [
  ["surgele|surgelee|surgelees|surgeles|congele|congelee|congelees|congeles|surgelation|iqf", "surgele"],
  ["glace|glaces|creme glacee|sorbet|esquimau", "glace"],
  ["hache|hachee|steak hache|farce|chair a saucisse|tartare|carpaccio|merguez|chipolata|saucisse", "viande_hachee"],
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
    "cremerie|cremeries|produits laitiers|lait|laitier|creme|beurre|fromage|fromages|yaourt|yaourts|mozzarella|burrata|ricotta|mascarpone|comte|emmental|parmesan|chevre|feta|faisselle|fromage blanc",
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

/** Catégorie de contrôle à réception d'un produit acheté ; « ambiant » pour un produit non alimentaire ou non reconnu. */
export function guessReceptionCategory(
  name: string,
  family?: string | null,
  category?: string | null,
): ReceptionCategory {
  if (category && category !== "food") return "ambiant";
  // Surgelé dans le nom ou la famille l'emporte (« Frites surgelées », famille « Surgelés »).
  const frozen = [name, family].map(match).find((c) => c === "surgele" || c === "glace");
  return frozen ?? match(name) ?? match(family) ?? "ambiant";
}
