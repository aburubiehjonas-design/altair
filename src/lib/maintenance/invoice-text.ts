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
  const re = new RegExp(String.raw`(?:${labels})\s*(?:\(?\s*(?:EUR|€)\s*\)?)?\s*[:=]?\s*(?:€\s*)?${AMOUNT}`, "giu");
  let found: string | null = null;
  for (const m of text.matchAll(re)) {
    const v = parseFrenchAmount(m[1]!);
    if (v !== null) found = v;
  }
  return found;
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
  const text = input
    .slice(0, 200_000)
    .replace(/\r/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\s{4,}/g, "\n\n");
  const totalTtc = lastAmountAfter(
    text,
    String.raw`total\s*t\.?t\.?c\.?|montant\s*t\.?t\.?c\.?|net\s*[àa]\s*payer|total\s*[àa]\s*payer|reste\s*[àa]\s*payer|total\s*toutes\s*taxes\s*comprises`,
  );
  const totalHt = lastAmountAfter(
    text,
    String.raw`total\s*h\.?t\.?(?!\w)|montant\s*h\.?t\.?(?!\w)|total\s*hors\s*taxes?|sous[-\s]?total\s*h\.?t\.?|base\s*h\.?t\.?(?!\w)`,
  );
  const totalVat = lastAmountAfter(
    text,
    String.raw`total\s*t\.?v\.?a\.?|montant\s*t\.?v\.?a\.?|t\.?v\.?a\.?\s*(?:\d{1,2}(?:[.,]\d{1,2})?\s*%)`,
  );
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
  return finish({
    method: "texte",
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
    number: tag(xml, "ID", "ExchangedDocument"),
    date,
    seller: sellerBlock ? tag(sellerBlock, "Name") : null,
    siret: siretRaw,
    totalHt: amt(tag(xml, "TaxBasisTotalAmount")),
    totalVat: amt(tag(xml, "TaxTotalAmount")),
    totalTtc: amt(tag(xml, "GrandTotalAmount")),
  });
}
