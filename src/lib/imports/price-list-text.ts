/**
 * Mercuriale en photo ou en PDF (audit ACHATS-001, 13/12/2026) : le texte lu par l'OCR locale (Tesseract, gratuit) est
 * découpé en lignes « référence · désignation · … · prix ». Fonction pure, sans flottant : les prix restent des chaînes
 * décimales. Le prix retenu est le dernier nombre de la ligne écrit avec ses centimes (« 12,50 », « 1 234,00 ») : sur une
 * mercuriale, la dernière colonne chiffrée est le tarif. Une ligne sans prix à centimes est écartée (en-têtes, poids seuls).
 * Ce qui est lu passe ensuite par le même aperçu qu'un fichier Excel : rien n'est enregistré sans validation.
 */
import { D } from "@/lib/finance";
import { parseProductLine, type TextNoteLine } from "@/lib/ocr/delivery-note-text";
import { readFileUnit } from "@/lib/purchasing/file-unit";
import { fileVat } from "@/lib/purchasing/import-vat";
import { MEASURED, NAMED, writtenContent } from "@/lib/purchasing/written-content";
import { MAX_PRICE_LIST_ROWS, PriceListError, normalizeLabel, type PriceList, type PriceListRow } from "./price-list";

const PRICE = /(?<![\w,.])(\d{1,3}(?:[  .]\d{3})+,\d{2}|\d+[.,]\d{2})(?:\s?€)?(?![\w,.]?\d)(?!\s?%)/g;
/** Prix à trois ou quatre décimales (« 9,125 ») : à la virgule seulement, et jamais un poids (« 2,500 kg »). */
const FINE_PRICE = /(?<![\w,.])(\d{1,6},\d{3,4})(?:\s?€)?(?![\w,.]?\d)(?!\s?(?:kg|g|l|cl|ml)\b)(?!\s?%)/gi;
/** Taux écrit sur la ligne : « TVA 5,5 % » partout, « 5,50 % » seul en fin de ligne, « 5,50 » sous une colonne « TVA ». */
const LINE_VAT = /[\s|(]*\bT\.?V\.?A\.?\s*:?\s*(?:à\s*)?(\d{1,2}(?:[.,]\d{1,2})?)\s?%?\)?/i;
const LAST_PERCENT = /(?<=\d[\s€|HT]*\s)(\d{1,2}(?:[.,]\d{1,2})?)\s?%[\s|]*$/;
const LAST_NUMBER = /(?<=\d[\s€|HT]*\s)(\d{1,2}(?:[.,]\d{1,2})?)[\s|]*$/;
/**
 * Lignes sans leur taux de TVA, et ce taux à part : laissé en fin de ligne, « 5,50 » devenait le prix du produit. Sans signe
 * « % », il faut que l'en-tête finisse par « TVA » et que la plupart des lignes finissent par un taux.
 */
function splitVat(lines: readonly string[]): { raw: string; vat: string | null }[] {
  const read = (raw: string, pattern: RegExp) => {
    const m = raw.length <= 1000 ? raw.match(pattern) : null;
    const vat = m ? fileVat(`${m[1]!.replace(/^0+(?=\d)/, "")} %`) : null;
    return m && vat ? { raw: `${raw.slice(0, m.index)}${raw.slice(m.index! + m[0].length)}`, vat } : null;
  };
  const column = lines.some((l) => {
    const h = l.length <= 1000 ? normalizeLabel(l) : "";
    return /\b(prix|tarif|pu)\b.*\btva( %)?$/.test(h);
  });
  const bare = column ? lines.map((l) => read(l, LAST_NUMBER)) : [];
  const priced = lines.filter((l) => /\d[.,]\d{2}/.test(l)).length;
  const useBare = bare.filter(Boolean).length * 2 > priced;
  // « 8,49  10 % » sans le mot TVA nulle part : une remise, peut-être.
  const named = lines.some((l) => l.length <= 1000 && /\bt\.?v\.?a\b/i.test(l));
  return lines.map(
    (raw, i) =>
      read(raw, LINE_VAT) ??
      (named ? read(raw, LAST_PERCENT) : null) ??
      (useBare ? bare[i] : null) ?? { raw, vat: null },
  );
}
/** Nombre en fin de ligne dont la virgule n'a pas été lue (« 849€ » pour « 8,49 € »). */
const LOST_COMMA = /(?<![\w,.])(\d{3,5})(\s?€)?[\s|]*$/;

const normalize = (raw: string): string | null => {
  let s = raw.replace(/[  ]/g, "");
  if (/^\d{1,3}(\.\d{3})+,\d{2}$/.test(s)) s = s.replace(/\./g, "");
  s = s.replace(",", ".");
  return /^\d{1,13}\.\d{2,4}$/.test(s) ? s.replace(/^0+(?=\d)/, "") : null;
};

/** Colonne « Unité » collée à la désignation (« Bavette d'aloyau kg ») : sans elle, le produit n'est pas reconnu par son nom. */
const TRAILING_UNIT = /^(.{3,}\D)\s(kg|pi[èe]ces?|pces?|litres?|unit[ée]s?)$/i;
const splitUnit = (name: string, unit: string | null): { name: string; unit: string | null } => {
  const m = unit ? null : name.match(TRAILING_UNIT);
  return m ? { name: m[1]!.trim(), unit: m[2]! } : { name, unit };
};

/**
 * Ce que la lecture d'un bon de livraison laisse après le nom, et qui en fait partie sur une mercuriale : « Crevettes 16/20 »,
 * « Tomates concassées 4/4 », « Saumon 3/4 kg », « Huîtres n°3 ». Sans lui, deux calibres portaient le même nom et le second
 * était écarté comme un doublon (C03-363).
 */
const SIZE = /^\s?(\d{1,4}\s?[/–-]\s?(\d{1,4}))(?![\d.,/–-])(?:(\s?)(kg|gr?|cl|ml|l|mm|cm)(?![a-zà-ÿ]))?/i;
const NUMBER = /^\s?(\d{1,2})(?![\d.,/])/;
function withSize(raw: string, label: string): { name: string; unit?: string } {
  const line = raw.replace(/\s+/g, " ");
  const at = line.indexOf(label);
  if (at < 0) return { name: label };
  let rest = line.slice(at + label.length);
  if (/\bn°$/i.test(label)) {
    const n = NUMBER.exec(rest);
    return { name: n ? `${label}${n[1]}` : label };
  }
  const m = SIZE.exec(rest);
  if (!m) return { name: label };
  // « 80/85 kg » est un calibre vendu au kilo ; « 3/4 kg », « 200/300 g » disent le poids d'une pièce.
  const own = m[4] && (!/^(?:kg|l)$/i.test(m[4]) || Number(m[2]) <= 15) ? `${m[3]}${m[4]}` : "";
  let name = `${label} ${m[1]!.replace(/\s/g, "")}${own}`;
  rest = rest.slice(m[0].length);
  // « Côte de bœuf 1/2 maturée » : les mots qui suivent, jusqu'à la colonne « Unité ».
  for (let w; (!m[4] || own) && (w = /^\s([a-zà-ÿœ'’-]{3,30})(?=\s)/i.exec(rest)) && !readFileUnit(w[1]);) {
    name += ` ${w[1]}`;
    rest = rest.slice(w[0].length);
  }
  return { name: name.slice(0, 300), ...(m[4] && !own ? { unit: m[4] } : {}) };
}

/** « 12,50 €/kg », « 0,55 € HT / pièce » : l'unité écrite juste après le prix. */
const PRICE_UNIT = /^\s{0,3}(?:€\s{0,3})?(?:HT\s{0,3})?(?:\/|par\s)\s{0,3}((?:\d{1,4}\s?)?[a-zà-ÿ]{1,12})/i;
/** Contenants de plusieurs unités ou d'un poids : leur contenance dit le prix au kilo ou au litre. */
const BOXES = /^(?:cartons?|crt|ct|colis|caisses?|cs|sacs?|seaux?|bidons?|packs?|lots?|f[uû]ts?|bib)$/i;

/** Nombre écrit juste devant une unité (« 6 bouteilles »), précédé ou non de la borne basse d'un calibre. */
const COUNTED = new RegExp(
  `(?<![\\d.,])${NAMED}(\\d{1,6}(?:[.,]\\d{1,4})?\\s?(?:/|-|–|à)\\s?)?(\\d{1,6}(?:[.,]\\d{1,4})?)\\s?([a-zà-ÿ]{1,12})`,
  "gi",
);

/**
 * De quoi le prix est le prix (C19-234, C19-239) : l'unité écrite après lui, sinon la contenance de la ligne, nombre compris.
 * Sans elle, « Vin rouge 75 cl 4,20 € » devenait 4,20 € le centilitre et « Sucre 4 x 5 kg 28,00 € » 28 € le kilo. « Saumon
 * 4/5 kg » est un calibre : le prix reste au kilo.
 */
function pricedUnit(raw: string, pick: Found | undefined, p: TextNoteLine): string | null {
  const own = pick ? PRICE_UNIT.exec(raw.slice(pick.index + pick.raw.length))?.[1] : undefined;
  if (own && readFileUnit(own)) return own;
  // « Steak haché 150g kg 12,50 » : la colonne « Unité » dit de quoi est le prix.
  if (!p.unit && TRAILING_UNIT.test(p.label)) return null;
  // Le nombre lu devant l'unité est parfois le prix lui-même (« Tomates 12,50 kg ») : seul ce qui le précède compte.
  if (!p.unit || MEASURED.test(p.unit)) {
    const content = writtenContent(pick ? raw.slice(0, pick.index) : raw);
    if (content || !p.unit) return content;
    // « Filet 200 g à 300 g » : les grammes du calibre ne sont pas l'unité du prix ; « Safran 12,50 g » si.
    const priced = pick && p.quantity && new D(pick.price).eq(p.quantity);
    return priced || /^(?:k|l)/i.test(p.unit) ? p.unit : null;
  }
  const at = p.quantity
    ? [...raw.matchAll(COUNTED)].find(
        (m) => m[3] === p.unit && m.index !== pick?.index && new D(m[2]!.replace(",", ".")).eq(p.quantity!),
      )
    : undefined;
  if (at && !at[1] && new D(p.quantity!).gt(1)) return `${at[2]} ${p.unit}`;
  // « Lait carton de 6 x 1L » : le carton et ce qu'il contient.
  const inside = BOXES.test(p.unit) ? writtenContent(pick ? raw.slice(0, pick.index) : raw) : null;
  return inside && inside !== "colis" ? `${p.unit} ${inside}` : p.unit;
}

type Found = { index: number; raw: string; price: string };
const readable = (raw: string, pattern: RegExp): Found[] =>
  [...raw.matchAll(pattern)].flatMap((m) => {
    const price = normalize(m[1]!);
    return price === null || /^0\.0+$/.test(price) ? [] : [{ index: m.index ?? 0, raw: m[1]!, price }];
  });

/** Nombre de prix que portent le plus souvent les lignes du document (lignes sans prix exclues) ; 0 si aucune n'en a. */
const usualCount = (counts: number[]): number => {
  const seen = new Map<number, number>();
  for (const n of counts) if (n) seen.set(n, (seen.get(n) ?? 0) + 1);
  return [...seen].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? 0;
};

/** Essais « quantité × prix = montant » au plus : une vraie mercuriale de 5 000 lignes en demande 100 000 environ. */
const MAX_TRIES = 500_000;
/** Texte lu au plus : trois pages de photo ou de PDF en portent moins de 100 000 signes. */
const MAX_TEXT = 1_000_000;

/**
 * Lignes de prix lues dans le texte d'une photo ou d'un PDF de mercuriale. `column` : colonne de prix à lire quand une
 * ligne en porte plusieurs (1 = la plus à gauche) ; par défaut la dernière. Une ligne qui n'a pas cette colonne est gardée
 * sans prix (« illisible » dans l'aperçu), jamais complétée par un autre prix de la ligne.
 */
export function priceRowsFromText(text: string, column?: number): PriceList {
  if (text.length > MAX_TEXT)
    throw new PriceListError("Document trop long à lire : découpez-le en plusieurs fichiers.");
  const rows: PriceListRow[] = [];
  let count = 1;
  // Commun au document : compté par ligne, quelques centaines de longues lignes de nombres figeaient le serveur (C13-169).
  const left = { tries: MAX_TRIES };
  const lines = splitVat(text.split(/\r?\n/)).flatMap(({ raw, vat }, i) => {
    const p = parseProductLine(raw, left);
    return p ? [{ raw, vat, line: i + 1, p, prices: readable(raw, PRICE) }] : [];
  });
  const usual = usualCount(lines.map((l) => l.prices.length));
  for (const { raw, vat, line, p, prices } of lines) {
    let found = prices;
    let lost: string | null = null;
    if (usual && prices.length < usual) {
      // Il manque un prix à cette ligne : un prix fin, puis une virgule perdue. Sans cela, la ligne prenait le prix de la
      // colonne d'à côté (prix public au lieu du net) ou disparaissait sans un mot.
      found = [...prices, ...readable(raw, FINE_PRICE)].sort((a, b) => a.index - b.index);
      const m = found.length < usual ? raw.match(LOST_COMMA) : null;
      if (m && (p.reference || m[2])) lost = m[0].replace(/[\s|]+$/, "");
    }
    if (!found.length && lost === null) continue;
    count = Math.max(count, found.length);
    const pick = column ? found[column - 1] : lost === null ? found[found.length - 1] : undefined;
    const { name, unit } = withSize(raw, p.label);
    rows.push({
      line,
      ref: p.reference,
      ...splitUnit(name, pricedUnit(raw, pick, p) ?? unit ?? null),
      ...(name === p.label ? {} : { shortName: p.label }),
      price: pick?.price ?? null,
      rawPrice: pick?.raw ?? lost ?? "",
      scanned: true,
      ...(vat ? { vat } : {}),
    });
  }
  if (!rows.length)
    throw new PriceListError(
      "Aucun prix lu sur ce document. Reprenez une photo nette, bien à plat, ou déposez le fichier Excel du fournisseur.",
    );
  if (rows.length > MAX_PRICE_LIST_ROWS) throw new PriceListError(`Trop de lignes (maximum ${MAX_PRICE_LIST_ROWS}).`);
  return {
    rows,
    headerLine: 0,
    columns: { ref: "Référence (lue)", name: "Désignation (lue)", price: "Prix (lu)", unit: null },
    ...(count > 1 ? { priceColumns: { count, chosen: column && column <= count ? column : count } } : {}),
  };
}

/**
 * Fournisseur d'une mercuriale déposée sans le choisir (Mercuriales › Importer) : son nom, comparé sans accents ni
 * majuscules, dans le nom du fichier ou dans le document. Le nom le plus long l'emporte (« Metro Cash » avant « Metro ») ;
 * deux fournisseurs de même longueur trouvés, ou aucun : null, l'utilisateur choisit.
 */
export function recognizeSupplier<T extends { id: string; name: string }>(
  suppliers: T[],
  fileName: string,
  text: string,
): T | null {
  const hay = ` ${normalizeLabel(`${fileName.replace(/[._-]+/g, " ")} ${text}`)} `;
  const hits = suppliers
    .map((s) => ({ s, n: normalizeLabel(s.name) }))
    .filter((x) => x.n.length >= 3 && hay.includes(` ${x.n} `))
    .sort((a, b) => b.n.length - a.n.length);
  if (!hits.length || (hits[1] && hits[1].n.length === hits[0]!.n.length)) return null;
  return hits[0]!.s;
}

/** Nombre de prix lus dans un texte : départage deux lectures du même document (0 si rien n'est lisible). */
export function priceCount(text: string): number {
  try {
    return priceRowsFromText(text).rows.filter((r) => r.price !== null).length;
  } catch {
    return 0;
  }
}
