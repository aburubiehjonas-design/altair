import { horsAlphabetLatin } from "@/lib/format/sans-accent";
import { memoize } from "@/lib/cache/memo";
import { D } from "./decimal";
import { Money } from "./money";
import { contentFromName, convertQuantity, convertToItemUnit, isMeasureUnit, type ItemContent } from "./stock";
import { valeurDe } from "@/lib/format/dictionnaire";

/**
 * Rapprochement d'un document fournisseur (bon de livraison lu sur photo, facture Pennylane) avec les lignes d'une
 * commande, au détail près : quantité exacte (en unité de stock) et prix unitaire HT au centime. Fonctions pures.
 */

export interface DocumentLine {
  label: string;
  reference?: string | null;
  /** Quantité telle qu'écrite sur le document (chaîne décimale) ; null = illisible ou absente. */
  quantity: string | null;
  unit?: string | null;
  unitPriceHt?: string | null;
  lineHt?: string | null;
}

export interface ExpectedLine {
  lineId: string;
  itemId: string;
  name: string;
  unit: string;
  /** Autres libellés connus du produit (lignes de factures déjà saisies), code-barres ou référence. */
  aliases?: readonly string[];
  references?: readonly string[];
  packSize?: string | null;
  /** Contenance d'une unité de stock comptée à la pièce (1 fût = 30 L), saisie ou lue dans le nom. */
  content?: ItemContent | null;
  /** Quantité attendue en unité de stock et prix unitaire HT attendu (commande, ou réception pour une facture). */
  quantity: string;
  unitPriceHt: string;
}

export type GapKind = "manquant" | "quantite" | "prix" | "en_plus" | "a_verifier";
export interface MatchedLine {
  expected: ExpectedLine | null;
  doc: DocumentLine | null;
  /** Quantité du document convertie en unité de stock ; null = unité inconnue ou quantité illisible. */
  docQuantity: D | null;
  /** Prix unitaire HT du document par unité de stock ; null = illisible. */
  docUnitPrice: D | null;
  quantityGap: D | null;
  priceGap: D | null;
  /** Incidence HT estimée de l'écart (quantité × prix du document − attendu), arrondie au centime ; null si incalculable. */
  impactHt: Money | null;
  gaps: GapKind[];
  /** Pour « a_verifier » : pourquoi la ligne n'a pas pu être comparée entièrement. */
  note: string | null;
  score: number;
  /** Écart de prix non nul mais dans la tolérance réglée (audit Achats du 20/12/2026, lot 2) : affiché, non signalé. */
  priceWithinTolerance: boolean;
}

/** Options de comparaison : tolérance d'écart de prix en % du prix attendu (null ou absent = 0, tout écart compte). */
export interface MatchOptions {
  priceTolerancePct?: string | null;
}

/** L'écart de prix reste-t-il dans la tolérance (|écart| ≤ prix attendu × tolérance %) ? Tolérance nulle = jamais. */
export function priceGapWithinTolerance(
  priceGap: D,
  expectedPrice: D,
  tolerancePct: string | null | undefined,
): boolean {
  if (priceGap.isZero()) return true;
  if (!tolerancePct) return false;
  const tol = new D(tolerancePct);
  if (tol.lte(0)) return false;
  return priceGap.abs().lte(expectedPrice.abs().times(tol).div(100));
}

/**
 * Écart de prix unitaire, au centime. Deux cas où l'arrondi trompait (audit 360° Achats, tour 13) :
 * - le montant de la ligne est celui attendu, arrondi au centime près : aucun écart (3 × 1,335 € = 4,00 € imprimé) ;
 * - produit à quelques centimes : 0,021 € devenu 0,024 € passait inaperçu, alors que 5 000 gobelets coûtent 15 € de plus. Sous
 *   1 € l'unité, un écart d'au moins 1 % et 10 centimes sur la ligne compte, au dix-millième d'euro.
 */
export function unitPriceGap(price: D, expected: D, quantity: D | null, lineHt: D | null): D {
  const zero = new D(0);
  const real = price.minus(expected);
  if (lineHt !== null && quantity !== null && lineHt.minus(quantity.times(expected)).abs().lte("0.005")) return zero;
  const cents = price.toDecimalPlaces(2, D.ROUND_HALF_UP).minus(expected.toDecimalPlaces(2, D.ROUND_HALF_UP));
  const small =
    expected.gt(0) &&
    expected.lt(1) &&
    quantity !== null &&
    real.abs().div(expected).gte("0.01") &&
    real.abs().times(quantity).gte("0.10");
  return cents.isZero() && small ? real.toDecimalPlaces(4, D.ROUND_HALF_UP) : cents;
}

/**
 * Écart de prix à réclamer par unité. `gap` est l'écart au centime ; quand le prix convenu a plus de deux décimales (carton de
 * 12 à 16,02 €), cet arrondi réclamait jusqu'à un centime de trop ou de moins par unité, soit 5 € sur 500 unités (C03-270).
 * Dès que la différence dépasse un centime sur la ligne, l'écart réel est gardé, au dix-millième d'euro.
 */
export function claimablePriceGap(billed: D, agreed: D, gap: D, quantity: D): D {
  const real = billed.minus(agreed);
  return gap.minus(real).abs().times(quantity).gt("0.01") ? real.toDecimalPlaces(4, D.ROUND_HALF_UP) : gap;
}

const STOP = new Set([
  "de",
  "du",
  "des",
  "la",
  "le",
  "les",
  "l",
  "d",
  "et",
  "a",
  "au",
  "aux",
  "en",
  "x",
  "kg",
  "g",
  "l",
  "cl",
  "ml",
  "pce",
  "pc",
  "piece",
  "pieces",
  "colis",
  "carton",
  "u",
  "un",
  "une",
  "par",
  "sac",
  "bt",
  "btl",
]);

/**
 * Libellé sans accent, ponctuation ni majuscule. Gardé en mémoire (texte court et immuable) : contrôler un mois de commandes relit
 * des dizaines de fois les mêmes libellés de factures (C08-217).
 */
const foldedLabel = memoize(foldLabel, 20_000);
export const normalizeLabel = (s: string): string => (s.length > 200 ? foldLabel(s) : foldedLabel(s));
function foldLabel(s: string): string {
  return (
    s
      .replace(/œ/gi, "oe")
      .replace(/æ/gi, "ae")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      // Toutes les lettres comptent : « 豆腐 » et « 面条 » ne sont pas le même libellé vide (C03-197).
      .replace(/[^\p{L}\p{M}\p{Nd}]+|[ªº]/gu, " ")
      .replace(/ {2,}/g, " ")
      .trim()
  );
}
/**
 * Abréviations des bons de livraison et des factures de grossistes (« TOM GRAPPE », « CREME LIQ », « MOZZA ») : sans elles, un
 * produit bien livré était annoncé manquant, et sa ligne « en plus » (C03-389). Seulement celles qui n'ont qu'un sens.
 */
const ABBREVIATIONS: Record<string, string> = {
  tom: "tomate",
  toms: "tomate",
  pdt: "pomme terre",
  liq: "liquide",
  mozza: "mozzarella",
  parm: "parmesan",
  hle: "huile",
  ext: "extra",
  champ: "champignon",
  champi: "champignon",
  jbon: "jambon",
  jamb: "jambon",
  fil: "filet",
  pap: "papier",
  ent: "entier",
  ecr: "ecreme",
  jne: "jaune",
  rge: "rouge",
  rg: "rouge",
  blc: "blanc",
  vrt: "vert",
  dx: "doux",
  crm: "creme",
  frge: "fromage",
  from: "fromage",
  choco: "chocolat",
  choc: "chocolat",
  surg: "surgele",
  sce: "sauce",
  vinaig: "vinaigre",
  haric: "haricot",
  pomm: "pomme",
  saum: "saumon",
  volail: "volaille",
};
const spelledOut = memoize(
  (s: string): string =>
    normalizeLabel(s)
      // « LAIT 1/2 ECREME », « PAIN S/GLUTEN », « CHAMP BRUT » (un champagne) ; « S/VIDE » reste « sous vide ».
      .replace(/\b1 2 (?=ecr|sel)/g, "demi ")
      .replace(/\bss? (?=gluten|sucres?\b|alcool)/g, "sans ")
      .replace(/\bchamp (?=.*\b(?:brut|75 ?cl|magnum)\b)/g, "champagne ")
      .split(" ")
      .map((w) => (Object.hasOwn(ABBREVIATIONS, w) ? ABBREVIATIONS[w]! : w))
      .join(" "),
  20_000,
);

/** Ce qui fait deux produits différents même quand presque tous les mots sont les mêmes. */
interface Traits {
  color: ReadonlySet<string>;
  salt: ReadonlySet<string>;
  fat: ReadonlySet<string>;
  percent: ReadonlySet<string>;
  without: ReadonlySet<string>;
}
const found = (re: RegExp, text: string): ReadonlySet<string> => new Set([...text.matchAll(re)].map((m) => m[1]!));
const traits = memoize((s: string): Traits => {
  const text = spelledOut(s);
  const without = new Set<string>();
  // « Faux-filet » n'est pas du « Filet de bœuf ».
  if (/\bfaux filets?\b/.test(text)) without.add("filet");
  if (/\b(?:zero|light|sans sucres?)\b/.test(text)) without.add("sucre");
  if (
    /\b(?:sans alcool|desalcoolise(?:e|s|es)?)\b/.test(text) ||
    (/(?:^|[^\d.,])0[.,]0(?!\d)/.test(s) && /\b(?:bieres?|vins?|gin|rhum|heineken|1664)\b/.test(text))
  )
    without.add("alcool");
  if (/\bsans gluten\b/.test(text)) without.add("gluten");
  if (/\b(?:deca|decafeine)\b/.test(text)) without.add("cafeine");
  return {
    color: found(
      /\b(rouge|blanc|vert|jaune|noir|rose|blond|brun|violet)(?:he|te|e)?s?\b/g,
      text.replace(/\blabel rouge\b/g, " "),
    ),
    salt: found(/\b(doux|sel|sale)\b/g, text.replace(/\bsales?\b/g, "sel")),
    fat: found(/\b(entier|demi ecreme|ecreme)\b/g, text),
    percent: new Set(
      [...s.matchAll(/(\d{1,3}(?:[.,]\d{1,2})?) ?%/g)].map((m) => m[1]!.replace(",", ".")).filter((v) => v !== "100"),
    ),
    without,
  };
}, 20_000);
/** Pourcentages comparés comme des nombres : « 82% » et « 82,0% », « 35 % » et « 35,1% MG » disent la même chose. */
const percentsApart = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
  a.size > 0 && b.size > 0 && ![...a].some((x) => [...b].some((y) => new D(x).minus(y).abs().lte("0.5")));
const apart = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
  a.size > 0 && b.size > 0 && ![...a].some((x) => b.has(x));
/**
 * Libellés qui se contredisent : « Crème 35 % » et « CREME 15% », « Vin rouge maison » et « VIN BLANC MAISON », « Coca-Cola » et
 * « COCA COLA ZERO ». Un produit remplacé par un autre à la livraison n'est plus pris pour le bon (C03-390).
 */
function contradicts(a: string, b: string): boolean {
  const x = traits(a),
    y = traits(b);
  return (
    apart(x.color, y.color) ||
    apart(x.salt, y.salt) ||
    apart(x.fat, y.fat) ||
    percentsApart(x.percent, y.percent) ||
    x.without.size !== y.without.size ||
    [...x.without].some((w) => !y.without.has(w))
  );
}
/** Note divisée par deux : sous le seuil, sans être nulle (une correspondance choisie à la main reste possible). */
const checked = (score: number, a: string, b: string): number => (score > 0 && contradicts(a, b) ? score / 2 : score);

/** Mots utiles d'un libellé ; l'ensemble est partagé, d'où `ReadonlySet`. */
const tokens = memoize((s: string): ReadonlySet<string> => {
  return new Set(
    spelledOut(s)
      .split(" ")
      .filter((t) => (t.length > 1 || horsAlphabetLatin(t)) && !STOP.has(t) && !/^x?\d+$/.test(t))
      .map((t) => (t.length > 3 ? t.replace(/s$/, "") : t)),
  );
}, 20_000);

/** Ressemblance de deux libellés entre 0 et 1 (identiques après normalisation = 1, sinon part de mots communs). */
export function labelSimilarity(a: string, b: string): number {
  if (normalizeLabel(a) === normalizeLabel(b) && normalizeLabel(a)) return 1;
  const x = tokens(a),
    y = tokens(b);
  if (!x.size || !y.size) return 0;
  let common = 0;
  for (const t of x) if (y.has(t)) common++;
  // Part des mots du libellé le plus court retrouvés dans l'autre (« Beurre doux » ↔ « BEURRE DOUX AOP 82% 1KG »).
  return checked((common / Math.min(x.size, y.size)) * (common / Math.max(x.size, y.size)) ** 0.25, a, b);
}

/**
 * Libellés d'une grande liste préparés une seule fois. Rend, pour un libellé cherché, le rang et la note (`labelSimilarity`) de
 * ceux qui ont au moins `min` (> 0), dans l'ordre de la liste.
 */
export function labelIndex(labels: readonly string[]) {
  const same = new Map<string, number[]>(),
    byToken = new Map<string, number[]>();
  const add = (m: Map<string, number[]>, k: string, i: number) => {
    const list = m.get(k);
    if (list) list.push(i);
    else m.set(k, [i]);
  };
  const sizes = labels.map((label, i) => {
    const words = tokens(label),
      n = normalizeLabel(label);
    if (n) add(same, n, i);
    for (const t of words) add(byToken, t, i);
    return words.size;
  });
  const common = new Uint32Array(labels.length);
  return (label: string, min: number): { i: number; score: number }[] => {
    const wanted = tokens(label),
      twins = new Set(same.get(normalizeLabel(label))),
      touched: number[] = [...twins].filter((i) => !sizes[i]);
    for (const t of wanted) for (const i of byToken.get(t) ?? []) if (common[i]!++ === 0) touched.push(i);
    const out: { i: number; score: number }[] = [];
    for (const i of touched) {
      const c = common[i]!,
        size = sizes[i]!;
      common[i] = 0;
      const words = twins.has(i) ? 1 : (c / Math.min(wanted.size, size)) * (c / Math.max(wanted.size, size)) ** 0.25;
      if (words < min) continue;
      const score = twins.has(i) ? 1 : checked(words, label, labels[i]!);
      if (score >= min) out.push({ i, score });
    }
    return out.sort((a, b) => a.i - b.i);
  };
}

/**
 * Même ressemblance que `labelSimilarity`, pour comparer beaucoup de libellés à une grande liste : les mots de la liste sont
 * préparés une fois, et seuls les libellés qui partagent un mot sont notés. À note égale, le premier de la liste l'emporte.
 */
export function labelMatcher<T extends { name: string }>(items: readonly T[]) {
  const sizes = items.map((i) => tokens(i.name).size);
  const same = new Map<string, number>(),
    byToken = new Map<string, number[]>();
  items.forEach((it, i) => {
    const n = normalizeLabel(it.name);
    if (n && !same.has(n)) same.set(n, i);
    for (const t of tokens(it.name)) {
      const list = byToken.get(t);
      if (list) list.push(i);
      else byToken.set(t, [i]);
    }
  });
  return (name: string): { item: T; score: number } | null => {
    const twin = same.get(normalizeLabel(name));
    if (twin !== undefined) return { item: items[twin]!, score: 1 };
    const wanted = tokens(name),
      common = new Map<number, number>();
    for (const t of wanted) for (const i of byToken.get(t) ?? []) common.set(i, (common.get(i) ?? 0) + 1);
    let best = -1,
      score = 0;
    for (const [i, c] of common) {
      const words = (c / Math.min(sizes[i]!, wanted.size)) * (c / Math.max(sizes[i]!, wanted.size)) ** 0.25;
      if (words < score) continue;
      const s = checked(words, name, items[i]!.name);
      if (s > score || (s === score && i < best)) {
        score = s;
        best = i;
      }
    }
    return best < 0 ? null : { item: items[best]!, score };
  };
}

export const MATCH_THRESHOLD = 0.6;

/** Lignes attendues qui ressemblent à une ligne du document (rang → note) ; 1,01 pour la même référence. */
function expectedScorer(expected: readonly ExpectedLine[]) {
  const labels: string[] = [],
    owner: number[] = [],
    byRef = new Map<string, Set<number>>();
  expected.forEach((e, i) => {
    for (const label of new Set([e.name, ...(e.aliases ?? [])])) {
      labels.push(label);
      owner.push(i);
    }
    for (const r of e.references ?? []) {
      const key = normalizeLabel(r);
      byRef.set(key, (byRef.get(key) ?? new Set()).add(i));
    }
  });
  const near = labelIndex(labels);
  return (d: DocumentLine): Map<number, number> => {
    const out = new Map<number, number>();
    for (const { i, score } of near(d.label, MATCH_THRESHOLD))
      out.set(owner[i]!, Math.max(score, out.get(owner[i]!) ?? 0));
    const ref = d.reference ? normalizeLabel(d.reference) : "";
    if (ref) for (const i of byRef.get(ref) ?? []) out.set(i, 1.01);
    return out;
  };
}

const UNIT_ALIASES: Record<string, string> = {
  kg: "kg",
  kilo: "kg",
  kilos: "kg",
  kgs: "kg",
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
  ltr: "L",
  cl: "cl",
  centilitre: "cl",
  centilitres: "cl",
  ml: "ml",
  millilitre: "ml",
  millilitres: "ml",
  piece: "pièce",
  pieces: "pièce",
  pce: "pièce",
  pces: "pièce",
  pc: "pièce",
  pcs: "pièce",
  u: "pièce",
  un: "pièce",
  unite: "pièce",
  unites: "pièce",
  canette: "pièce",
  canettes: "pièce",
  colis: "colis",
  carton: "carton",
  cartons: "carton",
  ct: "carton",
  crt: "carton",
  ctn: "carton",
  ctns: "carton",
  crts: "carton",
  car: "carton",
  carts: "carton",
  bouteille: "bouteille",
  bouteilles: "bouteille",
  btl: "bouteille",
  btls: "bouteille",
  bt: "bouteille",
  bts: "bouteille",
  bout: "bouteille",
  bouts: "bouteille",
  magnum: "bouteille",
  magnums: "bouteille",
  botte: "botte",
  bottes: "botte",
  fut: "fût",
  futs: "fût",
  bib: "BIB",
  bibs: "BIB",
  caisse: "caisse",
  caisses: "caisse",
  cs: "caisse",
  cse: "caisse",
  pack: "pack",
  packs: "pack",
  pk: "pack",
  bot: "botte",
  sac: "sac",
  sacs: "sac",
  seau: "seau",
  seaux: "seau",
  bidon: "bidon",
  bidons: "bidon",
  bid: "bidon",
  bids: "bidon",
  boite: "boîte",
  boites: "boîte",
  bte: "boîte",
  barq: "barquette",
  bq: "barquette",
  bqt: "barquette",
  barquette: "barquette",
  barquettes: "barquette",
  plateau: "plateau",
  plt: "plateau",
  plts: "plateau",
  plateaux: "plateau",
  filet: "filet",
  filets: "filet",
  lot: "lot",
  lots: "lot",
  sachet: "sachet",
  sachets: "sachet",
  palette: "palette",
  palettes: "palette",
  cageot: "cageot",
  cageots: "cageot",
  cagette: "cagette",
  cagettes: "cagette",
  bourriche: "bourriche",
  bourriches: "bourriche",
  paquet: "paquet",
  paquets: "paquet",
  pqt: "paquet",
  paq: "paquet",
  etui: "étui",
  etuis: "étui",
  bac: "bac",
  bacs: "bac",
  rouleau: "rouleau",
  rouleaux: "rouleau",
  pot: "pot",
  pots: "pot",
  poche: "poche",
  poches: "poche",
  col: "colis",
  cart: "carton",
  btes: "boîte",
};
/** Unités de comptage interchangeables entre elles quand le produit n'a pas de conditionnement (« pce » sur le bon, « bouteille » en stock). */
const COUNT = new Set(["pièce", "bouteille", "botte"]);
/** Mesures et comptes qui valent plusieurs unités connues : « 2 dz » d'œufs font 24 pièces, jamais deux colis (C03-359). */
const MULTIPLE_UNITS: Record<string, { unit: string; factor: string }> = {
  mg: { unit: "g", factor: "0.001" },
  tonne: { unit: "kg", factor: "1000" },
  tonnes: { unit: "kg", factor: "1000" },
  dl: { unit: "L", factor: "0.1" },
  hl: { unit: "L", factor: "100" },
  dz: { unit: "pièce", factor: "12" },
  douz: { unit: "pièce", factor: "12" },
  douzaine: { unit: "pièce", factor: "12" },
  douzaines: { unit: "pièce", factor: "12" },
};
const UNIT_PREFIXES = new Set(["a", "au", "en", "l", "la", "le", "les", "par", "1"]);
/** « le kg », « par pièce », « 1 kg », « kg net » : le mot qui compte. « l » seul reste le litre. */
function unitWord(u: string): string {
  const words = normalizeLabel(u).split(" ");
  while (words.length > 1 && UNIT_PREFIXES.has(words[0]!)) words.shift();
  if (words.length > 1 && /^(net|nets|brut|bruts)$/.test(words.at(-1)!)) words.pop();
  return words.join("");
}
/** Unité reconnue sous toutes ses écritures (« Kilogrammes », « bout. », « pcs »), null si elle ne l'est pas. */
export const knownUnit = (u: string | null | undefined): string | null =>
  u ? (valeurDe(UNIT_ALIASES, unitWord(u)) ?? null) : null;

/**
 * Quantité du document en unité de stock, ou la raison pour laquelle elle ne peut pas l'être (Jonas, 15/12/2026 : « il
 * différencie pas les unités de mesure »). Règles, dans l'ordre :
 * - même unité, ou poids/volume de la même famille : 500 g = 0,5 kg, 50 cl = 0,5 L ;
 * - colis, carton, caisse, pack, fût, BIB, sac… : × le conditionnement de la commande (3 fûts de 30 L = 90 L) ;
 * - à défaut, × la contenance écrite dans le libellé du bon (« FUT 30L », « SAC 25KG », « COCA 6X1,5L ») ;
 * - L ou kg pour un produit compté à la pièce : ÷ sa contenance (90 L de fûts de 30 L = 3 fûts) ;
 * - sans unité écrite : la quantité telle quelle, sauf si elle ne colle à la commande qu'en colis (3 lu pour 90 L attendus
 *   en fûts de 30 L) ou en contenance du libellé.
 */
export function toStock(
  e: Pick<ExpectedLine, "unit" | "packSize" | "content"> & { quantity?: string },
  q: D,
  rawUnit: string | null | undefined,
  label = "",
): { q: D | null; why: string | null } {
  const several = rawUnit ? valeurDe(MULTIPLE_UNITS, unitWord(rawUnit)) : undefined;
  if (several) {
    const r = toStock(e, q.times(several.factor), several.unit, label);
    return r.q ? r : { q: null, why: `unité « ${rawUnit} » non convertible en ${e.unit}` };
  }
  const unit = knownUnit(rawUnit) ?? (rawUnit || null);
  const pack = e.packSize && new D(e.packSize).gt(0) ? new D(e.packSize) : null;
  const expected = e.quantity !== undefined ? new D(e.quantity) : null;
  const fromLabel = (container: string) => {
    const c = contentFromName(label, container);
    if (!c || !isMeasureUnit(e.unit)) return null;
    try {
      return q.times(convertQuantity(c.quantity, c.unit, e.unit));
    } catch {
      return null;
    }
  };
  if (!unit) {
    if (expected && !q.eq(expected)) {
      if (pack && !pack.eq(1) && q.times(pack).eq(expected)) return { q: q.times(pack), why: null };
      const c = fromLabel("pièce");
      if (c && c.eq(expected)) return { q: c, why: null };
    }
    return { q, why: null };
  }
  if (unit === e.unit) return { q, why: null };
  if (isMeasureUnit(unit)) {
    if (isMeasureUnit(e.unit)) {
      try {
        return { q: convertQuantity(q, unit, e.unit), why: null };
      } catch {
        return { q: null, why: `unité « ${rawUnit} » non convertible en ${e.unit} (poids ↔ volume)` };
      }
    }
    if (e.content) {
      try {
        return { q: convertToItemUnit(q, unit, e.unit, e.content), why: null };
      } catch {
        /* contenance d'une autre famille */
      }
    }
    return { q: null, why: `« ${rawUnit} » sur le bon : indiquez la contenance (${e.unit}) sur la fiche produit` };
  }
  // Unité de comptage ou de conditionnement sur le bon.
  if (COUNT.has(unit) && COUNT.has(e.unit) && !pack) return { q, why: null };
  // Un mot inconnu n'est pas un colis : « 2 bout. » d'un carton de 6 donnait 12 bouteilles (C03-359). Il ne l'est que si
  // la commande tombe juste ainsi.
  if (pack && !COUNT.has(unit) && (knownUnit(rawUnit) || (expected && q.times(pack).eq(expected))))
    return { q: q.times(pack), why: null };
  const c = fromLabel(unit);
  if (c) return { q: c, why: null };
  if (COUNT.has(unit) && COUNT.has(e.unit)) return { q, why: null };
  return { q: null, why: `unité « ${rawUnit} » non convertible en ${e.unit}` };
}

const dec = (v: string | null | undefined) => {
  if (v === null || v === undefined || v === "") return null;
  try {
    return new D(String(v).replace(",", "."));
  } catch {
    return null;
  }
};

/** Prix par unité de stock : montant de ligne ÷ quantité si possible (le plus fiable), sinon prix unitaire du document. */
function prixParUnite(
  d: DocumentLine,
  rawQ: D | null,
  docQ: D | null,
  lineHt: D | null,
  unitPrice: D | null,
): D | null {
  if (lineHt !== null && docQ !== null && docQ.gt(0)) return lineHt.div(docQ);
  if (unitPrice !== null && rawQ !== null && docQ !== null && rawQ.gt(0) && docQ.gt(0))
    return unitPrice.times(rawQ).div(docQ);
  return unitPrice !== null && !d.unit ? unitPrice : null;
}

/** Compare une ligne attendue à la ligne du document qui lui correspond (ou à rien). */
export function compareLine(
  e: ExpectedLine | null,
  d: DocumentLine | null,
  s = 0,
  opts: MatchOptions = {},
): MatchedLine {
  const base = {
    priceWithinTolerance: false,
    expected: e,
    doc: d,
    docQuantity: null,
    docUnitPrice: null,
    quantityGap: null,
    priceGap: null,
    impactHt: null,
    note: null,
    score: s,
  };
  if (e && !d) {
    const q = new D(e.quantity);
    return {
      ...base,
      gaps: q.gt(0) ? ["manquant"] : [],
      quantityGap: q.negated(),
      impactHt: Money.of(q.times(e.unitPriceHt)).round().negate(),
    };
  }
  if (!e && d) return { ...base, gaps: ["en_plus"], impactHt: dec(d.lineHt) ? Money.of(dec(d.lineHt)!).round() : null };
  if (!e || !d) return { ...base, gaps: [] };
  const gaps: GapKind[] = [];
  const notes: string[] = [];
  const rawQ = dec(d.quantity);
  let docQ: D | null = null;
  if (rawQ === null) notes.push("quantité illisible");
  else {
    const c = toStock(e, rawQ, d.unit, d.label);
    docQ = c.q;
    if (c.why) notes.push(c.why);
  }
  const lineHt = dec(d.lineHt),
    unitPrice = dec(d.unitPriceHt);
  const price = prixParUnite(d, rawQ, docQ, lineHt, unitPrice);
  const expQ = new D(e.quantity),
    expP = new D(e.unitPriceHt);
  const quantityGap = docQ === null ? null : docQ.minus(expQ);
  // Commandé à 0 € = commandé sans prix : tout le montant facturé passait pour un écart à réclamer (C03-290).
  const unpriced = expP.isZero() && price !== null && price.gt(0);
  const priceGap = price === null || unpriced ? null : unitPriceGap(price, expP, docQ, lineHt);
  if (quantityGap !== null && !quantityGap.isZero()) gaps.push(docQ!.isZero() ? "manquant" : "quantite");
  const tolerated =
    priceGap !== null && !priceGap.isZero() && priceGapWithinTolerance(priceGap, expP, opts.priceTolerancePct);
  if (priceGap !== null && !priceGap.isZero() && !tolerated) gaps.push("prix");
  // Ligne écrite « 0 » sur le document (rupture) : le produit manque en entier, il n'y a pas de prix à comparer (C03-269).
  const absent = docQ !== null && docQ.isZero();
  if (price === null && !absent && (lineHt !== null || unitPrice !== null)) notes.push("prix non comparable");
  if (unpriced && !absent) notes.push("commandé sans prix");
  if (notes.length) gaps.push("a_verifier");
  const impactHt =
    docQ !== null && price !== null && !unpriced
      ? Money.of(docQ.times(price))
          .round()
          .sub(Money.of(expQ.times(expP)).round())
      : absent
        ? Money.of(lineHt ?? new D(0))
            .round()
            .sub(Money.of(expQ.times(expP)).round())
        : null;
  return {
    ...base,
    docQuantity: docQ,
    docUnitPrice: price,
    quantityGap,
    priceGap,
    impactHt,
    gaps,
    note: notes.join(" ; ") || null,
    priceWithinTolerance: tolerated,
  };
}

const sumOf = (a: string | null | undefined, b: string | null | undefined): string | null => {
  const [x, y] = [dec(a), dec(b)];
  return x === null || y === null ? null : x.plus(y).toString();
};

/**
 * Un même produit livré en deux lignes (deux lots, deux caisses pesées) est réuni avant le rapprochement : sinon la première
 * ligne passait pour une quantité manquante et la seconde pour un produit « en plus » (audit 360°, C03-121). Seulement si le
 * libellé, la référence, l'unité et le prix unitaire sont identiques et les deux quantités lisibles, et si une seule ligne de la commande peut correspondre.
 */
function mergeSplitLines(scores: ReturnType<typeof expectedScorer>, doc: readonly DocumentLine[]): DocumentLine[] {
  const out: DocumentLine[] = [];
  const seen = new Map<string, number>();
  for (const d of doc) {
    const key = [d.label, d.reference ?? "", d.unit ?? "", dec(d.unitPriceHt)?.toString() ?? ""]
      .map(normalizeLabel)
      .join("|");
    const at = seen.get(key);
    const first = at === undefined ? null : out[at]!;
    const quantity = first ? sumOf(first.quantity, d.quantity) : null;
    if (first && quantity !== null && normalizeLabel(d.label) && scores(d).size === 1) {
      out[at!] = { ...first, quantity, lineHt: sumOf(first.lineHt, d.lineHt) };
      continue;
    }
    if (at === undefined) seen.set(key, out.length);
    out.push(d);
  }
  return out;
}

/** Qui va avec qui : lignes du document (réunies), ligne du document de chaque ligne attendue, lignes du document utilisées. */
function pairLines(scores: ReturnType<typeof expectedScorer>, read: readonly DocumentLine[]) {
  const doc = mergeSplitLines(scores, read);
  const pairs: { i: number; j: number; s: number }[] = [];
  doc.forEach((d, j) => scores(d).forEach((s, i) => pairs.push({ i, j, s })));
  pairs.sort((a, b) => b.s - a.s || a.i - b.i || a.j - b.j);
  const ei = new Map<number, { j: number; s: number }>(),
    used = new Set<number>();
  for (const p of pairs)
    if (!ei.has(p.i) && !used.has(p.j)) {
      ei.set(p.i, { j: p.j, s: p.s });
      used.add(p.j);
    }
  return { doc, ei, used };
}

/**
 * Combien de lignes un document partage avec la commande, et combien il en a d'autres, sans comparer les prix ni les quantités.
 * Sert à choisir la facture d'une commande parmi toutes celles du fournisseur : la comparaison complète, plus lente, ne se fait
 * que pour la facture retenue (C08-217).
 */
export function lineMatcher(expected: readonly ExpectedLine[]) {
  const scores = expectedScorer(expected);
  return (read: readonly DocumentLine[]): { matched: number; extra: number } => {
    const { doc, used } = pairLines(scores, read);
    return { matched: used.size, extra: doc.length - used.size };
  };
}

function summary(lines: readonly MatchedLine[]) {
  const withGaps = lines.filter((l) => l.gaps.length);
  return {
    gapCount: withGaps.length,
    status: (withGaps.some((l) => l.gaps.some((g) => g !== "a_verifier"))
      ? "ecart"
      : withGaps.length
        ? "a_verifier"
        : "ok") as "ok" | "ecart" | "a_verifier",
    /** Somme des incidences calculables (positive = le fournisseur facture ou livre plus que prévu). */
    impactHt: Money.sum(lines.map((l) => l.impactHt ?? Money.zero())),
  };
}

/**
 * Rapproche les lignes du document des lignes attendues (meilleure ressemblance d'abord, une ligne au plus de chaque côté).
 * Renvoie les lignes attendues dans leur ordre, puis les lignes du document en plus.
 */
export function matchDocument(
  expected: readonly ExpectedLine[],
  read: readonly DocumentLine[],
  opts: MatchOptions = {},
) {
  // Produits et libellés connus préparés une fois : les relire à chaque ligne arrêtait le serveur (C13-099).
  const { doc, ei, used } = pairLines(expectedScorer(expected), read);
  const lines = expected.map((e, i) => {
    const m = ei.get(i);
    return compareLine(e, m ? doc[m.j]! : null, m?.s ?? 0, opts);
  });
  doc.forEach((d, j) => {
    if (!used.has(j)) lines.push(compareLine(null, d, 0, opts));
  });
  return { lines, ...summary(lines) };
}
export type DocumentMatch = ReturnType<typeof matchDocument>;

export const GAP_LABELS: Record<GapKind, string> = {
  manquant: "Manquant",
  quantite: "Quantité différente",
  prix: "Prix différent",
  en_plus: "En plus (non commandé)",
  a_verifier: "À vérifier",
};

/** Surfacturation ligne à ligne : somme des incidences positives seulement. */
export function overchargedHt(m: DocumentMatch): Money {
  return Money.sum(
    // Ligne sans écart signalé (prix dans la tolérance réglée, lot 2 de l'audit du 20/12) : rien à réclamer.
    m.lines.map((l) =>
      l.gaps.length && l.impactHt && !l.impactHt.isNegative() && !l.impactHt.isZero() ? l.impactHt : Money.zero(),
    ),
  );
}

/**
 * Écarts du bon de livraison que la facture n'a pas tranchés. Facture « à vérifier » : ses lignes comparées en entier sont au
 * prix et à la quantité attendus, donc seuls les écarts des lignes restées à vérifier comptent encore (CMD-359).
 */
export function gapsLeftByInvoice(note: DocumentMatch, invoice: DocumentMatch | null): DocumentMatch {
  if (invoice?.status !== "a_verifier") return note;
  const unsure = new Set(invoice.lines.flatMap((l) => (l.expected && l.gaps.length ? [l.expected.lineId] : [])));
  const lines = note.lines.filter((l) => l.expected && unsure.has(l.expected.lineId));
  return { lines, ...summary(lines) };
}
