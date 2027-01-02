/**
 * Lecture d'un fichier d'inventaire (V2 §10) : Excel (.xlsx), CSV ou PDF (texte, pas une photo).
 * Aucun format n'est supposé : on cherche, dans les premières lignes, un en-tête avec une colonne désignation (ou référence)
 * et une colonne quantité. Unité, catégorie et prix unitaire sont lus s'ils existent. Sans en-tête (PDF le plus souvent),
 * chaque ligne « libellé … quantité [unité] » est reconnue.
 */
import { D } from "@/lib/finance";
import { readFileUnit } from "@/lib/purchasing/file-unit";
import {
  PriceListError,
  dotThousands,
  fractionCell,
  isNewer,
  isTotalRow,
  normalizeLabel,
  parsePriceCell,
  readTable,
  scientificCell,
} from "./price-list";

export const MAX_INVENTORY_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_INVENTORY_ROWS = 3000;

export class InventoryFileError extends Error {}

export interface InventoryFileRow {
  line: number;
  ref: string | null;
  name: string | null;
  /** Quantité normalisée (point décimal), null si illisible. */
  quantity: string | null;
  rawQuantity: string;
  unit: string | null;
  category: string | null;
  /** Prix unitaire HT lu (facultatif), sert de prix catalogue d'un produit créé. */
  price: string | null;
}
export interface InventoryFile {
  rows: InventoryFileRow[];
  headerLine: number | null;
  columns: Record<"ref" | "name" | "quantity" | "unit" | "category" | "price", string | null>;
}

/** Colonnes telles que les logiciels et les tableurs les titrent : « Nom du produit », « Prix d'achat HT », « Réf. article » (C03-300). */
const LINK = "(?:du|de|des|d|l|de l|la|le)";
const GOODS = "(?:produit|article|ingredient|marchandise|denree)s?";
const HEAD = {
  ref: new RegExp(
    `^(ref|reference|code|ean|gtin|sku|gencod|code barres?|(ref|reference) fournisseur|code interne|(ref|reference|code)( ${LINK})? ${GOODS})$`,
  ),
  name: new RegExp(`^(${GOODS}|(designation|libelle|nom|description|intitule)( ${LINK})?( ${GOODS})?)$`),
  unit: /^(u|um|u m|unites?( (de )?(stock|mesure|comptage|inventaire|gestion))?)$/,
  category: new RegExp(`^(categorie|famille|rayon|type)s?( ${LINK})?( (${GOODS}|achats?))?$`),
  price: /^(dernier )?(prix|pu|pa|p u|p a|cout)( unitaire| moyen| d achat| achat)*( ht| h t)?( unitaire)?$/,
};

const COUNTED = /\b(comptee?s?|comptage|reel(le)?s?|physiques?|inventaire|inventoriee?s?|finale?s?)\b/;
const QUANTITY_WORDS =
  /\b(quantites?|qtes?|qty|stocks?|comptee?s?|comptage|reel(le)?s?|physiques?|inventaire|inventoriee?s?|finale?s?|actuel(le)?s?|totale?s?|en|de|du|jour|kg|kilos?|g|grammes?|l|litres?|cl|pieces?|unites?)\b/g;
const DATED =
  /\b(?:(?:au|le|du) )?(?:\d{1,2} \d{1,2}(?: \d{2,4})?|(?:\d{1,2} )?(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?: \d{4})?|20\d{2}(?: \d{1,2} \d{1,2})?)\b/g;
/**
 * Colonne de la quantité comptée. « Stock | Compté » : c'est « Compté » (C03-300) ; la première colonne, le stock théorique du
 * logiciel, était prise pour le comptage. Un mot inconnu (« Stock mini », « Stock bar », « Qté par colis ») écarte la colonne.
 */
function quantityHeader(title: string): { score: number; unit: string | null } | null {
  // « Stock au 31/12/2026 », « Inventaire décembre 2026 » : la date du comptage n'écarte pas la colonne (C03-377).
  const h = title.replace(DATED, " ").replace(/\s+/g, " ").trim();
  if (!/\b(quantites?|qtes?|qty|stocks?)\b/.test(h) && !/^(compte|comptage|inventaire)$/.test(h)) return null;
  if (/^unites?\b/.test(h) || h.replace(QUANTITY_WORDS, "").trim()) return null;
  const unit = /\b(kg|kilos?|g|grammes?|l|litres?|cl|pieces?)$/.exec(h)?.[1] ?? null;
  return { score: COUNTED.test(h) ? 2 : 1, unit };
}

/** Nombre décimal d'une cellule (« 2,5 », « 1 250,00 », « 3 kg » → 3). null si illisible ou négatif. */
export function parseQuantityCell(written: string): string | null {
  // « 1'250 » à la suisse se lisait 1 (C03-362).
  const raw = String(written ?? "").replace(/(\d)['’](?=\d{3}(?!\d))/g, "$1");
  // Excel enregistre 0,012 sous la forme « 1.2E-2 » : lu « 1,2 », le stock était cent fois trop grand (audit 24/12).
  const sci = scientificCell(raw);
  if (sci !== null) return new D(sci).lt(1_000_000_000) ? new D(sci).toDecimalPlaces(4).toString() : null;
  if (/^\s*\d{1,4}[/-]\d{1,2}[/-]\d{1,4}\b/.test(raw)) return null; // une date n'est pas une quantité
  const m = /^\s*([0-9][0-9\s.,]*)/.exec(raw.replace(/ | /g, " "));
  if (!m) return null;
  // « 2 x 6 » ou « 3 + 2 » : seul le premier nombre était compté. La personne corrige la cellule (C03-211).
  if (/^\s*[x×*+/-]\s*\d/i.test(raw.slice(m[0].length))) return null;
  if (/\d\s+\d/.test(m[1]!) && !/^\d{1,3}(\s\d{3})+([.,]\d+)?$/.test(m[1]!.trim())) return null; // deux nombres
  let v = m[1]!.replace(/[\s.,]+$/, "").replace(/\s/g, "");
  if (v.includes(",") && v.includes("."))
    v = v.lastIndexOf(",") > v.lastIndexOf(".") ? v.replace(/\./g, "").replace(",", ".") : v.replace(/,/g, "");
  else v = v.replace(",", ".");
  if (!/^\d{1,9}(\.\d+)?$/.test(v)) return null;
  return new D(v).toDecimalPlaces(4).toString();
}

/**
 * Quantité et unité d'une cellule. Le texte après l'unité la faisait oublier : « 500g (2 sachets) » comptait 500 kg et
 * « 2 colis de 6 » 2 kg (C03-227). Une remarque entre parenthèses est laissée de côté ; un second nombre rend la cellule
 * illisible, à corriger par la personne ; un mot inconnu reste l'unité, que la fiche produit accepte ou refuse.
 */
function readQuantity(
  written: string,
  column: string | null,
): { raw: string; quantity: string | null; unit: string | null } {
  const text = fractionCell(written.replace(/\([^()]*\)\s*$/, "").trim());
  const m = QUANTITY_TEXT.exec(text);
  if (!m) return inCentilitres(written, parseQuantityCell(text), column);
  const rest = m[2]!;
  if (/\d/.test(rest) || /^[aà]\s/i.test(rest)) return { raw: written, quantity: null, unit: column };
  const number = m[1]!.trim();
  return inCentilitres(number, parseQuantityCell(number), /^[a-zà-ÿ]+/i.exec(rest)?.[0] ?? column);
}

/** Le décilitre n'est une unité d'aucune fiche : 17 dl = 170 cl. */
function inCentilitres(raw: string, quantity: string | null, unit: string | null) {
  if (!quantity || !/^(dl|d[eé]cilitres?)$/i.test(unit ?? "")) return { raw, quantity, unit };
  const cl = new D(quantity).times(10).toString();
  return { raw: cl.replace(".", ","), quantity: cl, unit: "cl" };
}

function findHeader(table: string[][]) {
  for (let i = 0; i < Math.min(table.length, 25); i++) {
    const cells = table[i]!.map((c) => normalizeLabel(String(c ?? "")));
    const col = (re: RegExp) => {
      const k = cells.findIndex((c) => re.test(c));
      return k < 0 ? null : k;
    };
    const idx = {
      ref: col(HEAD.ref),
      name: col(HEAD.name),
      quantity: null as number | null,
      unit: col(HEAD.unit),
      category: col(HEAD.category),
      price: col(HEAD.price),
    };
    const read = cells.map(quantityHeader);
    const best = Math.max(...read.map((q) => q?.score ?? 0));
    // À égalité, le comptage le plus récent : « Stock 30/11/2026 | Stock 31/12/2026 » (C03-377).
    read.forEach((q, k) => {
      if (q?.score !== best || best === 0) return;
      if (idx.quantity === null || isNewer(String(table[i]![k]), String(table[i]![idx.quantity]))) idx.quantity = k;
    });
    const said = idx.quantity === null ? null : (read[idx.quantity]?.unit ?? null);
    if (idx.quantity !== null && (idx.name !== null || idx.ref !== null))
      return { line: i, idx, said, labels: table[i]! };
  }
  return null;
}

const cell = (r: string[], k: number | null) => (k === null ? null : String(r[k] ?? "").trim() || null);

/** Lignes d'un tableau (Excel, CSV) : en-tête requis. */
export function extractInventoryRows(table: string[][]): InventoryFile {
  const h = findHeader(table);
  if (!h)
    throw new InventoryFileError(
      "En-tête introuvable : le fichier doit avoir une colonne « Désignation » (ou « Produit », « Article ») et une colonne « Quantité » (ou « Stock »).",
    );
  const rows: InventoryFileRow[] = [];
  const thousands = dotThousands(
    table.slice(h.line + 1).map((r) => cell(r, h.idx.quantity) ?? ""),
    true,
  );
  for (let i = h.line + 1; i < table.length; i++) {
    const r = table[i]!;
    const name = cell(r, h.idx.name),
      ref = cell(r, h.idx.ref),
      written = cell(r, h.idx.quantity) ?? "";
    if (!name && !ref && !written) continue;
    // « Total », et titres répétés en haut de chaque page imprimée : ce ne sont pas des produits (C03-300).
    // « Total liquide » de l'inventaire exporté par ALTAIR : sans quantité ni unité (C03-365).
    if (isTotalRow({ ref, name }) || (!written && !ref && !cell(r, h.idx.unit) && /^total\b/i.test(name ?? "")))
      continue;
    if (written && written === cell(h.labels, h.idx.quantity) && name === cell(h.labels, h.idx.name)) continue;
    const unit = cell(r, h.idx.unit) ?? h.said;
    const read = readQuantity(thousands(written, unit), unit);
    rows.push({
      line: i + 1,
      ref,
      name,
      rawQuantity: read.raw,
      quantity: read.quantity,
      unit: read.unit,
      category: cell(r, h.idx.category),
      price: h.idx.price === null ? null : parsePriceCell(cell(r, h.idx.price) ?? ""),
    });
    if (rows.length > MAX_INVENTORY_ROWS)
      throw new InventoryFileError(`Plus de ${MAX_INVENTORY_ROWS} lignes : découpez le fichier.`);
  }
  const label = (k: number | null) => (k === null ? null : String(h.labels[k] ?? "").trim() || null);
  return {
    rows,
    headerLine: h.line + 1,
    columns: {
      ref: label(h.idx.ref),
      name: label(h.idx.name),
      quantity: label(h.idx.quantity),
      unit: label(h.idx.unit),
      category: label(h.idx.category),
      price: label(h.idx.price),
    },
  };
}

/** Un nombre, puis du texte ; l'écriture scientifique d'Excel (« 1.2E-2 ») n'en est pas. */
const QUANTITY_TEXT = /^([0-9][0-9\s.,]*)(?!e[+-]?\d)([a-zà-ÿ].*)$/i;
/** Un espace ne sépare que des milliers : « Bordeaux 2019 12 bouteilles » était lu 201 912 bouteilles (C19-199). */
const FREE_LINE =
  /^(.*?[a-zà-ÿ].*?)\s+((?:[0-9]{1,3}(?:\s[0-9]{3})+|[0-9]+)(?:[.,][0-9]+)?)\s*([a-zà-ÿ]{1,14})?\.?\s*$/i;

/** Quantité écrite d'abord : « 3 cartons coca », « 2,5 kg farine », « 12 citrons ». */
const QUANTITY_FIRST = /^((?:[0-9]{1,3})(?:[.,][0-9]{1,3})?)\s*([a-zà-ÿœ].*)$/i;
const NOT_A_PRODUCT =
  /^(?:rue|avenue|av|boulevard|bd|place|impasse|chemin|route|quai|cours|pages?|bis|ter|h|heures?|min|janvier|f[eé]vrier|mars|avril|mai|juin|juillet|ao[uû]t|septembre|octobre|novembre|d[eé]cembre|sur|€|euros?|produits?|articles?|lignes?|r[eé]f[eé]rences?)(?![a-zà-ÿ])/i;
/** « Bordeaux 2019 » : un millésime, pas deux mille dix-neuf bouteilles (C12-402). */
const VINTAGE = /^(?:19[5-9]|20[0-4])\d$/;
function quantityFirst(l: string): { quantity: string; unit: string | null; name: string } | null {
  const m = QUANTITY_FIRST.exec(l);
  if (!m || NOT_A_PRODUCT.test(m[2]!)) return null;
  // « 4 Coca 33cl » : quatre canettes, et non 33 cl de « 4 Coca ».
  if (/^[a-zà-ÿœ][^\d]*\s\d{1,3}(?:cl|ml)$/i.test(m[2]!)) return { quantity: m[1]!, unit: null, name: m[2]! };
  const words = m[2]!.split(" ");
  const unit = words.length > 1 && readFileUnit(words[0]!) ? words[0]! : null;
  const name = (unit ? words.slice(1).join(" ") : m[2]!).replace(/^(?:de |d['’])/i, "");
  // « 3 sacs » : de quoi ? Les œufs, eux, sont un produit.
  if (!unit && words.length === 1 && readFileUnit(name) && !/^(?:œ|oe)ufs?$/i.test(name)) return null;
  // Un autre nombre dans la ligne (prix, contenance, date) : on ne sait plus lequel est compté.
  // Un millésime ne prête pas à confusion : « 6 bouteilles Bordeaux 2019 ».
  const said = name.replace(/ (\d{4})$/, (all, year: string) => (VINTAGE.test(year) ? "" : all));
  return /\d/.test(said) || !/[a-zà-ÿœ]{3}/i.test(name) ? null : { quantity: m[1]!, unit, name };
}
/** « Whisky 1/2 bouteille », « Rhum 2 1/2 bouteilles » : une bouteille entamée compte pour une demie. */
const halves = (l: string): string =>
  l
    .replace(/(\d{1,3}) ?½/g, "$1,5")
    .replace(/½/g, "0,5")
    .replace(
      /(^|[^\d/])(?:(\d{1,3}) )?1\/2(?= [a-zà-ÿ]{1,14}\.?$)/i,
      (_, before: string, n?: string) => `${before}${n ?? "0"},5`,
    );

/** Lignes libres d'un PDF sans tableau : « Beurre doux 2,5 kg ». */
export function extractFreeLines(text: string): InventoryFile {
  const rows: InventoryFileRow[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const l = halves(raw.slice(0, 301).replace(/\s+/g, " ").trim());
    if (raw.length > 300) return;
    // « 28 décembre 2026 » : la date de l'inventaire.
    if (/^\d{1,2}(?:er)? [a-zéû]{3,9} 20\d{2}$/i.test(l) && NOT_A_PRODUCT.test(l.replace(/^\d+(?:er)? /, ""))) return;
    // Ces lignes disparaissaient sans un mot (C03-392).
    const first = quantityFirst(l);
    const m = first ? null : FREE_LINE.exec(l);
    if (first) {
      const read = inCentilitres(first.quantity, parseQuantityCell(first.quantity), first.unit);
      rows.push({
        line: i + 1,
        ref: null,
        name: first.name,
        rawQuantity: read.raw,
        quantity: read.quantity,
        unit: read.unit,
        category: null,
        price: null,
      });
      return;
    }
    if (!m || /^(sous-?total|total|page|date|inventaire|t[eé]l|t[eé]l[eé]phone|siret|siren|fax|n° tva)\b/i.test(m[1]!))
      return;
    // Une unité que les autres fichiers connaissent (« 3 sacs », « 2 boîtes ») : sans elle, la ligne disparaissait (C03-365).
    if (m[3] && !readFileUnit(m[3])) return;
    // Un millésime seul ne dit pas combien : la ligne est gardée, sa quantité reste à écrire.
    if (!m[3] && VINTAGE.test(m[2]!) && !/(?:[:=–-]|\s[x×])$/i.test(m[1]!)) {
      const name = `${m[1]!} ${m[2]!}`;
      rows.push({
        line: i + 1,
        ref: null,
        name,
        rawQuantity: m[2]!,
        quantity: null,
        unit: null,
        category: null,
        price: null,
      });
      return;
    }
    const read = inCentilitres(m[2]!.trim(), parseQuantityCell(m[2]!), m[3] ?? null);
    rows.push({
      line: i + 1,
      ref: null,
      name: m[1]!.replace(/[\s:;.-]+$/, "").replace(/\s[x×]$/i, ""),
      rawQuantity: read.raw,
      quantity: read.quantity,
      unit: read.unit,
      category: null,
      price: null,
    });
  });
  if (!rows.length)
    throw new InventoryFileError(
      "Aucune ligne « produit, quantité » reconnue dans ce PDF. S'il s'agit d'une photo scannée, exportez plutôt l'inventaire en Excel ou CSV.",
    );
  return {
    rows: rows.slice(0, MAX_INVENTORY_ROWS),
    headerLine: null,
    columns: { ref: null, name: "libellé", quantity: "quantité", unit: "unité", category: null, price: null },
  };
}

/** Texte d'un PDF (pdf.js via unpdf), une ligne par ligne visuelle. */
async function pdfText(bytes: Uint8Array): Promise<string> {
  try {
    // PDF lu dans un processus borné (audit cyber CX-08).
    const { readPdfSandboxed } = await import("@/lib/files/pdf-sandbox");
    return (await readPdfSandboxed(bytes, { merged: true })).merged ?? "";
  } catch {
    throw new InventoryFileError("PDF illisible : exportez l'inventaire en Excel ou CSV.");
  }
}

/** Lit le fichier : tableau avec en-tête (Excel, CSV, PDF tabulé) ou, à défaut pour un PDF, lignes libres. */
export async function readInventoryFile(fileName: string, bytes: Uint8Array): Promise<InventoryFile> {
  if (bytes.byteLength > MAX_INVENTORY_FILE_BYTES)
    throw new InventoryFileError("Fichier trop volumineux (5 Mo maximum).");
  if (/\.pdf$/i.test(fileName)) {
    const text = await pdfText(bytes);
    const table = text.split(/\r?\n/).map((l) =>
      l
        .split(/\t| {2,}/)
        .map((c) => c.trim())
        .filter(Boolean),
    );
    try {
      return extractInventoryRows(table);
    } catch (e) {
      if (!(e instanceof InventoryFileError)) throw e;
    }
    return extractFreeLines(text);
  }
  try {
    return extractInventoryRows(readTable(fileName, bytes));
  } catch (e) {
    if (e instanceof PriceListError)
      throw new InventoryFileError(e.message.replace(".xlsx (Excel) ou .csv", ".xlsx (Excel), .csv ou .pdf"));
    throw e;
  }
}
