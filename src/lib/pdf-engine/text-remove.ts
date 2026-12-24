/**
 * AltairPDF, « Modifier le texte » (chantier 20) : retire vraiment l'ancienne ligne du fichier, au lieu de la couvrir.
 *
 * Un prix corrigé ne doit plus se retrouver par une recherche ou un copier-coller. Les textes qui partent de la ligne sont
 * retirés du contenu de la page, puis la page est relue par Poppler : tous les autres mots doivent être restés exactement
 * à leur place. Sinon (ligne écrite d'un bloc avec sa voisine, texte rangé dans un objet), rien n'est retiré et l'appelant
 * couvre l'ancienne ligne comme avant.
 */
import { runEngine } from "./exec";
import { withPdfLib } from "./helpers";
import { cutText } from "./page-objects";
import type { PreparedPdf } from "./prepare";
import { parseBbox } from "./redact";

export type Line = { p: number; x: number; y: number; w: number; h: number };
type Word = { x0: number; y0: number; x1: number; y1: number; text: string };

/** Les mots restés sont-ils exactement ceux d'avant, moins ceux des lignes retirées ? Règle pure. */
export function onlyLinesGone(before: Word[], after: Word[], gone: (w: Word) => boolean): boolean {
  const key = (w: Word) => `${w.text}|${Math.round(w.x0 * 2)}|${Math.round(w.y0 * 2)}`;
  const kept = before.filter((w) => !gone(w)).map(key);
  const left = after.map(key);
  if (kept.length !== left.length || kept.length === before.length) return false;
  kept.sort();
  left.sort();
  return kept.every((k, i) => k === left[i]);
}

async function wordsOf(dir: string, path: string, page: number) {
  const n = String(page);
  const r = await runEngine("pdftotext", ["-q", "-bbox", "-cropbox", "-enc", "UTF-8", "-f", n, "-l", n, path, "-"], {
    cwd: dir,
  });
  return r.code === 0 ? (parseBbox(r.stdout.toString("utf8"))[0] ?? null) : null;
}

/** Retire ces lignes quand c'est sûr ; `removed` = celles qui ont vraiment quitté la page. */
export async function removeLines<T extends Line>(
  dir: string,
  p: PreparedPdf,
  lines: T[],
): Promise<{ path: string; removed: Set<T> }> {
  const removed = new Set<T>();
  let path = p.path;
  const tryCut = async (n: number, some: T[]): Promise<boolean> => {
    const before = await wordsOf(dir, path, n);
    if (!before) return false;
    let shown = { w: 0, h: 0 };
    let cut = 0;
    const next = await withPdfLib(dir, { ...p, path }, (doc) => {
      const page = doc.getPage(n - 1);
      shown = shownOf(page.getCropBox(), page.getRotation().angle);
      cut = cutText(page, some);
    });
    if (!cut) return false;
    const after = await wordsOf(dir, next, n);
    const gone = (w: Word) => {
      const [x, y] = [(w.x0 + w.x1) / 2 / shown.w, (w.y0 + w.y1) / 2 / shown.h];
      return some.some((l) => x >= l.x && x <= l.x + l.w && y >= l.y && y <= l.y + l.h);
    };
    if (!after || !onlyLinesGone(before.words, after.words, gone)) return false;
    path = next;
    for (const l of some) removed.add(l);
    return true;
  };
  for (const n of new Set(lines.map((l) => l.p))) {
    const here = lines.filter((l) => l.p === n);
    if ((await tryCut(n, here)) || here.length === 1) continue;
    // Une seule ligne récalcitrante ne doit pas empêcher les autres de partir ; au-delà de 12, elles sont couvertes.
    if (here.length <= 12) for (const l of here) await tryCut(n, [l]);
  }
  return { path, removed };
}

const shownOf = (b: { width: number; height: number }, rot: number) =>
  Math.abs(rot % 180) === 90 ? { w: b.height, h: b.width } : { w: b.width, h: b.height };
