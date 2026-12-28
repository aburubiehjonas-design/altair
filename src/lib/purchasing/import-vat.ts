/**
 * TVA mise toute seule à l'import d'une mercuriale (Jonas, 25/12/2026 : « quand j'importe les mercuriale mettre les TVA,
 * fruits légumes 5,5 %, viandes et volailles etc »). Le taux écrit dans le fichier l'emporte ; sinon il suit la famille du
 * produit ; un produit qu'on ne sait pas ranger reste « TVA à choisir », jamais à 20 % d'office. Toujours modifiable.
 *
 * Taux d'achat en France : aliments, eaux et boissons sans alcool 5,5 % ; alcools 20 % ; tout ce qui ne se mange pas 20 %.
 * Exceptions alimentaires à 20 % (CGI art. 278-0 bis, BOI-TVA-LIQ-30-10-10, revu le 25/12/2026) : confiserie (fruits
 * confits et marrons glacés compris, réponse ministérielle n° 905), chocolat au lait et chocolat blanc, margarines et graisses végétales, caviar. Le chocolat noir, le chocolat de ménage au lait et les
 * bonbons de chocolat restent à 5,5 %.
 */
import { D } from "@/lib/finance";
import { guessProductSheet, productIcon } from "./product-images";
import { PRODUCT_VAT_RATES, suggestProductVat } from "./product-vat";

const FOOD = "0.0550";
const FULL = "0.2000";
const norm = (s: string) =>
  s
    .slice(0, 300)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/œ/g, "oe")
    .replace(/[^a-z0-9%.,']+/g, " ")
    .trim();

/** Mots qui ne désignent jamais un aliment, où qu'ils soient dans le nom. */
const NOT_FOOD =
  /\b(savons?|sels? (adoucisseurs?|regenerants?|(en )?pastilles?|(de )?deneigement)|detergents?|detartrants?|degraissants?|desinfectants?|desinfection|javel|nettoyants?|lessives?|assouplissants?|adoucissants?|deboucheurs?|insecticides?|hydroalcooliques?|lave vaisselle|lave verres?|vaisselle|regenerants?|rincage|menagers?|eponges?|lavettes?|microfibres?|serpillieres?|balais?|essuie|sopalin|ouate|papier (toilette|cuisson|alu\w*|sulfurise|essuie|hygienique|kraft|thermique)|serviettes?|sacs? (poubelles?|a dechets?|kraft|sous vide|bretelles?)|poubelles?|cure dents?|gobelets?|touillettes?|agitateurs?|gants?|charlottes? jetables?|tabliers? (jetables?|de cuisine|bavettes?)|film (alimentaire|etirable|plastique|alu\w*)|emballages?|jetables?|bougies?|ampoules?|piles? (lr|aa|9v)\w*|thermometres?|spatules?|fouets? inox|bacs? gastro\w*|chaussures? de (cuisine|securite)|huiles? (moteurs?|de vidange|hydrauliques?)|cremes? (pour |a |de )?(les |main )?mains?|alcools? a bruler|allumettes? de (cuisine|surete|menage)|croquettes? pour (chiens?|chats?)|buches? de bois|(fleurs?|roses?) coupee?s)\b/;
/** Objets reconnus seulement en début de nom : « Verre à pied », mais « Eau en verre », « Raisin de table », « Pommes pailles ». */
const NOT_FOOD_START =
  /^(verres?(?! d)|verrerie|assiettes?(?! (de|anglaise))|couverts?|fourchettes?|cuilleres?|couteaux?(?! (de mer|vivants?|frais))|casseroles?|poeles?\b(?! de)|sauteuses?|marmites?|plaques? (de cuisson|inox|four|alu)|planches? a decouper|saladiers?|ramequins?|carafes?|tasses?|soucoupes?|mugs?|plateaux? de service|pailles?|piques?|torchons?|nappes?|chemins? de table|sets? de table|bobines?|rouleaux? (papier|caisse|alu\w*|film|thermique|tpe)|aluminium|papier alu\w*|vestes? de|pantalons?|toques?|tables?|chaises?|tabourets?|parasols?|etageres?|mobilier|charbon|(boites?|barquettes?|sachets?|sacs?|cartons?|pots?|couvercles?|caissettes?) (a |de |en |pour )*(pizzas?|burgers?|emporter|alu\w*|aluminium|kraft|plastiques?|polystyrene|pulpe|vides?|transparente?s?|isothermes?|inox|congelation|patissiere?s?))\b/;
const NOT_FOOD_FAMILY =
  /\b(hygienes?|entretien|nettoyage|menagers?|menage|consommables?|emballages?|jetables?|vaisselles?|verreries?|couverts?|ustensiles?|cure dents?|pailles?|materiels?|equipements?|mobiliers?|vetements?|textiles?|linges?|papeterie|fournitures?|decoration|non alimentaires?)\b/;
const SOFT_FAMILY = /\b(sans alcool|non alcoolise\w*|softs?|sodas?|eaux?|jus|sirops?|cafes?|thes?|infusions?)\b/;
const ALCOHOL_FAMILY =
  /\b(bieres?|vins?|champagnes?|cremants?|spiritueux|alcools?|aperitifs?|cidres?|liqueurs?|digestifs?)\b/;
const DRINK_FAMILY = /\b(boissons?|bar|cave|liquides?)\b/;
const FOOD_FAMILY =
  /\b(viandes?|volailles?|boucherie|charcuterie|poissons?|marees?|crustaces?|coquillages?|fruits?|legumes?|primeurs?|herbes?|laitiers?|laitages?|cremerie|fromages?|beurres?|oeufs?|bof|epicerie|epices?|condiments?|sauces?|huiles?|conserves?|pates?|riz|cereales?|farines?|boulangerie|pains?|viennoiseries?|patisseries?|desserts?|glaces?|surgeles?|traiteur|alimentaires?|alimentation|produits? asiatiques?|sucre|chocolat|confiseries?|foie gras)\b/;
/** Alcool rangé avec l'épicerie : seulement si le nom commence par lui (« Vin blanc cuisine », pas « Moutarde au vin »). */
const ALCOHOL_START =
  /^(vins? (rouges?|blancs?|roses?|jaune|cuit|de pays)|bieres?|champagnes?|cremants?|proseccos?|rhums?|cognacs?|armagnacs?|calvados|whisk\w+|vodkas?|gins?|tequilas?|portos?|pastis|liqueurs?|cidres?|grand marnier|cointreau)\b/;

/** Vins et alcools nommés sans le mot « vin », en début de nom seulement : « Sauce bordelaise » reste un aliment. */
const WINE_START =
  /^(roses? (de provence|de loire|d'anjou|de tavel)|cotes? (du |de |d')?(rhone|provence|roussillon|gascogne|bourg|blaye|beaune|nuits|bordeaux|duras|bergerac|auvergne|thau|marmandais)\w*|coteaux? d\w+|saint emilion|medoc|haut medoc|pomerol|pessac|graves (rouge|blanc)|vermouths?|limoncello|amaretto|triple sec|kir|sangria|sakes?|hydromel|pineaus? des charentes|panaches?|spritz)\b/;
/** Aliments que leur nom range ailleurs : « Rouleau de printemps » n'est pas une bobine. */
const FOOD_START =
  /^(?:(?:sachets?|boites?|paquets?|pots?|cartons?) (?:de |d')?)?(rouleaux? (de |du )*(printemps|vietnam\w*|californ\w*|chinois)|levures?|gelatines?|agar agar|nappages?|colorants? alimentaires?|fleurs? comestibles?|kombuchas?|couteaux? de mer|cremes? de marrons?)\b/;
/** Confiseries connues par leur marque. */
const SWEET_BRANDS =
  /\b(tagada|haribo|carambars?|malabar|mentos|tic tac|chupa chups|skittles|dragibus|krema|werther\w*)\b/;

const DARK_OR_DISH =
  /\b(noirs?|noires?|de menage|menage|poudre|boisson|tartiner|mousses?|biscuits?|cookies?|glaces?|sorbets?|gateaux?|moelleux|cremes?|sauces?|desserts?|brownies?|coulants?|fondants?|viennoiseries?|pains?|muffins?|tartes?|eclairs?|donuts?|gaufres?|crepes?|yaourts?|lait au)\b/;
/** Aliments taxés à 20 % par exception. */
function foodException(name: string): boolean {
  if (/\b(margarines?|vegetaline|graisses? vegetales?)\b/.test(name)) return true;
  // « Caviar d'aubergine » est un légume ; « Caviar osciètre », « Caviar de France » non.
  if (/\bcaviars?\b(?! d['e ](?! ?france| ?sologne| ?aquitaine))/.test(name)) return true;
  if (/\b(bonbons?|bouchees?|rochers?|truffes?) (de |au |en )*chocolats?\b/.test(name)) return false;
  if (
    /\b(bonbons?|confiseries?|sucettes?|chewing gums?|guimauves?|marshmallows?|chamallows?|dragees?|berlingots?|pates? de fruits?|fruits? confits?|marrons? glaces?|barbe a papa)\b/.test(
      name,
    )
  )
    return true;
  if (SWEET_BRANDS.test(name) && !DARK_OR_DISH.test(name)) return true;
  if (/\bnougats?\b(?! glaces?)/.test(name)) return true;
  return /\b(chocolats?|couverture)\b.*\b(lait|blancs?|blanche|ivoire)\b/.test(name) && !DARK_OR_DISH.test(name);
}

export interface VatGuessInput {
  name: string;
  /** Famille de la fiche ou du fichier, dans les mots du restaurant. */
  family?: string | null;
  /** Type de la fiche ; « food » est aussi le type par défaut : seul, il ne prouve rien. */
  category?: string | null;
  /** Famille du fournisseur : ne sert que si ni le nom ni la famille du produit ne parlent. */
  supplierFamily?: string | null;
}

/** Ce que dit une famille : un taux, « drink » (le nom tranche), ou rien. */
function familySays(raw: string | null | undefined): "food" | "full" | "drink" | null {
  const f = norm(raw ?? "");
  if (!f) return null;
  if (SOFT_FAMILY.test(f))
    return ALCOHOL_FAMILY.test(f.replace(/\b(sans alcool|non alcoolise\w*)\b/g, "")) ? "drink" : "food";
  if (/\bvinaigres?\b/.test(f)) return "food";
  if (NOT_FOOD_FAMILY.test(f))
    return FOOD_FAMILY.test(f.replace(/\bnon alimentaires?\b|\bemballages? alimentaires?\b/g, "")) ? null : "full";
  if (ALCOHOL_FAMILY.test(f)) return "full";
  if (DRINK_FAMILY.test(f)) return "drink";
  return FOOD_FAMILY.test(f) ? "food" : null;
}

const NO_ALCOHOL = /\b(sans alcool|desalcoolise\w*|0[.,]0|alcohol free)/;
const SOFT_NAME =
  /\b(coca|cola|pepsi|limonades?|orangina|schweppes|tonic|ice tea|the glace|fanta|sprite|sodas?|jus|nectars?|eaux?|kombucha|kefir|ginger (beer|ale)|cafes?|thes?|infusions?|smoothies?|redbull|red bull)\b/;
const ALCOHOL_ICONS = new Set(["wine-glass", "beer-mug", "tumbler-glass", "bottle-with-popping-cork"]);
/** Boisson : alcool à 20 %, le reste à 5,5 %. « Merlot 75 cl » est un vin même sans le mot, « Fût de Coca » n'est pas une bière. */
function drinkVat(name: string): string {
  const n = norm(name);
  if (NO_ALCOHOL.test(n) || /^sirops?\b/.test(n)) return FOOD;
  if (/\beaux? de vie\b/.test(n) || suggestProductVat("beverage", name) === FULL) return FULL;
  if (SOFT_NAME.test(n)) return FOOD;
  return ALCOHOL_ICONS.has(productIcon(name)) ? FULL : FOOD;
}
/** Plat ou condiment nommé d'après un vin : « Vinaigre de vin », « Moutarde de Bourgogne », « Bœuf bordelaise ». */
function startsAsFood(name: string): boolean {
  const first = norm(name).split(" ")[0] ?? "";
  if (/^(escargots?|babas?|coqs?|herbes?|vinaigrettes?|gelees?|confits?)$/.test(first)) return true;
  const g = guessProductSheet(first);
  return !!g.family && g.category === "food";
}

/** Taux de TVA d'achat d'après la famille et le nom du produit ; null = « TVA à choisir ». */
export function guessVat({ name, family, category, supplierFamily }: VatGuessInput): string | null {
  const n = norm(name);
  const byName = guessProductSheet(name);
  const drink = () => drinkVat(name);
  const own = familySays(family);
  if (own === "full")
    // « Bière sans alcool » dans la famille « Bières » : 5,5 %. Une famille d'objets reste à 20 %.
    return ALCOHOL_FAMILY.test(norm(family!)) && NO_ALCOHOL.test(n) ? FOOD : FULL;
  if (own === "drink") return drink();
  if (FOOD_START.test(n)) return FOOD;
  if (NOT_FOOD.test(n) || NOT_FOOD_START.test(n)) return FULL;
  if (/^cremes? de (cassis|mure|peche|menthe|cacao)\b/.test(n) && own !== "food") return FULL;
  if (WINE_START.test(n)) return NO_ALCOHOL.test(n) ? FOOD : FULL;
  if (own === "food" || (byName.family && byName.category === "food") || startsAsFood(name)) {
    if (foodException(n)) return FULL;
    return ALCOHOL_START.test(n) && !NO_ALCOHOL.test(n) ? FULL : FOOD;
  }
  if (foodException(n)) return FULL;
  if (byName.family) return byName.category === "beverage" ? drink() : FULL;
  if (ALCOHOL_START.test(n)) return NO_ALCOHOL.test(n) ? FOOD : FULL;
  if (category === "beverage") return drink();
  if (category === "cleaning_maintenance") return FULL;
  const theirs = familySays(supplierFamily);
  if (theirs === "drink") return drink();
  return theirs === "food" ? FOOD : theirs === "full" ? FULL : null;
}

/**
 * Taux écrit dans une case du fichier (« 5,5 », « 5,50 % », « TVA 20 », 0.055 d'Excel) ; null si ce n'est pas un des taux
 * admis (code interne « 1 », « 2 », « A », taux étranger).
 */
export function fileVat(raw: string | null | undefined): string | null {
  const s = (raw ?? "").trim();
  if (!s || s.length > 40) return null;
  const m =
    /^(?:t\.?v\.?a\.?|taux)?\s*(?:de\s+|à\s+|:)?\s*(\d{1,3}(?:[.,]\d{1,20})?(?:e-\d{1,2})?)\s*(%)?\s*(?:de\s+)?(?:t\.?v\.?a\.?)?$/i.exec(
      s,
    );
  if (!m) return null;
  const v = new D(m[1]!.replace(",", ".")).toDecimalPlaces(6);
  const allowed = PRODUCT_VAT_RATES.map((r) => new D(r));
  const found = allowed.find((r) => r.times(100).eq(v)) ?? (m[2] ? undefined : allowed.find((r) => r.eq(v)));
  return found ? found.toFixed(4) : null;
}

/**
 * Colonne « TVA » entière. Un « 0 » n'est retenu que si la colonne porte aussi un vrai taux (ou « 0 % » en toutes lettres) :
 * seul, c'est un code ou une case vide d'un logiciel, pas une exonération.
 */
export function fileVatColumn(cells: readonly (string | null)[]): (string | null)[] {
  const read = cells.map(fileVat);
  const real = read.some((r) => r !== null && !new D(r).isZero());
  return read.map((r, i) => (r !== null && new D(r).isZero() && !real && !cells[i]!.includes("%") ? null : r));
}
