/**
 * Lecture d'une mercuriale (liste de prix fournisseur) au format Excel (.xlsx) ou CSV.
 * Aucun format fournisseur particulier n'est supposé : on cherche, dans les premières lignes,
 * un en-tête contenant une colonne de prix et une colonne désignation ou référence.
 * Les .xls (Excel 97-2003) ne sont pas lus : il faut les réenregistrer en .xlsx ou .csv.
 */
import { depuisArchiveAltair } from "./archive-altair";
import { guillemetOuvert } from "./csv-records";
import { balises, balisesSeules } from "@/lib/files/balises";
import { euroCents } from "@/lib/format/nombre-saisi";
import Papa from "papaparse";
import { strFromU8 } from "fflate";
import { openZip } from "@/lib/files/unzip";
import { D } from "@/lib/finance";
import { DomainError } from "@/lib/errors";
import { isMeasureUnit } from "@/lib/finance/stock";
import { readFileUnit } from "@/lib/purchasing/file-unit";
import { fileVatColumn } from "@/lib/purchasing/import-vat";
import { withoutInvisible } from "@/lib/web/action-args";

export const MAX_PRICE_LIST_BYTES = 5 * 1024 * 1024;
export const MAX_PRICE_LIST_ROWS = 5000;
/** Lignes lues au plus dans un CSV, lignes vides comprises. */
export const MAX_CSV_ROWS = 20_000;
/** Colonnes lues au plus (une année jour par jour tient largement) : celles d'après sont ignorées. */
const MAX_COLUMNS = 800;

export class PriceListError extends DomainError {}

export interface PriceListRow {
  /** Numéro de ligne dans le fichier (1 = première ligne), unique : continué d'une feuille ou d'un tableau à l'autre. */
  line: number;
  /** Où la retrouver quand le fichier a plusieurs feuilles ou tableaux : « Fruits, ligne 2 ». */
  place?: string;
  ref: string | null;
  name: string | null;
  /** Désignation sans son calibre (« Crevettes » pour « Crevettes 16/20 ») : le nom que portait la fiche avant C03-363. */
  shortName?: string;
  unit: string | null;
  /** Prix HT normalisé (point décimal, 6 décimales max), null si illisible. */
  price: string | null;
  rawPrice: string;
  /** Ligne lue sur une photo ou un PDF : dans sa référence, O et 0, I et 1 peuvent être confondus. */
  scanned?: true;
  /** Taux de TVA écrit dans le fichier (« 0.0550 »), absent ou null sinon. */
  vat?: string | null;
}
export interface PriceList {
  rows: PriceListRow[];
  headerLine: number;
  columns: { ref: string | null; name: string | null; price: string; unit: string | null };
  /**
   * Photo ou PDF avec plusieurs prix par ligne (prix au kilo et au colis…, audit ChatGPT OPS-18) : nombre de colonnes de
   * prix vues et colonne lue (1 = la plus à gauche). Absent quand chaque ligne n'a qu'un prix.
   */
  priceColumns?: { count: number; chosen: number };
  /** Feuilles du classeur où des prix ont été lus, quand il y en a plusieurs. */
  sheets?: string[];
}

/* ───────────── Lecture du fichier ───────────── */

export function decodeText(bytes: Uint8Array): string {
  // UTF-16 (« Texte Unicode » d'Excel) : reconnu à sa marque de début, il arrivait en caractères illisibles.
  const mark = (bytes[0] ?? 0) * 256 + (bytes[1] ?? 0);
  if (mark === 0xfffe || mark === 0xfeff)
    return new TextDecoder(mark === 0xfffe ? "utf-16le" : "utf-16be").decode(bytes);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder("windows-1252").decode(bytes);
  }
  return text.replace(/^﻿/, "");
}

/**
 * Caractères invisibles retirés, comme dans un formulaire (C13-239) : copiés d'une page web dans le fichier, ils rendaient un prix
 * illisible, une adresse de commande inutilisable, « Viande hachée » méconnaissable pour l'hygiène, ou un nom écrit à l'envers.
 */
const sansInvisibles = (rows: string[][]): string[][] =>
  depuisArchiveAltair(rows.map((r) => r.map((c) => (c ? withoutInvisible(c).replace(APOSTROPHE_EXPORT, "") : c))));

/** Apostrophe mise par nos exports devant « +33… » ou « -10 % » (csvCell) : revenue dans un import, elle faussait la valeur (C07-245). */
const APOSTROPHE_EXPORT = /^'(?=[=+\-@])/;

/** Feuilles d'un classeur envoyé par un fournisseur ou un autre logiciel. */
export const readSheets = (bytes: Uint8Array): XlsxSheet[] =>
  readXlsxSheets(bytes).map((x) => ({ ...x, rows: sansInvisibles(x.rows) }));

/** Lit un fichier en tableau de lignes de cellules texte. */
export function readTable(fileName: string, bytes: Uint8Array, opts: XlsxReadOptions = {}): string[][] {
  if (bytes.byteLength > MAX_PRICE_LIST_BYTES) throw new PriceListError("Fichier trop volumineux (5 Mo maximum).");
  if (/\.xlsx$/i.test(fileName)) return sansInvisibles(readXlsx(bytes, opts));
  if (/\.xls$/i.test(fileName))
    throw new PriceListError(
      "Ancien format Excel (.xls) : ouvrez le fichier dans Excel et enregistrez-le en .xlsx ou .csv.",
    );
  if (/\.(csv|txt)$/i.test(fileName)) {
    const text = decodeText(bytes).trimEnd();
    const parsed = Papa.parse<string[]>(text, { delimiter: guessDelimiter(text), preview: MAX_CSV_ROWS + 1 });
    if (parsed.data.length > MAX_CSV_ROWS)
      throw new PriceListError(`Trop de lignes (${MAX_CSV_ROWS} au plus) : découpez le fichier.`);
    const ouvert = guillemetOuvert(parsed.errors);
    if (ouvert) throw new PriceListError(`Ligne ${ouvert.line} : ${ouvert.message}`);
    return sansInvisibles(parsed.data.map((r) => r.slice(0, MAX_COLUMNS).map((c) => String(c ?? ""))));
  }
  throw new PriceListError("Format attendu : .xlsx (Excel) ou .csv.");
}

/**
 * Séparateur présent sur le plus de lignes parmi les 30 premières (à égalité : ; puis tabulation, |, virgule).
 * Plus robuste qu'une détection par nombre de colonnes quand un titre précède l'en-tête
 * et que les prix utilisent la virgule décimale.
 */
export function guessDelimiter(text: string): string {
  const lines = text.split(/\r?\n/).slice(0, 30);
  let best = ";",
    bestN = -1;
  for (const d of [";", "\t", "|", ","]) {
    const n = lines.filter((l) => l.includes(d)).length;
    if (n > bestN) {
      best = d;
      bestN = n;
    }
  }
  return best;
}

const XML_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescapeXml = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) => {
    if (e[0] !== "#") return XML_ENTITIES[e.toLowerCase()] ?? _;
    const n = e[1]?.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n <= 0x10ffff ? String.fromCodePoint(n) : _;
  });
/** Longueur au plus d'une case (limite d'Excel). */
const CELL_MAX_TEXT = 32_767;
/** Compte chaque balise lue, vide ou non, et refuse le classeur au-delà du plafond (C13-176). */
type Count = (tags: number) => void;
/** Début d'un texte de case, seul à être lu : un signe s'écrit en dix au plus (« &#x10ffff; »). Remplacer ces codes compte aussi. */
function cellText(raw: string, count: Count): string {
  const start = raw.length > CELL_MAX_TEXT * 10 ? raw.slice(0, CELL_MAX_TEXT * 10) : raw;
  if (!start.includes("&")) return start;
  count(Math.ceil(start.length / 20));
  return unescapeXml(start);
}
/** Texte d'une case, morceaux mis bout à bout. */
function texts(xml: string, count: Count): string {
  let out = "";
  for (const b of balises(xml, "t")) {
    count(1);
    if (b.contenu && out.length < CELL_MAX_TEXT) out += cellText(b.contenu, count);
  }
  return out.slice(0, CELL_MAX_TEXT);
}
/** Contenu de la première balise `name` qui en a un. */
function firstContent(xml: string, name: string, count: Count): string | null {
  for (const b of balises(xml, name)) {
    count(1);
    if (b.contenu !== null) return b.contenu;
  }
  return null;
}
const attr = (attrs: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(attrs)?.[1] ?? null;
function colIndex(ref: string): number {
  const letters = /^[A-Z]+/.exec(ref)?.[0] ?? "A";
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** Lecteur .xlsx minimal : première feuille, valeurs brutes (texte, nombres), sans formules ni mise en forme. */
export function readXlsx(bytes: Uint8Array, opts: XlsxReadOptions = {}): string[][] {
  const first = readXlsxSheets(bytes, opts)[0];
  if (!first) throw new PriceListError("Fichier Excel sans feuille lisible.");
  return first.rows;
}

/**
 * Plafonds de décompression d'un .xlsx (audit cyber du 20/12/2026, CX-06) : un fichier de 1 Mo peut contenir 1 Go de
 * XML (mesuré : 1,2 Go de mémoire et 3,5 s de serveur bloqué pour un seul envoi ; 5 Mo autorisés = 5 Go, au-dessus des
 * 2 Go du conteneur). `openZip` arrête un contenu qui dépasse la taille annoncée : la limite porte sur elle.
 * Un vrai classeur de 5 Mo reste bien en dessous (le XML d'une feuille se comprime environ 10 fois).
 */
export const XLSX_MAX_ENTRY_BYTES = 80_000_000;
export const XLSX_MAX_TOTAL_BYTES = 160_000_000;
/** Feuilles lues au plus : chacune une seule fois, même citée plusieurs fois par le classeur. */
const XLSX_MAX_SHEETS = 300;
/** Texte des cases au plus : un même texte peut remplir des millions de cases sans alourdir le fichier. */
export const XLSX_MAX_TEXT = 20_000_000;
/** Cases gardées pour tout le classeur, vides comprises : une feuille compte aussi les cases à gauche de la dernière (C13-171). */
export const XLSX_MAX_CELLS = 4_000_000;
/** Une ligne ou une case réellement écrite coûte plus à lire qu'une case vide : un million de cases écrites au plus. */
const ROW_COST = 5;
const WRITTEN_COST = 3;
/** Balises lues au plus hors des feuilles (textes partagés, styles, liens) : un vrai classeur de 5 Mo en a bien moins (C13-176). */
export const XLSX_MAX_TAGS = 1_500_000;

class XlsxTooBigError extends Error {}

/** `hidden` : feuille masquée dans Excel (ancien tarif, calculs). */
export type XlsxSheet = { name: string; rows: string[][]; hidden?: true };

/** Toutes les feuilles d'un .xlsx, dans l'ordre du classeur, avec leur nom (export en plusieurs onglets, v0.216). */
export function readXlsxSheets(bytes: Uint8Array, opts: XlsxReadOptions = {}): XlsxSheet[] {
  let files: Record<string, Uint8Array>;
  try {
    let total = 0;
    files = openZip(bytes, {
      filter: (f) => {
        if (!((f.name.startsWith("xl/") && f.name.endsWith(".xml")) || f.name.endsWith(".rels"))) return false;
        total += f.originalSize;
        if (f.originalSize > XLSX_MAX_ENTRY_BYTES || total > XLSX_MAX_TOTAL_BYTES) throw new XlsxTooBigError();
        return true;
      },
    });
  } catch (e) {
    // Classeur protégé, ou ancien .xls renommé : même début de fichier (C07-247).
    if (bytes[0] === 0xd0 && bytes[1] === 0xcf)
      throw new PriceListError(
        "Fichier protégé par un mot de passe, ou ancien format .xls : ouvrez-le dans Excel et enregistrez-le en .xlsx sans mot de passe.",
      );
    if (e instanceof XlsxTooBigError)
      throw new PriceListError("Fichier Excel trop volumineux une fois ouvert : enregistrez-le en CSV ou découpez-le.");
    throw new PriceListError("Fichier Excel illisible (archive .xlsx invalide).");
  }
  const read = (p: string) => (files[p] ? strFromU8(files[p]) : null);
  const wb = read("xl/workbook.xml"),
    rels = read("xl/_rels/workbook.xml.rels");
  let tags = XLSX_MAX_TAGS;
  const count: Count = (n) => {
    tags -= n;
    if (tags < 0) throw new PriceListError("Ce classeur contient trop de textes ou de styles : découpez-le.");
  };
  const targets = new Map<string | null, string | null>();
  for (const r of rels ? balisesSeules(rels, "Relationship") : []) {
    count(1);
    const id = attr(r, "Id");
    if (!targets.has(id)) targets.set(id, attr(r, "Target"));
  }
  const sheets: { name: string; path: string | null; hidden?: true }[] = [];
  const known = new Set<string>();
  for (const a of wb ? balisesSeules(wb, "sheet") : []) {
    count(1);
    const rid = /\br:id="([^"]+)"/.exec(a)?.[1];
    const target = (rid && targets.get(rid)) || null;
    const path = target ? (target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`) : null;
    if (path && known.has(path)) continue;
    if (path) known.add(path);
    if (sheets.length >= XLSX_MAX_SHEETS) throw new PriceListError("Trop de feuilles dans ce classeur : découpez-le.");
    const hidden = /^(hidden|veryHidden)$/.test(attr(a, "state") ?? "") ? { hidden: true as const } : {};
    sheets.push({ name: cellText(attr(a, "name") ?? "", count), path, ...hidden });
  }
  if (!sheets.length || sheets.every((x) => !x.path))
    sheets.splice(0, sheets.length, { name: "", path: "xl/worksheets/sheet1.xml" });
  const shared: string[] = [];
  for (const b of balises(read("xl/sharedStrings.xml") ?? "", "si")) {
    count(1);
    shared.push(texts(b.contenu ?? "", count));
  }
  const styles = opts.typed || opts.percent ? cellStyles(read("xl/styles.xml") ?? "", count) : null;
  const out: XlsxSheet[] = [];
  const room = { text: XLSX_MAX_TEXT, cells: XLSX_MAX_CELLS };
  for (const sh of sheets) {
    const sheet = sh.path ? read(sh.path) : null;
    if (sheet)
      out.push({
        name: sh.name,
        rows: sheetRows(sheet, shared, styles, opts.maxRows, opts, room),
        ...(sh.hidden && { hidden: true as const }),
      });
  }
  if (!out.length) throw new PriceListError("Fichier Excel sans feuille lisible.");
  return out;
}

/**
 * Lecture « typée » (import des ventes en Excel, v0.657.0) : une date Excel (nombre de jours depuis le 30/12/1899, dans une
 * cellule au format date) devient « JJ/MM/AAAA » (avec « HH:MM:SS » si elle a une heure), une heure seule « HH:MM:SS »,
 * et un nombre garde au plus 15 chiffres significatifs, comme Excel l'affiche (0.1 + 0.2 enregistré 0.30000000000000004
 * redevient 0.3). Sans cette option, valeurs brutes comme avant.
 */
export interface XlsxReadOptions {
  typed?: boolean;
  /** Une cellule au format « % » se lit comme elle s'affiche : Excel enregistre 0.2 pour « 20 % » (perte d'une fiche). */
  percent?: boolean;
  /** Lignes lues au plus par feuille (par défaut MAX_PRICE_LIST_ROWS). */
  maxRows?: number;
}
type CellKind = "date" | "time" | "datetime" | "percent" | null;
const BUILTIN_DATE: Record<number, CellKind> = {
  9: "percent",
  10: "percent",
  14: "date",
  15: "date",
  16: "date",
  17: "date",
  18: "time",
  19: "time",
  20: "time",
  21: "time",
  22: "datetime",
  27: "date",
  28: "date",
  29: "date",
  30: "date",
  31: "date",
  32: "time",
  33: "time",
  34: "time",
  35: "time",
  36: "date",
  45: "time",
  46: "time",
  47: "time",
  50: "date",
  51: "date",
  52: "date",
  53: "date",
  54: "date",
  55: "date",
  56: "date",
  57: "date",
  58: "date",
};
function kindOfFormat(code: string): CellKind {
  // Textes entre guillemets, caractères échappés et blocs [$€-409], [Red]… ne comptent pas. Excel limite un format à 255 signes.
  const c = code
    .slice(0, 255)
    .replace(/"[^"]*"|\\.|\[[^\]]*\]/g, "")
    .toLowerCase();
  const time = /[hs]/.test(c);
  if (/[dy]/.test(c)) return time ? "datetime" : "date";
  return time ? "time" : c.includes("%") ? "percent" : null;
}
function cellStyles(xml: string, count: Count): CellKind[] {
  const custom = new Map<number, string>();
  for (const a of balisesSeules(xml, "numFmt")) {
    count(1);
    const id = Number(attr(a, "numFmtId"));
    custom.set(id, cellText(attr(a, "formatCode") ?? "", count));
  }
  const kinds: CellKind[] = [];
  for (const a of balisesSeules(firstContent(xml, "cellXfs", count) ?? "", "xf")) {
    count(1);
    const id = Number(attr(a, "numFmtId") ?? 0);
    kinds.push(custom.has(id) ? kindOfFormat(custom.get(id)!) : (BUILTIN_DATE[id] ?? null));
  }
  return kinds;
}
const pad = (n: number) => String(n).padStart(2, "0");
/** Nombre de jours Excel (système 1900) → texte, sans flottant dans le résultat : calcul en secondes entières. */
function excelSerial(v: string, kind: Exclude<CellKind, null | "percent">): string {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return v;
  const secs = Math.round(n * 86400);
  const days = Math.floor(secs / 86400),
    rest = secs - days * 86400;
  const time = `${pad(Math.floor(rest / 3600))}:${pad(Math.floor((rest % 3600) / 60))}:${pad(rest % 60)}`;
  if (kind === "time") return time;
  const d = new Date(Date.UTC(1899, 11, 30) + days * 86400000);
  const date = `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
  return kind === "datetime" || rest ? `${date} ${time}` : date;
}
function percentCell(v: string): string {
  const n = tidyNumber(v);
  return /^\d+(\.\d+)?$/.test(n) ? `${new D(n).times(100).toDecimalPlaces(6).toFixed()}%` : v;
}
function tidyNumber(v: string): string {
  if (v.length > 60 || !/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d{1,2})?$/i.test(v)) return v;
  return new D(v).toSignificantDigits(15).toFixed();
}

function sheetRows(
  sheet: string,
  shared: string[],
  styles: CellKind[] | null = null,
  maxRows: number = MAX_PRICE_LIST_ROWS,
  opts: XlsxReadOptions = { typed: true },
  /** Texte et cases encore permis dans le classeur. */
  room = { text: XLSX_MAX_TEXT, cells: XLSX_MAX_CELLS },
): string[][] {
  const out: string[][] = [];
  const spend = (n: number) => {
    room.cells -= n;
    if (room.cells < 0) throw new PriceListError("Ce classeur contient trop de lignes et de colonnes : découpez-le.");
  };
  // Ligne vide écrite « <row r="11"/> » (exports Cashpad) : reconnue, sans avaler la ligne suivante.
  for (const ligne of balises(sheet, "row")) {
    const r = Number(attr(ligne.attributs, "r") ?? out.length + 1);
    const cells: string[] = [];
    for (const cellule of balises(ligne.contenu ?? "", "c")) {
      spend(WRITTEN_COST);
      const a = cellule.attributs,
        body = cellule.contenu ?? "";
      const ref = attr(a, "r"),
        t = attr(a, "t");
      const v = firstContent(body, "v", spend) ?? undefined;
      let value = "";
      if (t === "s") value = v !== undefined ? (shared[Number(v)] ?? "") : "";
      else if (t === "inlineStr") value = texts(body, spend);
      else if (v !== undefined) value = cellText(v, spend);
      if (styles && v !== undefined && (t === null || t === "n")) {
        const kind = styles[Number(attr(a, "s") ?? 0)] ?? null;
        if (kind === "percent" && opts.percent) value = percentCell(value);
        else if (opts.typed) value = kind && kind !== "percent" ? excelSerial(value, kind) : tidyNumber(value);
      }
      const col = ref ? colIndex(ref) : cells.length;
      if (col >= MAX_COLUMNS) continue;
      cells[col] = value.slice(0, CELL_MAX_TEXT);
      room.text -= cells[col].length;
      if (room.text < 0) throw new PriceListError("Ce fichier contient trop de texte : découpez-le.");
    }
    // Numéro de ligne et colonne écrits par le fichier : bornés, sinon « r="2000000000" » remplissait la mémoire du serveur.
    const before = out.length;
    while (out.length < r - 1 && out.length <= maxRows + 20) out.push([]);
    spend(out.length - before + ROW_COST + cells.length);
    out.push(Array.from(cells, (c) => c ?? ""));
    if (out.length > maxRows + 20) break;
  }
  return out;
}

/* ───────────── Interprétation ───────────── */

export const normalizeLabel = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9%]+/g, " ")
    .trim();

/** « Prix TTC », « Prix public » sans « HT » : ce n'est pas ce que paie le restaurant hors taxes (C12-401). */
export function notPurchasePrice(title: string | null): boolean {
  const said = normalizeLabel(title ?? "");
  return /(t ?t ?c|\b(vente|public|publics|conseille|pvc))\b/.test(said) && !/(\b|prix|pu|pa|tarif)h ?t\b/.test(said);
}

type Col = "ref" | "name" | "price" | "unit" | "pack" | "vat";
function classify(header: string): { col: Col; score: number } | null {
  // « P.U. H.T. », « T.V.A. » : mêmes mots, avec des points (C03-251).
  const h = normalizeLabel(header)
      .replace(/\bp u\b/g, "pu")
      .replace(/\bh t\b/g, "ht")
      .replace(/\bt t c\b/g, "ttc")
      .replace(/\bt v a\b/g, "tva")
      .replace(/\bp a\b/g, "pa")
      // « PUHT », « PRIXHT » : écrits d'un seul tenant (C03-300).
      .replace(/\b(prix|tarif|pu|pa)(ht|ttc)\b/g, "$1 $2"),
    w = h.split(" ");
  if (!h) return null;
  // « Unité de prix » dit l'unité, « Date tarif » et « Évolution prix » ne sont pas des prix (audit 24/12).
  if (/^unites? (de |du )?(prix|tarif)\b/.test(h)) return { col: "unit", score: 1 };
  if (/\b(date|evolution|variation|hausse|baisse|ecart)\b|^remise\b/.test(h)) return null;
  if (/\b(prix|tarif|pu|pa|cout|price)\b/.test(h) || h === "ht") {
    let score = 1;
    if (/\bht\b/.test(h)) score += 2;
    if (/\bttc\b/.test(h)) score -= 3;
    if (/\b(nouveau|new|actuel)\b/.test(h)) score += 2;
    if (/\b(ancien|old|precedent)\b/.test(h)) score -= 2;
    // « Prix total » dépend de la quantité, « Prix N-1 » est celui de l'an passé (C03-376).
    if (/\b(total|montant)\b|\bn 1\b/.test(h)) score -= 3;
    // Le prix payé, jamais le prix public ni le prix de vente conseillé quand les deux sont dans le fichier (audit 24/12).
    if (/\b(net|nets|remise|achat|pa|facture)\b/.test(h)) score += 2;
    if (/\b(public|publics|conseille|vente|pvc|brut|catalogue)\b/.test(h)) score -= 4;
    return { col: "price", score };
  }
  // « TVA », « Taux TVA », « % TVA » : le taux ; jamais « Montant TVA » ni « Code TVA » (1, 2, 3).
  if (/\btva\b/.test(h) && !/\b(montant|mt|mnt|code|numero|no|intracom\w*|euros?|libelle|total)\b/.test(h))
    return { col: "vat", score: /\b(taux|%)/.test(h) ? 2 : 1 };
  // « Code famille », « Libellé famille », « Nom fournisseur » : lus seulement si le fichier n'a rien de mieux.
  const aside = /\b(famille|sous famille|categorie|rayon|marque|tva|client|fournisseur)\b/.test(h) ? 0 : 1;
  if (w.some((x) => ["ref", "reference", "references", "code", "sku"].includes(x)))
    return /\b(famille|sous famille|categorie|rayon|marque|tva|client)\b/.test(h) ? null : { col: "ref", score: aside };
  if (
    w.some((x) =>
      ["designation", "libelle", "produit", "produits", "article", "articles", "description", "nom"].includes(x),
    )
  )
    return { col: "name", score: aside };
  if (w.some((x) => ["unite", "unites", "uv", "uc", "unit"].includes(x)))
    // « Unité de vente | Unité de facturation » : le prix est celui de l'unité facturée (C03-402).
    return { col: "unit", score: /\b(facturation|facturee?)\b/.test(h) ? 2 : 1 };
  if (/^(conditionnement|cond|contenance|poids net|format)\b/.test(h)) return { col: "pack", score: 1 };
  return null;
}

/** Nombre écrit par Excel avec un exposant (« 1.2E-2 » pour 0,012) → décimal simple ; null pour tout autre texte. */
export function scientificCell(raw: string | null | undefined): string | null {
  const v = String(raw ?? "").trim();
  return /^\d(\.\d{1,20})?E[+-]?\d{1,2}$/i.test(v) ? new D(v).toFixed() : null;
}

const FRACTIONS: Record<string, string> = { "½": "1/2", "¼": "1/4", "¾": "3/4", "⅓": "1/3", "⅔": "2/3", "⅛": "1/8" };
/** « 1/2 kg », « 1 1/2 », « ½ » → « 0,5 kg », « 1,5 », « 0,5 » (C03-300) ; une date ou un calibre (« 5/6 ») reste tel quel. */
export function fractionCell(raw: string): string {
  const s = raw.trim().replace(/^(\d{0,4})\s*([½¼¾⅓⅔⅛])/, (_, n: string, f: string) => `${n} ${FRACTIONS[f]!}`.trim());
  const m = /^(?:(\d{1,4})\s+)?([1-7])\s?\/\s?([2348])(?![\d/.,-])/.exec(s);
  if (!m || Number(m[2]) >= Number(m[3])) return raw;
  const value = new D(m[2]!)
    .div(m[3]!)
    .plus(m[1] ?? 0)
    .toDecimalPlaces(4);
  return value.toFixed().replace(".", ",") + s.slice(m[0].length);
}

/** Montant texte (« 1 234,50 € », « 2.5 », « 1,2E-2 », « 12,50 € H.T.* ») → décimal normalisé ≥ 0, ou null. */
export function parseAmountCell(raw: string): string | null {
  if (raw.length > 60) return null;
  // Renvoi « * », remarque sans chiffre « (promo) », « 12,- » et milliers à la suisse « 1'234,50 » (C03-300).
  let s = euroCents(raw.replace(/\([^()\d]*\)\s*$/, "").replace(/[\s*]+$/, ""))
    .trim()
    .replace(/(\d)['’](?=\d{3}(?!\d))/g, "$1")
    .replace(/(\d)[.,]\s?[-–—]{1,2}(?=\D*$)/, "$1")
    .replace(/\bH\.\s?T\.?$/i, "HT")
    .replace(/[\s  €]/g, "")
    // « 4,00 € net », « 4,00 € net HT » (C12-399).
    .replace(/(?:HT|NET){1,2}$/i, "")
    .replace(/(EUR|EUROS?)$/i, "");
  if (!s) return null;
  if (s.includes(",") && s.includes("."))
    s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else s = s.replace(",", ".");
  if (!/^\d+(\.\d+)?([eE][+-]?\d{1,2})?$/.test(s)) return null; // « 1e50000000 » : 50 millions de chiffres
  const d = new D(s).toDecimalPlaces(6, D.ROUND_HALF_UP);
  return d.isNegative() ? null : d.toFixed();
}

/** Prix d'un produit : « 0,00 » veut dire « pas de prix » (rupture, nous consulter), jamais « gratuit » (C03-288). */
export function parsePriceCell(raw: string): string | null {
  const price = parseAmountCell(raw);
  return price !== null && new D(price).isZero() ? null : price;
}

/**
 * « 12,50 €/kg », « 0,55 €/pièce », « 12 €/100 g » : le prix et l'unité écrits dans la même case (C03-230). Cette unité dit de
 * quoi c'est le prix : « 12,50 €/kg » à côté de « Colis 5 kg » devenait 2,50 € le kilo (C19-234). La colonne garde la main
 * quand la case ne nomme qu'un contenant qu'elle détaille (« 24 €/carton », « Carton 6 x 75 cl »). « 0,35 € pièce » et « 1,50 € les
 * 100 g » étaient dits illisibles (C12-399).
 */
const PRICE_AND_UNIT =
  /^(.*\d.*?)(?:\s*(?:\/|par\b|\b(?:les?|la)\b)\s*|\s?(?:€|eur|euros?)\s+)((?:\d{1,4}\s?)?[a-zà-ÿ]{1,12})\.?(?:\s(?:net|ht))?$/i;
function priceWithUnit(raw: string, column: string | null) {
  const m = raw.length <= 60 ? PRICE_AND_UNIT.exec(raw.trim()) : null;
  const own = m && readFileUnit(m[2]!);
  if (!m || !own) return { price: parsePriceCell(raw), unit: column, own: false };
  const detail = isMeasureUnit(own.unit) || own.unit === "pièce" ? null : readFileUnit(column);
  return { price: parsePriceCell(m[1]!), unit: detail?.count || detail?.each ? column : m[2]!, own: true };
}

/** « Sac 25 kg » d'une colonne « Conditionnement » : seulement un poids ou un volume, jamais un nombre seul (« 6 »). */
const packContent = (cell: string | null): string | null => {
  const file = cell ? readFileUnit(cell) : null;
  return file && (file.each || isMeasureUnit(file.unit)) ? cell : null;
};

/**
 * « Prix au kg », « PU HT / litre » : l'unité dite par le titre de la colonne (C03-250). Perdue, le prix au kilo d'un « Colis
 * 5 kg » était lu comme celui du colis. « Prix colis 5 kg » dit un contenant, « Prix (kg ou unité) » laisse la main à la colonne
 * « Unité » : rien n'est déduit (C19-240).
 */
export function headerPriceUnit(header: string): "kg" | "L" | "pièce" | null {
  // Le « l' » de « Prix de l'unité » n'est pas un litre.
  const h = normalizeLabel(header.replace(/(?<![a-zà-ÿ])[ld]['’]/gi, " "));
  if (/\d|\b(ou|unites?|colis|cartons?|caisses?|sacs?|lots?|packs?|palettes?|bouteilles?|uv|uc)\b/.test(h)) return null;
  const units = [
    /\b(kg|kilos?|kilogrammes?)\b/.test(h) && "kg",
    /\b(litres?|l)\b/.test(h) && "L",
    /\bpieces?\b/.test(h) && "pièce",
  ].filter((u): u is "kg" | "L" | "pièce" => !!u);
  return units.length === 1 ? units[0]! : null;
}

/**
 * « Prix colis », « Tarif carton HT » : le prix d'un contenant (C03-300). Sans unité écrite, ou à côté d'une simple « kg », il était
 * pris pour le prix du kilo ou de la pièce. Une colonne qui détaille le contenant (« Sac 25 kg ») garde la main.
 */
function headerContainer(header: string): string | null {
  const m = /\b(colis|cartons?|caisses?)\b/.exec(normalizeLabel(header));
  return m && !/\d|\b(ou|kg|kilos?|litres?|l|pieces?|unites?|unitaire|uv|uc)\b/.test(normalizeLabel(header))
    ? m[1]!.replace(/^(carton|caisse)s$/, "$1")
    : null;
}
const isPlainUnit = (unit: string | null) => {
  const u = readFileUnit(unit);
  return !unit || (!!u && !u.count && !u.each && u.quantity === "1" && (isMeasureUnit(u.unit) || u.unit === "pièce"));
};

const TINY_UNIT = /^(?:g|gr|grs|grammes?|ml|millilitres?)$/i;
const PIECE_UNIT = /^(?:u|un|unit[eé]s?|pi[eè]ces?|pces?|pcs?)$/i;
/**
 * « 1.500 » grammes au milieu de quantités comme « 250 » : mille cinq cents (C03-369). Excel en français garde cette écriture en
 * texte, et elle était lue un gramme et demi. Un logiciel qui écrit tout à trois décimales (« 150.000 ») n'a pas d'entier nu dans
 * sa colonne : il est lu comme avant, de même qu'un kilo, un litre ou un nombre calculé (« 1.234 »).
 */
export function dotThousands(
  column: readonly string[],
  pieces = false,
  /** Contenance d'un produit vendu : « 1.500 g » y vaut mille cinq cents même sans autre repère, sauf à côté de « 150.000 g ». */
  packs = false,
): (raw: string, unit: string | null) => string {
  const plain = column.some((c) => /^\s*\d{1,3}(?:\s*[a-zà-ÿ]+\.?)?\s*$/i.test(c));
  const written = packs && !column.some((c) => /^\s*\d{3,}\.\d{3}(?!\d)/.test(c));
  return (raw, unit) => {
    const m = plain || written ? /^\s*([1-9]\d{0,2})\.(\d\d0)\s*([a-zà-ÿ]*)\.?\s*$/i.exec(raw) : null;
    const u = (m?.[3] || unit || "").trim();
    return m && (TINY_UNIT.test(u) || (pieces && PIECE_UNIT.test(u))) ? `${m[1]}${m[2]} ${m[3]}`.trim() : raw;
  };
}

/** « Total », « Sous-total HT » en bas de tableau : une addition, pas un produit (C03-250). */
export const isTotalRow = (r: Pick<PriceListRow, "ref" | "name">) =>
  !(r.ref && r.name) &&
  /^(sous )?total( (general|ht|ttc|tva|page|rayon))*$/.test(normalizeLabel(r.name ?? r.ref ?? ""));

const MONTHS = "janvier fevrier mars avril mai juin juillet aout septembre octobre novembre decembre".split(" ");
/**
 * Période dite par un titre de prix, comparable entre deux colonnes : « Tarif 2027 », « Prix décembre », « Prix 01/12/2026 »
 * (C03-300, C03-376). « Prix décembre | Prix janvier » sans année : janvier suit décembre.
 */
function periodOf(header: string): { year: number; month: number; day: number } {
  // Sans année, « 01/12 » seulement : « Prix 5-10 colis » est un palier de quantité, « 1/2 colis » une moitié.
  const day =
    /(?<!\d)(\d{1,2})[ /.-](\d{1,2})[ /.-]((?:20)?\d{2})(?!\d)/.exec(header) ??
    /(?<!\d)(\d{2})\/(\d{2})(?!\d)/.exec(header);
  if (day && Number(day[2]) <= 12)
    return { year: day[3] ? 2000 + (Number(day[3]) % 100) : 0, month: Number(day[2]), day: Number(day[1]) };
  const h = normalizeLabel(header);
  const month = MONTHS.findIndex((m) => h.split(" ").some((w) => w.length > 2 && m.startsWith(w))) + 1;
  return { year: Number(/\b20\d{2}\b/.exec(h)?.[0] ?? 0), month, day: 0 };
}
/** « Prix S51 », « Tarif sem. 2 », « Semaine 52 » : numéro de semaine, 0 sinon (C03-400). */
function weekOf(header: string): number {
  const week = Number(/\b(?:s|sem|semaine) ?(\d{1,2})\b/.exec(normalizeLabel(header))?.[1] ?? 0);
  return week <= 53 ? week : 0;
}
export function isNewer(header: string, than: string): boolean {
  const week = weekOf(header),
    other = weekOf(than);
  // La semaine 1 suit la semaine 52, sauf si l'année est écrite : l'année est alors comparée plus bas.
  if (week && other && week !== other && periodOf(header).year === periodOf(than).year)
    return periodOf(header).year ? week > other : (week - other + 53) % 53 < 27;
  const a = periodOf(header),
    b = periodOf(than);
  if (a.year !== b.year) return a.year > b.year;
  if (a.month === b.month) return a.day > b.day;
  if (!a.month || !b.month) return a.month > b.month;
  return a.year ? a.month > b.month : (a.month - b.month + 12) % 12 < 6;
}
type Found = Partial<Record<Col, { idx: number; score: number }>>;
function findColumns(cells: string[]): Found {
  const found: Found = {};
  cells.forEach((c, idx) => {
    const k = classify(c);
    const kept = k && found[k.col];
    // « Tarif 2025 | Tarif 2026 » : à égalité, la période la plus récente (C03-300, C03-376) ; la première, donc l'ancienne, était lue.
    const newer = kept && k.col === "price" && k.score === kept.score && isNewer(c, cells[kept.idx]!);
    if (k && (!kept || k.score > kept.score || newer)) found[k.col] = { idx, score: k.score };
  });
  return found;
}
/**
 * « Article | Description » : quand chaque « article » est un code (« A1 », « 100234 »), le nom est dans l'autre colonne ; tous les
 * produits prenaient leur code pour nom (C03-401).
 */
function codesAreNotNames(cells: string[], found: Found, values: (idx: number) => string[]): void {
  if (
    !found.name ||
    found.ref ||
    !/^(articles?|produits?|n article|no article)$/.test(normalizeLabel(cells[found.name.idx] ?? ""))
  )
    return;
  const other = cells.findIndex((c) => /^(description|designation|libelle)s?\b/.test(normalizeLabel(c)));
  const written = values(found.name.idx).filter(Boolean);
  if (other < 0 || !written.length || !written.every((v) => /^[A-Z]{0,4}[-_.]?\d[\dA-Z._-]{0,17}$/i.test(v))) return;
  found.ref = found.name;
  found.name = { idx: other, score: 1 };
}
const complete = (f: Found) => !!f.price && (!!f.name || !!f.ref);

/**
 * Titre sur deux lignes : « Prix » fusionné au-dessus de « TTC | HT » (C03-251). Les deux lignes sont lues ensemble, sinon la
 * première des deux colonnes était prise, même TTC. Null si la ligne suivante est déjà un produit ou un rayon.
 */
function withSubHeader(cells: string[], next: string[] | undefined, found: Found): string[] | null {
  if (!next || [found.name, found.ref].some((k) => k && (next[k.idx] ?? "").trim())) return null;
  if (next.some((c) => /\d/.test(c ?? ""))) return null;
  if (
    !next.some((c) => /^(prix |pu |tarif )?(ht|ttc|net|brut|h t|t t c)( (net|ht|ttc))?$/.test(normalizeLabel(c ?? "")))
  )
    return null;
  let above = "";
  return Array.from({ length: Math.max(cells.length, next.length) }, (_, k) => {
    above = (cells[k] ?? "").trim() || above;
    const under = (next[k] ?? "").trim();
    return under ? `${above} ${under}` : (cells[k] ?? "");
  });
}

/** Débuts des tableaux posés côte à côte sous les mêmes titres (« Produit | Prix |  | Produit | Prix »), sinon un seul. */
function sideBySide(cells: string[]): [number, number][] {
  const labels = cells.map(normalizeLabel);
  const first = labels.findIndex(Boolean);
  const starts = labels.flatMap((l, k) => (l === labels[first] ? [k] : []));
  const parts = starts.map((from, k): [number, number] => [from, starts[k + 1] ?? cells.length]);
  return parts.length > 1 && parts.every(([a, b]) => complete(findColumns(cells.slice(a, b))))
    ? parts
    : [[0, Number.MAX_SAFE_INTEGER]];
}

/**
 * Mercuriale exportée par ALTAIR (C03-274) : son « Prix HT » est celui du conditionnement écrit dans « Contenu » et « Unité ».
 * Relue comme un tarif ordinaire, 19,20 € les 6 L devenait 19,20 € le litre.
 */
function altairExport(cells: string[]) {
  const labels = cells.map(normalizeLabel);
  const at = (l: string) => labels.indexOf(l);
  const [price, name, content, unit] = [at("prix ht"), at("produit"), at("contenu"), at("unite")];
  if ([price, name, content, unit].includes(-1) || (at("prix compare ht") < 0 && at("meilleur prix ht") < 0))
    return null;
  return { price, name, content, unit, supplier: at("fournisseur") };
}

/** Lignes relues pour tout le fichier : chaque tableau posé côte à côte relit les siennes, sur chaque feuille (C13-171). */
const MAX_ROW_READS = 200_000;
const rowReads = () => ({ rows: MAX_ROW_READS });

/** Lit une feuille : ses prix, ou pourquoi elle n'en a pas. */
function readPriceTable(table: string[][], left = rowReads()): PriceList | "sans en-tête" | "vide" {
  for (let i = 0; i < Math.min(table.length, 15); i++) {
    const top = table[i] ?? [];
    if (!complete(findColumns(top))) continue;
    const joined = withSubHeader(top, table[i + 1], findColumns(top));
    const header = joined ?? top;
    const parts = sideBySide(header);
    left.rows -= parts.length * (table.length - i);
    if (left.rows < 0) throw new PriceListError("Trop de tableaux ou de feuilles dans ce fichier : découpez-le.");
    const rows: PriceListRow[] = [];
    let columns: PriceList["columns"] | null = null;
    parts.forEach(([from, to], part) => {
      const cells = header.slice(from, to);
      const found = findColumns(cells);
      const ours = altairExport(cells);
      if (!ours)
        codesAreNotNames(cells, found, (idx) =>
          table.slice(i + 1, i + 200).map((row) => (row[from + idx] ?? "").trim()),
        );
      if (ours) {
        found.price = { idx: ours.price, score: 0 };
        found.name = { idx: ours.name, score: 0 };
        const suppliers = new Set(table.slice(i + 1).map((r) => normalizeLabel(r[from + ours.supplier] ?? "")));
        suppliers.delete("");
        if (ours.supplier >= 0 && suppliers.size > 1)
          throw new PriceListError(
            "Ce fichier réunit plusieurs fournisseurs. Sur la page Mercuriales, exportez un seul fournisseur, puis importez ce fichier sur sa fiche.",
          );
      }
      const at = (row: string[], k: Col) => (found[k] ? (row[from + found[k]!.idx] ?? "").trim() || null : null);
      const label = (k: Col) => (found[k] ? (cells[found[k]!.idx] ?? "").trim() : null);
      columns ??= { ref: label("ref"), name: label("name"), price: label("price")!, unit: label("unit") };
      let mine: (PriceListRow & { at: number; own: boolean })[] = [];
      // « 1.500 g » au milieu de « 250 g » : mille cinq cents grammes, pas un gramme et demi (C12-400).
      const written = (k: Col) =>
        dotThousands(
          table.slice(i + 1).map((row) => at(row, k) ?? ""),
          false,
          true,
        );
      const [unitText, packText] = [written("unit"), written("pack")];
      const spelled = (raw: string | null, read: typeof unitText) => (raw === null ? null : read(raw, null));
      for (let j = i + (joined ? 2 : 1); j < table.length; j++) {
        const row = table[j] ?? [];
        const ref = at(row, "ref"),
          name = at(row, "name"),
          rawPrice = at(row, "price") ?? "";
        if (!ref && !name) continue;
        // Titres répétés en haut de chaque page imprimée.
        if (rawPrice && rawPrice === at(top, "price") && name === at(top, "name")) continue;
        const unit = spelled(at(row, "unit"), unitText) ?? packContent(spelled(at(row, "pack"), packText));
        const content = ours && unit ? (row[from + ours.content] ?? "").trim() : "";
        // « 1 kg » s'écrit « kg » : l'aperçu montre l'unité seule.
        const read = priceWithUnit(rawPrice, content && content !== "1" ? `${content} ${unit}` : unit);
        const place = parts.length > 1 ? { place: `tableau ${part + 1}, ligne ${j + 1}` } : {};
        const line = part * table.length + j + 1;
        mine.push({ line, ...place, ref, name, unit: read.unit, price: read.price, rawPrice, at: j, own: read.own });
        if (rows.length + mine.length > MAX_PRICE_LIST_ROWS)
          throw new PriceListError(`Trop de lignes (maximum ${MAX_PRICE_LIST_ROWS}).`);
      }
      mine = mine.filter((r) => !isTotalRow(r));
      const said = headerPriceUnit(cells[found.price!.idx] ?? "");
      // Une unité écrite dans la case du prix (« 12 €/pièce ») reste plus précise que le titre.
      const box = ours ? null : headerContainer(cells[found.price!.idx] ?? "");
      for (const r of mine) {
        if (r.own || /\/|\b(par|le|la)\b/i.test(r.rawPrice)) continue;
        if (said) r.unit = said;
        else if (box && isPlainUnit(r.unit)) r.unit = box;
      }
      if (found.vat) {
        const rates = fileVatColumn(mine.map((r) => at(table[r.at]!, "vat")));
        mine.forEach((r, k) => (r.vat = rates[k]!));
      }
      rows.push(...mine.map(({ at: _, own: __, ...r }) => r));
    });
    return rows.length ? { rows, headerLine: i + 1, columns: columns! } : "vide";
  }
  return "sans en-tête";
}

const noPrice = (why: "sans en-tête" | "vide") =>
  new PriceListError(
    why === "vide"
      ? "Aucune ligne de prix sous l'en-tête."
      : "En-tête introuvable : le fichier doit contenir une colonne « Prix » (ou « Tarif ») et une colonne « Désignation » ou « Référence ».",
  );

/** Repère l'en-tête et extrait les lignes de prix. */
export function extractPriceRows(table: string[][]): PriceList {
  const list = readPriceTable(table);
  if (typeof list === "string") throw noPrice(list);
  return list;
}

/**
 * Mercuriale complète (C03-251) : toutes les feuilles visibles du classeur, pas seulement la première. Un tarif rangé après une
 * page de garde était refusé, et « Fruits » à côté de « Légumes » était oublié sans un mot. Un produit déjà lu sur une feuille
 * précédente n'est pas repris : la première feuille garde la main, comme avant. `text` sert à reconnaître le fournisseur.
 */
export function readPriceFile(fileName: string, bytes: Uint8Array): { list: () => PriceList; text: string } {
  const all: XlsxSheet[] =
    /\.xlsx$/i.test(fileName) && bytes.byteLength <= MAX_PRICE_LIST_BYTES
      ? readSheets(bytes)
      : [{ name: "", rows: readTable(fileName, bytes) }];
  const visible = all.some((x) => !x.hidden) ? all.filter((x) => !x.hidden) : all;
  const head = (x: XlsxSheet) => x.rows.slice(0, 40).map((r) => r.join(" "));
  return { list: () => mergeSheets(visible), text: visible.slice(0, 10).flatMap(head).join("\n") };
}

function mergeSheets(sheets: XlsxSheet[]): PriceList {
  const left = rowReads();
  const read = sheets.map((x) => ({ name: x.name, size: x.rows.length, list: readPriceTable(x.rows, left) }));
  const good = read.flatMap((x) => (typeof x.list === "string" ? [] : [{ ...x, list: x.list }]));
  if (!good.length) throw noPrice(read.some((x) => x.list === "vide") ? "vide" : "sans en-tête");
  if (good.length === 1) return good[0]!.list;
  const seen = new Set<string>();
  const rows: PriceListRow[] = [];
  let offset = 0;
  for (const x of good) {
    const keys: string[] = [];
    for (const r of x.list.rows) {
      const key = r.ref ? `r:${normalizeLabel(r.ref)}` : `n:${normalizeLabel(r.name ?? "")}|${r.unit ?? ""}`;
      if (seen.has(key)) continue;
      keys.push(key);
      rows.push({ ...r, line: offset + r.line, place: `${x.name}, ${r.place ?? `ligne ${r.line}`}` });
    }
    keys.forEach((k) => seen.add(k));
    offset += Math.max(x.size, ...x.list.rows.slice(-1).map((r) => r.line));
    if (rows.length > MAX_PRICE_LIST_ROWS) throw new PriceListError(`Trop de lignes (maximum ${MAX_PRICE_LIST_ROWS}).`);
  }
  return { ...good[0]!.list, rows, sheets: good.map((x) => x.name) };
}

/** Variation en % (arrondie à 0,1) ; null sans ancien prix ou ancien prix nul. */
export function variationPct(oldPrice: string | null, newPrice: string): D | null {
  if (oldPrice === null) return null;
  const o = new D(oldPrice);
  if (o.isZero()) return null;
  return new D(newPrice).minus(o).div(o).times(100).toDecimalPlaces(1, D.ROUND_HALF_UP);
}
