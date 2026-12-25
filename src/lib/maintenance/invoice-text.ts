/**
 * Lecture des montants d'un devis ou d'une facture de réparation à partir de son texte (PDF produit par un logiciel)
 * ou de sa facture électronique Factur-X intégrée. Règles fixes, sans IA ni service externe : rien n'est deviné.
 * Un montant non trouvé reste null (« Donnée manquante ») ; un total TTC n'est calculé que si HT et TVA sont lus.
 * Montants rendus en chaînes décimales à 2 chiffres (jamais de flottant).
 */
import { contenuDe } from "@/lib/files/balises";
import { euroCents } from "@/lib/format/nombre-saisi";
import { toDecimal } from "@/lib/finance";

export interface ReadDocument {
  /** facturx : facture électronique (XML intégré au PDF), texte : texte du PDF. */
  method: "facturx" | "texte";
  number: string | null;
  /** AAAA-MM-JJ. */
  date: string | null;
  seller: string | null;
  siret: string | null;
  totalHt: string | null;
  totalVat: string | null;
  totalTtc: string | null;
  /** TTC calculé (HT + TVA lus) plutôt que lu. */
  ttcComputed: boolean;
  /** HT + TVA = TTC à 2 centimes près (null si un des trois manque). */
  consistent: boolean | null;
  /** Avoir (remboursement), pas une facture : ses montants ne sont pas une dépense (C06-126). */
  creditNote: boolean;
}

const AMOUNT = String.raw`(\d{1,3}(?:[ .  ]\d{3})+(?:,\d{1,2})?|\d{1,3}(?:,\d{3})+\.\d{1,2}|\d+(?:[.,]\d{1,2})?)`;

/** « 1 234,56 », « 1.234,56 », « 1,234.56 », « 1234.5 » → « 1234.56 » / « 1234.50 » ; null si illisible. */
export function parseFrenchAmount(raw: string): string | null {
  let s = euroCents(raw).replace(/[\s  €]/g, "");
  if (!s) return null;
  if (/^\d{1,3}(,\d{3})+\.\d{1,2}$/.test(s))
    s = s.replace(/,/g, ""); // 1,234.56
  else if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s))
    s = s.replace(/\./g, "").replace(",", "."); // 1.234,56
  else s = s.replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  try {
    return toDecimal(s, "Montant").toDecimalPlaces(2).toFixed(2);
  } catch {
    return null;
  }
}

const isoFromFr = (d: string, m: string, y: string): string | null => {
  const yyyy = y.length === 2 ? `20${y}` : y;
  const iso = `${yyyy}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  const t = Date.parse(`${iso}T00:00:00Z`);
  return Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== iso ? null : iso;
};

/** Dernier montant trouvé après l'un des libellés (les totaux sont en bas du document). */
function lastAmountAfter(text: string, labels: string): string | null {
  const re = new RegExp(
    String.raw`(?:${labels})\s*(?:\(?\s*(?:en\s+)?(?:euros?|EUR|€)\s*\)?)?\s*[:=]?\s*(?:€\s*)?${AMOUNT}`,
    "giu",
  );
  let found: string | null = null;
  for (const m of text.matchAll(re)) {
    const v = parseFrenchAmount(m[1]!);
    if (v !== null) found = v;
  }
  return found;
}

/**
 * TVA du document : le total s'il est écrit, sinon la somme des taux (C06-124). « TVA 20 % 100,00 20,00 » donne la base puis
 * la taxe : la taxe est toujours le plus petit des deux. Un taux répété (détail puis récapitulatif) compte une fois.
 */
function readVat(text: string): string | null {
  const total = lastAmountAfter(
    text,
    String.raw`total\s*(?:de\s*la\s*)?t\.?v\.?a\.?|montant\s*(?:de\s*la\s*)?t\.?v\.?a\.?`,
  );
  if (total) return total;
  const re = new RegExp(
    String.raw`t\.?v\.?a\.?\s*(?:à\s*)?\(?\s*(\d{1,2}(?:[.,]\d{1,2})?)\s*%\s*\)?\s*(?:sur\s*)?:?\s*${AMOUNT}(?:[ \t]*€)?(?:[ \t]+${AMOUNT}(?![\d%]|[ \t]*%))?`,
    "giu",
  );
  const byRate = new Map<string, string>();
  for (const m of text.matchAll(re)) {
    const rate = parseFrenchAmount(m[1]!);
    const [a, b] = [parseFrenchAmount(m[2]!), m[3] ? parseFrenchAmount(m[3]) : null];
    if (!rate || !a) continue;
    byRate.set(rate, b && toDecimal(b, "Montant").lt(toDecimal(a, "Montant")) ? b : a);
  }
  return byRate.size ? [...byRate.values()].reduce(sum) : null;
}

const TOTAL_LABEL =
  /^(?:(?:sous[-\s]?)?total|montant|net|reste|base|t\.?v\.?a)\b[^\d\n]{0,40}(?:\d{1,2}(?:[.,]\d{1,2})?\s*%\s*\)?)?\s*:?$/iu;
const AMOUNT_LINE = new RegExp(String.raw`^(?:€\s*)?-?\s*${AMOUNT}\s*(?:€|EUR)?$`, "iu");

/**
 * Certains logiciels écrivent d'abord tous les libellés, puis tous les montants : « Total TTC » précédait alors le montant
 * HT et le prenait (C06-125). Chaque libellé retrouve le sien ; si les comptes diffèrent, rien n'est lu.
 */
function pairColumns(text: string): string {
  const lines = text.split("\n").map((l) => l.trim());
  const out: string[] = [];
  for (let i = 0; i < lines.length;) {
    let a = i;
    while (a < lines.length && TOTAL_LABEL.test(lines[a]!)) a++;
    let b = a;
    // Sans deux libellés d'abord, les montants qui suivent ne servent pas : les relire à chaque ligne prenait 8 s (C13-106).
    if (a - i >= 2) while (b < lines.length && AMOUNT_LINE.test(lines[b]!)) b++;
    if (a - i < 2 || b === a) {
      // Tout le groupe avance d'un coup : un document fait de milliers de « Total » reste rapide.
      const next = Math.max(a, i + 1);
      out.push(...lines.slice(i, next));
      i = next;
      continue;
    }
    if (b - a === a - i) for (let k = i; k < a; k++) out.push(`${lines[k]} ${lines[a + k - i]}`);
    i = b;
  }
  return out.join("\n");
}

const sum = (a: string, b: string) => toDecimal(a, "Montant").plus(toDecimal(b, "Montant")).toFixed(2);
const close = (a: string, b: string) => toDecimal(a, "Montant").minus(toDecimal(b, "Montant")).abs().lte("0.02");

function finish(base: Omit<ReadDocument, "ttcComputed" | "consistent">): ReadDocument {
  let { totalTtc } = base;
  let ttcComputed = false;
  if (!totalTtc && base.totalHt && base.totalVat) {
    totalTtc = sum(base.totalHt, base.totalVat);
    ttcComputed = true;
  }
  const consistent =
    base.totalHt && base.totalVat && totalTtc ? close(sum(base.totalHt, base.totalVat), totalTtc) : null;
  return { ...base, totalTtc, ttcComputed, consistent };
}

/** Montants, numéro, date et SIRET lus dans le texte d'un devis ou d'une facture. */
export function parseInvoiceText(input: string): ReadDocument {
  // Suites de lignes vides réduites et longueur bornée : le texte vient d'un PDF ou d'une photo envoyés (C13-031).
  const text = pairColumns(
    input
      .slice(0, 200_000)
      .replace(/\r/g, "")
      .replace(/[ \t]+/g, " ")
      .replace(/\s{4,}/g, "\n\n"),
  );
  const totalHt = lastAmountAfter(
    text,
    String.raw`total\s*h\.?t\.?(?!\w)|montant\s*h\.?t\.?(?!\w)|total\s*hors\s*taxes?|sous[-\s]?total\s*h\.?t\.?|base\s*h\.?t\.?(?!\w)`,
  );
  const totalVat = readVat(text);
  const fullTtc = lastAmountAfter(
    text,
    String.raw`total\s*t\.?t\.?c\.?|montant\s*t\.?t\.?c\.?|total\s*toutes\s*taxes\s*comprises`,
  );
  // « Net à payer » est le total, sauf quand un acompte en est déjà déduit : le prix de la réparation ne baisse pas parce
  // qu'une partie est déjà payée, et une facture soldée (0,00 €) n'est pas gratuite (C06-123). « Reste à payer » n'est jamais lu.
  const net = lastAmountAfter(text, String.raw`(?:net|total)\s*[àa]\s*payer(?:\s*t\.?t\.?c\.?)?`);
  const netIsTotal =
    net !== null &&
    (totalHt && totalVat
      ? close(sum(totalHt, totalVat), net)
      : totalHt
        ? toDecimal(net, "Montant").gte(toDecimal(totalHt, "Montant"))
        : toDecimal(net, "Montant").gt("0") && !/acompte|d[ée]j[àa]\s*(?:r[ée]gl|pay|vers)/iu.test(text));
  const totalTtc = fullTtc ?? (netIsTotal ? net : null);
  const num = text.match(
    /(?:facture|devis|invoice)\s*(?:n\s*[°ºo]\.?|num[ée]ro|no\.?|#)\s*:?\s*([A-Z0-9][A-Z0-9\-/_.]{1,30})/iu,
  );
  const dated =
    text.match(
      /date(?:\s*(?:de\s*(?:la\s*)?)?(?:facture|devis|d'[ée]mission|d'[ée]dition))?\s*:?\s*(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})/iu,
    ) ?? text.match(/\b(\d{1,2})[/.](\d{1,2})[/.](\d{4})\b/u);
  const siret = text.match(/\b(\d{3}\s?\d{3}\s?\d{3}\s?\d{5})\b/u)?.[1]?.replace(/\s/g, "") ?? null;
  const firstLine =
    input
      .split(/\n/)
      .map((l) => l.trim())
      .find((l) => /[a-z]{3}/i.test(l)) ?? null;
  const title = text.search(/\bavoir\s*(?:n\s*[°ºo]|num[ée]ro|#)/iu);
  const invoiceTitle = text.search(/\bfacture\s*(?:n\s*[°ºo]|num[ée]ro|#)/iu);
  return finish({
    method: "texte",
    creditNote:
      (title >= 0 && (invoiceTitle < 0 || title < invoiceTitle)) ||
      /(?:total|montant)\s*t\.?t\.?c\.?\s*:?\s*[-−]\s*\d/iu.test(text),
    number: num?.[1]?.replace(/[.\-/]+$/, "") ?? null,
    date: dated ? isoFromFr(dated[1]!, dated[2]!, dated[3]!) : null,
    seller: firstLine && firstLine.length <= 80 && input.includes("\n") ? firstLine : null,
    siret,
    totalHt,
    totalVat,
    totalTtc,
  });
}

/** Valeur d'une balise XML (préfixe d'espace de noms quelconque), décodée simplement. */
function tag(xml: string, name: string, within?: string): string | null {
  const scope = within ? contenuDe(xml, within, true) : xml;
  if (scope === null) return null;
  const c = contenuDe(scope, name, true);
  return c !== null && !c.includes("<")
    ? c
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .trim() || null
    : null;
}

/** Facture électronique Factur-X / ZUGFeRD (CII) : totaux, numéro, date, vendeur. null si ce n'en est pas une. */
export function parseFacturX(xml: string): ReadDocument | null {
  if (!/CrossIndustryInvoice/u.test(xml)) return null;
  const amt = (v: string | null) => (v ? parseFrenchAmount(v) : null);
  const d = tag(xml, "DateTimeString", "IssueDateTime");
  const date = d && /^\d{8}$/.test(d) ? isoFromFr(d.slice(6, 8), d.slice(4, 6), d.slice(0, 4)) : null;
  const sellerBlock = contenuDe(xml, "SellerTradeParty", true) ?? "";
  const siretRaw = sellerBlock.match(/<(?:\w+:)?ID\b[^>]*schemeID="0002"[^>]*>(\d{14})</u)?.[1] ?? null;
  return finish({
    method: "facturx",
    // 381 : code officiel d'un avoir ; ses montants y sont écrits positifs.
    creditNote: tag(xml, "TypeCode", "ExchangedDocument") === "381",
    number: tag(xml, "ID", "ExchangedDocument"),
    date,
    seller: sellerBlock ? tag(sellerBlock, "Name") : null,
    siret: siretRaw,
    totalHt: amt(tag(xml, "TaxBasisTotalAmount")),
    totalVat: amt(tag(xml, "TaxTotalAmount")),
    totalTtc: amt(tag(xml, "GrandTotalAmount")),
  });
}
