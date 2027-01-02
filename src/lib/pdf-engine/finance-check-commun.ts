/** Vérification d'un document financier : types, nombres, mots reconnus et petites règles (voir `finance-check.ts`). */
import { DomainError } from "@/lib/errors";
import { D, toDecimal } from "@/lib/finance/decimal";
import { parseFrenchAmount } from "@/lib/maintenance/invoice-text";

export type FinanceStatus = "ok" | "a_verifier" | "incoherent";

export interface FinanceFinding {
  kind: "ligne" | "total_ht" | "tva" | "ttc" | "date" | "devise" | "caractere";
  status: FinanceStatus;
  /** Ligne du texte lu (1..n), pour retrouver le passage source. */
  line: number | null;
  /** Passage source, tel que lu. */
  source: string;
  message: string;
  /** Correction proposée (jamais appliquée). */
  suggestion?: string;
}

export interface FinanceReport {
  findings: FinanceFinding[];
  lines: { line: number; quantity: string; unitPrice: string; amount: string; discountPct: string | null }[];
  totals: { ht: string | null; tva: string | null; ttc: string | null; vatByRate: { rate: string; amount: string }[] };
  currencies: string[];
  verdict: FinanceStatus;
}

export const CENT = toDecimal("0.01");
export const close = (a: D, b: D, tol = CENT) => a.minus(b).abs().lte(tol);

/** Montant pour un message : 2 décimales, virgule française. */
export const fr = (d: D) => d.toFixed(2).replace(".", ",");

/** Remplacements des confusions de lecture dans un nombre (O→0, I/l/|→1, S→5, B→8, Z→2). */
export const CONFUSABLES: Record<string, string> = {
  O: "0",
  o: "0",
  D: "0",
  I: "1",
  l: "1",
  "|": "1",
  S: "5",
  s: "5",
  B: "8",
  Z: "2",
};

/** Un mot qui ressemble à un nombre abîmé par la lecture (au moins 2 chiffres et une lettre confondue). */
export function confusableNumber(token: string): string | null {
  if (!/[0-9]/.test(token) || !/[OoDIl|SsBZ]/.test(token)) return null;
  if (!/^[0-9OoDIl|SsBZ]+([.,][0-9OoDIl|SsBZ]{2})?$/.test(token)) return null;
  if ((token.match(/[0-9]/g) ?? []).length < 2) return null;
  const fixed = token.replace(/[OoDIl|SsBZ]/g, (c) => CONFUSABLES[c] ?? c);
  return fixed !== token ? fixed : null;
}

/** Un « - » collé au nombre est un signe ; « 16-20 » ou « F-2026 » n'en porte pas. « 1,320.00 » : écriture anglaise. */
export const NUM_TOKEN =
  /(?<![\p{L}\d]|[\p{L}\d][-−])((?:(?<![^\s(])[-−])?(?:\d{1,3}(?:,\d{3})+\.\d{2}|\d{1,3}(?:[  .]\d{3})+(?:,\d{1,3})?|\d+(?:[.,]\d{1,3})?))(?![\p{L}\d])/gu;

export function numbersOf(line: string): { raw: string; value: D; index: number }[] {
  const out: { raw: string; value: D; index: number }[] = [];
  for (const m of line.matchAll(NUM_TOKEN)) {
    const minus = /^[-−]/.test(m[1]!);
    const raw = m[1]!.slice(minus ? 1 : 0);
    // 3 décimales tolérées pour les quantités (1,250 kg) ; les montants passent par parseFrenchAmount.
    const three = /^\d+[.,]\d{3}$/.test(raw);
    const english = /^\d{1,3}(,\d{3})+\.\d{2}$/.test(raw);
    const norm = english ? raw.replaceAll(",", "") : three ? raw.replace(",", ".") : parseFrenchAmount(raw);
    if (norm == null) continue;
    try {
      const value = toDecimal(norm);
      out.push({ raw, value: minus ? value.negated() : value, index: (m.index ?? 0) + (minus ? 1 : 0) });
    } catch {
      /* nombre illisible */
    }
  }
  return out;
}

export const LABEL = {
  ht: /\b(total\s*h\.?\s*t\.?|montant\s*h\.?\s*t\.?|total\s+hors\s+taxes?|sous[- ]total\s*h\.?t\.?|net\s+h\.?t\.?)\b/i,
  ttc: /\b(total\s*t\.?\s*t\.?\s*c\.?|montant\s*t\.?t\.?c\.?|total\s+toutes\s+taxes)\b/i,
  tva: /\b(t\.?v\.?a\.?|vat|i\.?v\.?a\.?|mwst|ust|btw)\b/i,
  du: /\b(net\s+[àa]\s+payer|total\s+[àa]\s+payer|reste\s+[àa]\s+payer|solde\s+(?:d[ûu]|[àa]\s+payer))/i,
};
/** Totaux nommés autrement, en français ou dans la langue d'un fournisseur étranger. Lus seulement seuls avec leur montant. */
export const OTHER_NET =
  /^\W{0,3}(?:base\s+h\.?t|base\s+imponible|(?:totale\s+)?imponibile|sub[- ]?total|net\s+(?:amount|total)|total\s+net|nettobetrag|nettosumme|zwischensumme)\b/i;
export const OTHER_TOTAL =
  /^\W{0,3}(?:(?:grand\s+|importe\s+|invoice\s+)?totale?|somme\s+due|[àa]\s+r[ée]gler|(?:total\s+)?amount\s+due|balance\s+due|montant\s+(?:total|d[ûu]|(?:[àa]\s+)?(?:r[ée]gler|payer))|gesamt(?:betrag|summe)?|(?:rechnungs|brutto|end)(?:betrag|summe)|summe)(?![\p{L}\d])/iu;
/** « Total remise », « Total points fidélité », « Total poids » : une information, pas ce que la facture coûte. */
export const SIDE_TOTAL =
  /\b(?:remises?|rabais|ristournes?|[ée]conom\w{1,6}|points?|fid[ée]lit[ée]|poids|colis|articles?|quantit[ée]s?|pi[èe]ces|consignes?|emballages?|acomptes?|avoirs?|vers[ée]s?|pay[ée]s?|discounts?|savings|paid|weight|sconto|peso|descuento|rabatt|gewicht)(?![\p{L}\d])/iu;
/** Ce qui reste à payer : ce total-là n'est jamais laissé de côté. */
export const PAYABLE = /r[ée]gler|payer|\bd[ûu]e?(?![\p{L}\d])|pagar/iu;
/** « Totale IVA inclusa », « Total incl. VAT » : un total TTC, pas un montant de TVA. */
export const TAX_INCLUDED =
  /\b(?:total|gesamt|summe).{0,20}\b(?:(?:tva|iva|vat|mwst)\s{1,3}(?:incl|compris)|in[ck]l\S{0,7}\s{1,3}(?:tva|iva|vat|mwst))/i;

/** Ce qui s'ajoute ou se retranche entre les lignes et les totaux d'une facture. */
export const LESS =
  /\b(remise|rabais|ristourne|escompte|acompte|arrhes|avoir|avance|d[ée]j[àa]\s+(?:r[ée]gl|pay|vers))/i;
export const MORE =
  /^\W{0,20}(?:\w{0,20}\d\s{1,10})?frais\b|(?:[:|]\s?|\s{2})frais\b|\b(?:autres|vos|total|nos)\s+frais\b|\bfrais\s+(?:de?\b|d['’]|port|fixes|annexes|transport|livraison|d[ée]pla)|\b(port(?![- ]salut)|livraison|transport|participation|[ée]co[- ]?(?:contribution|participation|taxe)|consignes?|emballages?|droits|accises?|vignette|s[ée]curit[ée]\s+sociale|timbre|gazole|surcharge)\b/i;
const CENTS = /[.,]\d{2}$/;

/**
 * « Emballage burger 100 0,12 12,50 » : une quantité suivie d'un prix, puis un montant. C'est un article, même si son nom
 * parle d'emballage ou de transport. Règle pure.
 */
export function pricedLikeArticle(line: string): boolean {
  const nums = numbersOf(line).filter((x) => !isPercent(line, x));
  const price = nums.findIndex((x, i) => i > 0 && CENTS.test(x.raw) && !CENTS.test(nums[i - 1]!.raw));
  return price > 0 && price < nums.length - 1 && CENTS.test(nums.at(-1)!.raw);
}

/**
 * Lignes de description sous un article : « Origine France, catégorie 1, calibre 56/78 ». Rien qu'en nombres entiers,
 * sans calcul juste, dans un document dont les articles ont des centimes. Règle pure.
 */
export function descriptionRows(rows: string[]): Set<number> {
  const whole = new Set<number>();
  let priced = false;
  for (const [i, row] of rows.entries()) {
    if (!/\p{L}{3,}/u.test(row)) continue;
    if (/\d[.,]\d{2}(?!\d)/.test(row)) {
      priced ||= numbersOf(row).filter((x) => CENTS.test(x.raw)).length > 1;
      continue;
    }
    const nums = numbersOf(row.replace(DATE_RE, " ").replace(TIME, " "));
    if (nums.length < 3) continue;
    // Des articles en euros entiers : rien n'est mis de côté.
    const last = nums.at(-1)!.value.abs();
    const [q, price] = nums.slice(-3).map((x) => x.value.abs());
    if (q!.gt(1) && q!.times(price!).eq(last)) return new Set();
    whole.add(i + 1);
  }
  return priced ? whole : new Set();
}

/** « TVA 4,00 », « Montant de la TVA : 4,00 € » : rien d'autre sur la ligne, sinon ce n'est pas un montant de TVA. */
export const VAT_ALONE =
  /^(?:dont\s+|montant\s+(?:de\s+(?:la\s+)?)?)?t\.?v\.?a\.?\s*:?\s*[-−]?\d[\d\s.,]*[.,]\d{2}\s*(?:€|EUR)?$/i;
export const NO_VAT = /tva\s+non\s+applicable|293\s*B|exon[ée]r|autoliquidation/i;

/** Déjà versé : doit manquer au net à payer. */
export const PAID = /\b(acompte|arrhes|avance|d[ée]j[àa]\s+(?:r[ée]gl|pay|vers))/i;

/** Montant d'information : ni un article, ni un forfait. Écrit sans accent, la lecture les perd souvent. */
const NOT_SOLD =
  /total|\bs ?tot|\breport(?:er|s)?\b|\breste\b|\bsolde|encours|cumul|anterieur|precedent|\bregle|\bpaye|\brecu\b|echeance|\brappel|\bdont\b|\bbase\b|poids|volume|\bkg\b|\bbrut|\bnet\b|colis(?! frais)|palette|\bnombre|capital|plafond|\bvaleur|conseille|\bmontant|\bht\b|\bttc\b/;
export const isNotSold = (label: string) =>
  NOT_SOLD.test(
    label
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      // « Sous-tota1 » : chiffre lu à la place d'une lettre.
      .replace(/([a-z])1/g, "$1l")
      .replace(/([a-z])0/g, "$1o")
      .replace(/[^a-z0-9]+/g, " "),
  );

/** Lignes d'identité d'une société, pleines de nombres qui ne sont ni des quantités ni des prix. */
export const IDENTITY = /\b(siret|siren|iban|bic|rcs|capital\s+(?:social|de)|t[ée]l(?:[ée]phone)?|fax)\b/i;
export const PHONE = /(?:\+33\s?|\b0)[1-9](?:[ .-]?\d{2}){4}\b/g;

export type Extra = { value: D; line: number };

/**
 * Quels frais, remises ou acomptes lus expliquent l'écart ? Les plus simples d'abord ; null si aucun. Règle pure. Dix
 * éléments au plus : au-delà, une combinaison tomberait juste par hasard.
 */
export function explainGap(gap: D, extras: Extra[]): Extra[] | null {
  const list = extras.slice(0, 10);
  let best: Extra[] | null = null;
  for (let mask = 1; mask < 1 << list.length; mask++) {
    const some = list.filter((_, i) => mask & (1 << i));
    if (best && some.length >= best.length) continue;
    if (
      close(
        some.reduce((t, x) => t.plus(x.value), toDecimal(0)),
        gap,
        toDecimal("0.02"),
      )
    )
      best = some;
  }
  return best;
}
export const RATE = /(\d{1,2}(?:[.,]\d{1,2})?)\s*%/;

export const lastAmount = (line: string) => {
  const n = numbersOf(line).filter((x) => !RATE.test(line.slice(x.index, x.index + x.raw.length + 2)));
  return n.length ? n[n.length - 1]!.value : null;
};

export const TIME = /\b\d{1,2}\s?[:hH]\s?\d{2}(?::\d{2})?\b/g;
export const DATE_RE = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\b/g;
export function validDate(d: number, m: number, y: number): boolean {
  const yy = y < 100 ? 2000 + y : y;
  const dt = new Date(Date.UTC(yy, m - 1, d));
  return dt.getUTCFullYear() === yy && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** Un nombre lu sur une ligne, à sa place. */
export type Num = { raw: string; value: D; index: number };
/** `from` et `to` : place du second facteur et du montant sur la ligne, la remise entre les deux. `less` : remise en euros déduite. */
export type Matched = { q: D; pu: D; discount: D | null; amount: D; from: number; to: number; less?: D };
export const VAT_RATES = ["20", "10", "5.5", "2.1", "0"].map((x) => toDecimal(x));

/** Même recherche quand la dernière colonne porte le taux ou le code de TVA, après le montant. */
export function matchBeforeVat(line: string, nums: Num[], left: TriesLeft): Matched | null {
  const last = nums.at(-1);
  const isCode = last && (VAT_RATES.some((v) => v.eq(last.value)) || /^\d$/.test(last.raw));
  return isCode ? matchLine(line, nums.slice(0, -1), left) : null;
}

export const AMOUNT_ALONE = /^[-−]?\d[\d  .,]*[.,]\d{2}\s*(€|EUR)?$/;
export const isTotalName = (row: string) =>
  row.trim().length < 40 && !/\s{2,}\S/.test(row.trim()) && Object.values(LABEL).some((re) => re.test(row));

/** Montants d'une ligne qui n'écrit rien d'autre, un par colonne ; null sinon. */
export function amountCells(row: string): string[] | null {
  const cells = row
    .trim()
    .split(/\s{2,}|\t|\s*\|\s*/)
    .filter(Boolean);
  return cells.length >= 2 && cells.every((c) => AMOUNT_ALONE.test(c)) ? cells : null;
}

/** Totaux présentés en tableau : les noms sur une ligne, leurs montants dessous. */
export function stackedTotals(row: string): string[] | null {
  if (/\d[.,]\d{2}(?!\d)|qt[ée]|quantit|d[ée]signation|libell|prix|\bp\.?\s?u\b|r[ée]f|taux|base/i.test(row))
    return null;
  const cells = row
    .trim()
    .split(/\s{2,}|\t|\s*\|\s*/)
    .filter(Boolean);
  const known = cells.filter((c) => Object.values(LABEL).some((re) => re.test(c)));
  return cells.length >= 2 && known.length >= 2 ? cells : null;
}

/** Une ligne de facture porte une dizaine de nombres : au-delà, ce n'en est pas une, et tout essayer prendrait des minutes. */
export const MAX_LINE_NUMBERS = 40;

/** Texte le plus long lu comme une facture (environ deux cents pages). */
export const INVOICE_MAX_TEXT = 1_000_000;

/** Essais « quantité × prix » restants pour tout le document, partagés par ses lignes et ses relectures (C13-170). */
export type TriesLeft = { tries: number };
/** De quoi relire plus de cinq mille lignes toutes fausses à six nombres ; au-delà, le serveur se figerait des minutes. */
export const financeTries = (): TriesLeft => ({ tries: 500_000 });

const PERCENTS = /(\d{1,2}(?:[.,]\d{1,2})?)\s*%/g;

/** Unités écrites contre la quantité : « 12kg », « 9u ». */
const GLUED =
  /(\s)(\d{1,6}(?:[.,]\d{1,3})?)(kg|gr?|mg|t|[cdhm]?l|u|un|unités?|pi?|pces?|pcs?|pièces?|btl?|bte|cs|ct|crt|sacs?|pqt|lots?|m|m[²³23]|cm|h|j|x)(?=\s+\d+(?:[ .]\d{3})*[.,]\d{2,4}(?:\s|€|$))/giu;
/** Même ligne, la quantité détachée de son unité. Seul compte le nombre écrit juste avant un prix, pas « 25kg » d'un nom. Règle pure. */
export const unglued = (line: string) => line.replace(GLUED, "$1$2 ");

/** Remise d'une colonne « Rem. % » dont le signe n'est pas écrit, ou pas lu : « 14  30,70  10  386,82 ». */
export function matchPlainDiscount(line: string, nums: Num[], left: TriesLeft): Matched | null {
  if (nums.length > 12) return null;
  for (let i = nums.length - 2; i > 0; i--) {
    const { raw, value } = nums[i]!;
    if (!/^\d{1,2}(?:[.,]\d{1,2})?$/.test(raw) || value.isZero()) continue;
    // « 25,00 » peut être un prix : il n'est une remise qu'après un autre prix.
    if (/[.,]\d{2}$/.test(raw) && !nums.slice(0, i).some((x) => /[.,]\d{2}$/.test(x.raw))) continue;
    const others = nums.filter((_, k) => k !== i);
    const found = matchLine(line, others, left, [value]);
    if (found?.discount) return found;
  }
  return null;
}

/** Colonnes d'un tableau d'articles qui a une colonne de remises. */
export interface RateColumns {
  /** La colonne de TVA est entre le prix et le montant, avant ou après celle des remises ; null : elle n'y est pas. */
  vat: "avant" | "apres" | null;
  /** Rien d'autre entre le prix et le montant : un nombre écrit sans « % » y est une remise ou un taux de TVA. */
  only: boolean;
  /** La quantité est écrite avant le prix. */
  quantityFirst: boolean;
  /** Une autre colonne de nombres précède le prix : colis, poids. */
  packs: boolean;
  /** Le prix net suit la remise : « P.U. brut  Rem. %  P.U. net  Montant ». */
  netPrice: boolean;
  /** La remise est un montant : « Remise € », « Montant remise ». */
  euro: boolean;
  /** Le taux et le montant de la remise ont chacun leur colonne. */
  both: boolean;
}

/** Colonnes d'une ligne de titres ; null si elle n'annonce pas de remises. Règle pure. */
export function rateColumns(row: string): RateColumns | null {
  const rebate = /(?:^|\s)(?:rem(?:ises?|\.)?|r[ée]duc\S{0,5})(?:\s|%|$)/i.exec(row);
  if (!rebate || !/qt[ée]|quantit|prix|p\.?u/i.test(row)) return null;
  const price = row.search(/prix|\bp\.?\s?u\b/i);
  const amount = Math.max(...[...row.matchAll(/montant|total/gi)].map((m) => m.index), -1);
  const vat = row.search(/\bt\.?v\.?a\b/i);
  const between = row.slice(Math.max(price, 0), amount > price ? amount : undefined);
  const others = between.replace(
    /prix|valeur|montant|unit\S*|p\.?\s?u\b|h\.?t\b|rem(?:ises?)?\b|r[ée]duc\S*|t\.?v\.?a\b|taux|net|brut|eur/gi,
    " ",
  );
  const inside = vat > price && (amount < price || vat < amount);
  const after = row.slice(rebate.index).trimStart();
  const euros =
    /(?:rem(?:ises?|\.)?|r[ée]duc\S{0,5})\s?\(?(?:€|eur)|(?:montant|valeur)\s+(?:de\s+)?(?:la\s+)?(?:rem|r[ée]duc)/i.test(
      row,
    );
  const both = euros && /(?:rem(?:ises?|\.)?|r[ée]duc\S{0,5}|taux)\s?\(?%/i.test(row);
  return {
    netPrice: /\bp\.?\s?u\.?\s*(?:h\.?t\.?\s*)?nets?\b|\bprix\s+nets?\b/i.test(after),
    euro: euros && !both,
    both,
    vat: inside ? (vat < rebate.index ? "avant" : "apres") : null,
    quantityFirst: price > row.search(/qt[ée]|quantit/i) && /qt[ée]|quantit/i.test(row),
    packs: /colis|poids|carton|cond|\bnb\b|nombre/i.test(row),
    only: price >= 0 && !/\p{L}{2,}/u.test(others),
  };
}

const isPercent = (line: string, n: Num) => /^\s*%/.test(line.slice(n.index + n.raw.length));

/**
 * Remise écrite entre le prix et le montant d'une ligne comprise ; null s'il n'y en a pas, ou si rien ne la distingue
 * d'un taux de TVA. Règle pure.
 */
export function writtenDiscount(line: string, nums: Num[], found: Matched, columns: RateColumns | null): Num | null {
  const inside = nums.filter((x) => x.index > found.from && x.index < found.to);
  const signed = inside.filter((x) => isPercent(line, x));
  const real = (x: Num | undefined) => (x && !x.value.isZero() && x.value.abs().lt(100) ? x : null);
  // « remise 10 % », « -10 % » : la ligne le dit elle-même.
  const said = signed.find((x) =>
    /(?:rem(?:ise)?\.?\s*:?\s*|\s)[-−]\s?$|rem(?:ise)?\.?\s*:?\s*$/i.test(line.slice(0, x.index)),
  );
  if (said || !columns) return real(said);
  const cents = inside.filter((x) => /[.,]\d{2}$/.test(x.raw) && !isPercent(line, x));
  // Prix net et montant de la remise : ni un taux, ni une remise de plus.
  const known = cents.splice(cents.length - Number(columns.netPrice));
  if (columns.both) known.push(...cents.splice(cents.length - 1));
  // Remise en euros : un montant seul, ni le prix répété, ni un taux de TVA.
  if (columns.euro) {
    const [only, ...more] = cents.filter(
      (x) => !(columns.netPrice && x.value.eq(found.pu)) && !VAT_RATES.some((v) => v.eq(x.value)),
    );
    return only && !more.length && !only.value.isZero() ? only : null;
  }
  const plain = inside.filter(
    (x) => !known.includes(x) && /^\d{1,2}(?:[.,]\d{1,2})?$/.test(x.raw) && !x.value.eq(found.pu),
  );
  const rates = columns.only ? plain : signed;
  if (!columns.vat) return rates.length === 1 ? real(rates[0]) : null;
  // Un seul taux : celui de la TVA, toujours remplie, même mal lu (« 5,9 » pour « 5,5 % »).
  return rates.length === 2 ? real(rates[columns.vat === "avant" ? 1 : 0]) : null;
}

/**
 * « Chocolat 24 21,67 20 433,40 » : 433,40 vaut 21,67 × 20, mais 20 est écrit après le prix, dans la colonne des
 * remises. Rend ce nombre, null si le calcul est le bon. Règle pure.
 */
export function rateAsQuantity(line: string, nums: Num[], found: Matched, columns: RateColumns | null): Num | null {
  const at = nums.findIndex((x) => x.index === found.from);
  if (!columns?.quantityFirst || at < 2 || !/^\d{1,2}(?:[.,][05]0?)?$/.test(nums[at]!.raw)) return null;
  // La quantité égale à la remise (« 15  47,90  15,00  40,72 ») a servi, pas la remise.
  if (found.less || nums.slice(0, at - 1).some((x) => x.value.eq(found.q))) return null;
  if (columns.packs && !/^\d{1,2}$/.test(nums[at]!.raw)) return null;
  const [quantity, price] = [nums[at - 2]!, nums[at - 1]!];
  if (!/[.,]\d{2}$/.test(price.raw) || !price.value.eq(found.q)) return null;
  // « Oeufs 30  kg  9,00 » : une colonne d'unités sépare le nombre du nom de la quantité.
  const near = /^ ?(?:\p{L}{1,6}\.?)?\s+$/u.test(line.slice(quantity.index + quantity.raw.length, price.index));
  const own =
    near && /\p{L}{2,}/u.test(line.slice(0, quantity.index)) && !isPercent(line, quantity) && !inName(line, quantity);
  return own ? nums[at]! : null;
}

/** « Oeufs 30  29u  52,16 » : le nombre du nom n'est pas la quantité quand une autre colonne en porte une avant le prix. */
const inName = (line: string, n: Num) =>
  /\p{L}{2,}\.? $/u.test(line.slice(0, n.index)) && /^ {2,}\d/.test(line.slice(n.index + n.raw.length));

/** Remise en euros, sur la ligne ou sur chaque unité : « 4  20,00  5,00  75,00 ». */
export function matchEuroDiscount(line: string, nums: Num[], left: TriesLeft): Matched | null {
  if (nums.length < 4 || nums.length > 12) return null;
  const { value: amount, index: to } = nums.at(-1)!;
  const before = nums.slice(0, -1).filter((x) => !isPercent(line, x));
  for (let i = before.length - 1; i > 1; i--) {
    const less = before[i]!.value.abs();
    if (less.isZero() || !/[.,]\d{2}$/.test(before[i]!.raw)) continue;
    // Le prix est juste avant la remise, la quantité juste avant le prix.
    const [q, pu] = [before[i - 2]!.value, before[i - 1]!.value];
    if (--left.tries < 0) return null;
    if (q.isZero() || pu.isZero()) continue;
    const full = q.times(pu).abs();
    if ([full.minus(less), full.minus(q.abs().times(less))].some((v) => close(v.toDecimalPlaces(2), amount.abs())))
      return { q, pu, discount: null, amount, from: before[i - 1]!.index, to, less };
  }
  return null;
}

/** Cherche quantité × prix unitaire (avec ou sans la remise en % lue sur la ligne) = dernier nombre de la ligne. `rates` impose la remise. */
export function matchLine(line: string, nums: Num[], left: TriesLeft, rates?: (D | null)[]): Matched | null {
  if (nums.length < 3 || nums.length > MAX_LINE_NUMBERS) return null;
  const { value: amount, index: to } = nums[nums.length - 1]!;
  // Un taux n'est ni une quantité ni un prix : « Beurre 82 % 24kg 16,90 20 % 338,00 » ne vaut pas 20 × 16,90.
  const before = nums.slice(0, -1).filter((x) => !isPercent(line, x));
  // « Crème 30 % » porte un taux dans son nom, et la TVA suit souvent la remise : chacun est essayé, les derniers d'abord.
  const read = [...line.matchAll(PERCENTS)].slice(-4).reverse();
  const written = read.flatMap((m) => parseFrenchAmount(m[1]!) ?? []).map((v) => toDecimal(v));
  const discounts: (D | null)[] = rates ?? [null, ...written];
  for (const discount of discounts)
    for (let a = 0; a < before.length; a++)
      for (let b = a + 1; b < before.length; b++) {
        // Refusé en entier : une vérification arrêtée en route donnerait un faux « tout est juste ».
        if (--left.tries < 0)
          throw new DomainError(
            "Ce document contient trop de nombres pour une facture : gardez seulement ses pages, puis réessayez.",
          );
        const q = before[a]!.value,
          pu = before[b]!.value;
        if (q.isZero() || pu.isZero() || (b > a + 1 && inName(line, before[a]!))) continue;
        let total = q.times(pu);
        if (discount) total = total.times(toDecimal(100).minus(discount)).dividedBy(100);
        // Avoir : le signe est tantôt sur la quantité, tantôt sur le montant seul.
        if (close(total.abs().toDecimalPlaces(2), amount.abs()))
          return { q, pu, discount, amount, from: before[b]!.index, to };
      }
  return null;
}

/** Ce que la lecture du document a trouvé : lignes d'article, totaux, TVA, frais et remises. */
export interface Lu {
  rows: string[];
  left: TriesLeft;
  findings: FinanceFinding[];
  lines: FinanceReport["lines"];
  ht: D | null;
  ttc: D | null;
  tvaTotal: D | null;
  vat: { rate: D; amount: D; base: D | null; line: number; source: string }[];
  htLine: number;
  ttcLine: number;
  /** Totaux nommés autrement que « HT » ou « TTC », dans l'ordre. */
  grands: { value: D; line: number }[];
  articles: number;
  articleSum: D;
  due: { value: D; line: number } | null;
  extras: Extra[];
  /** Lignes « libellé … montant » sans quantité × prix : un forfait, une ligne à moitié lue (`half`), un cumul possible (`running`). */
  bare: (Extra & { half: boolean; running: boolean })[];
  bareSum: D;
  /** Montants qu'une autre lecture de la ligne changerait, avec la différence que cela fait. */
  misread: Extra[];
  /** « TVA 4,00 » ou « Montant TVA 4,00 », sans taux écrit. */
  vatAlone: D[];
  vatTable: boolean;
  /** Lignes de description, sans prix. */
  notes: Set<number>;
  /** Le document parle de remises, ou n'a pas de TVA : un « 10 % » d'article peut en être une. */
  discounts: boolean;
  /** Colonnes du tableau s'il en a une de remises. */
  rateColumns: RateColumns | null;
}
