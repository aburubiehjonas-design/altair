/**
 * AltairPDF : pages dont tout le texte est penché (affichette, dépliant), redressées avant d'en sortir le texte (chantier 20,
 * tour 110). Poppler y coupe chaque mot en lettres éparpillées. Serveur seulement.
 */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import {
  concatTransformationMatrix,
  PDFArray,
  PDFDict,
  PDFName,
  popGraphicsState,
  pushGraphicsState,
  type PDFPage,
} from "pdf-lib";
import { enregistrerPdf } from "@/lib/documents/enregistrer-pdf";
import { logged } from "@/lib/fallback";
import { runEngine } from "./exec";
import { openFile } from "./open-pdf";
import { renderPage, type Raster } from "./page-raster";
import { pageList } from "./parse";
import type { PreparedPdf } from "./prepare";
import { type BboxWord, parseBbox } from "./redact";

/** Pages relues ainsi, au plus, et lettres regardées dans chacune. */
const [MOST_PAGES, MOST_LETTERS] = [50, 4000];
/** Liens et notes déplacés avec leur page, au plus. */
const MOST_ANNOTS = 2000;
/** Rendu qui sert à trouver les bords du dessin, et marge laissée autour, en points. */
const [FIT_DPI, MARGIN] = [36, 24];

/** Longueur moyenne des mots écrits en lettres, hors chinois ; 0 s'il y en a trop peu pour juger. Règle pure. */
export function wordLength(text: string): number {
  let [words, letters] = [0, 0];
  for (const m of text.matchAll(/\p{L}{1,60}/gu)) {
    if (/\p{Script=Han}/u.test(m[0])) continue;
    words++;
    letters += m[0].length;
  }
  return words < 12 ? 0 : letters / words;
}
/** Texte en miettes : ses mots sont bien plus courts que ceux d'une langue. */
const isShredded = (text: string) => wordLength(text) > 0 && wordLength(text) < 4;

/** Pente du texte en degrés, d'après la suite de ses lettres (origine en haut à gauche) ; 0 si elles ne s'accordent pas. Règle pure. */
export function tiltOf(letters: { x: number; y: number }[]): number {
  const steps: number[] = [];
  for (let i = 1; i < letters.length; i++) {
    const [dx, dy] = [letters[i]!.x - letters[i - 1]!.x, letters[i - 1]!.y - letters[i]!.y];
    if (Math.hypot(dx, dy) > 0.5) steps.push((Math.atan2(dy, dx) * 180) / Math.PI);
  }
  const votes = new Map<number, number>();
  for (const a of steps) votes.set(Math.round(a), (votes.get(Math.round(a)) ?? 0) + 1);
  const best = [...votes].reduce((m, v) => (v[1] > m[1] ? v : m), [0, 0])[0];
  const near = steps.filter((a) => Math.abs(a - best) <= 6);
  if (near.length < Math.max(20, steps.length / 2)) return 0;
  const angle = near.sort((a, b) => a - b)[Math.floor(near.length / 2)]!;
  const off = Math.abs(angle - Math.round(angle / 90) * 90);
  return off < 2 ? 0 : angle;
}

/** Au-delà, une page n'est plus triée ligne à ligne. */
const MOST_WORDS = 20_000;

/**
 * Lignes écrites à l'horizontale, dans l'ordre de la page ; `words` suit l'ordre d'écriture. Les lettres d'une ligne en biais
 * montent ou descendent l'une après l'autre : elles ne forment jamais ni mot de trois signes, ni suite. Règle pure.
 */
export function levelLines(words: BboxWord[]): string[] {
  const runs: BboxWord[][] = [];
  for (const w of words) {
    const last = runs.at(-1)?.at(-1);
    const near = (w.y1 - w.y0) * 0.08;
    if (last && Math.abs(w.y0 - last.y0) <= near && Math.abs(w.y1 - last.y1) <= near) runs.at(-1)!.push(w);
    else runs.push([w]);
  }
  const level = runs.filter((r) => r.length > 1 || (r[0]!.text.match(/[\p{L}\p{N}]/gu)?.length ?? 0) > 2);
  level.sort((a, b) => a[0]!.y1 - b[0]!.y1 || a[0]!.x0 - b[0]!.x0);
  const lines: BboxWord[][][] = [];
  for (const r of level) {
    const above = lines.at(-1)?.[0]?.[0];
    if (above && r[0]!.y1 - above.y1 < (above.y1 - above.y0) / 4) lines.at(-1)!.push(r);
    else lines.push([r]);
  }
  return lines.map((line) =>
    line
      .sort((a, b) => a[0]!.x0 - b[0]!.x0)
      .map((r) => r.map((w) => w.text).join(" "))
      .join("   "),
  );
}

/** Chaque signe de `before` se retrouve-t-il au moins autant de fois dans `after` ? Règle pure. */
export function keepsSigns(before: string, after: string): boolean {
  const left = new Map<string, number>();
  for (const c of after) left.set(c, (left.get(c) ?? 0) + 1);
  for (const c of before) {
    if (/\s/.test(c)) continue;
    const n = left.get(c) ?? 0;
    if (!n) return false;
    left.set(c, n - 1);
  }
  return true;
}

/** Texte d'une page, rangé comme elle ; null si la lecture échoue. */
export async function pageText(dir: string, pdf: string, n: number, layout = true): Promise<string | null> {
  const args = ["-q", ...(layout ? ["-layout"] : []), "-f", String(n), "-l", String(n), "-enc", "UTF-8", pdf, "-"];
  const r = await runEngine("pdftotext", args, { cwd: dir, maxOutputBytes: 32 * 1024 * 1024 });
  return r.code === 0 ? r.stdout.toString("utf8").replace(/\f$/, "") : null;
}
/** Mots d'une page dans l'ordre d'écriture. */
async function writtenWords(dir: string, pdf: string, n: number): Promise<BboxWord[]> {
  const args = ["-q", "-raw", "-bbox", "-f", String(n), "-l", String(n), "-enc", "UTF-8", pdf, "-"];
  const r = await runEngine("pdftotext", args, { cwd: dir, maxOutputBytes: 32 * 1024 * 1024 });
  return parseBbox(r.stdout.toString("utf8"))[0]?.words ?? [];
}

/**
 * Lignes droites de la page d'origine, puis lignes penchées relues sur la page redressée. Si un signe de la page manque à ces
 * deux lectures (deux pentes sur la même page), la page redressée est gardée en entier après les lignes droites.
 */
async function bothWays(
  dir: string,
  turned: string,
  n: number,
  before: string,
  words: BboxWord[],
): Promise<string | null> {
  const straight = await pageText(dir, turned, n);
  if (straight === null) return null;
  const level = words.length > MOST_WORDS ? [before] : levelLines(words);
  if (!level.length) return straight;
  const again = await writtenWords(dir, turned, n);
  const sorted = again.length > MOST_WORDS ? "" : [...level, "", ...levelLines(again)].join("\n");
  return sorted && keepsSigns(before, sorted) ? `${sorted}\n` : `${level.join("\n")}\n\n${straight}`;
}

interface Tilted {
  /** Pente et mots, dans l'ordre d'écriture, de chaque page penchée. */
  pages: Map<number, { tilt: number; words: BboxWord[] }>;
  /** D'autres pages suivent, laissées telles quelles. */
  more: boolean;
}
/** Pages aux mots en miettes dont les lettres s'accordent sur une pente. */
async function tiltedPages(dir: string, pdf: string, texts: string[]): Promise<Tilted> {
  const shredded: number[] = [];
  for (const [i, text] of texts.entries()) {
    if (isShredded(text) && shredded.push(i + 1) > MOST_PAGES) break;
    await setImmediate();
  }
  const more = shredded.splice(MOST_PAGES).length > 0;
  const pages: Tilted["pages"] = new Map();
  for (const n of shredded) {
    const words = await writtenWords(dir, pdf, n);
    const tilt = tiltOf(words.slice(0, MOST_LETTERS).map((w) => ({ x: (w.x0 + w.x1) / 2, y: (w.y0 + w.y1) / 2 })));
    if (tilt) pages.set(n, { tilt, words });
  }
  return { pages, more };
}

/** Tourne le contenu et les liens d'une page autour de son centre, dans une page assez grande pour tout garder. */
export function turnPage(page: PDFPage, tilt: number) {
  const { x, y, width, height } = page.getMediaBox();
  const [cx, cy, a] = [x + width / 2, y + height / 2, (-tilt * Math.PI) / 180];
  const [cos, sin] = [Math.cos(a), Math.sin(a)];
  const ctx = page.doc.context;
  const start = ctx.contentStream([
    pushGraphicsState(),
    concatTransformationMatrix(cos, sin, -sin, cos, cx - cx * cos + cy * sin, cy - cx * sin - cy * cos),
  ]);
  // Contenu écrit d'un seul tenant, le cas le plus courant : pdf-lib n'enveloppe qu'une liste.
  const whole = page.node.get(PDFName.Contents);
  if (whole && !(page.node.Contents() instanceof PDFArray)) page.node.set(PDFName.Contents, ctx.obj([whole]));
  page.node.wrapContentStreams(ctx.register(start), ctx.register(ctx.contentStream([popGraphicsState()])));
  const side = Math.hypot(width, height);
  setBox(page, { x: cx - side / 2, y: cy - side / 2, w: side, h: side });
  const annots = page.node.Annots();
  for (let i = 0; i < Math.min(annots?.size() ?? 0, MOST_ANNOTS); i++) {
    const annot = annots!.lookup(i);
    const rect = annot instanceof PDFDict ? annot.lookup(PDFName.of("Rect")) : null;
    if (!(annot instanceof PDFDict) || !(rect instanceof PDFArray) || rect.size() !== 4) continue;
    const r = rect.asRectangle();
    const [mx, my] = [r.x + r.width / 2 - cx, r.y + r.height / 2 - cy];
    const [nx, ny] = [cx + mx * cos - my * sin, cy + mx * sin + my * cos];
    annot.set(PDFName.of("Rect"), ctx.obj([nx - r.width / 2, ny - r.height / 2, nx + r.width / 2, ny + r.height / 2]));
  }
}

const setBox = (page: PDFPage, b: { x: number; y: number; w: number; h: number }) => {
  page.setMediaBox(b.x, b.y, b.w, b.h);
  page.setCropBox(b.x, b.y, b.w, b.h);
};

/** Copie du PDF aux pages redressées ; `fitted` : leur format suit ce qui y est dessiné, au lieu d'un grand carré. */
async function turnedCopy(dir: string, pdf: string, tilts: Map<number, number>, fitted: boolean): Promise<string> {
  const doc = await openFile(dir, pdf);
  const out = join(dir, "pages-redressees.pdf");
  const save = async () => writeFile(out, await enregistrerPdf(doc, { updateFieldAppearances: false }));
  for (const [n, tilt] of tilts) turnPage(doc.getPage(n - 1), tilt);
  await save();
  if (!fitted) return out;
  for (const n of tilts.keys()) {
    const page = doc.getPage(n - 1);
    // Une page tournée d'un quart de tour garde son grand carré : ses bords affichés ne sont pas ceux du fichier.
    const seen = page.getRotation().angle % 360 ? null : await renderPage(dir, out, n, FIT_DPI, true);
    const ink = seen && inkBox(seen);
    if (!ink) continue;
    const { x, y, height } = page.getMediaBox();
    const k = 72 / FIT_DPI;
    setBox(page, {
      x: x + ink.x0 * k - MARGIN,
      y: y + height - ink.y1 * k - MARGIN,
      w: (ink.x1 - ink.x0) * k + 2 * MARGIN,
      h: (ink.y1 - ink.y0) * k + 2 * MARGIN,
    });
  }
  await save();
  return out;
}

/** Cadre de ce qui est dessiné sur une page rendue en gris ; null si elle est blanche. Règle pure. */
export function inkBox({ width, height, per, data }: Raster) {
  const b = { x0: width, y0: height, x1: 0, y1: 0 };
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (data[(y * width + x) * per]! < 245) {
        b.x0 = Math.min(b.x0, x);
        b.x1 = Math.max(b.x1, x + 1);
        b.y0 = Math.min(b.y0, y);
        b.y1 = Math.max(b.y1, y + 1);
      }
  return b.x1 > b.x0 ? b : null;
}

/** Les mots relus sont-ils nettement plus longs ? Sinon la page n'était pas penchée. */
const reads = (after: string, before: string) => wordLength(after) > wordLength(before) * 1.2;

/** Textes de pages penchées, relus une fois la page redressée ; les autres pages manquent. `more` : pages laissées telles quelles. */
export async function straightTexts(
  dir: string,
  pdf: string,
  texts: string[],
): Promise<{ found: Map<number, string>; more: boolean }> {
  const { pages, more } = await tiltedPages(dir, pdf, texts);
  const found = new Map<number, string>();
  if (!pages.size) return { found, more };
  const turned = await turnedCopy(dir, pdf, new Map([...pages].map(([n, p]) => [n, p.tilt])), false);
  for (const [n, { words }] of pages) {
    const text = await bothWays(dir, turned, n, texts[n - 1]!, words);
    if (text !== null && reads(text, texts[n - 1]!)) found.set(n, text);
  }
  return { found, more };
}

/** `mixed` : pages penchées qui ont aussi des lignes droites. */
type StraightPdf = { p: PreparedPdf; notes: string[]; mixed: number[] };

/**
 * Le PDF à convertir en Word ou en Excel, pages penchées redressées, et les phrases qui le disent. Une page qui a aussi des
 * lignes droites reste comme elle est : la redresser les pencherait à leur tour.
 */
export async function straightPdf(dir: string, p: PreparedPdf): Promise<StraightPdf> {
  const done = await turnedPdf(dir, p).catch(logged("altair-pdf.page-penchee", null));
  return done ?? { p, notes: [], mixed: [] };
}
async function turnedPdf(dir: string, p: PreparedPdf): Promise<StraightPdf> {
  const { pages, more } = await tiltedPages(dir, p.viewPath, p.seenText);
  const mixed = [...pages].filter(([, page]) => levelLines(page.words).length).map(([n]) => n);
  const notes = mixed.length
    ? [`Texte penché à côté de lignes droites, mal repris : ${pageList(mixed)}. « PDF en texte » lit les deux.`]
    : [];
  const tilts = new Map([...pages].filter(([n]) => !mixed.includes(n)).map(([n, page]) => [n, page.tilt]));
  if (!tilts.size) return { p, notes, mixed };
  const path = await turnedCopy(dir, p.viewPath, tilts, true);
  const found = new Map<number, string>();
  for (const n of tilts.keys()) {
    const text = await pageText(dir, path, n);
    if (text !== null && reads(text, p.seenText[n - 1]!)) found.set(n, text);
  }
  if (!found.size) return { p, notes, mixed };
  const kept = new Map([...tilts].filter(([n]) => found.has(n)));
  const out = kept.size < tilts.size ? await turnedCopy(dir, p.viewPath, kept, true) : path;
  const seenText = p.seenText.map((t, i) => found.get(i + 1) ?? t);
  return { p: { ...p, path: out, viewPath: out, seenText }, notes: [straightNote(found, more), ...notes], mixed };
}

/** Phrase du résultat : pages redressées, et limite atteinte. */
export const straightNote = (found: Map<number, string>, more: boolean) =>
  `Texte penché redressé avant la lecture : ${pageList([...found.keys()])}.${more ? ` Seules les ${MOST_PAGES} premières pages penchées le sont : découpez le document pour lire les suivantes.` : ""}`;
