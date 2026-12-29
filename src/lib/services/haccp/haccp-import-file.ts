/**
 * Ouverture d'un fichier d'historique HACCP (Excel, CSV, PDF) : le format est lu dans le contenu, jamais dans l'extension
 * seule, parce que beaucoup de logiciels nomment « .xls » un tableau HTML, un CSV ou un .xlsx. Rien n'est enregistré ici.
 */
import Papa from "papaparse";
import { decodeText, guessDelimiter, readXlsxSheets } from "@/lib/imports/price-list";
import { guillemetOuvert } from "@/lib/imports/csv-records";
import { DomainError } from "@/lib/errors";
import { readPdfSandboxed, PdfSandboxError } from "@/lib/files/pdf-sandbox";
import { xlsToXlsx } from "@/lib/pdf-engine/office";
import {
  HaccpImportError,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_ROWS,
  readMarkupTable,
  tableFromPdfItems,
  type ImportTable,
} from "@/lib/imports/haccp-history";

const MAX_PDF_PAGES = 200;
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export type OpenedFile = {
  mime: string;
  tables: ImportTable[];
  /** PDF : texte complet (dates de la période d'un document gardé tel quel) ; null pour un tableur. */
  pdfText: string | null;
};

const starts = (b: Uint8Array, sig: number[]) => sig.every((v, i) => b[i] === v);
const sheets = (bytes: Uint8Array) => readXlsxSheets(bytes, { typed: true, maxRows: MAX_IMPORT_ROWS + 100 });

export async function openHistoryFile(fileName: string, bytes: Uint8Array): Promise<OpenedFile> {
  if (!bytes.byteLength) throw new HaccpImportError("Fichier vide.");
  if (bytes.byteLength > MAX_IMPORT_BYTES)
    throw new HaccpImportError("Plus de 5 Mo : exportez en Excel, ou un mois à la fois.");
  try {
    if (starts(bytes, [0x50, 0x4b, 0x03, 0x04])) return { mime: XLSX, tables: sheets(bytes), pdfText: null };
    if (starts(bytes, [0xd0, 0xcf, 0x11, 0xe0])) {
      // Classeur chiffré : converti, il donnait un tableau de signes illisibles (C07-247).
      if (Buffer.from(bytes).includes(Buffer.from("EncryptedPackage", "utf16le")))
        throw new HaccpImportError(
          "Fichier protégé par un mot de passe : enregistrez-le sans mot de passe dans Excel.",
        );
      return { mime: "application/vnd.ms-excel", tables: sheets(await xlsToXlsx(bytes)), pdfText: null };
    }
    if (starts(bytes, [0x25, 0x50, 0x44, 0x46])) {
      const pdf = await readPdfSandboxed(bytes, { items: true, maxPages: MAX_PDF_PAGES });
      // Au-delà des pages lues, rien n'est importé à moitié : le PDF est gardé tel quel.
      const pages = pdf.items ?? [];
      return {
        mime: "application/pdf",
        tables: pdf.numPages > MAX_PDF_PAGES ? [] : tableFromPdfItems(pages),
        pdfText: pages.map((p) => p.map((i) => i.str).join(" ")).join("\n"),
      };
    }
  } catch (e) {
    if (e instanceof PdfSandboxError) throw new HaccpImportError(e.message);
    if (e instanceof DomainError) throw new HaccpImportError(e.message);
    throw e;
  }
  const text = decodeText(bytes);
  if (text.includes("\0")) throw new HaccpImportError("Format non reconnu : envoyez un fichier Excel, CSV ou PDF.");
  if (/^\s*</.test(text)) {
    const tables = readMarkupTable(text);
    if (!tables.length) throw new HaccpImportError("Aucun tableau dans ce fichier.");
    return { mime: "application/vnd.ms-excel", tables, pdfText: null };
  }
  if (!/\.(csv|txt|tsv|xls)$/i.test(fileName))
    throw new HaccpImportError("Format non reconnu : envoyez un fichier Excel, CSV ou PDF.");
  const parsed = Papa.parse<string[]>(text.trimEnd(), {
    delimiter: guessDelimiter(text),
    preview: MAX_IMPORT_ROWS + 101,
  });
  const ouvert = guillemetOuvert(parsed.errors);
  if (ouvert) throw new HaccpImportError(`Ligne ${ouvert.line} : ${ouvert.message}`);
  if (parsed.data.length > MAX_IMPORT_ROWS + 100)
    throw new HaccpImportError(
      `Plus de ${MAX_IMPORT_ROWS.toLocaleString("fr-FR")} lignes : exportez une période plus courte.`,
    );
  return { mime: "text/csv", tables: [{ name: "", rows: parsed.data }], pdfText: null };
}
