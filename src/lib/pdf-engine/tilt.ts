/**
 * AltairPDF : pages dont tout le texte est penché (affichette, dépliant), redressées avant d'en sortir le texte (chantier 20,
 * tour 110). Poppler y coupe chaque mot en lettres éparpillées. Serveur seulement.
 */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { concatTransformationMatrix, PDFArray, PDFName, popGraphicsState, pushGraphicsState } from "pdf-lib";
import { enregistrerPdf } from "@/lib/documents/enregistrer-pdf";
import { runEngine } from "./exec";
import { openFile } from "./open-pdf";
import { pageList } from "./parse";
import { type BboxWord, parseBbox } from "./redact";

/** Pages relues ainsi, au plus, et lettres regardées dans chacune. */
const [MOST_PAGES, MOST_LETTERS] = [50, 4000];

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
async function pageText(dir: string, pdf: string, n: number): Promise<string | null> {
  const args = ["-q", "-layout", "-f", String(n), "-l", String(n), "-enc", "UTF-8", pdf, "-"];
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

/** Textes de pages penchées, relus une fois la page redressée ; les autres pages manquent. `more` : pages laissées telles quelles. */
export async function straightTexts(
  dir: string,
  pdf: string,
  pages: string[],
): Promise<{ found: Map<number, string>; more: boolean }> {
  const found = new Map<number, string>();
  const shredded: number[] = [];
  for (const [i, text] of pages.entries()) {
    if (isShredded(text) && shredded.push(i + 1) > MOST_PAGES) break;
    await setImmediate();
  }
  const more = shredded.splice(MOST_PAGES).length > 0;
  const tilts = new Map<number, number>();
  const written = new Map<number, BboxWord[]>();
  for (const n of shredded) {
    const words = await writtenWords(dir, pdf, n);
    const letters = words.slice(0, MOST_LETTERS).map((w) => ({ x: (w.x0 + w.x1) / 2, y: (w.y0 + w.y1) / 2 }));
    written.set(n, words);
    const tilt = tiltOf(letters);
    if (tilt) tilts.set(n, tilt);
  }
  if (!tilts.size) return { found, more };
  const doc = await openFile(dir, pdf);
  for (const [n, tilt] of tilts) {
    const page = doc.getPage(n - 1);
    const { x, y, width, height } = page.getMediaBox();
    const [cx, cy, a] = [x + width / 2, y + height / 2, (-tilt * Math.PI) / 180];
    const [cos, sin] = [Math.cos(a), Math.sin(a)];
    const ctx = doc.context;
    const start = ctx.register(
      ctx.contentStream([
        pushGraphicsState(),
        concatTransformationMatrix(cos, sin, -sin, cos, cx - cx * cos + cy * sin, cy - cx * sin - cy * cos),
      ]),
    );
    // Contenu écrit d'un seul tenant, le cas le plus courant : pdf-lib n'enveloppe qu'une liste.
    const whole = page.node.get(PDFName.Contents);
    if (whole && !(page.node.Contents() instanceof PDFArray)) page.node.set(PDFName.Contents, ctx.obj([whole]));
    page.node.wrapContentStreams(start, ctx.register(ctx.contentStream([popGraphicsState()])));
    const side = Math.hypot(width, height);
    page.setMediaBox(cx - side / 2, cy - side / 2, side, side);
    page.setCropBox(cx - side / 2, cy - side / 2, side, side);
  }
  const out = join(dir, "pages-redressees.pdf");
  await writeFile(out, await enregistrerPdf(doc, { updateFieldAppearances: false }));
  for (const n of tilts.keys()) {
    const text = await bothWays(dir, out, n, pages[n - 1]!, written.get(n)!);
    if (text !== null && wordLength(text) > wordLength(pages[n - 1]!) * 1.2) found.set(n, text);
  }
  return { found, more };
}

/** Phrase du résultat : pages redressées, et limite atteinte. */
export const straightNote = (found: Map<number, string>, more: boolean) =>
  `Texte penché redressé avant la lecture : ${pageList([...found.keys()])}.${more ? ` Seules les ${MOST_PAGES} premières pages penchées le sont : découpez le document pour lire les suivantes.` : ""}`;
