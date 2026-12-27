/**
 * AltairPDF : ce qu'un PDF contient sans que la lecture de texte ordinaire le voie (contre-audit du chantier 20).
 * Serveur seulement.
 *
 * Trois angles morts de « Caviarder » : une image posée sur une page qui a déjà du texte (scan collé, tampon, signature),
 * l'aspect d'une annotation cachée, un calque éteint. `exposeText` écrit une copie de travail où plus rien n'est caché, en
 * lit tout le texte, et dit page par page ce qui doit être lu à l'œil (OCR) et ce qui est masqué.
 */
import { randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  type PDFObject,
  type PDFPage,
} from "pdf-lib";
import { openFile } from "./open-pdf";
import { PdfEngineError, runEngine } from "./exec";
import { ensureSize } from "./geometry";
import { renderPage, writeWorkPng } from "./page-raster";
import { splitPages } from "./parse";
import { contentBytes, tooManyAnnots } from "./stream-bytes";
import { enregistrerPdf } from "@/lib/documents/enregistrer-pdf";

const N = (s: string) => PDFName.of(s);
const tooRepeated = () =>
  new PdfEngineError("Ce PDF contient trop d'éléments à vérifier : découpez-le, puis traitez chaque partie.");
/** Au-delà de ce nombre de courbes, un dessin peut être un mot transformé en tracé : la page est lue par OCR. */
const CURVES_TO_READ = 60;
/** En dessous (un filet, un cadre), aucun mot ne peut être dessiné au trait. */
const STROKES_OF_A_WORD = 8;
/** Indicateurs d'annotation jamais affichée à l'écran : Hidden (2) et NoView (32). */
const HIDDEN_FLAGS = 2 | 32;

export interface PageLook {
  /** Quelque chose de visible n'est pas du texte lisible par la machine : image, tracé, police sans correspondance. */
  toRead: boolean;
  /** Rien d'autre que du texte : ni image, ni assez de traits pour dessiner un mot. */
  onlyText: boolean;
  /** Image écrite dans le contenu même de la page : elle ne peut pas être lue à part. */
  inlineImage: boolean;
  /** La page utilise un calque éteint. */
  hiddenLayer: boolean;
}

/** Contenu réutilisable (formulaire XObject, motif, aspect d'annotation) et où il sert. */
interface Block {
  stream: PDFRawStream;
  /** Pages (à partir de 0) où il peut s'afficher ; vide s'il n'appartient qu'à des annotations cachées. */
  pages: Set<number>;
  resources: PDFDict | undefined;
}

/** Image rangée dans le fichier, telle qu'elle est stockée : ce qui la recouvre ou la rogne à l'affichage ne compte pas. */
export interface StoredImage {
  /** Pages (à partir de 1) qui s'en servent. */
  pages: number[];
  /** Numéro de sa page dans la copie de travail. */
  at: number;
}
type Pictures = Map<string, { stream: PDFRawStream; pages: Set<number> }>;
type Drawings = { inlineImage: boolean; curves: number; strokes: number };
/** Ce qui sert à toutes les pages : dessins déjà lus (un fond commun n'est lu qu'une fois), objets encore permis. */
type Shared = { drawn: Map<PDFStream, Drawings>; left: number };
/** Objets parcourus au plus pour tout le document : une liste commune à plusieurs pages l'est à chaque page. */
const MAX_VISITS = 5_000_000;

export const isHiddenAnnot = (a: PDFDict) => {
  const flags = a.lookup(N("F"));
  return flags instanceof PDFNumber && (flags.asNumber() & HIDDEN_FLAGS) !== 0;
};

/** Calques éteints à l'ouverture (réglage par défaut du document). Règle pure. */
export function layersOff(doc: PDFDocument): Set<string> {
  const off = new Set<string>();
  const props = doc.catalog.lookup(N("OCProperties"));
  if (!(props instanceof PDFDict)) return off;
  const refs = (d: PDFDict | undefined, k: string) => {
    const a = d?.lookup(N(k));
    return a instanceof PDFArray ? a.asArray().map(String) : [];
  };
  const config = props.lookup(N("D"));
  const d = config instanceof PDFDict ? config : undefined;
  const all = refs(props, "OCGs");
  if (d?.lookup(N("BaseState"))?.toString() === "/OFF") for (const r of all) off.add(r);
  for (const r of refs(d, "ON")) off.delete(r);
  for (const r of refs(d, "OFF")) off.add(r);
  // Un calque peut aussi demander à être éteint à l'écran (« Usage » › « View »).
  const list = props.lookup(N("OCGs"));
  if (list instanceof PDFArray)
    for (let i = 0; i < list.size(); i++) {
      const usage = (list.lookup(i) as PDFDict | undefined)?.lookup?.(N("Usage"));
      const view = usage instanceof PDFDict ? usage.lookup(N("View")) : undefined;
      if (view instanceof PDFDict && view.lookup(N("ViewState"))?.toString() === "/OFF") off.add(String(list.get(i)));
    }
  return off;
}

function decoded(s: PDFStream): string | null {
  try {
    return s instanceof PDFRawStream ? Buffer.from(contentBytes(s)).toString("latin1") : null;
  } catch {
    return null;
  }
}

/** « BI … ID » à moins de 2 000 signes : chaque signe n'est lu qu'une fois, même si aucune image ne suit (C13-057). */
function hasInlineImage(content: string): boolean {
  let begin = -1;
  for (const m of content.matchAll(/(?<=^|\s)(?:BI|ID)(?=\s)/g)) {
    // Le dernier « BI » est le plus proche du « ID » qui suit.
    if (m[0] === "BI") begin = m.index;
    else if (begin >= 0 && m.index - begin <= 2004) return true;
  }
  return false;
}

/** Compte sans garder les morceaux trouvés : il peut y en avoir des millions. */
function countOf(re: RegExp, content: string): number {
  let n = 0;
  while (re.exec(content)) n++;
  return n;
}

/** Dessins d'un contenu qui échappent à la lecture du texte : image incorporée, courbes, traits de toute sorte. Règle pure. */
export const drawings = (content: string): Drawings => ({
  inlineImage: hasInlineImage(content),
  curves: countOf(/[\d.]\s+[cvy](?=\s)/g, content),
  strokes: countOf(/[\d.]\s+(?:[lcvy]|re)(?=\s|$)/g, content),
});

/** Une police dont les codes ne disent pas quelles lettres elle dessine : son texte n'est lisible qu'à l'œil. */
function opaqueFont(font: PDFDict): boolean {
  if (font.has(N("ToUnicode"))) return false;
  const sub = font.lookup(N("Subtype"))?.toString();
  return sub === "/Type3" || (sub === "/Type0" && /Identity/.test(font.lookup(N("Encoding"))?.toString() ?? ""));
}

function look(
  page: PDFPage,
  index: number,
  off: Set<string>,
  blocks: Map<string, Block>,
  pictures: Pictures,
  shared: Shared,
): PageLook {
  const resources = page.node.Resources();
  let curves = 0;
  let strokes = 0;
  let toRead = false;
  let inlineImage = false;
  let hiddenLayer = false;
  const content = (s: PDFStream) => {
    let d = shared.drawn.get(s);
    if (!d) {
      const text = decoded(s);
      d = text === null ? { inlineImage: true, curves: 0, strokes: 0 } : drawings(text);
      shared.drawn.set(s, d);
    }
    curves += d.curves;
    strokes += d.strokes;
    if (d.inlineImage) toRead = inlineImage = true;
  };
  const seen = new Set<string>();
  const block = (key: string, s: PDFStream, hidden: boolean) => {
    if (!(s instanceof PDFRawStream)) return;
    const own = s.dict.lookup(N("Resources"));
    const b = blocks.get(key) ?? { stream: s, pages: new Set(), resources: own instanceof PDFDict ? own : resources };
    if (!hidden) b.pages.add(index);
    blocks.set(key, b);
  };
  const walk = (o: PDFObject | undefined, hidden: boolean, depth: number) => {
    if (!o || depth > 60) return;
    if (--shared.left < 0) throw tooRepeated();
    if (o instanceof PDFRef) {
      const key = `${o}${hidden ? " caché" : ""}`;
      if (seen.has(key)) return;
      seen.add(key);
      if (off.has(String(o))) hiddenLayer = true;
      const target = page.doc.context.lookup(o);
      if (target instanceof PDFStream && target.dict.has(N("BBox"))) block(String(o), target, hidden);
      if (!hidden && target instanceof PDFRawStream && target.dict.lookup(N("Subtype")) === N("Image")) {
        const known = pictures.get(String(o)) ?? { stream: target, pages: new Set<number>() };
        pictures.set(String(o), { ...known, pages: known.pages.add(index) });
      }
      return walk(target, hidden, depth + 1);
    }
    if (o instanceof PDFArray) {
      for (const v of o.asArray()) walk(v, hidden, depth + 1);
      return;
    }
    const dict = o instanceof PDFStream ? o.dict : o instanceof PDFDict ? o : null;
    if (!dict) return;
    const type = dict.lookup(N("Type"))?.toString();
    if (type === "/Page" || type === "/Pages") return;
    if (type === "/Font") {
      if (!hidden && opaqueFont(dict)) toRead = true;
      return;
    }
    if (o instanceof PDFStream) {
      if (dict.lookup(N("Subtype"))?.toString() === "/Image") {
        if (!hidden) toRead = true;
      } else if (!hidden && dict.has(N("BBox"))) content(o);
    }
    const inHidden = hidden || (dict.has(N("Rect")) && isHiddenAnnot(dict));
    for (const [k, v] of dict.entries())
      if (!["/Parent", "/P", "/Dest", "/A", "/AA", "/StructParent", "/IRT"].includes(k.toString()))
        walk(v, inHidden, depth + 1);
  };
  walk(resources, false, 0);
  walk(page.node.get(N("Annots")), false, 0);
  const c = page.node.lookup(N("Contents"));
  if (c instanceof PDFStream) content(c);
  else if (c instanceof PDFArray)
    for (let i = 0; i < c.size(); i++) {
      const s = c.lookup(i);
      if (s instanceof PDFStream) content(s);
    }
  return {
    toRead: toRead || curves >= CURVES_TO_READ,
    onlyText: !toRead && strokes < STROKES_OF_A_WORD,
    inlineImage,
    hiddenLayer,
  };
}

/** Marge ajoutée autour d'une page ou d'un bloc : ce qui est dessiné hors du cadre est lu aussi. */
const MARGIN = 3000;

/** Le contenu devient une page à lui seul, sans calque ni cadre qui en cache une partie. */
function exposeBlock(doc: PDFDocument, b: Block) {
  const box = b.stream.dict.lookup(N("BBox"));
  const n = box instanceof PDFArray ? box.asArray().map((_, i) => box.lookup(i)) : [];
  const v = n.map((x) => (x instanceof PDFNumber ? x.asNumber() : 0));
  const [x0, y0, x1, y1] = [v[0] ?? 0, v[1] ?? 0, v[2] ?? 600, v[3] ?? 800];
  const wide = [
    Math.min(x0, x1) - MARGIN,
    Math.min(y0, y1) - MARGIN,
    Math.max(x0, x1) + MARGIN,
    Math.max(y0, y1) + MARGIN,
  ];
  const dict = b.stream.dict.clone(doc.context);
  for (const k of ["Matrix", "OC", "Group", "PatternType", "Type"]) dict.delete(N(k));
  dict.set(N("Subtype"), N("Form"));
  dict.set(N("BBox"), doc.context.obj(wide));
  if (b.resources) dict.set(N("Resources"), b.resources);
  const page = doc.addPage([600, 800]);
  page.node.set(N("MediaBox"), doc.context.obj(wide));
  const ref = doc.context.register(PDFRawStream.of(dict, b.stream.contents));
  page.node.set(N("Resources"), doc.context.obj({ XObject: { Bloc: ref } }));
  page.node.set(N("Contents"), doc.context.register(doc.context.stream("/Bloc Do")));
}

/** Trop petite pour contenir un mot lisible (puce, filet, point). */
const MIN_IMAGE = { w: 24, h: 8 };

/** L'image entière, sans masque de transparence, sur une page à elle seule. */
function exposeImage(doc: PDFDocument, stream: PDFRawStream): boolean {
  const px = (k: string) => {
    const v = stream.dict.lookup(N(k));
    return v instanceof PDFNumber ? v.asNumber() : 0;
  };
  const [w, h] = [px("Width"), px("Height")];
  if (Math.max(w, h) < MIN_IMAGE.w || Math.min(w, h) < MIN_IMAGE.h) return false;
  const dict = stream.dict.clone(doc.context);
  for (const k of ["SMask", "Mask", "OC"]) dict.delete(N(k));
  // Côté le plus long entre 1 000 et 3 000 pixels une fois rendu à 200 ppp : lisible par l'OCR, sans image géante.
  const k = ((Math.min(3000, Math.max(1000, Math.max(w, h))) / Math.max(w, h)) * 72) / IMAGE_DPI;
  const page = doc.addPage([w * k, h * k]);
  const ref = doc.context.register(PDFRawStream.of(dict, stream.contents));
  page.node.set(N("Resources"), doc.context.obj({ XObject: { Image: ref } }));
  page.node.set(N("Contents"), doc.context.register(doc.context.stream(`${w * k} 0 0 ${h * k} 0 0 cm /Image Do`)));
  return true;
}
const IMAGE_DPI = 200;

/** Image rendue seule depuis la copie de travail, prête pour l'OCR. */
export async function storedImage(dir: string, copy: string, at: number): Promise<string> {
  const image = await renderPage(dir, copy, at, IMAGE_DPI, true);
  if (!image) throw new PdfEngineError("Une image du document n'a pas pu être lue.");
  const path = join(dir, `image-${at}.png`);
  await writeWorkPng(path, image, IMAGE_DPI);
  return path;
}

export interface Exposed {
  looks: PageLook[];
  /** Tout le texte pouvant s'afficher sur chaque page : calques éteints, hors cadre et aspects de secours compris. */
  pages: string[];
  /** Texte des annotations cachées. */
  hiddenAnnots: string;
  images: StoredImage[];
  /** Copie de travail, où chaque image a sa page. */
  copy: string;
}

/** Lit tout le texte d'un PDF, y compris ce qu'aucun lecteur n'affiche. Le fichier d'origine n'est pas modifié. */
export async function exposeText(dir: string, path: string): Promise<Exposed> {
  const doc = await openFile(dir, path);
  if (tooManyAnnots(doc)) throw tooRepeated();
  const off = layersOff(doc);
  const blocks = new Map<string, Block>();
  const pictures: Pictures = new Map();
  const source = doc.getPages();
  const shared: Shared = { drawn: new Map(), left: MAX_VISITS };
  const looks: PageLook[] = [];
  for (const [i, page] of source.entries()) {
    looks.push(look(page, i, off, blocks, pictures, shared));
    // Les autres personnes sont servies entre deux pages.
    await setImmediate();
  }
  doc.catalog.delete(N("OCProperties"));
  for (const page of source) {
    ensureSize(page);
    const { x, y, width, height } = page.getMediaBox();
    page.node.delete(N("CropBox"));
    page.setMediaBox(x - MARGIN, y - MARGIN, width + 2 * MARGIN, height + 2 * MARGIN);
  }
  const list = [...blocks.values()];
  for (const b of list) exposeBlock(doc, b);
  const images: StoredImage[] = [];
  for (const { stream, pages } of pictures.values())
    if (exposeImage(doc, stream)) images.push({ pages: [...pages].map((i) => i + 1), at: doc.getPageCount() });
  const copy = join(dir, `tout-visible-${randomBytes(6).toString("hex")}.pdf`);
  await writeFile(
    copy,
    await enregistrerPdf(doc, { useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false }),
  );
  const r = await runEngine("pdftotext", ["-q", "-enc", "UTF-8", copy, "-"], {
    cwd: dir,
    maxOutputBytes: 256 * 1024 * 1024,
  });
  const text = splitPages(r.stdout.toString("utf8"), source.length + list.length);
  const pages = text.slice(0, source.length);
  const hiddenAnnots: string[] = [];
  for (const [k, b] of list.entries()) {
    const t = text[source.length + k] ?? "";
    if (!b.pages.size) hiddenAnnots.push(t);
    for (const i of b.pages) pages[i] += `\n\n${t}`;
  }
  return { looks, pages, hiddenAnnots: hiddenAnnots.join("\n\n"), images, copy };
}

/** Retire l'aspect dessiné des annotations cachées : invisible, il peut contenir le mot en texte ou en image. */
export function dropHiddenAppearances(doc: PDFDocument): void {
  for (const page of doc.getPages()) {
    const annots = page.node.lookup(N("Annots"));
    if (!(annots instanceof PDFArray)) continue;
    for (let i = 0; i < annots.size(); i++) {
      const a = annots.lookup(i);
      if (a instanceof PDFDict && isHiddenAnnot(a)) a.delete(N("AP"));
    }
  }
}
