/**
 * Lecture d'un fichier d'inventaire (V2 §10) : Excel (.xlsx), CSV ou PDF (texte, pas une photo).
 * Aucun format n'est supposé : on cherche, dans les premières lignes, un en-tête avec une colonne désignation (ou référence)
 * et une colonne quantité. Unité, catégorie et prix unitaire sont lus s'ils existent. Sans en-tête (PDF le plus souvent),
 * chaque ligne « libellé … quantité [unité] » est reconnue.
 */
import { D } from "@/lib/finance";
import { PriceListError, normalizeLabel, parsePriceCell, readTable, scientificCell } from "./price-list";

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

const HEAD = {
  ref: /^(ref|reference|code|code article|ean|gtin|code barre|code barres|sku)$/,
  name: /^(designation|produit|article|libelle|nom|description|intitule|produits|articles)$/,
  quantity: /^(quantite|qte|qty|quantite comptee|stock|stock reel|compte|comptage|quantite en stock|qte stock)$/,
  unit: /^(unite|u|unites|unite de stock|um)$/,
  category: /^(categorie|famille|rayon|type)$/,
  price: /^(prix|prix ht|prix unitaire|prix unitaire ht|pu|pu ht|cout|cout unitaire)$/,
};

/** Nombre décimal d'une cellule (« 2,5 », « 1 250,00 », « 3 kg » → 3). null si illisible ou négatif. */
export function parseQuantityCell(raw: string): string | null {
  // Excel enregistre 0,012 sous la forme « 1.2E-2 » : lu « 1,2 », le stock était cent fois trop grand (audit 24/12).
  const sci = scientificCell(raw);
  if (sci !== null) return new D(sci).lt(1_000_000_000) ? new D(sci).toDecimalPlaces(4).toString() : null;
  if (/^\s*\d{1,4}[/-]\d{1,2}[/-]\d{1,4}\b/.test(String(raw ?? ""))) return null; // une date n'est pas une quantité
  const m = /^\s*([0-9][0-9\s.,]*)/.exec(String(raw ?? "").replace(/ | /g, " "));
  if (!m) return null;
  // « 2 x 6 » ou « 3 + 2 » : seul le premier nombre était compté. La personne corrige la cellule (C03-211).
  if (/^\s*[x×*+/-]\s*\d/i.test(raw.slice(m[0].length))) return null;
  if (/\d\s+\d/.test(m[1]!) && !/^\d{1,3}(\s\d{3})+([.,]\d+)?$/.test(m[1]!.trim())) return null; // deux nombres
  let v = m[1]!.replace(/\s/g, "");
  if (v.includes(",") && v.includes("."))
    v = v.lastIndexOf(",") > v.lastIndexOf(".") ? v.replace(/\./g, "").replace(",", ".") : v.replace(/,/g, "");
  else v = v.replace(",", ".");
  if (!/^\d{1,9}(\.\d+)?$/.test(v)) return null;
  return new D(v).toDecimalPlaces(4).toString();
}

/** Unité écrite dans la cellule de quantité (« 500 g ») : sans elle, 500 g devenaient 500 kg (C03-211). */
function quantityUnit(raw: string): { number: string; unit: string } | null {
  const m = QUANTITY_UNIT.exec(raw);
  return m ? { number: m[1]!.trim(), unit: m[2]! } : null;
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
      quantity: col(HEAD.quantity),
      unit: col(HEAD.unit),
      category: col(HEAD.category),
      price: col(HEAD.price),
    };
    if (idx.quantity !== null && (idx.name !== null || idx.ref !== null)) return { line: i, idx, labels: table[i]! };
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
  for (let i = h.line + 1; i < table.length; i++) {
    const r = table[i]!;
    const name = cell(r, h.idx.name),
      ref = cell(r, h.idx.ref),
      written = cell(r, h.idx.quantity) ?? "";
    if (!name && !ref && !written) continue;
    const inCell = quantityUnit(written),
      rawQuantity = inCell?.number ?? written;
    rows.push({
      line: i + 1,
      ref,
      name,
      rawQuantity,
      quantity: parseQuantityCell(rawQuantity),
      unit: inCell?.unit ?? cell(r, h.idx.unit),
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

const UNIT_WORD =
  "kg|kgs|kilos?|g|gr|grammes?|l|lt|litres?|cl|ml|pi[eè]ces?|pces?|pc|u|unit[eé]s?|colis|cartons?|bouteilles?|btl|bottes?|f[uû]ts?|lots?";
const QUANTITY_UNIT = new RegExp(`^\\s*([0-9][0-9\\s.,]*?)\\s*(${UNIT_WORD})\\.?\\s*$`, "i");
/** Un espace ne sépare que des milliers : « Bordeaux 2019 12 bouteilles » était lu 201 912 bouteilles (C19-199). */
const FREE_LINE = new RegExp(
  `^(.*?[a-zà-ÿ].*?)\\s+((?:[0-9]{1,3}(?:\\s[0-9]{3})+|[0-9]+)(?:[.,][0-9]+)?)\\s*(${UNIT_WORD})?\\.?\\s*$`,
  "i",
);

/** Lignes libres d'un PDF sans tableau : « Beurre doux 2,5 kg ». */
export function extractFreeLines(text: string): InventoryFile {
  const rows: InventoryFileRow[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const l = raw.replace(/\s+/g, " ").trim();
    if (l.length > 300) return;
    const m = FREE_LINE.exec(l);
    if (!m || /^(total|page|date|inventaire)\b/i.test(m[1]!)) return;
    rows.push({
      line: i + 1,
      ref: null,
      name: m[1]!.replace(/[\s:;.-]+$/, ""),
      rawQuantity: m[2]!.trim(),
      quantity: parseQuantityCell(m[2]!),
      unit: m[3] ?? null,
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
