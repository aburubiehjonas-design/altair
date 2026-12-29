/**
 * ALTAÏR PDF, lot 2 (v0.665) : conversions bureautiques avec LibreOffice (MPL-2.0, programme séparé, accord de Jonas
 * du 20/12/2026). Serveur seulement.
 *
 * - Word, Excel, PowerPoint, OpenDocument, RTF, texte et CSV → PDF.
 * - PDF → Word (texte modifiable, mise en page approchée) et PDF → PowerPoint (une diapositive par page).
 *
 * Sécurité : un profil LibreOffice neuf par traitement, dans le dossier de travail effacé à la fin, avec macros
 * interdites, liens externes jamais mis à jour et références non fiables bloquées ; les liens vers d'autres fichiers ou
 * sites sont en plus retirés du document avant la conversion (external-links.ts). Le format réel est lu dans le
 * contenu (archive OOXML/ODF, fichier OLE, RTF, texte UTF-8), jamais dans l'extension seule.
 * Contrôle de chaque conversion : PDF valide, pages, mots et montants retrouvés par rapport au texte de la source.
 */
import { pluriel } from "@/lib/format/pluriel";
import { logged } from "@/lib/fallback";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { compteur, parMorceaux, remplacerMotif, zipParMorceaux, type Morceaux } from "@/lib/files/par-morceaux";
import { openZip } from "@/lib/files/unzip";
import { PdfEngineError, engineFailed, oneJobAtATime, runEngine, withWorkDir } from "./exec";
import { withoutDeadReferences } from "./dead-references";
import { withoutExternalLinks } from "./external-links";
import {
  hasTrackedChanges,
  hiddenSlides,
  mayHide,
  withoutHiddenShapes,
  withoutHiddenText,
  wordComments,
} from "./office-hidden";
import { garbledNote, refuseTooManyWords } from "./helpers";
import { putInput } from "./inspect";
import { oneWordPerLine } from "./parse";
import { hasWords, missingAmounts, signsMissing, wordRetention } from "./retention";
import { stem } from "./names";
import { preparePdf, requirePdfPermission, type InputFile } from "./prepare";
import { checkPdf, type QcCheck } from "./qc";
import { isImageFormat, sniffFormat } from "./sniff";
import { OCR_MAX_PAGES_PER_JOB, PDF_MAX_FILE_BYTES, frBytes } from "./limits";
import { printedOnly } from "./printed-cells";
import { hasToday, withSavedFields } from "./saved-fields";
import { withSavedValues } from "./saved-values";
import { widenColumns } from "./column-widths";
import { MAX_UNZIPPED, fitSheets } from "./sheet-fit";
import { searchableScans } from "./hidden-layer";
import { scansWithText } from "./scan-slides";
import { levelPdf } from "./aside";
import { markFaint, restoreFaint } from "./faint";
import { uprightText } from "./upright";
import { framedPages, hasFills, shapeRanks, slidesText } from "./office-place";
import { drawnAsPictures, drawnFields, onePageSize, rewrittenText } from "./slide-rewrite";
import { editableSlides } from "./slide-text";
import { editableWord } from "./word";
import { parseLayout } from "./word-layout";
import { pageByPage } from "./page-by-page";
import { linksIn, type LinkedPage } from "./page-links";
import { linkedFrames, linkedSlides } from "./slide-links";
import { pdfwrite } from "./pdfwrite";

export type OfficeFamily = "texte" | "tableur" | "presentation";
export interface OfficeFormat {
  family: OfficeFamily;
  ext: string;
  label: string;
  /** Macros présentes dans le fichier (jamais exécutées). */
  macros: boolean;
  /** Nombre de diapositives (présentations OOXML/ODF), sinon null. */
  slides: number | null;
}

const extOf = (name: string) => (/\.([a-z0-9]{1,5})$/i.exec(name)?.[1] ?? "").toLowerCase();

/** Texte lisible : UTF-8 valide, sans octet nul. Règle pure. */
export function isPlainText(b: Uint8Array): boolean {
  if (!b.length || b.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(b.subarray(0, Math.min(b.length, 256 * 1024)));
    return true;
  } catch {
    // Coupure au milieu d'un caractère à la limite des 256 Ko : on retente un peu plus court.
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(b.subarray(0, Math.min(b.length, 256 * 1024 - 3)));
      return b.length > 256 * 1024 - 3;
    } catch {
      return false;
    }
  }
}

const TEXT_EXT = ["csv", "txt", "md", "html", "htm"];

/**
 * Texte remis en UTF-8, ou null si ce n'en est pas un. Excel et le Bloc-notes français enregistrent souvent un CSV ou un
 * texte en Windows-1252, et « Texte Unicode » en UTF-16 : la lecture au hasard donnerait « CrÃ¨me » ou un refus. Le nom doit
 * annoncer un texte, sinon n'importe quel fichier serait lisible en Windows-1252. Règle pure.
 */
export function toUtf8(name: string, b: Uint8Array): Uint8Array | null {
  if (!TEXT_EXT.includes(extOf(name))) return isPlainText(b) ? b : null;
  // Vieux fichiers de Mac et de caisses : seul un retour chariot sépare les lignes, qui se suivraient sans lui.
  if (b.includes(13) && !b.includes(10)) b = b.map((c) => (c === 13 ? 10 : c));
  const wide = b[0] === 0xff && b[1] === 0xfe ? "utf-16le" : b[0] === 0xfe && b[1] === 0xff ? "utf-16be" : null;
  if (!wide && isPlainText(b)) return b;
  // Octets de commande : c'est un fichier binaire renommé, pas un texte.
  if (!wide && (!b.length || b.some((c) => c < 32 && ![9, 10, 12, 13].includes(c)))) return null;
  const text = new TextDecoder(wide ?? "windows-1252").decode(b);
  // Une page web annonce son ancien codage : il ne correspond plus.
  return new TextEncoder().encode(text.replace(/(<meta[^<>]{0,500}?charset\s{0,9}=\s{0,9}["']?)[\w-]+/gi, "$1utf-8"));
}

const has = (b: Uint8Array, word: string) => Buffer.from(b.buffer, b.byteOffset, b.length).includes(word, 0, "utf16le");
const isOle = (b: Uint8Array) => [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].every((v, i) => b[i] === v);

/**
 * Document d'un logiciel de gestion ancien, aux noms de fichiers internes écrits à la façon de Windows (« xl\\workbook.xml »)
 * ou en minuscules : Excel et Word l'ouvrent, LibreOffice non. Rendu avec les noms attendus ; null s'il n'y a rien à changer.
 */
export const usualNames = (bytes: Uint8Array) => parMorceaux(renamedParts(bytes));

function* renamedParts(bytes: Uint8Array): Morceaux<Uint8Array | null> {
  const types = "[Content_Types].xml";
  try {
    const names: string[] = [];
    openZip(bytes, { filter: (f) => (names.push(f.name), false) });
    const root = names.find((n) => n.toLowerCase() === types.toLowerCase());
    if (!root || (root === types && !names.some((n) => n.includes("\\")))) return null;
    let size = 0;
    const files = openZip(bytes, { filter: (f) => (size += f.originalSize) <= MAX_UNZIPPED });
    if (Object.keys(files).length < names.length) return null;
    return yield* zipParMorceaux(
      Object.fromEntries(
        Object.entries(files).map(([n, data]) => [n === root ? types : n.replaceAll("\\", "/"), data] as const),
      ),
    );
  } catch {
    return null;
  }
}

/**
 * Document chiffré par un mot de passe : Office récent, OpenDocument, et anciens Word, Excel et PowerPoint, lus dans
 * l'en-tête de leur contenu, posé au début d'un secteur de 512 octets. Règle pure.
 */
export function officeLocked(b: Uint8Array): boolean {
  if (b[0] === 0x50 && b[1] === 0x4b) {
    try {
      const name = "META-INF/manifest.xml";
      const xml = openZip(b, { filter: (f) => f.name === name && f.originalSize < 4_000_000 })[name];
      return !!xml && Buffer.from(xml).includes("encryption-data");
    } catch {
      return false;
    }
  }
  if (!isOle(b)) return false;
  if (has(b, "EncryptedPackage") || has(b, "EncryptedSummary")) return true;
  const u16 = (at: number) => b[at]! | (b[at + 1]! << 8);
  for (let at = 512; at + 16 <= b.length; at += 512) {
    if (u16(at) === 0xa5ec) return (b[at + 11]! & 1) === 1;
    // Classeur Excel 97 à 2003 : l'enregistrement « FILEPASS » (0x2F) suit de près celui du début.
    if (u16(at) !== 0x0809 || u16(at + 4) !== 0x0600 || u16(at + 6) !== 5) continue;
    for (let i = 0, p = at; i < 12 && p + 4 <= b.length; i++, p += 4 + u16(p + 2)) if (u16(p) === 0x2f) return true;
    return false;
  }
  return false;
}

/** Pourquoi un fichier n'est pas converti, et quoi faire. Règle pure. */
export function officeRefusal(name: string, b: Uint8Array): string {
  if (!b.length) return `${name} est vide.`;
  const real = sniffFormat(b.subarray(0, 2048));
  if (real === "pdf") return `${name} est déjà un PDF.`;
  if (isImageFormat(real)) return `${name} est une image : utilisez « Images en PDF ».`;
  if (officeLocked(b))
    return `${name} est protégé par un mot de passe : retirez-le dans le logiciel qui l'a créé (Word, Excel, PowerPoint…), puis renvoyez le fichier.`;
  if (real === "zip" && /^(doc|xls|ppt)[xm]$|^od[tsp]$/.test(extOf(name)))
    return `${name} est abîmé, incomplet, ou n'est pas un vrai document Office : ouvrez-le et enregistrez-le à nouveau.`;
  return `${name} : format non reconnu d'après son contenu (Word, Excel, PowerPoint, OpenDocument, RTF, texte ou CSV).`;
}

/** Format bureautique réel d'après le contenu (et l'extension pour départager). Règle pure. null = non pris en charge. */
export function detectOffice(name: string, b: Uint8Array): OfficeFormat | null {
  const ext = extOf(name);
  // Archive ZIP : OOXML (docx, xlsx, pptx) ou OpenDocument (odt, ods, odp), lus d'après les noms des entrées.
  if (b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04) {
    let names: string[] = [];
    let mimetype = "";
    try {
      const files = openZip(b, {
        filter: (f) => {
          names.push(f.name);
          return f.name === "mimetype" && f.originalSize < 200;
        },
      });
      if (files.mimetype) mimetype = new TextDecoder().decode(files.mimetype);
    } catch {
      return null;
    }
    names = names.slice(0, 20_000);
    const macros = names.some((n) => /vbaProject\.bin$|^Basic\//i.test(n));
    const count = (re: RegExp) => names.filter((n) => re.test(n)).length;
    if (mimetype.includes("opendocument.text"))
      return { family: "texte", ext: "odt", label: "OpenDocument texte", macros, slides: null };
    if (mimetype.includes("opendocument.spreadsheet"))
      return { family: "tableur", ext: "ods", label: "OpenDocument tableur", macros, slides: null };
    if (mimetype.includes("opendocument.presentation"))
      return { family: "presentation", ext: "odp", label: "OpenDocument présentation", macros, slides: null };
    if (!names.includes("[Content_Types].xml")) return null;
    if (names.some((n) => n.startsWith("word/")))
      return { family: "texte", ext: macros ? "docm" : "docx", label: "Word", macros, slides: null };
    if (names.some((n) => n.startsWith("xl/")))
      return { family: "tableur", ext: macros ? "xlsm" : "xlsx", label: "Excel", macros, slides: null };
    if (names.some((n) => n.startsWith("ppt/")))
      return {
        family: "presentation",
        ext: macros ? "pptm" : "pptx",
        label: "PowerPoint",
        macros,
        slides: count(/^ppt\/slides\/slide\d+\.xml$/),
      };
    return null;
  }
  // Ancien format binaire Office (OLE) : doc, xls ou ppt, d'après l'extension, sinon d'après ce qu'il contient.
  if (isOle(b)) {
    const families: Record<string, OfficeFamily> = { doc: "texte", xls: "tableur", ppt: "presentation" };
    if (has(b, "EncryptedPackage")) return null;
    const ext = families[extOf(name)]
      ? extOf(name)
      : has(b, "WordDocument")
        ? "doc"
        : has(b, "Workbook")
          ? "xls"
          : has(b, "PowerPoint Document")
            ? "ppt"
            : "";
    const family = families[ext];
    if (!family) return null;
    return { family, ext, label: `${ext.toUpperCase()} (ancien Office)`, macros: false, slides: null };
  }
  if (String.fromCharCode(...b.subarray(0, 5)) === "{\\rtf")
    return { family: "texte", ext: "rtf", label: "RTF", macros: false, slides: null };
  if (isPlainText(b)) {
    if (ext === "csv") return { family: "tableur", ext: "csv", label: "CSV", macros: false, slides: null };
    if (ext === "html" || ext === "htm")
      return { family: "texte", ext: "html", label: "HTML", macros: false, slides: null };
    if (ext === "md") return { family: "texte", ext: "txt", label: "Texte", macros: false, slides: null };
    return { family: "texte", ext: "txt", label: "Texte", macros: false, slides: null };
  }
  return null;
}

/** Colonnes lues comme du texte : « 0045 », « 12,50 » et « 03/04/2026 » restent écrits comme dans le fichier. */
const CSV_AS_WRITTEN = Array.from({ length: 200 }, (_, i) => `${i + 1}/2`).join("/");

/** Séparateur d'un CSV d'après sa première ligne (point-virgule en France). Règle pure. */
export function csvSeparator(text: string): ";" | "," | "\t" {
  const first = text.split(/\r?\n/, 1)[0] ?? "";
  const n = (c: string) => first.split(c).length - 1;
  const counts = { ";": n(";"), ",": n(","), "\t": n("\t") } as const;
  if (counts["\t"] > counts[";"] && counts["\t"] > counts[","]) return "\t";
  return counts[";"] >= counts[","] ? ";" : ",";
}

// Profil LibreOffice : macros interdites (niveau « très élevé », exécution désactivée), liens externes jamais mis à jour.
const registry = (locale: string) => `<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="BlockUntrustedRefererLinks" oor:op="fuse"><value>true</value></prop></item>
<item oor:path="/org.openoffice.Office.Writer/Content/Update"><prop oor:name="Link" oor:op="fuse"><value>2</value></prop></item>
<item oor:path="/org.openoffice.Office.Calc/Content/Update"><prop oor:name="Link" oor:op="fuse"><value>2</value></prop></item>
<item oor:path="/org.openoffice.Setup/L10N"><prop oor:name="ooSetupSystemLocale" oor:op="fuse"><value>${locale}</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Misc"><prop oor:name="UseOpenCL" oor:op="fuse"><value>false</value></prop></item>
</oor:items>
`;

async function soffice(dir: string, args: string[], outDir: string, timeoutMs?: number): Promise<void> {
  // PDF et texte à la française, comme l'Excel de la personne : sinon 1234,5 s'imprime « 1,234.50 € ». Un classeur, lui,
  // s'écrit à l'anglaise : en français, LibreOffice change « 0.00 € » en « 0.00,€ », et 1 200,50 € devient 1,20 €.
  const locale = args.some((a) => a.startsWith("xlsx")) ? "en-US" : "fr-FR";
  const profile = join(dir, `profil-${locale}`);
  await mkdir(join(profile, "user"), { recursive: true });
  await writeFile(join(profile, "user", "registrymodifications.xcu"), registry(locale));
  await mkdir(outDir, { recursive: true });
  const r = await runEngine(
    "soffice",
    [
      "--headless",
      "--norestore",
      "--nolockcheck",
      "--nodefault",
      "--nologo",
      `-env:UserInstallation=file://${profile}`,
      ...args,
      "--outdir",
      outDir,
    ],
    { cwd: dir, ...(timeoutMs ? { timeoutMs } : {}) },
  );
  // 137 et 152 : arrêté par la limite de mémoire ou de temps de calcul.
  if (r.code === 137 || r.code === 152)
    throw new PdfEngineError("Ce document est trop long ou trop lourd pour être converti en une fois : divisez-le.");
  // 134 et 139 : arrêt brutal, le plus souvent faute de mémoire.
  if (r.code === 134 || r.code === 139)
    throw new PdfEngineError("Ce document est trop chargé, ou abîmé, pour être converti en une fois : divisez-le.");
  if (r.code !== 0)
    throw engineFailed(
      "LibreOffice",
      r.code,
      "Ce fichier n'a pas pu être converti : ouvrez-le pour vérifier qu'il se lit, enregistrez-le de nouveau, puis réessayez.",
    );
}

async function onlyFile(outDir: string, ext: string): Promise<string> {
  const files = (await readdir(outDir)).filter((f) => f.toLowerCase().endsWith(`.${ext}`));
  if (!files.length)
    throw new PdfEngineError("La conversion n'a rien donné : document illisible ou protégé par un mot de passe.");
  return join(outDir, files[0]!);
}

/** Classeur de l'ancien format Excel (.xls binaire) converti en .xlsx : cellules et formats de date gardés, macros jamais lancées. */
export async function xlsToXlsx(bytes: Uint8Array): Promise<Uint8Array> {
  return oneJobAtATime(() =>
    withWorkDir(async (dir) => {
      const src = await putInput(dir, "source.xls", bytes);
      const out = join(dir, "xlsx");
      await soffice(dir, ["--convert-to", "xlsx:Calc MS Excel 2007 XML", src], out);
      return new Uint8Array(await readFile(await onlyFile(out, "xlsx")));
    }),
  );
}

async function pdfText(dir: string, file: string): Promise<string> {
  const r = await runEngine("pdftotext", ["-q", "-enc", "UTF-8", file, "-"], {
    cwd: dir,
    maxOutputBytes: 128 * 1024 * 1024,
  });
  return r.stdout.toString("utf8");
}

async function pageCount(dir: string, file: string): Promise<number> {
  const r = await runEngine("qpdf", ["--show-npages", file], { cwd: dir });
  return r.code === 0 ? Number(r.stdout.toString().trim()) || 0 : 0;
}

type Out = { name: string; path: string; mime: string; checks: QcCheck[] };
type Run = { outputs: Out[]; notes: string[]; engines: string[]; data?: unknown };

const MIME = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

/** Mots et montants de la source retrouvés dans le résultat : contrôle partagé par les conversions. Règle pure. */
export async function contentChecks(source: string, result: string, minRetention: number): Promise<QcCheck[]> {
  const checks: QcCheck[] = [];
  if (!hasWords(source)) {
    checks.push({
      label: "Texte conservé",
      status: "attention",
      detail: "La source ne contient pas de texte à comparer.",
    });
    return checks;
  }
  const ret = await wordRetention(source, result, true);
  // Un mot par ligne : deux colonnes voisines (« 100 » et « 100,50 ») ne se lisent pas comme un seul montant.
  checks.push({
    label: "Texte conservé",
    status: ret >= minRetention ? "ok" : ret >= minRetention - 0.1 ? "attention" : "echec",
    detail: `${Math.floor(ret * 1000) / 10} % des mots retrouvés`.replace(".", ","),
  });
  const lost = await missingAmounts(oneWordPerLine(source), oneWordPerLine(result));
  checks.push(
    lost.length
      ? { label: "Montants conservés", status: "echec", detail: `Absents du résultat : ${lost.slice(0, 5).join(", ")}` }
      : { label: "Montants conservés", status: "ok", detail: "" },
  );
  return checks;
}

/**
 * Classeur prêt à imprimer : feuilles trop larges ramenées à la largeur de la page, titres répétés. Un CSV ou un ancien
 * classeur passe d'abord en .xlsx ; s'il n'y a rien à régler, c'est le fichier d'origine qui est converti.
 */
async function fittedBook(
  dir: string,
  i: string,
  src: string,
  label: string,
  fmt: OfficeFormat,
  infilter: string[],
  /** Place à donner aux montants et aux dates dans les colonnes trop étroites. */
  numberChars = 0,
) {
  let book = src;
  if (!["xlsx", "xlsm"].includes(fmt.ext)) {
    const out = join(dir, `classeur-${i}`);
    await soffice(dir, [...infilter, "--convert-to", "xlsx:Calc MS Excel 2007 XML", src], out);
    book = await onlyFile(out, "xlsx");
  }
  const asGiven = new Uint8Array(await readFile(book));
  const wide = numberChars ? await widenColumns(asGiven, numberChars) : null;
  if (numberChars && !wide) return null;
  const fit = (await fitSheets(wide ?? asGiven, fmt.ext === "csv")) ?? (wide && { bytes: wide, fitted: 0 });
  if (!fit) return null;
  const inside = join(dir, `ajuste-${i}`);
  await mkdir(inside);
  return { path: await putInput(inside, `${label}.xlsx`, fit.bytes), fitted: fit.fitted };
}

const NARROW = "Des colonnes sont trop étroites pour leur contenu";
/** Montants ou dates imprimés « ### ». */
const hasHashes = (text: string) => /#{3,}/.test(text);

/**
 * Un tableau n'est pas refusé parce que ses colonnes sont trop étroites : il sort comme à l'impression dans Excel, et la
 * personne sait quoi élargir. En dessous de la moitié du texte, c'est la conversion qui a échoué. Règle pure.
 */
export async function sheetChecks(source: string, result: string): Promise<QcCheck[]> {
  const checks = await contentChecks(source, result, 0.98);
  const kept = !hasWords(source) || (await wordRetention(source, result)) >= 0.5;
  const poor = checks.some((c) => c.status !== "ok") && hasWords(source);
  if (!kept || !(poor || hasHashes(result))) return checks;
  return [
    ...checks.map((c) => (c.status === "echec" ? { ...c, status: "attention" as const } : c)),
    {
      label: NARROW,
      status: "attention",
      detail: `${hasHashes(result) ? "des montants ou des dates s'affichent ###" : "du texte est coupé"}, comme à l'impression dans Excel. Élargissez-les dans le fichier, puis recommencez.`,
    },
  ];
}

/** Classeur réduit à ce qui s'imprime, pour le comparer au PDF ; null si tout s'imprime. Dit ce qui n'est pas repris. */
async function printedBook(dir: string, i: number, src: string, fmt: OfficeFormat, name: string, notes: string[]) {
  // Un .xlsx se lit tel quel ; il n'est réécrit par LibreOffice (valeurs calculées) que s'il cache quelque chose.
  if (["xlsx", "xlsm"].includes(fmt.ext) && !(await printedOnly(new Uint8Array(await readFile(src))))) return null;
  const out = join(dir, `complet-${i}`);
  await soffice(dir, ["--convert-to", "xlsx:Calc MS Excel 2007 XML", src], out);
  const shown = await printedOnly(new Uint8Array(await readFile(await onlyFile(out, "xlsx"))));
  if (!shown) return null;
  if (shown.sheets.length)
    notes.push(
      `${name} : ${pluriel(shown.sheets.length, "feuille masquée non reprise", "feuilles masquées non reprises")} (${shown.sheets
        .slice(0, 5)
        .map((s) => `« ${s} »`)
        .join(", ")}).`,
    );
  if (shown.cells)
    notes.push(
      `${name} : des lignes ou colonnes masquées, ou hors de la zone d'impression, ne sont pas dans le PDF, comme à l'impression dans Excel.`,
    );
  const inside = join(dir, `imprime-${i}`);
  await mkdir(inside);
  return putInput(inside, "imprime.xlsx", shown.bytes);
}

/** Même classeur aux colonnes larges : LibreOffice exporte les nombres comme affichés, « 1,20E+03 » s'ils manquent de place. */
async function roomyBook(dir: string, i: number, book: string): Promise<string> {
  const wide = /\.xls[xm]$/.test(book) ? await widenColumns(new Uint8Array(await readFile(book)), 26) : null;
  if (!wide) return book;
  const inside = join(dir, `large-${i}`);
  await mkdir(inside);
  return putInput(inside, "large.xlsx", wide);
}

/** Document texte sous sa forme .docx, pour savoir ce qu'il cache ; null si c'est inutile ou impossible. */
async function asWord(dir: string, i: number, src: string, ext: string, bytes: Uint8Array): Promise<Uint8Array | null> {
  if (/^doc[xm]$/.test(ext)) return bytes;
  return mayHide(ext, bytes) ? renewed(dir, i, src, "docx") : null;
}

/** Ancien format récrit par LibreOffice dans le format actuel, pour le lire ; null s'il n'y arrive pas. */
async function renewed(dir: string, i: number, src: string, ext: "docx" | "pptx"): Promise<Uint8Array | null> {
  const to = join(dir, `${ext}-${i}`);
  try {
    await soffice(dir, ["--convert-to", ext, src], to);
    return new Uint8Array(await readFile(await onlyFile(to, ext)));
  } catch (e) {
    return logged("pdf-engine:office", null)(e);
  }
}

/** Ce que le PDF montre ou laisse de côté sans que la page le dise. */
function wordNotes(name: string, word: Uint8Array): string[] {
  const notes: string[] = [];
  if (hasTrackedChanges(word))
    notes.push(
      `${name} contient des corrections suivies : le PDF les montre, texte supprimé compris. Pour les cacher, acceptez-les dans Word (Révision, « Accepter toutes les modifications »), puis recommencez.`,
    );
  const comments = wordComments(word);
  if (comments) notes.push(`${name} : ${pluriel(comments, "commentaire non repris", "commentaires non repris")}.`);
  return notes;
}

/** Texte de la source, exporté par LibreOffice lui-même (texte brut ou CSV de toutes les feuilles). */
async function sourceTextOf(
  dir: string,
  i: number,
  {
    src,
    inside,
    bytes,
    fmt,
    infilter,
    name,
  }: {
    src: string;
    inside: string;
    bytes: Uint8Array;
    fmt: NonNullable<ReturnType<typeof detectOffice>>;
    infilter: string[];
    name: string;
  },
  notes: string[],
): Promise<string> {
  let sourceText = "";
  if (fmt.family === "texte") {
    const t = join(dir, `texte-${i}`);
    const word = await asWord(dir, i, src, fmt.ext, bytes);
    if (word) notes.push(...wordNotes(name, word));
    if (word && word !== bytes && (await hasToday(word)))
      notes.push(`${name} contient une date automatique : le PDF montre celle du jour, vérifiez-la.`);
    const shown = word ? await withoutHiddenText(word) : null;
    if (shown)
      notes.push(`${name} contient du texte masqué : il n'est pas dans le PDF, comme à l'impression dans Word.`);
    const read = shown ? await putInput(inside, "visible.docx", shown) : src;
    await soffice(dir, ["--convert-to", "txt:Text (encoded):UTF8", read], t);
    sourceText = await readFile(await onlyFile(t, "txt"), "utf8");
  } else if (fmt.family === "tableur") {
    const t = join(dir, `csv-${i}`);
    const shown = fmt.ext === "csv" ? null : await printedBook(dir, i, src, fmt, name, notes);
    await soffice(
      dir,
      [
        ...infilter,
        "--convert-to",
        "csv:Text - txt - csv (StarCalc):59,34,76,1,,0,false,true,true,false,false,-1",
        await roomyBook(dir, i, shown ?? src),
      ],
      t,
    );
    for (const c of (await readdir(t)).filter((x) => x.endsWith(".csv")))
      sourceText += (await readFile(join(t, c), "utf8")).replace(/;/g, " ") + "\n";
  }
  return sourceText;
}

/** Colonnes trop étroites : élargies juste ce qu'il faut, une seconde fois si une date longue ne tient toujours pas. */
async function widerColumns(
  dir: string,
  i: number,
  {
    src,
    label,
    fmt,
    infilter,
  }: { src: string; label: string; fmt: NonNullable<ReturnType<typeof detectOffice>>; infilter: string[] },
  first: { pdf: string; fitted: number; sourceText: string; resultText: string },
) {
  let { pdf, fitted, resultText } = first;
  const { sourceText } = first;
  let widened = false;
  for (const chars of [14, 26]) {
    const cut = hasHashes(resultText) && !hasHashes(sourceText);
    if (!cut && (widened || (await wordRetention(sourceText, resultText)) >= 0.98)) break;
    const wider = await fittedBook(dir, `${i}-${chars}`, src, label, fmt, infilter, chars);
    if (!wider) break;
    const to = join(dir, `pdf-${i}-${chars}`);
    await soffice(dir, ["--convert-to", "pdf", wider.path], to);
    [pdf, fitted, widened] = [await onlyFile(to, "pdf"), wider.fitted, true];
    resultText = await pdfText(dir, pdf);
  }
  return { pdf, fitted, resultText, widened };
}

/** Autant de pages que de diapositives montrées ? `null` : nombre illisible (ancien format). */
const slidesCheck = (shown: number | null, pages: number): QcCheck =>
  shown === null
    ? {
        label: "Diapositives",
        status: "attention",
        detail: "Nombre de diapositives non lisible (ancien format).",
      }
    : {
        label: "Diapositives",
        status: pages === shown ? "ok" : "echec",
        detail: `${pluriel(shown, "diapositive")}, ${pluriel(pages, "page")}`,
      };

const slidesLeft = (name: string, hidden: number) =>
  `${name} : ${pluriel(hidden, "diapositive masquée non reprise", "diapositives masquées non reprises")}, comme à l'impression dans PowerPoint.`;

/** Diapositives à retrouver dans le PDF. Un .ppt ou un .odp est relu en .pptx pour les compter. */
async function shownSlides(
  dir: string,
  i: number,
  src: string,
  fmt: OfficeFormat,
  hidden: number,
  name: string,
  notes: string[],
): Promise<number | null> {
  if (fmt.slides !== null) return fmt.slides - hidden;
  const deck = await renewed(dir, i, src, "pptx");
  const slides = deck && detectOffice("a.pptx", deck)?.slides;
  if (!slides) return null;
  const left = hiddenSlides(deck);
  if (left) notes.push(slidesLeft(name, left));
  return slides - left;
}

/** Le document tel qu'il a été enregistré : résultats des formules (Excel) et des champs (Word), jamais changés sans le dire. */
async function asSaved(ext: string, bytes: Uint8Array, name: string, notes: string[]): Promise<Uint8Array> {
  const book = /^xls[xm]$/.test(ext) ? await withSavedValues(bytes) : null;
  const text = /^(doc|ppt)[xm]$/.test(ext) ? await withSavedFields(bytes) : null;
  if (book?.today || text?.today)
    notes.push(
      `${name} contient une date automatique : le PDF montre celle du dernier enregistrement du fichier, pas celle du jour.`,
    );
  if (book?.old)
    notes.push(
      `${name} demande un nouveau calcul, et certaines de ses formules ne peuvent pas être recalculées ici : le PDF montre leur ancien résultat. Ouvrez le fichier dans Excel, enregistrez-le, puis recommencez.`,
    );
  if (text?.paged)
    notes.push(
      `${name} contient un calcul fait avec le numéro de page : le PDF montre la même valeur sur toutes les pages, vérifiez-la.`,
    );
  return book?.bytes ?? text?.bytes ?? bytes;
}

async function officeVersPdf(dir: string, inputs: InputFile[], o: Record<string, string> = {}): Promise<Run> {
  const outputs: Out[] = [];
  const notes: string[] = [];
  for (const [i, f] of inputs.entries()) {
    if (f.bytes.length > PDF_MAX_FILE_BYTES)
      throw new PdfEngineError(`${f.name} : ${frBytes(f.bytes.length)}, ${frBytes(PDF_MAX_FILE_BYTES)} au plus.`);
    const zip = f.bytes[0] === 0x50 && f.bytes[1] === 0x4b;
    const bytes = (zip ? await usualNames(f.bytes) : toUtf8(f.name, f.bytes)) ?? f.bytes;
    const fmt = detectOffice(f.name, bytes);
    if (!fmt) throw new PdfEngineError(officeRefusal(f.name, f.bytes));
    const hidden = fmt.slides ? hiddenSlides(bytes) : 0;
    if (fmt.slides !== null && fmt.slides <= hidden)
      throw new PdfEngineError(
        `${f.name} : ${hidden ? "toutes les diapositives sont masquées" : "aucune diapositive"}, rien à convertir.`,
      );
    if (hidden) notes.push(slidesLeft(f.name, hidden));
    if (fmt.macros) notes.push(`${f.name} contient des macros : elles n'ont pas été exécutées.`);
    // Le nom du document : LibreOffice l'imprime en haut des feuilles d'un CSV.
    const inside = join(dir, `entree-${i}`);
    await mkdir(inside);
    const label = stem(f.name).replace(/[^\p{L}\p{N} _()-]/gu, "_");
    const alone = await withoutExternalLinks(fmt.ext, bytes);
    if (alone.removed)
      notes.push(
        `${f.name} : ${pluriel(alone.removed, "élément")} à aller chercher dans un autre fichier ou sur un site (image liée, par exemple) : non repris. Pour l'avoir dans le PDF, insérez-le dans le document.`,
      );
    const visible = await withoutHiddenShapes(fmt.ext, alone.bytes);
    alone.bytes = visible.bytes;
    if (visible.removed)
      notes.push(
        `${f.name} : ${pluriel(visible.removed, "objet masqué non repris", "objets masqués non repris")}, comme à l'impression dans ${fmt.label}.`,
      );
    if (/^doc[xm]$/.test(fmt.ext)) alone.bytes = (await withoutDeadReferences(alone.bytes)) ?? alone.bytes;
    alone.bytes = await asSaved(fmt.ext, alone.bytes, f.name, notes);
    const src = await putInput(inside, `${label}.${fmt.ext}`, alone.bytes);
    const out = join(dir, `pdf-${i}`);
    const infilter =
      fmt.ext === "csv"
        ? [
            `--infilter=CSV:${csvSeparator(new TextDecoder().decode(bytes.subarray(0, 4096))).charCodeAt(0)},34,76,1,${CSV_AS_WRITTEN}`,
          ]
        : // Lue comme une page web, elle sortait sans aucun lien cliquable.
          /^html?$/.test(fmt.ext)
          ? ["--infilter=HTML (StarWriter)"]
          : [];
    let fitted = 0;
    let pdf: string;
    try {
      const fit =
        fmt.family === "tableur" && o.feuilles !== "origine"
          ? await fittedBook(dir, `${i}`, src, label, fmt, infilter)
          : null;
      fitted = fit?.fitted ?? 0;
      await soffice(dir, [...(fit ? [] : infilter), "--convert-to", "pdf", fit?.path ?? src], out);
      pdf = await onlyFile(out, "pdf");
    } catch (e) {
      // Regardé après l'essai : un vieil Excel « en lecture seule » est chiffré avec un mot de passe connu de tous, et s'ouvre.
      throw officeLocked(bytes) ? new PdfEngineError(officeRefusal(f.name, bytes)) : e;
    }
    const sourceText = await sourceTextOf(
      dir,
      i,
      { src, inside, bytes: alone.bytes, fmt, infilter, name: f.name },
      notes,
    );
    let resultText = await pdfText(dir, pdf);
    if (fmt.family === "tableur" && o.feuilles !== "origine") {
      const wider = await widerColumns(dir, i, { src, label, fmt, infilter }, { pdf, fitted, sourceText, resultText });
      ({ pdf, fitted, resultText } = wider);
      if (wider.widened)
        notes.push(
          `${f.name} : colonnes trop étroites élargies, pour que les montants, les dates et les textes se lisent en entier.`,
        );
    }
    if (fitted)
      notes.push(
        `${f.name} : ${pluriel(fitted, "feuille trop large ramenée", "feuilles trop larges ramenées")} à la largeur de la page.`,
      );
    const checks = await checkPdf(dir, pdf, { textMayChange: true });
    if (fmt.family === "presentation") {
      checks.push(slidesCheck(await shownSlides(dir, i, src, fmt, hidden, f.name, notes), await pageCount(dir, pdf)));
    } else
      checks.push(
        ...(fmt.family === "tableur"
          ? await sheetChecks(sourceText, resultText)
          : await contentChecks(sourceText, resultText, 0.98)),
      );
    outputs.push({ name: `${stem(f.name)}.pdf`, path: pdf, mime: MIME.pdf, checks });
  }
  notes.push(
    "Si une police du document manque sur le serveur, une police libre proche la remplace : vérifiez le rendu.",
  );
  return { outputs, notes, engines: ["LibreOffice", "Poppler", "qpdf"] };
}

/** Contrôles d'un fichier relu, son nombre de pages, et combien de lettres et de chiffres de la source y manquent. */
type Reread = QcCheck[] & { pages?: number; missing?: () => Promise<number> };

/** Relit le fichier Office produit (LibreOffice le repasse en PDF) et le compare à la source. */
async function reread(
  dir: string,
  file: string,
  sourcePages: number,
  sourceText: string,
  target: "docx" | "pptx",
  tag: string,
  /** Texte repris dans une image : présent, mais invisible à la relecture. */
  drawn = "",
  /** Nombres suivis d'un exposant : [collé, séparé], comparés séparés des deux côtés. */
  signed: [string, string][] = [],
  timeoutMs?: number,
  /** Le même document en tranches : LibreOffice met un temps qui croît comme le carré des pages. */
  slices = [file],
): Promise<Reread> {
  const back = join(dir, `relu-${tag}`);
  await soffice(dir, ["--convert-to", "pdf", ...slices], back, timeoutMs);
  // Rien d'écrit, sans erreur : LibreOffice a manqué de mémoire sur un fichier qu'il venait pourtant de produire.
  if ((await readdir(back)).length < slices.length)
    throw new PdfEngineError("Ce document est trop chargé pour être vérifié en une fois : divisez-le.");
  const checks: QcCheck[] = [{ label: "Fichier relu", status: "ok", detail: "Ouvert à nouveau par LibreOffice" }];
  let [backText, backPages] = [drawn, 0];
  for (const slice of slices) {
    const backPdf = join(back, basename(slice).replace(/\.[^.]+$/, ".pdf"));
    backText += `\n${await pdfText(dir, backPdf)}`;
    backPages += await pageCount(dir, backPdf);
  }
  checks.push({
    label: target === "pptx" ? "Diapositives" : "Pages",
    status: target === "pptx" ? (backPages === sourcePages ? "ok" : "echec") : backPages ? "ok" : "echec",
    detail: `${pluriel(sourcePages, "page")} dans le PDF, ${pluriel(backPages, target === "pptx" ? "diapositive produite" : "page produite")}`,
  });
  const spaced = new Map(signed);
  const apart = async (text: string) =>
    spaced.size ? parMorceaux(remplacerMotif(text, /\S+/g, compteur(), ([t]) => spaced.get(t) ?? t)) : text;
  const source = await apart(sourceText);
  const seen = await contentChecks(source, await apart(backText), 0.95);
  // Diapositives : ce qui paraît perdu une fois mis en page est cherché dans le fichier lui-même avant de le refuser.
  const slides = target === "pptx" ? await slidesText(await readFile(file)) : "";
  const written = slides && seen.some((c) => c.status !== "ok") ? await contentChecks(source, slides, 0.95) : null;
  checks.push(...(written && written.every((c) => c.status === "ok") ? written : seen));
  return Object.assign(checks, {
    pages: backPages,
    missing: async () => signsMissing(source, slides || backText),
  });
}

const failed = (checks: QcCheck[]) => checks.some((c) => c.status === "echec");
const TEXT_CHECKS = ["Texte conservé", "Montants conservés"];

/**
 * Aucun essai ne passe, mais dans l'un d'eux chaque lettre et chaque chiffre est là : seul l'ordre diffère (texte courbe,
 * signe dessiné entre deux chiffres). Il est livré avec un avertissement au lieu d'être refusé ; null sinon.
 */
async function reordered<T extends { checks: Reread }>(attempts: T[]): Promise<T | null> {
  for (const a of attempts) {
    if (a.checks.some((c) => c.status === "echec" && !TEXT_CHECKS.includes(c.label))) continue;
    if ((await a.checks.missing?.()) !== 0) continue;
    const checks = a.checks.map((c): QcCheck => {
      if (c.status !== "echec") return c;
      const what =
        c.label === "Texte conservé"
          ? "les autres sont là, lettre pour lettre, mais découpés ou rangés autrement"
          : "leurs chiffres sont là, mais rangés autrement";
      return { ...c, status: "attention", detail: `${c.detail} : ${what}. Relisez avant de vous en servir.` };
    });
    return { ...a, checks };
  }
  return null;
}

/** Pages au-delà desquelles un document qui déborde n'est plus resserré : chaque essai le refait en entier. */
const TIGHTEN_MAX_PAGES = 20;
/** Temps laissé à LibreOffice pour ouvrir un document à colonnes : au-delà, la présentation simple prend le relais. */
const BESIDE_MS = 60_000;
/** Pages d'un Word en cadres tenues ensemble en mémoire, au plus. */
const MOST_FRAMED_BYTES = 200 * 1024 * 1024;
/** Pages relues ensemble au contrôle d'un Word en cadres. */
const FRAMED_SLICE = 10;
/** Mots relus ensemble au plus : un texte justifié donne un cadre par mot, et le temps croît comme leur carré. */
const SLICE_WORDS = 1_500;
/** Temps laissé à la reprise d'une présentation en cadres : au-delà, le document suivi est livré. */
const SLIDES_MS = 60_000;
type Sheet = { w: number; h: number; blocks: { text: string }[][][] };
/** Arabe ou hébreu : les cadres de LibreOffice ne disent pas le sens de lecture, la page suivie si. */
const RIGHT_TO_LEFT = /[\p{Script=Arabic}\p{Script=Hebrew}]/u;
const isSlide = (page: Sheet) => {
  const words = page.blocks.flat(2);
  return (
    page.w >= 600 && page.w > 1.2 * page.h && words.length <= 200 && !words.some((w) => RIGHT_TO_LEFT.test(w.text))
  );
};
/** Feuille A4 ou Letter couchée : souvent un tableau ou une affichette, non une diapositive (4:3 ou 16:9). */
const isPaper = ({ w, h }: Sheet) => [1.414, 1.294].some((ratio) => Math.abs(w / h - ratio) < 0.012);
/**
 * Présentation : des pages couchées, peu écrites. Des tableaux sur beaucoup de pages et peu de dessins, ou du texte seul sur une feuille
 * ordinaire, restent un document suivi : les tableaux y sont de vrais tableaux. Règle pure.
 */
export function isSlides(pages: Sheet[], { drawings, tables }: { drawings: number; tables: number }): boolean {
  const drawn = drawings > 0 && drawings >= 2 * tables;
  return (
    pages.length > 0 &&
    pages.length <= 60 &&
    pages.every(isSlide) &&
    (drawn || (tables <= pages.length / 4 && !pages.some(isPaper)))
  );
}

/**
 * Word en texte suivi : Poppler extrait le texte en HTML (paragraphes, gras, italique), LibreOffice l'écrit en .docx.
 * Utilisé quand la version « mise en page » (cadres) ne passe pas le contrôle : certaines versions de LibreOffice
 * perdent les cadres à l'export Word.
 */
async function pdfVersWordTexte(dir: string, pdf: string): Promise<string> {
  const html = join(dir, "html");
  await mkdir(html, { recursive: true });
  const r = await runEngine("pdftohtml", ["-q", "-s", "-i", "-noframes", "-enc", "UTF-8", pdf, join(html, "texte")], {
    cwd: dir,
  });
  if (r.code !== 0)
    throw engineFailed(
      "Poppler",
      r.code,
      "Le texte de ce PDF n'a pas pu être lu : le fichier est peut-être abîmé. Essayez l'outil « Réparer ».",
    );
  const page = await onlyFile(html, "html");
  const out = join(dir, "office-texte");
  await soffice(dir, ["--infilter=HTML (StarWriter)", "--convert-to", "docx:MS Word 2007 XML", page], out);
  return onlyFile(out, "docx");
}

/** Au-delà, un Word « mise en page » prendrait plus d'une minute et finirait par être arrêté. */
const WORD_LAYOUT_MAX_PAGES = 300;

/** LibreOffice reprend aussi le texte rogné, posé hors de la page ; Ghostscript n'écrit que ce qui tombe dessus. */
async function withoutCropped(dir: string, pdf: string): Promise<string> {
  const out = join(dir, "sans-rognures.pdf");
  const images = ["Color", "Gray"].flatMap((c) => [`-dAutoFilter${c}Images=false`, `-d${c}ImageFilter=/FlateEncode`]);
  const r = await pdfwrite(dir, images, pdf, out);
  if (r.code !== 0) throw new PdfEngineError("Ce PDF recadré n'a pas pu être préparé pour la conversion.");
  return out;
}

/** Le PDF a-t-il des lettres dessinées, sans vraie police ? */
async function drawnSigns(dir: string, pdf: string): Promise<boolean> {
  const r = await runEngine("pdffonts", [pdf], { cwd: dir });
  return / Type 3 /.test(r.stdout.toString("utf8"));
}

/** Un essai de Word modifiable : le fichier, son resserrement (1 = aucun) et sa relecture. */
type EditableTry = { file: string; tight: number; checks: Reread };
type EditableWord = Awaited<ReturnType<typeof editableWord>>;

/** L'essai qui prend le moins de pages : colonnes mises l'une sous l'autre, puis texte resserré d'un rien. */
async function fewestPages(
  word: EditableWord,
  first: Reread | null,
  look: (path: string, tag: string) => Promise<Reread>,
  info: { pages: number },
): Promise<EditableTry> {
  let best = { file: word.file, tight: 1, checks: first ?? ([] as Reread) };
  // Colonnes trop imbriquées : trop lourdes à ouvrir, ou bien plus de pages que le PDF. L'une sous l'autre, elles passent.
  const messy = !first || failed(first) || first.pages! > info.pages + Math.max(1, 0.3 * info.pages);
  if (word.beside && messy) {
    const path = await word.again(1, true);
    const seen = await look(path, "simple");
    if (!first || failed(first) || (!failed(seen) && seen.pages! < first.pages!))
      best = { file: path, tight: 1, checks: seen };
  }
  const simple = best.file !== word.file;
  // Une page très remplie déborde d'une ligne : tout y est resserré d'un rien, comme « Réduire d'une page » dans Word.
  // Trois pages de trop ne se rattrapent pas ainsi.
  const far = best.checks.pages! > info.pages + Math.max(1, 0.3 * info.pages);
  const tries = simple || far || info.pages > TIGHTEN_MAX_PAGES || failed(best.checks) ? [] : [0.96, 0.92, 0.88];
  for (const tight of tries) {
    if (best.checks.pages! <= info.pages) break;
    const path = await word.again(tight);
    const seen = await look(path, `serre-${tight * 100}`);
    if (!failed(seen) && seen.pages! < best.checks.pages!) best = { file: path, tight, checks: seen };
  }
  return best;
}

/** Le Word modifiable et ce que la personne doit en savoir. */
function editableRun(
  p: Awaited<ReturnType<typeof preparePdf>>,
  word: EditableWord,
  best: EditableTry,
  again: Set<number>,
  straight: string[],
): Run {
  const over = best.checks.pages! > p.info.pages;
  const photos = word.scans - p.info.garbledPages.filter((n) => again.has(n)).length;
  return {
    outputs: [{ name: `${stem(p.name)}.docx`, path: best.file, mime: MIME.docx, checks: best.checks }],
    notes: [
      `Paragraphes${word.tables ? `, ${pluriel(word.tables, "tableau", "tableaux")}` : ""}${word.images ? `, ${pluriel(word.images, "image")}` : ""}${word.drawings ? `, ${pluriel(word.drawings, "dessin repris", "dessins repris")} en image` : ""} : tout se modifie comme dans un document Word ordinaire. Pour garder l'aspect exact, choisissez « Même mise en page ».`,
      ...(best.tight < 1
        ? [`Texte et espaces réduits de ${Math.round(100 - best.tight * 100)} % pour garder le même nombre de pages.`]
        : []),
      ...(over
        ? [
            `Dans Word, le document peut prendre plus de pages que le PDF (${best.checks.pages} au lieu de ${p.info.pages}).`,
          ]
        : []),
      ...(photos
        ? [
            `${pluriel(photos, "page scannée lue", "pages scannées lues")} par OCR : relisez le texte et les chiffres avant de vous en servir.`,
          ]
        : []),
      ...straight,
      ...garbledNote(p.info, again),
      ...(word.left
        ? [`${pluriel(word.left, "image non reprise", "images non reprises")} : le document en contient trop.`]
        : []),
      ...(word.vast
        ? [
            `${pluriel(word.vast, "page trop grande", "pages trop grandes")} : texte repris, sans les dessins ni les traits des tableaux.`,
          ]
        : []),
    ],
    engines: ["Poppler", "LibreOffice", "qpdf"],
  };
}

/** Les liens cliquables du PDF, remis dans les diapositives ; le fichier d'origine si c'est impossible. */
async function withSlideLinks(
  dir: string,
  file: string,
  linked: LinkedPage[],
  layout: Parameters<typeof linkedSlides>[2],
): Promise<string> {
  const made = await parMorceaux(linkedSlides(await readFile(file), linked, layout)).catch(
    logged("altair-pdf-liens", null),
  );
  if (!made) return file;
  const path = join(dir, "avec-liens.pptx");
  await writeFile(path, made);
  return path;
}

/** Ce qui se lit dans l'image des pages : le PDF préparé, son texte et le nombre de pages lues ainsi. */
async function readInImages(
  dir: string,
  p: Awaited<ReturnType<typeof preparePdf>>,
  target: "docx" | "pptx",
  auto: boolean,
) {
  let scans = 0;
  /** Scans cherchables gardés en image : trop nombreux pour être relus, ou presque sans mot. */
  let images = 0;
  let tooMany = false;
  let sourceText = p.seenText.join("\n");
  let from = p.viewPath;
  // Un scan rendu cherchable : LibreOffice dessinerait son texte invisible par-dessus l'image, chaque mot paraîtrait deux fois.
  // Un texte aux signes sans sens se lit lui aussi dans l'image.
  const searchable = auto
    ? new Set([
        ...(await searchableScans(p.viewPath).catch(logged("altair-pdf-scans-cherchables", new Set<number>()))),
        ...p.info.garbledPages,
      ])
    : new Set<number>();
  if (target === "pptx" || searchable.size) {
    const upright = await uprightText(dir, p.viewPath);
    const written =
      searchable.size || upright.pages.some((x) => !x.blocks.length)
        ? await scansWithText(dir, p, upright.path, upright.pages, searchable)
        : null;
    if (written) {
      ({ path: from, scans } = written);
      tooMany = written.many;
      images = written.pictures;
      const kept = p.seenText.filter((_, i) => !searchable.has(i + 1));
      sourceText = `${kept.join("\n")}\n${written.read}`;
    }
  }
  return { scans, images, tooMany, searchable, from, sourceText };
}

/** @internal Mode forcé pour les tests ; « auto » en production. */
export async function pdfVersOffice(
  dir: string,
  inputs: InputFile[],
  target: "docx" | "pptx",
  mode: "auto" | "texte" | "modifiable" = "auto",
): Promise<Run> {
  const received = await preparePdf(dir, 0, inputs[0]!);
  requirePdfPermission(received, "copy");
  // « Même mise en page » garde la page penchée telle qu'elle est.
  const { p, notes: straight } =
    mode === "modifiable" ? await levelPdf(dir, received) : { p: received, notes: [] as string[] };
  const scanned = !p.info.textPages.length && !p.info.textChars.some((n) => n >= 20);
  const refuse = () => {
    // Une page de photo, même sans un mot, fait une diapositive : elle n'est pas refusée.
    if (scanned && target === "docx")
      throw new PdfEngineError(
        "Ce PDF est scanné (aucun texte) : choisissez « Facile à modifier », qui lit le texte de l'image.",
      );
  };
  const { tooMany, searchable, ...seen } = await readInImages(dir, p, target, mode === "auto");
  let { from, sourceText, scans, images } = seen;
  if (mode !== "modifiable") refuse();
  let file = "";
  let resized = 0;
  /** Liens cliquables, page par page : LibreOffice ne les reprend pas. */
  let linked: LinkedPage[] = [];
  let [slideTables, slidesLeft, rewritten] = [0, 0, false];
  let checks: Reread = [];
  /** Essais refusés, le plus fidèle d'abord. */
  const attempts: { checks: Reread; run: Run }[] = [];
  // La durée de la mise en page croît comme le carré du nombre de pages : au-delà, le texte suivi, lui, reste rapide.
  const long = target === "docx" && p.info.pages > WORD_LAYOUT_MAX_PAGES;
  /** Le PDF tel que LibreOffice le reprend en cadres : page rognée sans ce qui dépasse, champs dessinés. */
  const framesFrom = async () => drawnFields(dir, p.viewPath !== p.path ? await withoutCropped(dir, from) : from);
  /** Lignes de chaque page ; aucune si Poppler ne les donne pas : les largeurs de LibreOffice suffisent alors. */
  const layoutOf = async (pdf: string) => {
    const read = await runEngine("pdftotext", ["-q", "-bbox-layout", "-enc", "UTF-8", pdf, "-"], {
      cwd: dir,
      maxOutputBytes: 128 * 1024 * 1024,
    }).catch(logged("altair-pdf-diapositives", null));
    return pageByPage(read?.stdout.toString("utf8") ?? "", parseLayout);
  };
  /** Un Word en cadres, page par page : LibreOffice 7.4, celui du serveur, ne sépare pas les pages d'un PDF. */
  const pagesInFrames = async (pdf: string, out: string, timeoutMs?: number) => {
    const sizes = await layoutOf(pdf);
    const apart = join(out, "pages");
    await mkdir(apart, { recursive: true });
    const cut = await runEngine("qpdf", [pdf, "--split-pages", join(apart, "p-%d.pdf")], { cwd: dir });
    const pages = (await readdir(apart)).sort();
    const refused = new PdfEngineError("La mise en page de ce PDF n'a pas pu être reprise.");
    if ((cut.code !== 0 && cut.code !== 3) || pages.length !== p.info.pages || sizes.length !== pages.length)
      throw refused;
    const files = pages.map((f) => join(apart, f));
    await soffice(dir, ["--infilter=writer_pdf_import", "--convert-to", "docx", ...files], apart, timeoutMs);
    const made = files.map((f) => f.replace(/pdf$/, "docx"));
    const weights = await Promise.all(made.map((f) => stat(f).catch(() => null)));
    if (weights.some((w) => !w) || weights.reduce((n, w) => n + w!.size, 0) > MOST_FRAMED_BYTES) throw refused;
    const read: Uint8Array[] = await Promise.all(made.map((f) => readFile(f)));
    for (const [i, page] of (linked.length === read.length ? linked : []).entries()) {
      const frames = parMorceaux(linkedFrames(read[i]!, page.links, sizes[i]!.blocks.flat(2)));
      read[i] = (await frames.catch(logged("altair-pdf-liens", null))) ?? read[i]!;
    }
    // Pages à aplats : leur ordre de dessin est lu dans une seconde conversion ; sans lui, elles sortent comme avant.
    const filled = files.filter((_, i) => hasFills(read[i]!));
    if (filled.length)
      await soffice(dir, ["--infilter=writer_pdf_import", "--convert-to", "odt", ...filled], apart, timeoutMs).catch(
        logged("altair-pdf-ordre-dessins", null),
      );
    const ranks: (Map<string, number> | undefined)[] = [];
    for (const f of files) {
      const odt = filled.includes(f) ? await readFile(f.replace(/pdf$/, "odt")).catch(() => null) : null;
      ranks.push(odt ? shapeRanks(odt) : undefined);
      await setImmediate();
    }
    const together = async (name: string, from: number, to: number) => {
      const whole = await framedPages(read.slice(from, to), sizes.slice(from, to), ranks.slice(from, to));
      if (!whole) throw refused;
      await writeFile(join(out, name), whole);
      return join(out, name);
    };
    const file = await together("cadres.docx", 0, read.length);
    const slices: string[] = [];
    for (let from = 0; from < read.length;) {
      let [to, words] = [from, 0];
      do words += sizes[to++]!.blocks.flat(2).length;
      while (to < read.length && to - from < FRAMED_SLICE && words + sizes[to]!.blocks.flat(2).length <= SLICE_WORDS);
      if (to - from < read.length) slices.push(await together(`tranche-${from}.docx`, from, to));
      from = to;
    }
    return { file, slices: slices.length ? slices : [file] };
  };
  const convert = async (given: string, tag: string, timeoutMs?: number) => {
    const out = join(dir, `office-${tag}`);
    const thin = await markFaint(dir, given).catch(logged("altair-pdf.transparence", null));
    const pdf = thin?.path ?? given;
    /** Vraies couleurs des textes transparents, dans le fichier que LibreOffice vient d'écrire. */
    const restored = async (path: string) => {
      if (thin) await writeFile(path, restoreFaint(await readFile(path), thin.faint));
    };
    if (target === "docx") {
      const framed = await pagesInFrames(pdf, out, timeoutMs);
      for (const path of new Set([framed.file, ...framed.slices])) await restored(path);
      const count = p.info.pages;
      const read = await reread(
        dir,
        framed.file,
        count,
        sourceText,
        target,
        `cadres-${tag}`,
        "",
        [],
        timeoutMs,
        framed.slices,
      );
      // Des pages posées l'une sur l'autre gardent tous leurs mots : seul leur nombre le dit.
      const stacked = read.pages! < p.info.pages;
      const seen = stacked ? read.map((c) => (c.label === "Pages" ? { ...c, status: "echec" as const } : c)) : read;
      return {
        file: framed.file,
        checks: Object.assign(seen, { pages: read.pages, missing: read.missing }),
        tables: 0,
        left: 0,
      };
    }
    await soffice(dir, ["--infilter=impress_pdf_import", "--convert-to", target, pdf], out, timeoutMs);
    const made = await onlyFile(out, target);
    const better = await editableSlides(
      await readFile(made),
      (await layoutOf(pdf)).map((page) => page.blocks.flat()),
    );
    if (better) {
      const path = join(dir, `paragraphes-${tag}.pptx`);
      await writeFile(path, better.file);
      await restored(path);
      // Relecture impossible : la version d'origine est livrée, la conversion n'échoue pas pour autant.
      const read = await reread(dir, path, p.info.pages, sourceText, target, `paragraphes-${tag}`).catch(
        logged("altair-pdf-diapositives", null),
      );
      if (read && !failed(read)) return { file: path, checks: read, tables: better.tables, left: better.left };
    }
    await restored(made);
    const read = await reread(dir, made, p.info.pages, sourceText, target, `cadres-${tag}`);
    return { file: made, checks: read, tables: 0, left: 0 };
  };
  /** Tel quel, puis réécrit dans une police ordinaire si du texte manque. */
  const convertDirect = async (
    pdf: string,
  ): Promise<[done: Awaited<ReturnType<typeof convert>>, rewritten: boolean]> => {
    const done = await convert(pdf, "direct").catch((e: unknown): Awaited<ReturnType<typeof convert>> => {
      // Word : le texte suivi prend le relais. PowerPoint n'a pas d'autre rendu, la raison est dite.
      if (target === "pptx" || !(e instanceof PdfEngineError)) throw e;
      return {
        file: "",
        checks: [{ label: "Pages", status: "echec", detail: e.message } as QcCheck],
        tables: 0,
        left: 0,
      };
    });
    // Des signes dessinés un à un (police « Type 3 » d'une page imprimée depuis Chrome) : LibreOffice les laisse de côté.
    const drawn = target === "pptx" && !failed(done.checks) && (await drawnSigns(dir, pdf));
    const lost = drawn ? ((await done.checks.missing?.()) ?? 0) : 0;
    if (failed(done.checks) || lost) {
      const plain = await rewrittenText(dir, pdf, p.info.pages).catch(logged("altair-pdf-reecrit", null));
      const again = plain && (await convert(plain, "reecrit").catch(logged("altair-pdf-reecrit", null)));
      if (again && !failed(again.checks) && (!lost || (await again.checks.missing!()) < lost)) return [again, true];
    }
    return [done, false];
  };
  /** Une présentation : ses textes sont écrits dans les formes et autour des graphiques, une page suivie les en sépare. */
  const asSlides = async (word: EditableWord): Promise<Run | null> => {
    if (!isSlides(await layoutOf(p.viewPath), word)) return null;
    const slides = await framesFrom();
    const written = (await layoutOf(slides)).map((page) => page.blocks.flat(2));
    const picture = written.length === p.info.pages ? await drawnAsPictures(dir, slides, written) : null;
    const framed =
      picture &&
      (await convert(picture, "diapos", SLIDES_MS).catch((e: unknown) => {
        if (e instanceof PdfEngineError) return null;
        throw e;
      }));
    if (!framed || failed(framed.checks) || framed.checks.pages !== p.info.pages) return null;
    return {
      outputs: [{ name: `${stem(p.name)}.docx`, path: framed.file, mime: MIME.docx, checks: framed.checks }],
      notes: [
        "Ce PDF est une présentation : chaque texte garde sa place, dans un cadre qui se modifie, les dessins et les traits de la page sont repris en image. Pour retravailler les diapositives et leurs tableaux, « PDF en PowerPoint » convient mieux.",
      ],
      engines: ["LibreOffice", "Ghostscript", "Poppler", "qpdf"],
    };
  };
  if (mode === "modifiable") {
    refuseTooManyWords(p.seenText, "word");
    const word = await editableWord(dir, p, stem(p.name));
    // Le texte invisible d'un scan relu a pu être mal lu à l'époque : c'est la nouvelle lecture qui est contrôlée.
    const again = new Set(word.reread);
    const kept = again.size ? p.seenText.filter((_, i) => !again.has(i + 1)).join("\n") : sourceText;
    const text = `${kept}\n${word.read}`;
    const slides = word.scans ? null : await asSlides(word);
    if (slides) return slides;
    const look = (path: string, tag: string, most?: number) =>
      reread(dir, path, p.info.pages, text, "docx", tag, word.drawn, word.signed, most);
    const first = await look(word.file, "modifiable", word.beside ? BESIDE_MS : undefined).catch((e: unknown) => {
      if (word.beside && e instanceof PdfEngineError) return null;
      throw e;
    });
    const best = await fewestPages(word, first, look, p.info);
    checks = best.checks;
    const run = editableRun(p, word, best, again, straight);
    if (!failed(checks)) return run;
    attempts.push({ checks: best.checks, run });
  }
  refuse();
  if (mode !== "texte" && !long) {
    // Lus avant : dessiner les champs dans la page retire les liens.
    linked = await linksIn(dir, from);
    from = await framesFrom();
    if (target === "pptx") {
      const same = await onePageSize(dir, from).catch(logged("altair-pdf-formats", null));
      if (same) ({ path: from, changed: resized } = same);
    }
    const [done, plain] = await convertDirect(from);
    rewritten = plain;
    ({ file, checks, tables: slideTables, left: slidesLeft } = done);
    if (target === "pptx" && linked.some((page) => page.links.length) && file) {
      file = await withSlideLinks(dir, file, linked, await layoutOf(from));
    }
  }
  const asRun = (texte: boolean): Run => ({
    outputs: [{ name: `${stem(p.name)}.${target}`, path: file, mime: MIME[target], checks }],
    notes: [
      target === "pptx"
        ? `Une diapositive par page : ${slideTables ? `${pluriel(slideTables, "tableau", "tableaux")}, ` : ""}paragraphes et formes modifiables.`
        : texte
          ? `${long ? `Plus de ${WORD_LAYOUT_MAX_PAGES} pages : t` : "T"}exte modifiable en paragraphes suivis (gras et italique gardés). La mise en page exacte et les images ne sont pas reprises.${long ? " Pour les garder, divisez le document." : ""}`
          : "Texte modifiable, mise en page approchée : chaque bloc du PDF devient un cadre de texte. Les tableaux ne sont pas reconstruits.",
      ...(resized
        ? [
            `PowerPoint n'a qu'un format par présentation : ${pluriel(resized, "page d'une autre taille", "pages d'une autre taille")} ${resized > 1 ? "ont été centrées" : "a été centrée"} dans le plus courant, sans rien couper.`,
          ]
        : []),
      ...(slidesLeft
        ? [
            `Traits et textes laissés séparés, sans tableau modifiable, sur ${pluriel(slidesLeft, "page très chargée", "pages très chargées")}.`,
          ]
        : []),
      ...(rewritten && !texte
        ? [
            "Les lettres de ce PDF ne se reprennent pas telles quelles : le texte est réécrit dans une police ordinaire.",
          ]
        : []),
      ...(target === "pptx" && !/[\p{L}\d]{2}/u.test(sourceText)
        ? [
            "Aucun texte n'a été trouvé : seuls les images et les dessins sont repris. Si c'est un scan, vérifiez qu'il est net.",
          ]
        : []),
      ...(images && !texte
        ? [
            `${pluriel(images, "page scannée gardée", "pages scannées gardées")} en image, sans texte modifiable${tooMany ? ` : divisez le document en morceaux de ${OCR_MAX_PAGES_PER_JOB} pages pour qu'elles soient lues` : " : trop peu de mots s'y lisent"}.`,
          ]
        : []),
      ...garbledNote(p.info, new Set(texte || !scans ? [] : p.info.garbledPages)),
      ...(scans > p.info.garbledPages.length && !texte
        ? [
            `${pluriel(scans - p.info.garbledPages.length, "page scannée lue", "pages scannées lues")} par OCR : relisez le texte et les chiffres avant de vous en servir.`,
          ]
        : []),
    ],
    engines: ["LibreOffice", "Poppler", "qpdf"],
  });
  if (target === "docx" && failed(checks) && file) attempts.push({ checks, run: asRun(false) });
  let texte = false;
  if (target === "docx" && (mode === "texte" || long || failed(checks))) {
    // Deuxième essai en texte suivi : on ne livre jamais un Word qui a perdu du texte.
    file = await pdfVersWordTexte(dir, p.viewPath);
    // Repris du PDF d'origine, texte invisible des scans compris : c'est à lui qu'il est comparé.
    checks = await reread(dir, file, p.info.pages, p.seenText.join("\n"), target, "texte");
    texte = true;
  }
  const run = asRun(texte);
  if (!failed(checks)) return run;
  const kept = await reordered([...attempts, { checks, run }]);
  if (!kept && target === "docx" && searchable.size) {
    // Un scan dont presque rien ne se lit (graphique, plan) : son image est gardée, plutôt que de tout refuser.
    const pictures = await scansWithText(dir, p, p.viewPath, await layoutOf(p.viewPath), searchable, true);
    sourceText = p.seenText.filter((_, i) => !searchable.has(i + 1)).join("\n");
    const plain =
      pictures && (await convert(pictures.path, "images").catch(logged("altair-pdf-scans-cherchables", null)));
    if (plain && !failed(plain.checks)) {
      ({ file, checks } = plain);
      [scans, images] = [0, searchable.size];
      return asRun(false);
    }
  }
  return kept ? { ...kept.run, outputs: kept.run.outputs.map((x) => ({ ...x, checks: kept.checks })) } : run;
}

export const OFFICE_RUNNERS: Record<
  string,
  (dir: string, inputs: InputFile[], o: Record<string, string>) => Promise<Run>
> = {
  "office-vers-pdf": officeVersPdf,
  "pdf-vers-word": (dir, inputs, o) =>
    pdfVersOffice(dir, inputs, "docx", o.rendu === "identique" ? "auto" : "modifiable"),
  "pdf-vers-powerpoint": (dir, inputs) => pdfVersOffice(dir, inputs, "pptx"),
};
