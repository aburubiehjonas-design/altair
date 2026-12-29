/**
 * AltairPDF, « Modifier » : champs, tampons et notes déjà posés sur la page (tour 69). Serveur seulement.
 *
 * Un lecteur de PDF les dessine après la page : un masque blanc ou un texte ajouté se retrouvait dessous, alors que l'écran
 * le montrait dessus.
 */
import { PDFArray, PDFDict, PDFName, PDFNumber, PDFRawStream, type PDFPage } from "pdf-lib";
import type { Edit } from "./annotate";
import { pageView } from "./geometry";
import { toShownPoint } from "./page-objects";
import { bounds } from "./page-operators";
import { streamBytes } from "./stream-bytes";

/** Éléments regardés par page, puis aspects décompressés : un document démesuré ne retient pas le serveur. */
const MOST_ANNOTS = 5_000;
const MOST_LOOKS = 200;

type Area = { x: number; y: number; w: number; h: number };

const F = PDFName.of("F");
const HIDDEN = 2;
/** Sans dessin propre au-dessus de la page, ou transparents par nature. */
const LIGHT = new Set(["Link", "Popup", "Highlight", "Underline", "StrikeOut", "Squiggly"]);

/** Part de `a` couverte par `b`. Règle pure. */
export function sharePart(a: Area, b: Area): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 && a.w > 0 && a.h > 0 ? (w * h) / (a.w * a.h) : 0;
}

/** L'aspect peint-il un fond ou une image ? Un champ transparent laisse voir ce qui est dessous. */
function opaque(annot: PDFDict): boolean {
  let look = annot.lookupMaybe(PDFName.of("AP"), PDFDict)?.lookup(PDFName.of("N"));
  const state = annot.lookup(PDFName.of("AS"));
  if (look instanceof PDFDict && state instanceof PDFName) look = look.lookup(state);
  if (!(look instanceof PDFRawStream) || look.contents.length > 65_536) return look instanceof PDFRawStream;
  try {
    const text = Buffer.from(streamBytes(look, 1024 * 1024)).toString("latin1");
    return /\b(?:re|h)\s{1,8}(?:f\*?|F|B\*?|b\*?)(?=\s)|\sDo(?=\s|$)/.test(text);
  } catch {
    return true;
  }
}

/** Cadre affiché d'un ajout ; null pour ce qui se place autrement (note, champ rempli, ligne réécrite). */
function areaOf(e: Edit, shown: { w: number; h: number }): Area | null {
  if (e.t === "surligner" || e.t === "forme" || e.t === "masquer" || e.t === "image") return e;
  if (e.t === "texte") {
    const rows = e.v.split("\n");
    const wide = Math.max(...rows.map((r) => r.length)) * e.s * 0.5;
    return { x: e.x, y: e.y, w: wide / shown.w, h: (rows.length * e.s * 1.2) / shown.h };
  }
  return e.t === "dessin" ? bounds(e.pts.flat()) : null;
}

/** Champs, tampons et notes de la page qui se dessinent par-dessus elle, avec leur cadre affiché. */
function drawnOver(page: PDFPage): { annot: PDFDict; at: Area }[] {
  const annots = page.node.Annots();
  if (!(annots instanceof PDFArray)) return [];
  const { box, rot } = pageView(page);
  return annots
    .asArray()
    .slice(0, MOST_ANNOTS)
    .flatMap((_, i) => {
      const annot = annots.lookup(i);
      if (!(annot instanceof PDFDict) || !annot.has(PDFName.of("AP")) || flagsOf(annot) & HIDDEN) return [];
      const kind = annot.lookup(PDFName.of("Subtype"));
      if (kind instanceof PDFName && LIGHT.has(kind.decodeText())) return [];
      const r = annot.lookup(PDFName.of("Rect"));
      if (!(r instanceof PDFArray) || r.size() !== 4) return [];
      const n = (k: number) => {
        const v = r.lookup(k);
        return v instanceof PDFNumber ? v.asNumber() : 0;
      };
      return [{ annot, at: bounds([toShownPoint(n(0), n(1), box, rot), toShownPoint(n(2), n(3), box, rot)]) }];
    });
}

function flagsOf(annot: PDFDict): number {
  const f = annot.lookup(F);
  return f instanceof PDFNumber ? f.asNumber() : 0;
}

/**
 * Cache ce que les masques couvrent pour l'essentiel ; la réponse d'un champ reste dans le fichier, comme le texte masqué.
 * Renvoie le nombre d'éléments cachés.
 */
export function hideMasked(page: PDFPage, edits: Edit[]): number {
  const masks = edits.filter((e) => e.t === "masquer");
  const own = masks.length ? drawnOver(page).filter(({ at }) => masks.some((m) => sharePart(at, m) >= 0.8)) : [];
  for (const { annot } of own) annot.set(F, PDFNumber.of(flagsOf(annot) | HIDDEN));
  return own.length;
}

/** Nombre d'ajouts qui passent sous un champ, un tampon ou une note, et ne se voient donc pas en entier. */
export function countUnder(page: PDFPage, edits: Edit[], shown: { w: number; h: number }): number {
  const areas = edits.flatMap((e) => {
    const area = areaOf(e, shown);
    return area ? [{ area, mask: e.t === "masquer" }] : [];
  });
  const under = new Set<Area>();
  let looks = 0;
  for (const { annot, at } of areas.length ? drawnOver(page) : []) {
    // Un léger bord commun ne cache rien d'utile ; un masque, lui, doit tout couvrir.
    const over = areas.filter(({ area, mask }) => sharePart(area, at) > (mask ? 0 : 0.1));
    if (over.some((o) => o.mask) || (over.length && (++looks > MOST_LOOKS || opaque(annot))))
      over.forEach((o) => under.add(o.area));
  }
  return under.size;
}
