import { D } from "@/lib/finance";
import { knownUnit } from "@/lib/finance/document-match";
import { conversionIssue, convertToItemUnit, isMeasureUnit, resolveItemContent } from "@/lib/finance/stock";
import { cleNom } from "@/lib/format/sans-accent";
import { unitFromText } from "@/lib/purchasing/product-images";

/**
 * Unité écrite dans une mercuriale (« carton », « 100 g », « 10x1kg », « Carton de 24 », « Pce ») face à l'unité de la fiche
 * produit (C03-220, CA03-02). Avant, elle était ignorée : un prix au carton devenait un prix au kilo, sans avertir, même par
 * e-mail. Une unité écrite mais non comprise est toujours signalée. Pur, sans flottant.
 */
export interface FileUnit {
  /** Nombre écrit devant l'unité (« 100 g » : 100), 1 par défaut. */
  quantity: string;
  unit: string;
  /** Unités dans le contenant (« Carton de 24 » : 24). */
  count?: string;
  /** Contenance écrite, d'une unité ou du contenant (« 6 x 1L » : 1 L ; « Sac 25kg » : 25 kg). */
  each?: { quantity: string; unit: string };
}

/** Écritures des grossistes en plus de celles de `unitFromText` : leur prix n'est jamais un prix au kilo. */
const CONTAINERS: Record<string, string> = {
  caisse: "caisse",
  caisses: "caisse",
  cse: "caisse",
  pack: "pack",
  packs: "pack",
  pk: "pack",
  ctn: "carton",
  cart: "carton",
  cartons: "carton",
  crts: "carton",
  lots: "lot",
  sac: "sac",
  sacs: "sac",
  sachet: "sachet",
  sachets: "sachet",
  boite: "boîte",
  boites: "boîte",
  bac: "bac",
  seau: "seau",
  seaux: "seau",
  bidon: "bidon",
  bidons: "bidon",
  barquette: "barquette",
  barquettes: "barquette",
  barq: "barquette",
  bq: "barquette",
  bqt: "barquette",
  plateau: "plateau",
  plateaux: "plateau",
  palette: "palette",
  palettes: "palette",
  cageot: "cageot",
  cagette: "cageot",
  bourriche: "bourriche",
  paquet: "paquet",
  paquets: "paquet",
  paq: "paquet",
  plaque: "plaque",
  plq: "plaque",
  brique: "brique",
  briques: "brique",
  canette: "canette",
  canettes: "canette",
  pot: "pot",
  pots: "pot",
  poche: "poche",
  rouleau: "rouleau",
  rouleaux: "rouleau",
  filet: "filet",
  bib: "BIB",
  unit: "pièce",
  units: "pièce",
  uvc: "pièce",
  unites: "pièce",
  oeufs: "pièce",
  portions: "pièce",
  tranches: "pièce",
};
/** Contenants de plusieurs unités : leur prix n'est pas non plus un prix à la pièce. */
const PACKS = new Set([
  "colis",
  "carton",
  "caisse",
  "pack",
  "lot",
  "sac",
  "boîte",
  "bac",
  "seau",
  "bidon",
  "plateau",
  "palette",
  "cageot",
  "bourriche",
  "paquet",
  "filet",
]);
/** Mesures : ramenées à une unité que les fiches connaissent. */
const MEASURES: Record<string, readonly [unit: string, times: string]> = {
  kgs: ["kg", "1"],
  grs: ["g", "1"],
  // Codes d'unité internationaux des fichiers de grossistes et des factures électroniques.
  kgm: ["kg", "1"],
  grm: ["g", "1"],
  mlt: ["ml", "1"],
  clt: ["cl", "1"],
  kilogrammes: ["kg", "1"],
  t: ["kg", "1000"],
  tonne: ["kg", "1000"],
  tonnes: ["kg", "1000"],
  ml: ["ml", "1"],
  dl: ["cl", "10"],
  hl: ["L", "100"],
  hectolitre: ["L", "100"],
};
/** Comptes qui portent leur nombre. */
const COUNTS: Record<string, string> = {
  douzaine: "12",
  douzaines: "12",
  dz: "12",
  cent: "100",
  centaine: "100",
  mille: "1000",
};
const NOISE =
  /(^| )(?:€|eur|euros?|ht|ttc|net|nets|nette|prix|tarif|au|a|la|le|les|l'|par|de|du|des|d'|en|env|environ)(?= |$)/g;

type Word = { unit: string; times: D; measure: boolean };
const readWord = (w: string | undefined): Word | null => {
  if (!w) return null;
  if (Object.hasOwn(MEASURES, w)) return { unit: MEASURES[w]![0], times: new D(MEASURES[w]![1]), measure: true };
  if (Object.hasOwn(COUNTS, w)) return { unit: "pièce", times: new D(COUNTS[w]!), measure: false };
  const unit = Object.hasOwn(CONTAINERS, w) ? CONTAINERS[w]! : (unitFromText(w) ?? knownUnit(w));
  return unit ? { unit, times: new D(1), measure: isMeasureUnit(unit) } : null;
};

/** Écriture ramenée à des mots séparés d'une espace : « €/KG net » → « kg », « Pack 6x1,5L » → « pack 6 x 1.5 l ». */
function plain(raw: string): string {
  let s = raw
    .slice(0, 200)
    .replace(/\s+/g, " ")
    .slice(0, 80)
    // « (5 kg) » seul dans la case : c'est l'unité elle-même, pas une précision.
    .replace(/^ ?\(([^()]*)\) ?$/, "$1")
    .replace(/\([^()]*\)/g, " ")
    .replace(/(?<![\d.,])(\d{1,2}) 000(?= ?(?:g|gr|ml)(?![a-z]))/gi, "$1000")
    .replace(/[œŒ]/g, "oe")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/(\d),(?=\d)/g, "$1.")
    .replace(/\bdemi\b/g, "1/2")
    // « 12/carton », « 6 btl / colis », « 5 kg par sac » : ce que contient le colis, pas douze cartons (C03-364).
    .replace(
      /^ ?(\d{1,5}(?:\.\d{1,3})?) ?(?:([a-z]{1,12})\.? ?)?(?:\/|par ) ?([a-z]{2,12})\.? ?$/,
      (all, n: string, inside: string | undefined, box: string) =>
        PACKS.has(readWord(box)?.unit ?? "") ? `${box} ${n} ${inside ?? ""}` : all,
    )
    // « 5/6 kg », « 1-2 kg », « 200 à 300 g » : un calibre, pas une contenance. « 1/2 kg » et « 1/4 L » restent des fractions.
    .replace(CALIBRE, (all) => (/^1 ?\/ ?[24](?!\d)/.test(all) ? all : " calibre "))
    // « Boîte 4/4 » est un format, sans contenance connue.
    .replace(/(\d{1,2}) ?\/ ?(\d{1,2})(?!\d)/g, (_, a: string, b: string) =>
      a === "1" && (b === "2" || b === "4") ? ` ${new D(a).div(b).toFixed()} ` : " ",
    )
    // « 1 kg 500 », « 1L5 » : une mesure écrite à la française.
    .replace(/(?<![\d.])(\d{1,2}) ?(?:kg|kilo) ?(\d{3})(?: ?g)?(?![\d.a-z])/g, "$1.$2 kg")
    .replace(/(?<![\d.])(\d{1,2}) ?l ?(\d{1,2})(?![\d.a-z]| ?[a-z])/g, "$1.$2 l")
    .replace(/(\d) ?[x×*] ?(?=\d)/g, "$1 x ")
    .replace(/(\d)(?=[a-z])/g, "$1 ")
    .replace(/([a-z])(?=\d)/g, "$1 ")
    .replace(/'/g, "' ")
    .replace(/(?<!\d)\.|\.(?!\d)|[^a-z0-9.€' ]/g, " ");
  // Mots de liaison retirés deux fois : ils se suivent (« prix au kg »).
  for (let i = 0; i < 2; i++) s = s.replace(/ +/g, " ").trim().replace(NOISE, "$1");
  // « Carton 2,5kg x 4 » se lit « Carton 4 x 2,5 kg » (C19-234).
  return s
    .replace(/ +/g, " ")
    .trim()
    .replace(/(^| )(\d{1,6}(?:\.\d{1,4})?) (kg|kgs|g|gr|l|cl|ml) x (\d{1,4})$/, "$1$4 x $2 $3");
}

/** Deux nombres qui bornent une mesure. */
const CALIBRE =
  /\d+(?:\.\d+)? ?(?:\/|-|–|—|a|à) ?\d+(?:\.\d+)? ?(?=(?:kgs?|kilos?|gr?|grammes?|litres?|l|cl|ml|dl|pieces?|pces?|pcs)(?![a-z]))/g;
const N = "(\\d{1,6}(?:\\.\\d{1,4})?)";
const W = "([a-z]+)";
/** « 6 x 1 l », « pack 24 canettes 33 cl », « carton 6 x 75 cl ». */
const MANY = new RegExp(`^(?:${W} )?(?:x )?${N} (?:x |${W} (?:x )?)${N} ${W}$`);
/** « sac 25 kg », « carton 24 pieces », « plateau 30 ». */
const BOX = new RegExp(`^${W} (?:x )?${N}(?: ${W})?$`);
/** « kg », « 100 g », « 6 bouteilles », « 100 ». */
const ONE = new RegExp(`^(?:x )?${N}?(?: ?${W})?$`);

/** « 100 g », « €/kg », « carton de 6 », « 10x1kg » → ce qui est compris ; null si rien n'est écrit ou si ce n'est pas compris. */
export function readFileUnit(raw: string | null | undefined): FileUnit | null {
  const s = plain(raw ?? "");
  if (!s) return null;
  const many = MANY.exec(s);
  if (many) {
    const [, box, count, inside, size, last] = many;
    const m = readWord(last);
    // « 1 kg 2 kg » : deux mesures, rien de sûr.
    if (
      (inside && inside !== "x" && readWord(inside)?.measure) ||
      !m?.measure ||
      !new D(count!).gt(0) ||
      !new D(size!).gt(0)
    )
      return null;
    return {
      quantity: "1",
      unit: readWord(box)?.unit ?? (box || !readWord(inside) ? "colis" : "pack"),
      count: new D(count!).toFixed(),
      each: { quantity: new D(size!).times(m.times).toFixed(), unit: m.unit },
    };
  }
  // « x24 » : vingt-quatre pièces, « x » n'est pas un contenant.
  const box = /^x \d/.test(s) ? null : BOX.exec(s);
  if (box) {
    const container = readWord(box[1]),
      inside = box[3] ? readWord(box[3]) : null;
    const n = new D(box[2]!);
    if (!n.gt(0) || (box[3] && !inside)) return null;
    // « Filet 5 kg » d'un contenant inconnu : la contenance suffit.
    if (inside?.measure)
      return {
        quantity: "1",
        unit: container && !container.measure ? container.unit : "colis",
        each: { quantity: n.times(inside.times).toFixed(), unit: inside.unit },
      };
    if (!container || container.measure) return null;
    return { quantity: "1", unit: container.unit, count: n.times(inside?.times ?? 1).toFixed() };
  }
  const one = ONE.exec(s);
  if (!one || (!one[1] && !one[2])) return null;
  const w = one[2] ? readWord(one[2]) : { unit: "pièce", times: new D(1) };
  const quantity = w && new D(one[1] ?? "1").times(w.times);
  return quantity?.gt(0) ? { quantity: quantity.toFixed(), unit: w!.unit } : null;
}

/** « Colis », « Carton » sans contenu écrit : le prix est celui du contenant, pas d'une pièce. */
export const isBareContainer = (unit: string | null | undefined): boolean => {
  const file = readFileUnit(unit);
  return (
    !!file &&
    !file.count &&
    !file.each &&
    file.quantity === "1" &&
    /^(colis|carton|caisse|pack|lot|sac|bac|plateau|palette|cageot|paquet|filet)$/.test(file.unit)
  );
};

/** Même façon de compter : un prix « à la pièce » vaut pour tout ce qui se vend un par un, jamais pour un carton ni un kilo. */
const sameCount = (file: string, item: { name: string; unit: string }) =>
  file === item.unit ||
  (!isMeasureUnit(file) &&
    !isMeasureUnit(item.unit) &&
    !PACKS.has(item.unit) &&
    // « Boîte » d'un produit compté à la pièce : le même objet seulement si son nom le dit (« Tomates en boîte »).
    (file === "pièce" || (item.unit === "pièce" && cleNom(item.name).split(" ").includes(cleNom(file)))));

type Item = {
  name: string;
  unit: string;
  netQuantity?: string | null;
  netUnit?: string | null;
  packSize?: string | null;
  packLabel?: string | null;
};
/** Nombre d'unités de la fiche dans ce que le fichier vend à ce prix ; null si rien ne permet de le dire. */
function unitsInside(file: FileUnit, item: Item): D | null {
  const content = resolveItemContent(item);
  const measured = (quantity: string, unit: string) =>
    conversionIssue(unit, item.unit, content) === null ? convertToItemUnit(quantity, unit, item.unit, content) : null;
  if (file.unit === item.unit) return new D(file.quantity);
  if (isMeasureUnit(file.unit)) return measured(file.quantity, file.unit);
  if (isMeasureUnit(item.unit)) {
    const each = file.each && measured(file.each.quantity, file.each.unit);
    if (each) return each.times(file.count ?? 1).times(file.quantity);
    // « fût » d'un produit compté en litres : le colis de la fiche, « Fût » de 30 L (CMD-337).
    const pack = !file.each && !file.count && item.packSize && readFileUnit(item.packLabel)?.unit === file.unit;
    return pack ? new D(item.packSize!).times(file.quantity) : null;
  }
  if (file.count) return PACKS.has(item.unit) ? null : new D(file.count).times(file.quantity);
  return sameCount(file.unit, item) ? new D(file.quantity) : null;
}

/** Écart au-delà duquel deux prix ne parlent pas de la même unité (en %). */
const SAME_UNIT_MAX_PCT = 30;
const close = (price: D, old: string | null) =>
  old !== null && new D(old).gt(0) && price.minus(old).div(old).abs().times(100).lte(SAME_UNIT_MAX_PCT);

export interface FilePrice {
  /** Prix HT par unité de la fiche. */
  price: string;
  /** L'unité du fichier n'est pas celle de la fiche et rien ne confirme le prix : à vérifier par une personne. */
  doubt: boolean;
}

/**
 * Prix du fichier ramené à l'unité de la fiche. Le dernier prix connu départage : un prix proche tel quel est déjà dans la
 * bonne unité (colonne « Unité » qui ne dit que le conditionnement), sauf si le prix converti en est aussi proche. Sinon il
 * est converti quand c'est possible, et signalé, comme toute unité écrite mais non comprise.
 */
export function priceInItemUnit(price: string, rawUnit: string | null, item: Item, oldPrice: string | null): FilePrice {
  if (!/[\p{L}\d]/u.test(rawUnit ?? "")) return { price, doubt: false };
  const file = readFileUnit(rawUnit);
  const asIs = new D(price);
  const inside = file && unitsInside(file, item);
  if (!inside?.gt(0)) return { price, doubt: !close(asIs, oldPrice) };
  if (inside.eq(1)) return { price, doubt: false };
  const exact = asIs.div(inside).toDecimalPlaces(6, D.ROUND_HALF_UP);
  const converted = { price: exact.toFixed(), doubt: !close(exact, oldPrice) };
  if (!close(asIs, oldPrice)) return converted;
  if (converted.doubt) return { price, doubt: false };
  const gap = (v: D) => v.minus(oldPrice!).abs();
  return { ...converted, doubt: gap(asIs).lt(gap(exact)) };
}

/**
 * Prix au colis : contenu à retenir, en unités de la fiche (C03-276). Le colis écrit dans le fichier (« Carton 6x1L ») passe
 * avant celui de la fiche ; quand ils diffèrent, le dernier prix connu départage, sinon la ligne est à vérifier. Null : aucun
 * contenu connu.
 */
export function packInItemUnit(
  price: string,
  rawUnit: string | null,
  item: Item,
  oldPrice: string | null,
): { size: string; doubt: boolean } | null {
  const sheet = item.packSize && new D(item.packSize).gt(0) ? new D(item.packSize) : null;
  const file = readFileUnit(rawUnit);
  const read = file && unitsInside(file, item)?.toDecimalPlaces(4, D.ROUND_HALF_UP);
  // « kg », « Colis » : pas de contenance écrite.
  const written = read?.gt(0) && !read.eq(1) ? read : null;
  if (!written) return sheet && { size: sheet.toFixed(), doubt: false };
  const fits = (size: D) => close(new D(price).div(size), oldPrice);
  if (sheet?.eq(written)) return { size: sheet.toFixed(), doubt: false };
  if (!sheet) return { size: written.toFixed(), doubt: oldPrice !== null && !fits(written) };
  if (fits(written) !== fits(sheet)) return { size: (fits(written) ? written : sheet).toFixed(), doubt: false };
  return { size: written.toFixed(), doubt: true };
}

/** Unités qu'une fiche peut porter telles quelles ; un autre contenant se compte à la pièce, un lot au colis. */
const SHEET_UNITS = new Set([
  "kg",
  "g",
  "L",
  "cl",
  "pièce",
  "botte",
  "carton",
  "caisse",
  "pack",
  "colis",
  "bouteille",
  "fût",
  "BIB",
  "sachet",
  "lot",
]);

/**
 * Produit à créer : « 12 € les 100 g » devient 120 € / kg, « 10x1kg » un prix au kilo, « Carton de 24 » un prix à la pièce.
 * Unité écrite mais non comprise : « colis », jamais un prix au kilo.
 */
export function newProductPrice(price: string, rawUnit: string | null, unit: string): { unit: string; price: string } {
  if (!/[\p{L}\d]/u.test(rawUnit ?? "")) return { unit, price };
  const file = readFileUnit(rawUnit);
  if (!file) return { unit: "colis", price };
  const per = (to: string, quantity: D) => ({
    unit: to,
    price: quantity.eq(1) ? price : new D(price).div(quantity).toDecimalPlaces(6, D.ROUND_HALF_UP).toFixed(),
  });
  const measured = (quantity: D, from: string) => {
    const base = from === "kg" || from === "g" ? "kg" : "L";
    return per(base, new D(convertToItemUnit(quantity.toFixed(), from, base)));
  };
  if (isMeasureUnit(file.unit))
    return file.quantity === "1" && SHEET_UNITS.has(file.unit)
      ? { unit: file.unit, price }
      : measured(new D(file.quantity), file.unit);
  // Vin en caisse de 6 x 75 cl : à la bouteille. « Bouteille 75 cl » reste une bouteille.
  if (file.count && unit === "bouteille") return per("bouteille", new D(file.count));
  if (file.each && !(file.unit === "bouteille" && !file.count))
    return measured(new D(file.each.quantity).times(file.count ?? 1), file.each.unit);
  if (file.count) return per("pièce", new D(file.count));
  const single = SHEET_UNITS.has(file.unit)
    ? file.unit
    : ["palette", "cageot", "bourriche"].includes(file.unit)
      ? "colis"
      : "pièce";
  return per(single, new D(file.quantity));
}
