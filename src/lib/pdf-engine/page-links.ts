/**
 * AltairPDF : liens cliquables d'un PDF, à reprendre dans un classeur ou une présentation (chantier 20, tour 83). « PDF en
 * Word » les gardait déjà ; Excel et PowerPoint les perdaient tous, sans le dire.
 */
import {
  PDFArray,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFString,
  type PDFDocument,
  type PDFObject,
  type PDFPage,
} from "pdf-lib";
import { safeLink } from "./docx";
import { pageView } from "./geometry";
import { toShownPoint } from "./page-objects";
import { bounds } from "./page-operators";
import type { PlacedWord } from "./rows";
import { parMorceaux, type Morceaux } from "@/lib/files/par-morceaux";
import { logged } from "@/lib/fallback";
import { openFile } from "./open-pdf";

export type Area = { x0: number; y0: number; x1: number; y1: number };
/** Lien d'une page, en points de la page affichée, origine en haut à gauche. */
export type PageLink = Area & { href: string };
export type LinkedPage = { w: number; h: number; links: PageLink[] };

/** Liens repris au plus par document, et annotations regardées par page. */
const MOST_LINKS = 5_000;
const MOST_ANNOTS = 5_000;
/** Adresse la plus longue qu'Excel accepte. */
const LONGEST = 2_079;
const N = PDFName.of;

function linkOf(page: PDFPage, view: ReturnType<typeof pageView>, raw: PDFObject): PageLink | null {
  const c = page.doc.context;
  const annot = c.lookup(raw);
  if (!(annot instanceof PDFDict) || c.lookup(annot.get(N("Subtype"))) !== N("Link")) return null;
  const action = c.lookup(annot.get(N("A")));
  if (!(action instanceof PDFDict)) return null;
  const uri = c.lookup(action.get(N("URI")));
  const href = uri instanceof PDFString || uri instanceof PDFHexString ? safeLink(uri.decodeText().trim()) : undefined;
  const rect = c.lookup(annot.get(N("Rect")));
  if (!href || href.length > LONGEST || !(rect instanceof PDFArray) || rect.size() !== 4) return null;
  const v = [0, 1, 2, 3].map((i) => {
    const n = c.lookup(rect.get(i));
    return n instanceof PDFNumber ? n.asNumber() : NaN;
  }) as [number, number, number, number];
  if (!v.every(Number.isFinite)) return null;
  const { w, h } = view.shown;
  const at = bounds([toShownPoint(v[0], v[1], view.box, view.rot), toShownPoint(v[2], v[3], view.box, view.rot)]);
  const area = {
    x0: Math.max(0, at.x) * w,
    y0: Math.max(0, at.y) * h,
    x1: Math.min(1, at.x + at.w) * w,
    y1: Math.min(1, at.y + at.h) * h,
  };
  return area.x1 - area.x0 > 0.5 && area.y1 - area.y0 > 0.5 ? { ...area, href } : null;
}

/** Liens vers un site ou une adresse e-mail, page par page. */
export function* pageLinks(doc: PDFDocument): Morceaux<LinkedPage[]> {
  let left = MOST_LINKS;
  const out: LinkedPage[] = [];
  for (const page of doc.getPages()) {
    const view = pageView(page);
    const list = page.node.lookup(N("Annots"));
    const links: PageLink[] = [];
    for (const raw of list instanceof PDFArray ? list.asArray().slice(0, MOST_ANNOTS) : []) {
      if (links.length >= left) break;
      const link = linkOf(page, view, raw);
      if (link) links.push(link);
    }
    left -= links.length;
    out.push({ w: view.shown.w, h: view.shown.h, links });
    yield;
  }
  return out;
}

/** Mots posés sous un lien : ceux dont le milieu est dans son cadre. Règle pure. */
export const wordsUnder = (link: Area, words: PlacedWord[]) =>
  words.filter((w) => {
    const [x, y] = [(w.x0 + w.x1) / 2, (w.y0 + w.y1) / 2];
    return x > link.x0 && x < link.x1 && y > link.y0 && y < link.y1;
  });

/** Adresse de chaque mot cliquable ; le premier lien posé l'emporte. Règle pure. */
export function linkedWords(links: PageLink[], words: PlacedWord[]): Map<PlacedWord, string> {
  const found = new Map<PlacedWord, string>();
  for (const link of links) for (const w of wordsUnder(link, words)) if (!found.has(w)) found.set(w, link.href);
  return found;
}

/** Liens cliquables d'un PDF ; aucun s'il ne se laisse pas lire : la conversion, elle, se fait. */
export async function linksIn(dir: string, path: string): Promise<LinkedPage[]> {
  const doc = await openFile(dir, path).catch(logged("altair-pdf-liens", null));
  return (doc && (await parMorceaux(pageLinks(doc)).catch(logged("altair-pdf-liens", null)))) ?? [];
}

export type CellLinks = Map<number, string>;

/** Mots dans l'ordre de lecture, ligne par ligne, même si leurs hauteurs diffèrent d'un rien. */
function inOrder(words: PlacedWord[]): PlacedWord[] {
  const middle = (w: PlacedWord) => (w.y0 + w.y1) / 2;
  const rows: PlacedWord[][] = [];
  for (const w of [...words].sort((a, b) => middle(a) - middle(b))) {
    const row = rows.at(-1);
    if (row && middle(w) - middle(row[0]!) < 0.5 * (w.y1 - w.y0)) row.push(w);
    else rows.push([w]);
  }
  return rows.flatMap((r) => r.sort((a, b) => a.x0 - b.x0));
}

/**
 * Cases d'une feuille à rendre cliquables. Un mot écrit plusieurs fois est retrouvé par son rang ; si les deux comptes ne
 * concordent pas, aucune case n'est choisie : un lien posé sur la mauvaise ligne serait pire que pas de lien. Excel n'admet
 * qu'un lien par case : le premier est gardé. `lost` : liens sans case. Règle pure.
 */
export function cellLinks(rows: string[][], words: PlacedWord[], links: PageLink[]) {
  const found = new Map<string[], CellLinks>();
  if (!links.length) return { found, lost: 0 };
  const cells = new Map<string, { row: string[]; col: number }[]>();
  for (const row of rows)
    for (const [col, text] of row.entries())
      for (const token of text.split(/\s+/)) {
        if (!token) continue;
        const list = cells.get(token);
        if (list) list.push({ row, col });
        else cells.set(token, [{ row, col }]);
      }
  const rank = new Map<PlacedWord, number>();
  const count = new Map<string, number>();
  for (const w of inOrder(words)) {
    const n = count.get(w.text) ?? 0;
    rank.set(w, n);
    count.set(w.text, n + 1);
  }
  let lost = 0;
  for (const link of links) {
    let kept = false;
    for (const w of wordsUnder(link, words)) {
      const places = cells.get(w.text) ?? [];
      const place = places.length === count.get(w.text) ? places[rank.get(w)!] : undefined;
      if (!place) continue;
      const own = found.get(place.row) ?? new Map<number, string>();
      found.set(place.row, own);
      if (!own.has(place.col)) own.set(place.col, link.href);
      kept ||= own.get(place.col) === link.href;
    }
    if (!kept) lost++;
  }
  return { found, lost };
}
