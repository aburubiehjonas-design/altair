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
  /** Le papier s'annonce comme un devis sans jamais parler de facture, ou l'inverse ; null dans le doute (C06-470). */
  paper: "devis" | "facture" | null;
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
 * « Total 120,00 € TTC », « 100,00 € HT » : le libellé suit le montant (C06-480). La ligne du total, sinon le seul montant écrit
 * ainsi : le prix d'une pièce ou de l'heure ne passe pas pour celui de la facture.
 */
const UNIT = /horaire|\bheure|\btaux\b|unitaire|\bp\.?u\b|d[ée]placement/iu;
function amountBefore(text: string, label: string): string | null {
  const all = [
    ...text.matchAll(
      new RegExp(
        String.raw`(?<![\d.,])${AMOUNT}(?: ?(?:€|euros?|EUR))? ?${label}\b(?! ?\/| ?par\b| ?l['’]heure)`,
        "giu",
      ),
    ),
  ]
    .map((m) => {
      const line = text.slice(text.lastIndexOf("\n", m.index) + 1, m.index);
      return {
        v: parseFrenchAmount(m[1]!),
        total: /\b(?:total|montant|net|somme|prix)\b/iu.test(line),
        unit: UNIT.test(line),
      };
    })
    .filter((a) => !a.unit);
  const totals = all.filter((a) => a.total);
  if (totals.length) return totals.at(-1)!.v;
  return new Set(all.map((a) => a.v)).size === 1 ? all[0]!.v : null;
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
  if (byRate.size) return [...byRate.values()].reduce(sum);
  // « TVA 90,00 » sans son taux ; « TVA 20,00 % » seul n'est pas un montant.
  const alone = [
    ...text.matchAll(/^ ?t\.?v\.?a\.?(?: ?:)?(?: ?(?:EUR\b|€))? ?(\d[\d .\u00a0\u202f]{0,14}[.,]\d{2})(?!\d| ?%)/gimu),
  ];
  return alone.length === 1 ? parseFrenchAmount(alone[0]![1]!) : null;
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

/** Un libellé de total dans la ligne de titres d'un petit tableau. */
const HEAD_LABEL =
  /(?:(?:sous[- ]?total|total|montants?|base|prix)\s+(?:de\s+la\s+|net\s+|total\s+)?)?(?:net\s+)?(?:h\.?\s?t|t\.?\s?v\.?\s?a(?:\.?\s*\(?\d{1,2}(?:[.,]\d{1,2})?\s*%\)?)?|t\.?\s?t\.?\s?c)(?![\p{L}])\.?|(?:net|reste|montant|total|solde)\s+[àa]\s+(?:payer|r[ée]gler)|acomptes?(?:\s+vers[ée]s?)?|remises?(?![\p{L}])/giu;
const HEAD_AMOUNT = /(?:€\s*)?(?<![\d.,])\d{1,3}(?:(?:[ .\u00a0\u202f]\d{3})+|\d*)[.,]\d{2}(?!\d)\s*(?:€|EUR\b)?/giu;
/**
 * « Total HT | TVA | Total TTC » sur une ligne, les montants en dessous : le dernier titre prenait le premier montant, et le prix
 * HT devenait le TTC (C06-477). Chaque titre retrouve le sien ; si les comptes diffèrent, ces titres ne servent pas.
 */
function pairHeadings(text: string): string {
  const lines = text.split("\n");
  /** Morceaux de la ligne quand elle n'est faite que d'eux. */
  const only = (l: string | undefined, re: RegExp): string[] => {
    if (!l || l.length > 200) return [];
    const parts = [...l.matchAll(re)].map((m) => m[0].trim());
    return parts.length >= 2 && !/[\p{L}\d%]/u.test(l.replace(re, " ")) ? parts : [];
  };
  return lines
    .map((l, i) => {
      const labels = only(l, HEAD_LABEL);
      if (!labels.length) return l;
      const amounts = only(lines[i + 1], HEAD_AMOUNT);
      // Une seconde ligne de montants : un récapitulatif par taux, pas les totaux.
      const several = only(lines[i + 2], HEAD_AMOUNT).length > 0;
      return amounts.length === labels.length && !several ? labels.map((t, k) => `${t} ${amounts[k]}`).join("\n") : "";
    })
    .join("\n");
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

const MOIS =
  "janvier|f[ée]vrier|mars|avril|mai|juin|juillet|ao[uû]t|septembre|octobre|novembre|d[ée]cembre|janv|f[ée]vr?|avr|juil|sept?|oct|nov|d[ée]c";
const MOIS_COURTS = ["jan", "fev", "mar", "avr", "mai", "juin", "juil", "aou", "sep", "oct", "nov", "dec"];
/** « 3 décembre 2026 » et « 2026-12-03 » deviennent « 03/12/2026 » : une seule écriture à lire ensuite. */
const datesEnChiffres = (text: string): string =>
  text
    .replace(
      new RegExp(String.raw`\b(\d{1,2})(?:er)?\s+(${MOIS})\.?\s+(\d{4})\b`, "giu"),
      (_, d: string, m: string, y: string) => {
        const mois = m
          .toLowerCase()
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "");
        const n = MOIS_COURTS.findIndex((x) => mois.startsWith(x)) + 1;
        return `${d.padStart(2, "0")}/${String(n).padStart(2, "0")}/${y}`;
      },
    )
    .replace(/\b(20\d{2})-(\d{2})-(\d{2})\b/g, "$3/$2/$1");

const DATE_DITE = String.raw`(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4}|\d{2})(?!\d)`;
/** Le jour du paiement ou de la fin de validité n'est jamais la date de la pièce. */
const AUTRE_JOUR =
  /[ée]ch[ée]ance|valable|validit[ée]|jusqu|avant\s+le|limite|r[èe]glement|r[ée]gl[ée]e?s?|paiement|pay[ée]e?s?|encaiss|payable|garantie/iu;
/** Un jour de travail, de commande ou de livraison : seulement faute de mieux. */
const JOUR_DE_TRAVAIL = /intervention|commande|livraison|devis\s|bon\s|rendez/iu;

/**
 * Date de la facture ou du devis : écrite à côté de son mot, sinon la première qui n'est pas une échéance. « Échéance
 * 31/01/2027 » avant « Émise le 28/12/2026 » datait la facture du jour où elle devait être payée (C06-467).
 */
function readDate(input: string): string | null {
  const text = datesEnChiffres(input);
  const iso = (m: RegExpMatchArray | null) => (m ? isoFromFr(m[1]!, m[2]!, m[3]!) : null);
  const labelled = iso(
    text.match(
      new RegExp(
        String.raw`(?:\bdate(?:\s*(?:de\s*(?:la\s*)?|du\s*)?(?:facture|devis|facturation|d['’][ée]mission|d['’][ée]dition))?|[ée](?:mis|tabli)e?\s+le|factur[ée]e?\s+le|fait\s+[^\d\n]{0,40}\ble)\s*:?\s*${DATE_DITE}`,
        "iu",
      ),
    ),
  );
  if (labelled) return labelled;
  let working: string | null = null;
  for (const m of text.matchAll(/\b(\d{1,2})[/.](\d{1,2})[/.](\d{4})\b/gu)) {
    const lines = text.slice(Math.max(0, m.index - 80), m.index).split("\n");
    // Une date plus tôt sur la ligne a son propre mot ; seule sur sa ligne, son mot est juste au-dessus (C06-473).
    const same = lines.pop()!.split(/\d/).at(-1)!;
    const above = lines.findLast((l) => l.trim()) ?? "";
    const before = /\p{L}/u.test(same) || /\d/.test(above) ? same : above;
    const day = iso(m);
    if (!day || AUTRE_JOUR.test(before)) continue;
    if (!JOUR_DE_TRAVAIL.test(before) || /devis\s*n/iu.test(before)) return day;
    working ??= day;
  }
  return working;
}

const REFERENCE = String.raw`([A-Z0-9][A-Z0-9\-/_.]{0,30})`;
/** « Facture n° F-12 », « N° de facture : 2026-044 », « FACTURE F-2026-113 » ; toujours un chiffre, jamais une date. */
function readNumber(text: string): string | null {
  const found = (re: string, ok: (ref: string) => boolean = () => true) => {
    for (const m of text.matchAll(new RegExp(re, "giu"))) {
      const ref = m[1]!.replace(/[.\-/_]+$/, "");
      if (/\d/.test(ref) && !/^\d{1,2}[/.]\d{1,2}[/.]\d{2,4}$/.test(ref) && ok(ref)) return ref;
    }
    return null;
  };
  const N = String.raw`(?:n\s*[°ºo]\.?|num[ée]ro|no\.?|#)`;
  return (
    found(String.raw`(?:facture|devis|invoice)\s*${N}\s*:?\s*${REFERENCE}`) ??
    found(String.raw`${N}\s*(?:de\s*(?:la\s*)?|du\s*)?(?:facture|devis|pi[èe]ce)\s*:?\s*${REFERENCE}`) ??
    // Sans « n° » : une référence se reconnaît à ses lettres, à son tiret ou à sa longueur, pas « Facture 2026 ».
    found(
      String.raw`\b(?:facture|devis)[ \t]*:?[ \t]*${REFERENCE}(?=\s|$)`,
      (x) => /[A-Z\-/_]/iu.test(x) || /^\d{5,}$/.test(x),
    )
  );
}

/** Auto-entrepreneur en franchise de TVA, ou TVA payée par le client : le prix HT est le prix à payer (C06-468). */
const SANS_TVA =
  /t\.?v\.?a\.?\s+non\s+applicable|\b293\s*-?\s*B\b|franchise\s+(?:en\s+base\s+)?de\s+t\.?v\.?a|autoliquidation/iu;
function withoutVat(text: string, ht: string | null, vat: string | null, ttc: string | null) {
  if (!SANS_TVA.test(text) || (vat !== null && !toDecimal(vat, "Montant").isZero())) return null;
  // « Total : 250,00 € » tout court suffit alors : il n'y a qu'un seul prix.
  const price = ht ?? ttc ?? lastAmountAfter(text, String.raw`(?<=^|\n)\s*(?:montant\s+)?total(?:\s+g[ée]n[ée]ral)?`);
  if (!price || (ht && ttc && !close(ht, ttc))) return null;
  return { totalHt: price, totalVat: "0.00", totalTtc: price };
}

/** « Devis n° D-42 » en tête d'un papier qui ne dit jamais « facture » est un devis ; et l'inverse. */
function paperOf(input: string): ReadDocument["paper"] {
  const says = (w: string) => new RegExp(String.raw`\b${w}`, "iu").test(input);
  const head = input
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 15);
  for (const [w, other] of [
    ["devis", "factur"],
    ["facture", "devis"],
  ] as const)
    if (!says(other) && head.some((l) => new RegExp(String.raw`^${w}\b`, "iu").test(l))) return w;
  return null;
}

/** Première ligne du papier qui peut être un nom, pas « Facture n° F12 » ni une adresse électronique. */
const PAS_UN_NOM =
  /^(?:facture|devis|avoir|invoice|date|page|n\s*[°º]|client|t[ée]l|siret|siren|original|duplicata|[ée]mis|montant|(?:sous[-\s]?)?total|t\.?v\.?a\.?(?=\s*(?:[(\d:à]|sur|non|intra|$))|net(?=\s*(?:[\d:]|[àa]\s|h\.?t|t\.?t|imposable|$))|base(?=\s*(?:[\d:]|h\.?t|t\.?v|imposable|$))|reste(?=\s*(?:[\d:]|[àa]\s|d[ûu]|$))|acompte(?=\s*(?:[\d:]|vers|re[çc]u|pay|d[ée]j|de\s*\d|$))|le\s+\d|d[ée]signation|r[ée]f[ée]rence)(?![\p{L}])|@|www\./iu;

/** Montants, numéro, date et SIRET lus dans le texte d'un devis ou d'une facture. */
export function parseInvoiceText(input: string): ReadDocument {
  // Suites de lignes vides réduites et longueur bornée : le texte vient d'un PDF ou d'une photo envoyés (C13-031).
  const text = pairColumns(
    pairHeadings(
      input
        .slice(0, 200_000)
        .replace(/\r/g, "")
        .replace(/[ \t]+/g, " ")
        .replace(/\s{4,}/g, "\n\n"),
    ),
  );
  const labelledHt = lastAmountAfter(
    text,
    String.raw`(?:total|montant|base)\s*(?:g[ée]n[ée]ral\s*)?(?:net\s*)?h\.?t\.?(?!\w)(?:\s*(?:net|remis[ée]|apr[èe]s\s*remise))?|\bnet\s*h\.?t\.?(?!\w)|total\s*hors\s*taxes?|sous[-\s]?total\s*h\.?t\.?`,
  );
  const totalHt = labelledHt ?? amountBefore(text, "h\\.?t");
  const totalVat = readVat(text);
  const fullTtc = lastAmountAfter(
    text,
    String.raw`total\s*(?:g[ée]n[ée]ral\s*)?t\.?t\.?c\.?|montant\s*t\.?t\.?c\.?|\bnet\s*t\.?t\.?c\.?|total\s*toutes\s*taxes\s*comprises`,
  );
  // « Net à payer » est le total, sauf quand un acompte en est déjà déduit : le prix de la réparation ne baisse pas parce
  // qu'une partie est déjà payée, et une facture soldée (0,00 €) n'est pas gratuite (C06-123). « Reste à payer » n'est jamais lu.
  const net = lastAmountAfter(
    text,
    String.raw`(?:net|total|montant|somme)\s*(?:total\s*)?(?:[àa]\s*(?:payer|r[ée]gler)|d[ûu]e?(?![\p{L}]))(?:\s*t\.?t\.?c\.?)?`,
  );
  const netIsTotal =
    net !== null &&
    (totalHt && totalVat
      ? close(sum(totalHt, totalVat), net)
      : totalHt
        ? toDecimal(net, "Montant").gte(toDecimal(totalHt, "Montant"))
        : toDecimal(net, "Montant").gt("0") && !/acompte|d[ée]j[àa]\s*(?:r[ée]gl|pay|vers)/iu.test(text));
  const totalTtc = fullTtc ?? (netIsTotal ? net : null) ?? amountBefore(text, "t\\.?t\\.?c");
  const exempt = withoutVat(text, totalHt, totalVat, totalTtc);
  const siret = text.match(/\b(\d{3}\s?\d{3}\s?\d{3}\s?\d{5})\b/u)?.[1]?.replace(/\s/g, "") ?? null;
  const firstLine =
    input
      .split(/\n/)
      // « Froid Fictif     FACTURE » : deux blocs sur la même ligne, le nom est le premier.
      .map((l) => l.trim().split(/ {2,}|\t/)[0]!)
      .find((l) => /[a-z]{3}/i.test(l) && !PAS_UN_NOM.test(l)) ?? null;
  const title = text.search(/\bavoir\s*(?:n\s*[°ºo]|num[ée]ro|#)/iu);
  const invoiceTitle = text.search(/\bfacture\s*(?:n\s*[°ºo]|num[ée]ro|#)/iu);
  return finish({
    method: "texte",
    creditNote:
      (title >= 0 && (invoiceTitle < 0 || title < invoiceTitle)) ||
      /(?:total|montant)\s*t\.?t\.?c\.?\s*:?\s*[-−]\s*\d/iu.test(text),
    paper: paperOf(input),
    number: readNumber(text),
    date: readDate(text),
    seller: firstLine && firstLine.length <= 80 && input.includes("\n") ? firstLine : null,
    siret,
    totalHt,
    totalVat,
    totalTtc,
    ...exempt,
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
    // 381, 261 et 396 : codes officiels d'un avoir ; ses montants y sont écrits positifs.
    creditNote: ["381", "261", "396"].includes(tag(xml, "TypeCode", "ExchangedDocument") ?? ""),
    paper: "facture",
    number: tag(xml, "ID", "ExchangedDocument"),
    date,
    seller: sellerBlock ? tag(sellerBlock, "Name") : null,
    siret: siretRaw,
    totalHt: amt(tag(xml, "TaxBasisTotalAmount")),
    totalVat: amt(tag(xml, "TaxTotalAmount")),
    totalTtc: amt(tag(xml, "GrandTotalAmount")),
  });
}
