/** AltairPDF, « PDF en Excel » : les tableaux d'un PDF, ou d'un scan, dans un classeur (chantier 20). Serveur seulement. */
import { oddRows } from "./row-sums";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { compteur, parMorceaux, type Morceaux } from "@/lib/files/par-morceaux";
import { openZip } from "@/lib/files/unzip";
import { pluriel } from "@/lib/format/pluriel";
import type { Image } from "@napi-rs/canvas";
import { loadImageSafe } from "@/lib/images/safe-image";
import { dateSerial, xlsxBook, type BookCell, type BookSheet } from "@/lib/reports/xlsx";
import { logged } from "@/lib/fallback";
import { cellWords, cutInText, pageLetters } from "./cell-marks";
import { openFile } from "./open-pdf";
import { contentChecks } from "./office";
import { readablePlaces } from "./right-to-left";
import { PdfEngineError, reportStep, runEngine } from "./exec";
import {
  assertLang,
  eraseImages,
  ocrImageFile,
  pageForOcr,
  garbledNote,
  refuseTooManyWords,
  stem,
  type Opts,
  type ToolRun,
} from "./helpers";
import { OCR_MAX_PAGES_PER_JOB } from "./limits";
import { pageByPage } from "./page-by-page";
import { cellLinks, pageLinks, type CellLinks } from "./page-links";
import { preparePdf, requirePdfPermission, type InputFile } from "./prepare";
import { wholeWords } from "./rows";
import type { QcCheck } from "./qc";
import { parseBbox } from "./redact";
import { renderPages, type Raster } from "./page-raster";
import { unreadAfter, unreadCheck, type Box } from "./ocr-unread";
import { seated } from "./scan-words";
import { RULES_DPI, pageRules, type Rules } from "./ruled";
import { levelPdf } from "./aside";
import { uprightText } from "./upright";
import { oneSheet } from "./one-sheet";
import { alignPages } from "./same-columns";
import {
  SHORT_DATE,
  bareThousands,
  blocksGrid,
  dateOrder,
  frenchDate,
  numberStyle,
  pageBlocks,
  readAmount,
  readMeasure,
  readMoney,
  readPercent,
  type Block,
  type DateOrder,
  type NumberStyle,
  type PlacedWord,
} from "./tables";
import { bareText } from "./parse";

type Habits = { order: DateOrder; style: NumberStyle; dots: boolean };
const toCell = (written: string, { order, style, dots }: Habits): BookCell | null => {
  if (!written) return null;
  const text = dots ? bareThousands(written) : written;
  const date = dateSerial(frenchDate(text, order));
  if (date !== null) return { date };
  const percent = readPercent(text);
  if (percent) return percent;
  const measure = readMeasure(text, style);
  if (measure) return measure;
  const money = readMoney(text, style);
  if (money) return money;
  const n = readAmount(isOddNegative(text) ? `-${text.replace(/[()\-−]/g, "").trim()}` : text, style);
  return n ? { number: n.value, euros: n.euros } : { text };
};

function* eachCell(sheets: { rows: string[][] }[]): Generator<string> {
  for (const s of sheets) for (const r of s.rows) yield* r;
}

/** Colonnes de dates sans année (« 09.03 », « 10.03 ») : la seconde devenait le nombre 10,03. Règle pure. */
export function* shortDates(rows: string[][]): Morceaux<Set<number>> {
  const tired = compteur();
  const seen = new Map<number, { zero: boolean; other: boolean }>();
  for (const r of rows) {
    for (const [i, text] of r.entries()) {
      if (!/^\d+[.,]\d+$/.test(text)) continue;
      const n = seen.get(i) ?? { zero: false, other: false };
      if (!SHORT_DATE.test(text)) n.other = true;
      else if (text.startsWith("0")) n.zero = true;
      seen.set(i, n);
    }
    if (tired(40 * r.length)) yield;
  }
  return new Set([...seen].flatMap(([i, n]) => (n.zero && !n.other ? [i] : [])));
}

/** Lignes d'une feuille en cases de classeur, par morceaux. */
function* toCells(rows: string[][], habits: Habits): Morceaux<(BookCell | null)[][]> {
  const tired = compteur();
  const out: (BookCell | null)[][] = [];
  const dates = yield* shortDates(rows);
  for (const r of rows) {
    out.push(r.map((text, i) => (dates.has(i) && SHORT_DATE.test(text) ? { text } : toCell(text, habits))));
    if (tired(40 * r.length)) yield;
  }
  return out;
}

/** Relit le classeur produit : chaque case attendue y est, avec sa valeur. Rend le nombre de cases manquantes. */
export const missingCells = (book: Uint8Array, sheets: (BookCell | null)[][][]) =>
  parMorceaux(missingCellsParts(book, sheets));

function* missingCellsParts(book: Uint8Array, sheets: (BookCell | null)[][][]): Morceaux<number> {
  const files = openZip(book);
  const tired = compteur();
  let missing = 0;
  for (const [i, rows] of sheets.entries()) {
    const xml = Buffer.from(files[`xl/worksheets/sheet${i + 1}.xml`] ?? []).toString("utf8");
    // Une case après l'autre : les garder toutes en mémoire doublait le poids du classeur.
    const next = /<(?:v|t)(?: [^>]*)?>([^<]*)<\/(?:v|t)>/g;
    let ended = false;
    for (const r of rows)
      for (const c of r) {
        if (!c) continue;
        const found = ended ? undefined : next.exec(xml)?.[1];
        if (found === undefined) ended = true;
        const v = "text" in c ? null : "number" in c ? c.number : String(c.date);
        if (found === undefined || (v !== null && found !== v)) missing++;
        if (tired(found?.length ?? 0)) yield;
      }
    yield;
  }
  return missing;
}

/** Montant négatif écrit « (20,00) » ou « 5,00- » : lu comme Excel le lit, et signalé. Règle pure. */
export const isOddNegative = (text: string) =>
  /^\(\s?\d[\d\s.,]*[.,]\d{2}\s?€?\s?\)$|^\d[\d\s.]*[.,]\d{2}\s?€?\s?[-−]$/.test(text.trim());

/** Traits de la page, en points du PDF comme ses mots. */
const rulesFor = (words: PlacedWord[], page: Raster | undefined): Rules | undefined =>
  page && pageRules(words, page, (page.width * 72) / RULES_DPI, (page.height * 72) / RULES_DPI);

/** Traits d'une page scannée, cherchés dans l'image où ses mots ont été lus : remise droite, elle n'est plus celle affichée. */
async function scanRules(words: PlacedWord[], img: Image): Promise<Rules | undefined> {
  const { createCanvas } = await import("@napi-rs/canvas");
  const k = RULES_DPI / 300;
  const [width, height] = [Math.ceil(img.width * k), Math.ceil(img.height * k)];
  const small = createCanvas(width, height).getContext("2d");
  small.imageSmoothingQuality = "high";
  small.drawImage(img, 0, 0, width, height);
  const rgba = small.getImageData(0, 0, width, height).data;
  const data = Uint8Array.from({ length: width * height }, (_, i) => rgba[i * 4 + 1]!);
  const rules = pageRules(words, { width, height, per: 1, data }, img.width, img.height);
  // Lignes serrées entre deux traits : un « l » les touche tous les deux et passait pour un trait vertical.
  const tall = words.map((w) => w.y1 - w.y0).sort((a, b) => a - b)[words.length >> 1] ?? 0;
  return rules && { ...rules, down: rules.down.filter((r) => r.to - r.from > 3 * tall) };
}

/** Lignes nommées au plus dans un avertissement. */
const SAID_LINES = 12;

/** Le classeur relu, et ce qui reste à vérifier à l'œil. */
async function bookChecks({
  lost,
  sheets,
  native,
  written,
  tables,
  odd,
  scanned,
  headless,
  oddLines,
}: {
  lost: number;
  sheets: number;
  native: string;
  written: string;
  tables: number;
  odd: string[];
  scanned: number;
  headless: number;
  oddLines: string[];
}): Promise<QcCheck[]> {
  const checks: QcCheck[] = [
    {
      label: "Classeur relu",
      status: lost ? "echec" : "ok",
      detail: lost ? `${pluriel(lost, "case")} mal écrite` : pluriel(sheets, "feuille"),
    },
    // Un document entièrement scanné n'a pas de texte à comparer : la lecture OCR est alors signalée à relire.
    ...(native.trim() ? await contentChecks(native, written, 0.98) : []),
    tables
      ? {
          label: "Tableaux",
          status: "ok",
          detail: `${pluriel(tables, "tableau", "tableaux")} reconnu${tables > 1 ? "s" : ""}`,
        }
      : {
          label: "Tableaux",
          status: "attention",
          detail: "Aucun tableau reconnu : le texte est rangé ligne par ligne.",
        },
  ];
  if (odd.length)
    checks.push({
      label: "Montants lus en négatif",
      status: "attention",
      detail: `${pluriel(odd.length, "montant écrit", "montants écrits")} entre parenthèses ou avec un moins à la fin : ${odd.slice(0, 5).join(" · ")}`,
    });
  if (scanned)
    checks.push({
      label: "Pages scannées",
      status: "attention",
      detail: `${pluriel(scanned, "page lue", "pages lues")} par OCR : vérifiez les chiffres avant de les utiliser.`,
    });
  if (headless)
    checks.push({
      label: "Milliers illisibles",
      status: "attention",
      detail: `${pluriel(headless, "montant commence", "montants commencent")} par « ? » : le chiffre des milliers n'a pas pu être lu.`,
    });
  if (oddLines.length)
    checks.push({
      label: "Calculs à vérifier",
      status: "attention",
      detail: `${pluriel(oddLines.length, "ligne lue ne tombe", "lignes lues ne tombent")} pas juste, un chiffre a pu être mal lu : ${oddLines.slice(0, SAID_LINES).join(" · ")}${oddLines.length > SAID_LINES ? "…" : ""}`,
    });
  return checks;
}

/** Adresses cliquables : rattachées à la ligne elle-même, qui reste la même une fois les pages mises bout à bout. */
async function linksByRow(
  grids: ReturnType<typeof blocksGrid>[],
  pages: PlacedWord[][],
  scanned: number[],
  linked: { links: Parameters<typeof cellLinks>[2] }[] | null,
) {
  const links = new Map<string[], CellLinks>();
  let lostLinks = 0;
  for (const [i, g] of grids.entries()) {
    const own = scanned.includes(i + 1) ? [] : (linked?.[i]?.links ?? []);
    if (!own.length) continue;
    await setImmediate();
    const seen = cellLinks(g.grid, pages[i]!, own);
    lostLinks += seen.lost;
    for (const [row, at] of seen.found) links.set(row, at);
  }
  return { links, lostLinks };
}

export async function pdfVersExcel(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const received = await preparePdf(dir, 0, inputs[0]!);
  requirePdfPermission(received, "copy");
  const { p: source, notes: straight } = await levelPdf(dir, received);
  refuseTooManyWords(source.seenText, "excel");
  const upright = await uprightText(dir, source.viewPath);
  const p = { ...source, viewPath: upright.path };
  const bbox = await runEngine("pdftotext", ["-q", "-bbox", "-enc", "UTF-8", p.viewPath, "-"], {
    cwd: dir,
    maxOutputBytes: 256 * 1024 * 1024,
  });
  let read = 0;
  const pages: PlacedWord[][] = await pageByPage(bbox.stdout.toString("utf8"), (page) =>
    parseBbox(page).map((x) =>
      wholeWords(readablePlaces(x.words), p.seenText[read++] ?? "")
        .map((w) => ({ ...w, text: bareText(w.text).trim() }))
        .filter((w) => w.text),
    ),
  );
  // Cases voisines qui se touchent : reprises dans le dessin de la page. Un PDF que l'éditeur ne lit pas garde ses mots.
  const doc = await openFile(dir, p.viewPath).catch(logged("altair-pdf-cases", null));
  const seenText = [...p.seenText];
  const linked = doc ? await parMorceaux(pageLinks(doc)).catch(logged("altair-pdf-liens", null)) : null;
  // Texte aux signes sans sens : la page est lue dans son image, comme un scan.
  for (const n of p.info.garbledPages) pages[n - 1] = [];
  for (const [i, page] of (doc?.getPages() ?? []).entries()) {
    if (!pages[i]?.length) continue;
    await setImmediate();
    try {
      const cuts = new Map<string, string>();
      pages[i] = cellWords(pages[i]!, pageLetters(page), cuts);
      seenText[i] = cutInText(seenText[i] ?? "", cuts);
    } catch (e) {
      logged("altair-pdf-cases", null)(e);
    }
  }
  const scanned = pages.flatMap((w, i) => (w.length ? [] : [i + 1]));
  if (scanned.length > OCR_MAX_PAGES_PER_JOB)
    throw new PdfEngineError(
      `${scanned.length} pages scannées à lire, ${OCR_MAX_PAGES_PER_JOB} au plus en une fois : divisez le document.`,
    );
  if (scanned.length) await assertLang(dir, "fra+eng");
  const ruled = new Map<number, Rules>();
  const unread = new Map<number, Box[]>();
  for (const [i, n] of scanned.entries()) {
    reportStep(`Lecture de la page scannée ${i + 1} sur ${scanned.length}`);
    const { path, seen } = await pageForOcr(dir, p, n);
    const { words, level } = await ocrImageFile(dir, path, "fra+eng", n);
    unread.set(n, await unreadAfter(path, words));
    const placed = seated(level ?? words);
    pages[n - 1] = placed;
    // Une page gondolée est lue remise à plat : les traits de son image ne tombent pas entre ses mots.
    const rules = level ? undefined : await scanRules(placed, await loadImageSafe(await readFile(seen)));
    if (rules) ruled.set(n, rules);
    await eraseImages(dir, `ocr-${n}`);
  }
  const blocks: Block[][] = [];
  for (let from = 1; from <= pages.length; from += 20) {
    reportStep(`Recherche des tableaux, page ${from} sur ${pages.length}`);
    const part = pages.slice(from - 1, from + 19);
    const seen = await renderPages(dir, p.viewPath, [[from, from + part.length - 1]], RULES_DPI, true);
    for (const [i, words] of part.entries()) {
      // Les autres personnes sont servies entre deux pages (C13-198).
      await setImmediate();
      const n = from + i;
      blocks.push(pageBlocks(words, scanned.includes(n) ? ruled.get(n) : rulesFor(words, seen.get(n))));
    }
  }
  await parMorceaux(alignPages(blocks));
  const grids = blocks.map(blocksGrid);
  reportStep("Écriture du classeur");
  if (!grids.some((g) => g.grid.length)) throw new PdfEngineError("Aucun texte lu dans ce document.");
  const whole = o.feuilles === "une" ? oneSheet(grids.map((g) => g.grid)) : null;
  const sheets = whole
    ? [{ name: "Document", rows: whole.rows }]
    : grids.map((g, i) => ({ name: `Page ${i + 1}`, rows: g.grid }));
  const order = await parMorceaux(dateOrder(eachCell(sheets)));
  const { style, unsure, dots } = await parMorceaux(numberStyle(eachCell(sheets)));
  const habits = { order, style, dots };
  const oddLines: string[] = [];
  if (scanned.length) {
    const read = new Set(scanned.flatMap((n) => grids[n - 1]?.grid ?? []));
    for (const s of sheets) {
      const odd = await parMorceaux(oddRows(s.rows, (r) => read.has(r), style));
      const where = sheets.length > 1 ? `${s.name}, ligne` : "ligne";
      for (const o of odd) oddLines.push(`${where} ${o.row + 1} (${o.why})`);
    }
  }
  const { links, lostLinks } = await linksByRow(grids, pages, scanned, linked);
  const cells: BookSheet[] = [];
  for (const s of sheets)
    cells.push({
      name: s.name,
      rows: await parMorceaux(toCells(s.rows, habits)),
      links: new Map(s.rows.flatMap((r, k) => (links.has(r) ? [[k, links.get(r)!] as const] : []))),
    });
  const book = await xlsxBook(cells);
  const out = join(dir, "classeur.xlsx");
  await writeFile(out, book);
  const lost = await missingCells(
    book,
    cells.map((c) => c.rows),
  );
  await setImmediate();
  const tables = grids.reduce((n, g) => n + g.tables, 0);
  const native = seenText.filter((_, i) => !scanned.includes(i + 1)).join("\n");
  // Texte lu page par page : ce qui se répète et n'est écrit qu'une fois n'est pas du texte perdu.
  const written = grids.flatMap((g) => g.grid.map((r) => r.join(" "))).join("\n");
  const odd = sheets.flatMap((s) => s.rows.flat()).filter(isOddNegative);
  const checks = await bookChecks({
    lost,
    sheets: cells.length,
    native,
    written,
    tables,
    odd,
    scanned: scanned.length,
    headless: pages.reduce((n, words) => n + words.filter((w) => /^\?\d/.test(w.text)).length, 0),
    oddLines,
  });
  checks.push(...unreadCheck(unread));
  return {
    outputs: [
      {
        name: `${stem(p.name)}.xlsx`,
        path: out,
        mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        checks,
      },
    ],
    notes: [
      "Les montants et les dates sont de vrais nombres et de vraies dates. Un numéro (téléphone, SIRET) ou une écriture ambiguë reste du texte.",
      ...(order === "mois"
        ? [
            "Les dates de ce document sont écrites à l'américaine, le mois d'abord : elles sont remises dans l'ordre français, « 07/01/2015 » devient le 01/07/2015.",
          ]
        : order === "inconnu"
          ? [
              "Ce document mélange des dates à la française et à l'américaine : celles qui peuvent se lire des deux façons restent du texte.",
            ]
          : []),
      ...(style === "point" && unsure
        ? ["Ce document écrit ses nombres à l'anglaise : « 4,500 » y vaut quatre mille cinq cents, il est écrit 4500."]
        : style === "inconnu" && unsure
          ? [
              "Un nombre comme « 4,500 » peut valoir 4500 ou 4,5 : rien dans ce document ne le dit, ces nombres restent du texte.",
            ]
          : []),
      ...straight,
      ...garbledNote(p.info),
      ...(lostLinks
        ? [
            `${pluriel(lostLinks, "lien cliquable", "liens cliquables")} du PDF non repris : posé${lostLinks > 1 ? "s" : ""} sur une image, ou à plusieurs dans la même case (Excel n'en admet qu'un).`,
          ]
        : []),
      ...(whole?.dropped
        ? [
            `Un tableau de plusieurs pages se suit sans coupure : ${pluriel(whole.dropped, "ligne répétée", "lignes répétées")} d'une page à l'autre (en-tête, pied, titres de colonnes) n'${whole.dropped > 1 ? "ont été écrites" : "a été écrite"} qu'une fois.`,
          ]
        : []),
    ],
    engines: ["Poppler", ...(scanned.length ? ["Tesseract"] : [])],
  };
}
