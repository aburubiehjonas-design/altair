/**
 * Import de fiches techniques déjà faites ailleurs (v0.325, demande de Jonas du 11/12/2026 : « importer aussi des fiches
 * techniques si déjà faites […] Excel à importer »).
 * Une ligne par ingrédient : « Fiche », « Portions », « Prix de vente TTC », « Ingrédient », « Quantité », « Unité », « Perte % ».
 * Les colonnes sont reconnues par leur titre ; une ligne sans nom de fiche continue la fiche du dessus (export fusionné).
 * Rien n'est écrit ici : la lecture produit un aperçu, l'écriture est dans `src/lib/services/purchasing/recipe-import.ts`.
 */
import { euroCents } from "@/lib/format/nombre-saisi";
import { MEASURE_UNITS } from "@/lib/finance/stock";
import { D } from "@/lib/finance";
import { cleNom } from "@/lib/format/sans-accent";
import { knownUnit } from "@/lib/finance/document-match";
import { PriceListError, dotThousands, normalizeLabel, readTable, scientificCell } from "./price-list";
import { valeurDe } from "@/lib/format/dictionnaire";

export const MAX_RECIPE_FILE_ROWS = 5000;
export class RecipeFileError extends Error {}

export interface RecipeFileLine {
  row: number;
  ingredient: string;
  quantity: string | null;
  unit: string | null;
  wastePct: string | null;
  problem: string | null;
}
export interface RecipeFileCandidate {
  name: string;
  portions: string | null;
  sellingPriceTtc: string | null;
  category: string | null;
  /** Rendement d'une préparation (ex. 2 L de fond) : permet de l'utiliser en L, cl, kg… dans une autre fiche. */
  yieldQuantity: string | null;
  yieldUnit: string | null;
  /** Ce qui empêche de créer la fiche juste, en dehors de ses ingrédients (« portions illisibles »). */
  issues?: string[];
  lines: RecipeFileLine[];
}

export type RecipeColumn =
  "recipe" | "portions" | "price" | "category" | "ingredient" | "quantity" | "unit" | "waste" | "yield" | "yieldUnit";

/** Modèle à télécharger : titres reconnus et un exemple fictif. */
export const RECIPE_TEMPLATE_HEAD = [
  "Fiche",
  "Portions",
  "Prix de vente TTC",
  "Catégorie",
  "Rendement",
  "Unité de rendement",
  "Ingrédient",
  "Quantité",
  "Unité",
  "Perte %",
];
export const RECIPE_TEMPLATE_ROWS: (string | number | null)[][] = [
  ["Ti-punch (exemple)", 1, "8,50", "Cocktails", null, null, "Rhum agricole blanc 70cl", 4, "cl", null],
  [null, null, null, null, null, null, "Sirop de sucre de canne", 2, "cl", null],
  [null, null, null, null, null, null, "Citron vert", "0,25", "pièce", null],
  ["Purée maison (exemple)", 10, null, "Accompagnements", 2, "kg", "Pomme de terre", "2,2", "kg", 20],
  [null, null, null, null, null, null, "Beurre doux", 150, "g", null],
  [null, null, null, null, null, null, "Lait entier", 40, "cl", null],
];

const PER_PORTION = /\b(portions?|couverts?|parts?|personnes?|pers|assiettes?)\b/;
function classify(header: string): RecipeColumn | null {
  const h = normalizeLabel(header);
  if (!h) return null;
  if (/^unite (de )?rendement$|^rendement unite$/.test(h)) return "yieldUnit";
  if (/\brendement\b/.test(h)) return "yield";
  // « Prix par portion », « Coût portion », « Quantité par portion » ne sont pas un nombre de portions : une fiche à 8,50 €
  // devenait une fiche pour 8,5 portions, et son coût huit fois trop bas (C03-374).
  if (PER_PORTION.test(h)) {
    if (/\b(quantites?|qtes?|qty|dose|grammages?)\b/.test(h)) return "quantity";
    if (!/\b(prix|tarif|cout|poids|marge|calories?|kcal|ht|ttc|ratio)\b/.test(h)) return "portions";
    if (/\b(poids|cout|marge|calories?|kcal|ratio)\b/.test(h)) return null;
  }
  // Prix de vente TTC seulement : un prix d'achat, un coût ou un prix HT n'est pas le prix de la carte (audit 24/12).
  if (/^(pv ?ttc|prix ttc)$/.test(h)) return "price";
  if (/\b(prix|tarif)\b/.test(h))
    return /\b(achat|revient|unitaire|kg|kilo|litre|ingredient|matiere|cout)\b/.test(h) ||
      (/\bht\b/.test(h) && !/\bttc\b/.test(h))
      ? null
      : "price";
  if (/\b(categorie|famille|rubrique)\b/.test(h)) return "category";
  if (/\b(pertes?|dechets?|freintes?)\b/.test(h)) return "waste";
  if (/\b(quantites?|qtes?|qty|quantity|poids|doses?|dosages?|grammages?)\b/.test(h)) return "quantity";
  if (/\b(unite|unites|u)\b|^(um|uom|units?)$/.test(h)) return "unit";
  if (/\b(ingredients?|produits?|articles?|composants?|matieres?|denrees?)\b/.test(h)) return "ingredient";
  if (/\b(fiches?|recettes?|plats?|preparations?|cocktails?|dish|recipe)\b/.test(h) || h === "nom") return "recipe";
  return null;
}

/** Nombre décimal français ou anglais (« 0,25 », « 1 500 », « 12.5 ») ; null si illisible. */
export function parseNumberCell(raw: string): string | null {
  let v = euroCents(scientificCell(raw) ?? withFraction(raw)).replace(/[\s  €%]/g, "");
  // « 1.500,5 » : le dernier des deux signes est la virgule, comme dans une mercuriale (C03-300).
  if (v.includes(",") && v.includes("."))
    v = v.lastIndexOf(",") > v.lastIndexOf(".") ? v.replace(/\./g, "") : v.replace(/,/g, "");
  v = v.replace(",", ".");
  if (!v) return null;
  // Un calcul Excel laisse parfois quinze décimales (0.30000000000000004) : arrondi à six.
  if (!/^\d{1,9}(\.\d{1,20})?$/.test(v)) return null;
  return /\.\d{7,}$/.test(v) ? new D(v).toDecimalPlaces(6).toFixed() : v.replace(/^0+(?=\d)/, "");
}

const GLYPHS: Record<string, string> = { "½": "1/2", "¼": "1/4", "¾": "3/4", "⅓": "1/3", "⅔": "2/3", "⅛": "1/8" };
/**
 * « 1/2 », « ½ botte », « 1 1/2 kg » : écritures courantes d'une recette, ramenées en décimal (C03-278). Une ligne ainsi écrite
 * bloquait la fiche entière. « 2/3 carottes » peut dire deux ou trois : seul le signe « ⅔ » est sûr, le reste est à corriger
 * par la personne, comme une date (« 1/2/2026 »).
 */
function withFraction(raw: string): string {
  const m = /^\s*(?:(\d{1,4})\s*(?:et\s+)?)?([½¼¾⅓⅔⅛]|(?<!\d)1\s?[/⁄]\s?[23458](?![\d/⁄.,]))(.*)$/.exec(raw);
  if (!m) return raw;
  const [over, under] = (valeurDe(GLYPHS, m[2]!) ?? m[2]!).split(/[/⁄]/);
  const value = new D(over!.trim()).div(under!.trim()).plus(m[1] ?? 0);
  return `${value.toDecimalPlaces(6, D.ROUND_HALF_UP).toFixed()}${m[3]}`;
}

const UNIT_ALIASES: Record<string, string> = {
  kg: "kg",
  kilo: "kg",
  kilos: "kg",
  kilogramme: "kg",
  kilogrammes: "kg",
  g: "g",
  gr: "g",
  gramme: "g",
  grammes: "g",
  l: "L",
  litre: "L",
  litres: "L",
  lt: "L",
  cl: "cl",
  centilitre: "cl",
  centilitres: "cl",
  ml: "ml",
  millilitre: "ml",
  millilitres: "ml",
  piece: "pièce",
  pieces: "pièce",
  pce: "pièce",
  pc: "pièce",
  u: "pièce",
  unite: "pièce",
  unites: "pièce",
  un: "pièce",
  bouteille: "bouteille",
  bouteilles: "bouteille",
  btl: "bouteille",
  botte: "botte",
  bottes: "botte",
  portion: "portion",
  portions: "portion",
};
/** Unité lue dans le fichier, ramenée aux unités d'ALTAIR ; null si inconnue. */
export function normalizeUnit(raw: string): string | null {
  const t = raw.trim();
  if ((MEASURE_UNITS as readonly string[]).includes(t)) return t;
  // Mêmes écritures que les bons et les inventaires (« pcs », « bout. », « kg net »), sans leurs colis ni leurs cartons.
  const known = valeurDe(UNIT_ALIASES, normalizeLabel(t)) ?? knownUnit(t);
  return known && Object.values(UNIT_ALIASES).includes(known) ? known : null;
}

/** « ~150 g », « 150 g env. », « 0,150 kg net » : la quantité est là ; « 2 x 150 g » en fait 300 (C03-397). */
function plainAmount(raw: string): string {
  const v = raw
    .replace(/^\s*(~|≈|env(iron|\.)?\s)\s*/i, "")
    .replace(/\s(env(iron)?|net|nette|brut|brute)\.?\s*$/i, "")
    .trim();
  const times = /^(\d{1,3})\s?[x×*]\s?(\d[\d.,]{0,9})\s?([a-zà-ÿœ]{1,12}\.?)?$/i.exec(v);
  const each = times && parseNumberCell(times[2]!);
  return each ? `${new D(each).times(times[1]!).toFixed()} ${times[3] ?? ""}`.trim() : v;
}
/** Nombre et mot de la même cellule : « 150 g », « 10 personnes ». */
function numberAndWord(raw: string): { number: string; word: string } | null {
  const m = /^\s*(\d[\d\s.,]*?)\s*([a-zà-ÿœ]+(?:\.?\s?à\s?(?:soupe|café|thé|[sc]))?)\.?\s*$/i.exec(raw);
  const number = m && parseNumberCell(m[1]!);
  return number ? { number, word: m[2]! } : null;
}
/** Le décilitre, courant dans les recettes, n'est une unité d'aucune fiche : 2 dl = 20 cl (la fiche entière était bloquée). */
function readMeasure(quantity: string | null, word: string): { quantity: string | null; unit: string | null } {
  if (/^(dl|decilitres?)$/.test(normalizeLabel(word)))
    return { quantity: quantity && new D(quantity).times(10).toFixed(), unit: "cl" };
  // Cuillères : 15 ml et 5 ml, mesures d'usage en cuisine (C03-375).
  const spoon = SPOON.exec(normalizeLabel(word));
  if (spoon)
    return { quantity: quantity && new D(quantity).times(spoon[1]!.startsWith("s") ? 15 : 5).toFixed(), unit: "ml" };
  return { quantity, unit: normalizeUnit(word) };
}
/** « c. à soupe », « cs », « càc », « cuillères à café ». */
const SPOON = /^(?:c|cu?il?l?(?:ere|eree)?s?)\s?a?\s?(soupe|s|cafe|c|the)$/;
/** « Œuf | 3 œufs », « Gousse d'ail | 2 gousses » : le mot compté est le produit lui-même, donc des pièces (C03-397). */
function namesItself(word: string, ingredient: string): boolean {
  const one = (t: string) => normalizeLabel(t.replace(/œ/gi, "oe")).split(" ")[0]!.replace(/[sx]$/, "");
  return one(word).length > 2 && one(word) === one(ingredient);
}
const PORTION_WORD = /^(portions?|personnes?|pers|pax|p|couverts?|cvts?|parts?|assiettes?)$/i;
/** Portions lues ; « illisible » bloque la fiche : comptée pour 1, une recette pour 10 coûtait dix fois trop (C03-214). */
function readPortions(raw: string): { value: string | null; unreadable: boolean } {
  if (!raw || /^[-–—]+$/.test(raw)) return { value: null, unreadable: false };
  // « pour 4 », « x10 », « 10 pax » (C03-394).
  const bare = raw.replace(/^\s*(pour|x)\s*(?=\d)/i, "");
  const mixed = numberAndWord(bare);
  const value = parseNumberCell(bare) ?? (mixed && PORTION_WORD.test(mixed.word) ? mixed.number : null);
  return { value, unreadable: value === null };
}

/** Quantités écrites pour un autre nombre de portions que la fiche, ramenées à la fiche entière. */
function scaleLines(recipe: RecipeFileCandidate, by: D | null): void {
  if (!by || by.eq(1)) return;
  for (const l of recipe.lines) if (l.quantity) l.quantity = new D(l.quantity).times(by).toDecimalPlaces(6).toFixed();
}

/** Rendement d'un ingrédient en pourcentage, dit en perte ; « » si vide ou illisible (0 %, plus de 100 %). */
function lossOf(kept: string): string {
  const value = parseNumberCell(kept);
  return value && new D(value).gt(0) && new D(value).lte(100) ? new D(100).minus(value).toFixed() : "";
}
const RECIPE_TITLE = /^(designation|libelle|intitule|titre)s?$/;
/** Lignes de total d'un tableur : ni une fiche, ni un ingrédient (« TOTAL » devenait un produit de la recette, C03-395). */
const TOTAL_WORDS = new Set(
  "total totaux sous general recette recettes fiche fiches plat plats portion portions matiere matieres premiere premieres ingredient ingredients produit produits cout couts poids prix montant quantite quantites qte brut brute bruts net nette nets cuit cru ht ttc de du des d la le les l par en kg g".split(
    " ",
  ),
);
function isTotalLine(label: string): boolean {
  const words = normalizeLabel(label).split(" ").filter(Boolean);
  // « Total Quiche surprise » garde un mot inconnu : c'est un nom. Sans « total », seuls « Coût matière » et « Poids net » en sont.
  return (
    words.length > 0 &&
    words.every((w) => TOTAL_WORDS.has(w)) &&
    (words.some((w) => /^tota(l|ux)$/.test(w)) || /^(cout|poids)$/.test(words[0]!))
  );
}
/** Unité écrite dans le titre de la colonne : « Quantité (kg) », « Poids en g ». Deux unités (« kg/L ») : à préciser par ligne. */
function headUnit(head: string): string {
  const units = new Set(head.split(" ").filter((w) => /^(kg|kilos?|g|gr|grammes?|l|litres?|dl|cl|ml)$/.test(w)));
  if (units.size === 1) return [...units][0]!;
  return units.size === 0 && /\bgrammages?\b/.test(head) ? "g" : "";
}

type Colonnes = Partial<Record<RecipeColumn, number>>;

/** La ligne d'en-tête et la place de chaque colonne. */
function trouverEnTete(table: string[][]) {
  let headerLine = -1;
  let map: Colonnes = {};
  for (let i = 0; i < Math.min(table.length, 30) && headerLine < 0; i++) {
    const m: Colonnes = {};
    table[i]!.forEach((c, j) => {
      const k = classify(c);
      if (k && m[k] === undefined) m[k] = j;
    });
    // « Plat | Désignation | Qté » : sans colonne « Ingrédient », la désignation dit l'ingrédient (C03-300).
    if (m.ingredient === undefined) {
      const j = table[i]!.findIndex((c) => /^(designation|libelle)s?$/.test(normalizeLabel(c)));
      if (j >= 0) m.ingredient = j;
    }
    // « Désignation | Ingrédient | Qté » : l'ingrédient a déjà sa colonne, la désignation nomme donc la fiche (C03-394).
    if (m.recipe === undefined && m.ingredient !== undefined) {
      const j = table[i]!.findIndex((c, k) => k !== m.ingredient && RECIPE_TITLE.test(normalizeLabel(c)));
      if (j >= 0) m.recipe = j;
    }
    if (m.recipe !== undefined && m.ingredient !== undefined) {
      headerLine = i;
      map = m;
    }
  }
  if (headerLine < 0)
    throw new RecipeFileError(
      "En-tête introuvable : il faut au moins une colonne « Fiche » et une colonne « Ingrédient » (téléchargez le modèle).",
    );
  return { headerLine, map };
}

/** Ce que la fiche produit en tout : « 2 L » dans une case, ou un nombre et son unité dans deux. */
function lireRendement(cur: RecipeFileCandidate, yieldText: string, yieldUnit: string): void {
  const made = numberAndWord(yieldText),
    madeMeasure = made && readMeasure(made.number, made.word);
  if (madeMeasure?.unit && cur.yieldQuantity === null) {
    cur.yieldQuantity = madeMeasure.quantity;
    cur.yieldUnit = madeMeasure.unit;
  }
  if (cur.yieldQuantity === null) {
    const read = readMeasure(parseNumberCell(yieldText), yieldUnit);
    cur.yieldQuantity = read.quantity;
    cur.yieldUnit ??= read.unit;
  } else cur.yieldUnit ??= normalizeUnit(yieldUnit);
}

/** Une ligne d'ingrédient : quantité, unité, perte et ce qui empêche de la lire. */
function lireIngredient(
  row: number,
  ingredient: string,
  c: { rawQ: string; rawU: string; rawW: string; amount: string },
): RecipeFileCandidate["lines"][number] {
  const { rawQ, rawU, rawW, amount } = c;
  // « 150 g » dans la colonne Quantité : la ligne était refusée, unité ou non.
  const mixed = numberAndWord(amount),
    mixedRead = mixed && readMeasure(mixed.number, mixed.word);
  const { quantity, unit } = mixedRead?.unit
    ? mixedRead
    : mixed && !rawU && namesItself(mixed.word, ingredient)
      ? { quantity: mixed.number, unit: "pièce" }
      : readMeasure(parseNumberCell(amount), rawU);
  const waste = rawW ? parseNumberCell(rawW) : null;
  const problem =
    mixed && !unit && !rawU
      ? `unité « ${mixed.word} » inconnue (L, cl, ml, kg, g, pièce…)`
      : !quantity || new D(quantity).isZero()
        ? `quantité « ${rawQ || "vide"} » illisible`
        : !rawU && !unit
          ? "unité manquante"
          : !unit
            ? `unité « ${rawU} » inconnue (L, cl, ml, kg, g, pièce…)`
            : rawW && (waste === null || Number(waste) >= 100)
              ? `perte « ${rawW} » invalide`
              : null;
  return {
    row,
    ingredient: ingredient.slice(0, 120),
    quantity,
    unit,
    wastePct: waste && !new D(waste).isZero() ? waste : null,
    problem,
  };
}

/** La fiche de ce nom, ouverte si elle n'existe pas encore. */
function ficheNommee(recipes: RecipeFileCandidate[], name: string): RecipeFileCandidate {
  const existing = recipes.find((x) => cleNom(x.name) === cleNom(name));
  if (existing) return existing;
  const neuve: RecipeFileCandidate = {
    name: name.slice(0, 120),
    portions: null,
    sellingPriceTtc: null,
    category: null,
    yieldQuantity: null,
    yieldUnit: null,
    lines: [],
  };
  recipes.push(neuve);
  return neuve;
}

/** Rendement en cl, et quantités écrites pour une ou plusieurs portions ramenées à la fiche entière. */
function ramenerALaFiche(recipes: RecipeFileCandidate[], headPortions: string | null, perPortion: boolean): void {
  // Rendement en ml : la base garde kg, g, L, cl ou pièce ; la fiche entière était refusée.
  for (const r of recipes)
    if (r.yieldUnit === "ml") {
      r.yieldUnit = "cl";
      if (r.yieldQuantity) r.yieldQuantity = new D(r.yieldQuantity).div(10).toString();
    }
  for (const r of recipes) {
    if (headPortions) scaleLines(r, r.portions && new D(r.portions).gt(0) ? new D(r.portions).div(headPortions) : null);
    if (headPortions) r.portions ??= headPortions;
    if (perPortion) scaleLines(r, r.portions && new D(r.portions).gt(0) ? new D(r.portions) : null);
  }
}

/** Repère la ligne d'en-tête (au moins « Fiche » et « Ingrédient ») et regroupe les lignes par fiche. */
export function extractRecipes(table: string[][]): {
  recipes: RecipeFileCandidate[];
  headerLine: number;
  columns: Partial<Record<RecipeColumn, string>>;
} {
  if (table.length > MAX_RECIPE_FILE_ROWS)
    throw new RecipeFileError(`Fichier trop long (${MAX_RECIPE_FILE_ROWS} lignes au maximum).`);
  const { headerLine, map } = trouverEnTete(table);
  const cell = (r: string[], k: RecipeColumn) => (map[k] === undefined ? "" : String(r[map[k]!] ?? "").trim());
  const recipes: RecipeFileCandidate[] = [];
  let cur: RecipeFileCandidate | null = null;
  let pricesDiffer = false;
  // « Rendement % » : part gardée après épluchage ; 80 % de rendement = 20 % de perte, pas 80 kg produits (C03-396).
  const yieldIsPercent = map.yield !== undefined && (table[headerLine]![map.yield] ?? "").includes("%");
  const thousands = dotThousands(table.slice(headerLine + 1).map((r) => cell(r, "quantity")));
  // « Quantité par portion » : multipliée par les portions ; « Quantité pour 10 portions » : la fiche est pour 10 (C03-374).
  const quantityHead = normalizeLabel(map.quantity === undefined ? "" : (table[headerLine]![map.quantity] ?? ""));
  const unitOfHead = headUnit(quantityHead);
  const headPortions = PER_PORTION.test(quantityHead) ? (/\b[1-9]\d{0,3}\b/.exec(quantityHead)?.[0] ?? null) : null;
  const perPortion = PER_PORTION.test(quantityHead) && !headPortions;
  for (let i = headerLine + 1; i < table.length; i++) {
    const r = table[i]!;
    const name = cell(r, "recipe");
    const ingredient = cell(r, "ingredient");
    if (!name && !ingredient) continue;
    if (isTotalLine(ingredient || name)) continue;
    if (name && (!cur || cleNom(name) !== cleNom(cur.name))) cur = ficheNommee(recipes, name);
    if (!cur) continue;
    const portions = readPortions(cell(r, "portions"));
    cur.portions ??= portions.value;
    if (portions.unreadable && cur.portions === null)
      cur.issues = [`portions « ${cell(r, "portions").slice(0, 40)} » illisibles : écrivez un nombre`];
    const price = parseNumberCell(cell(r, "price").replace(/ttc/i, ""));
    if (price && cur.sellingPriceTtc && !new D(price).eq(cur.sellingPriceTtc)) pricesDiffer = true;
    cur.sellingPriceTtc ??= price;
    cur.category ??= cell(r, "category") || null;
    const kept = yieldIsPercent || cell(r, "yield").includes("%") ? cell(r, "yield") : "";
    const yieldText = kept ? "" : withFraction(cell(r, "yield"));
    lireRendement(cur, yieldText, cell(r, "yieldUnit"));
    if (!ingredient) continue;
    const rawQ = cell(r, "quantity"),
      rawU = cell(r, "unit") || (/[a-zà-ÿ]/i.test(cell(r, "quantity")) ? "" : unitOfHead),
      amount = withFraction(plainAmount(thousands(rawQ, rawU))),
      rawW = cell(r, "waste") || lossOf(kept);
    cur.lines.push(lireIngredient(i + 1, ingredient, { rawQ, rawU, rawW, amount }));
  }
  if (!recipes.length) throw new RecipeFileError("Aucune fiche trouvée sous l'en-tête.");
  // Une colonne « Prix » qui change d'un ingrédient à l'autre est leur prix d'achat, pas celui de la carte (C03-300).
  if (pricesDiffer && !/\b(vente|ttc|carte|public)\b/.test(normalizeLabel(table[headerLine]![map.price!] ?? ""))) {
    for (const r of recipes) r.sellingPriceTtc = null;
    delete map.price;
  }
  ramenerALaFiche(recipes, headPortions, perPortion);
  const columns = Object.fromEntries(
    Object.entries(map).map(([k, j]) => [k, table[headerLine]![j as number] ?? ""]),
  ) as Partial<Record<RecipeColumn, string>>;
  return { recipes, headerLine: headerLine + 1, columns };
}

export function readRecipeFile(fileName: string, bytes: Uint8Array) {
  try {
    return extractRecipes(readTable(fileName, bytes, { percent: true }));
  } catch (e) {
    if (e instanceof PriceListError) throw new RecipeFileError(e.message);
    throw e;
  }
}
