/**
 * AltairPDF : pages dont tout le texte est penché (affichette, dépliant), redressées avant d'en sortir le texte (chantier 20,
 * tour 110). Poppler y coupe chaque mot en lettres éparpillées. Serveur seulement.
 */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { concatTransformationMatrix, popGraphicsState, pushGraphicsState } from "pdf-lib";
import { enregistrerPdf } from "@/lib/documents/enregistrer-pdf";
import { runEngine } from "./exec";
import { openFile } from "./open-pdf";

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

/** Textes de pages penchées, relus une fois la page redressée ; les autres pages manquent. */
export async function straightTexts(dir: string, pdf: string, pages: string[]): Promise<Map<number, string>> {
  const found = new Map<number, string>();
  const shredded: number[] = [];
  for (const [i, text] of pages.entries()) {
    if (isShredded(text) && shredded.push(i + 1) >= MOST_PAGES) break;
    await setImmediate();
  }
  const tilts = new Map<number, number>();
  for (const n of shredded) {
    const args = ["-q", "-raw", "-bbox", "-f", String(n), "-l", String(n), "-enc", "UTF-8", pdf, "-"];
    const r = await runEngine("pdftotext", args, { cwd: dir, maxOutputBytes: 32 * 1024 * 1024 });
    const letters: { x: number; y: number }[] = [];
    for (const m of r.stdout
      .toString("utf8")
      .matchAll(/<word xMin="([\d.-]+)" yMin="([\d.-]+)" xMax="([\d.-]+)" yMax="([\d.-]+)"/g)) {
      letters.push({ x: (Number(m[1]) + Number(m[3])) / 2, y: (Number(m[2]) + Number(m[4])) / 2 });
      if (letters.length >= MOST_LETTERS) break;
    }
    const tilt = tiltOf(letters);
    if (tilt) tilts.set(n, tilt);
  }
  if (!tilts.size) return found;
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
    page.node.wrapContentStreams(start, ctx.register(ctx.contentStream([popGraphicsState()])));
    const side = Math.hypot(width, height);
    page.setMediaBox(cx - side / 2, cy - side / 2, side, side);
    page.setCropBox(cx - side / 2, cy - side / 2, side, side);
  }
  const out = join(dir, "pages-redressees.pdf");
  await writeFile(out, await enregistrerPdf(doc, { updateFieldAppearances: false }));
  for (const n of tilts.keys()) {
    const args = ["-q", "-layout", "-f", String(n), "-l", String(n), "-enc", "UTF-8", out, "-"];
    const r = await runEngine("pdftotext", args, { cwd: dir, maxOutputBytes: 32 * 1024 * 1024 });
    const text = r.stdout.toString("utf8").replace(/\f$/, "");
    if (r.code === 0 && wordLength(text) > wordLength(pages[n - 1]!) * 1.2) found.set(n, text);
  }
  return found;
}
