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
  tva: /\b(t\.?v\.?a\.?|vat)\b/i,
  du: /\b(net\s+[àa]\s+payer|total\s+[àa]\s+payer|reste\s+[àa]\s+payer|solde\s+(?:d[ûu]|[àa]\s+payer))/i,
};
/** Ce qui s'ajoute ou se retranche entre les lignes et les totaux d'une facture. */
export const LESS =
  /\b(remise|rabais|ristourne|escompte|acompte|arrhes|avoir|avance|d[ée]j[àa]\s+(?:r[ée]gl|pay|vers))/i;
export const MORE =
  /\b(frais|port|livraison|transport|participation|[ée]co[- ]?(?:contribution|participation|taxe)|consignes?|emballages?|droits|accises?|vignette|s[ée]curit[ée]\s+sociale|timbre|gazole|surcharge)\b/i;
/** « TVA 4,00 », « Montant de la TVA : 4,00 € » : rien d'autre sur la ligne, sinon ce n'est pas un montant de TVA. */
export const VAT_ALONE =
  /^(?:dont\s+|montant\s+(?:de\s+(?:la\s+)?)?)?t\.?v\.?a\.?\s*:?\s*[-−]?\d[\d\s.,]*[.,]\d{2}\s*(?:€|EUR)?$/i;
export const NO_VAT = /tva\s+non\s+applicable|293\s*B|exon[ée]r|autoliquidation/i;

/** Déjà versé : doit manquer au net à payer. */
export const PAID = /\b(acompte|arrhes|avance|d[ée]j[àa]\s+(?:r[ée]gl|pay|vers))/i;

/** Montant d'information : ni un article, ni un forfait. Écrit sans accent, la lecture les perd souvent. */
const NOT_SOLD =
  /total|\bs ?tot|\breport(?:er|s)?\b|\breste\b|\bsolde|encours|cumul|anterieur|precedent|\bregle|\bpaye|\brecu\b|echeance|\brappel|\bdont\b|\bbase\b|poids|volume|\bkg\b|\bbrut|\bnet\b|colis|palette|\bnombre|capital|plafond|\bvaleur|conseille|\bmontant|\bht\b|\bttc\b/;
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

export type Matched = { q: D; pu: D; discount: D | null; amount: D };
export const VAT_RATES = ["20", "10", "5.5", "2.1", "0"].map((x) => toDecimal(x));

/** Même recherche quand la dernière colonne porte le taux ou le code de TVA, après le montant. */
export function matchBeforeVat(line: string, nums: { raw: string; value: D }[], left: TriesLeft): Matched | null {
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
export function matchPlainDiscount(line: string, nums: { raw: string; value: D }[], left: TriesLeft): Matched | null {
  if (nums.length > 12) return null;
  for (let i = nums.length - 2; i > 0; i--) {
    const { raw, value } = nums[i]!;
    if (!/^\d{1,2}(?:[.,]\d)?$/.test(raw) || value.isZero()) continue;
    const others = nums.filter((_, k) => k !== i);
    const found = matchLine(line, others, left, [value]);
    if (found?.discount) return found;
  }
  return null;
}

/** Cherche quantité × prix unitaire (avec ou sans la remise en % lue sur la ligne) = dernier nombre de la ligne. */
export function matchLine(
  line: string,
  nums: { raw: string; value: D }[],
  left: TriesLeft,
  rates?: D[],
): Matched | null {
  if (nums.length < 3 || nums.length > MAX_LINE_NUMBERS) return null;
  const amount = nums[nums.length - 1]!.value;
  const before = nums.slice(0, -1);
  // « Crème 30 % » porte un taux dans son nom, et la TVA suit souvent la remise : chacun est essayé, les derniers d'abord.
  const read = [...line.matchAll(PERCENTS)].slice(-4).reverse();
  const written = read.flatMap((m) => parseFrenchAmount(m[1]!) ?? []).map((v) => toDecimal(v));
  const discounts: (D | null)[] = [null, ...(rates ?? written)];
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
        if (q.isZero() || pu.isZero()) continue;
        let total = q.times(pu);
        if (discount) total = total.times(toDecimal(100).minus(discount)).dividedBy(100);
        // Avoir : le signe est tantôt sur la quantité, tantôt sur le montant seul.
        if (close(total.abs().toDecimalPlaces(2), amount.abs())) return { q, pu, discount, amount };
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
  /** Le document parle de remises, ou n'a pas de TVA : un « 10 % » d'article peut en être une. */
  discounts: boolean;
  /** Le tableau a une colonne de remises. */
  discountColumn: boolean;
}
