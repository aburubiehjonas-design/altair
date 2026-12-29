/**
 * Ce qu'un document Office cache et n'imprime pas : passages, objets et diapositives masqués ; et ce qu'il montre sans que la
 * personne s'en souvienne : corrections suivies. Règles pures, en une seule lecture, par morceaux.
 */
import { strFromU8, strToU8 } from "fflate";
import { balisesSeules } from "@/lib/files/balises";
import { compteur, parMorceaux, zipParMorceaux, type Morceaux } from "@/lib/files/par-morceaux";
import { openZip } from "@/lib/files/unzip";
import { MAX_REWRITE_BYTES } from "./external-links";
import { PdfEngineError } from "./exec";
import { MAX_UNZIPPED } from "./sheet-fit";

/** Parties d'un .docx où l'on écrit. */
export const WORD_PARTS = /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/;
export const SLIDE_PARTS = /^ppt\/(slides|slideLayouts|slideMasters)\/[^/]+\.xml$/;
const decode = (x: Uint8Array | undefined) => new TextDecoder().decode(x);

/** Fichiers voulus d'une archive ; null si elle est illisible ou trop lourde. */
export function partsOf(bytes: Uint8Array, keep: (name: string) => boolean): Record<string, Uint8Array> | null {
  let size = 0;
  try {
    const files = openZip(bytes, {
      filter: (f) => keep(f.name) && (size += f.originalSize) <= MAX_REWRITE_BYTES,
    });
    return size > MAX_REWRITE_BYTES ? null : files;
  } catch {
    return null;
  }
}

/** Diapositives masquées d'un .pptx : PowerPoint ne les imprime pas. */
export function hiddenSlides(bytes: Uint8Array): number {
  try {
    let size = 0;
    const slides = openZip(bytes, {
      filter: (f) => /^ppt\/slides\/slide\d+\.xml$/.test(f.name) && (size += f.originalSize) <= MAX_UNZIPPED,
    });
    return Object.values(slides).filter((x) => {
      const [root] = balisesSeules(decode(x.subarray(0, 4096)), "p:sld");
      return /\sshow="(0|false)"/.test(root ?? "");
    }).length;
  } catch {
    return 0;
  }
}

/** Corrections suivies de Word, en-têtes et notes compris : elles s'impriment, texte supprimé compris. */
export const hasTrackedChanges = (bytes: Uint8Array) =>
  Object.values(partsOf(bytes, (n) => WORD_PARTS.test(n)) ?? {}).some((x) => /<w:(ins|del|moveFrom)\s/.test(decode(x)));

/** Commentaires de Word : le PDF ne les reprend pas. */
export function wordComments(bytes: Uint8Array): number {
  const xml = decode(partsOf(bytes, (n) => n === "word/comments.xml")?.["word/comments.xml"]);
  let n = 0;
  for (const t of tagsOf(xml, "w:comment")) if (!t.closes) n++;
  return n;
}

interface Tag {
  name: string;
  attrs: string;
  closes: boolean;
  /** Balise vide (« <w:vanish/> »). */
  empty: boolean;
  start: number;
  end: number;
}

/** Balises de ces noms, ouvrantes et fermantes, dans l'ordre. Une balise jamais finie arrête la lecture. */
export function* tagsOf(xml: string, names: string): Generator<Tag, void, undefined> {
  const find = new RegExp(`<(/?)(${names})(?=[\\s/>])`, "g");
  for (let m = find.exec(xml); m; m = find.exec(xml)) {
    const close = xml.indexOf(">", find.lastIndex);
    if (close < 0) return;
    const attrs = xml.slice(find.lastIndex, close);
    find.lastIndex = close + 1;
    yield { name: m[2]!, attrs, closes: !!m[1], empty: attrs.endsWith("/"), start: m.index, end: close + 1 };
  }
}

/** Aucun vrai document n'approche ces nombres : la mémoire reste bornée. */
function bounded(deep: number, found: number): void {
  if (deep > 5_000 || found > 500_000)
    throw new PdfEngineError("Ce document est trop chargé pour être converti en une fois : divisez-le.");
}

const attr = (attrs: string, name: string) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attrs)?.[1];
/** « <w:vanish/> » masque, « <w:vanish w:val="0"/> » montre. */
const isOn = (attrs: string) => /^(1|true|on)$/.test(attr(attrs, "w:val") ?? "1");

/** Texte sans les passages [début, fin[, donnés dans l'ordre et sans chevauchement. */
export function without(xml: string, cuts: readonly (readonly [number, number])[]): string {
  const out: string[] = [];
  let read = 0;
  for (const [from, to] of cuts) {
    out.push(xml.slice(read, from));
    read = to;
  }
  out.push(xml.slice(read));
  return out.join("");
}

/** Styles qui masquent leur texte, héritage compris (« basedOn »). */
function* hiddenStyles(xml: string): Morceaux<Set<string>> {
  const fatigue = compteur();
  const styles = new Map<string, { base: string | undefined; own: boolean | null }>();
  let open: { base: string | undefined; own: boolean | null } | null = null;
  for (const t of tagsOf(xml, "w:style|w:basedOn|w:vanish")) {
    if (fatigue(t.attrs.length)) yield;
    if (t.name === "w:style") {
      open = t.closes || t.empty ? null : { base: undefined, own: null };
      if (open) styles.set(attr(t.attrs, "w:styleId") ?? "", open);
    } else if (open && t.name === "w:basedOn") open.base = attr(t.attrs, "w:val");
    else if (open && !t.closes) open.own = isOn(t.attrs);
  }
  const hidden = new Set<string>();
  for (const id of styles.keys()) {
    let s = styles.get(id);
    // Word s'arrête à une dizaine de styles hérités l'un de l'autre.
    for (let deep = 0; s && s.own === null && deep < 12; deep++) s = styles.get(s.base ?? "");
    if (s?.own) hidden.add(id);
  }
  return hidden;
}

/** Passages masqués d'une partie de document : par eux-mêmes, par leur style ou par celui du paragraphe. */
function* hiddenRuns(xml: string, styles: ReadonlySet<string>): Morceaux<[number, number][]> {
  const cuts: [number, number][] = [];
  const fatigue = compteur();
  type Open = { name: string; start: number; own: boolean | null; style: boolean; holds: boolean };
  const stack: Open[] = [];
  // « rPrChange » et « pPrChange » : l'ancienne présentation, qui ne compte plus.
  for (const t of tagsOf(xml, "w:p|w:r|w:rPrChange|w:pPrChange|w:pStyle|w:rStyle|w:vanish")) {
    if (fatigue(t.attrs.length)) yield;
    const top = stack.at(-1);
    if (t.name === "w:vanish") {
      if (top?.name === "w:r" && !t.closes) top.own = isOn(t.attrs);
    } else if (t.name === "w:rStyle" || t.name === "w:pStyle") {
      if (top?.name === (t.name === "w:rStyle" ? "w:r" : "w:p") && !t.closes)
        top.style = styles.has(attr(t.attrs, "w:val") ?? "");
    } else if (!t.closes) {
      if (t.empty) continue;
      // Un passage qui en contient d'autres (zone de texte) reste entier.
      if (t.name === "w:p") for (let i = stack.length - 1; i >= 0 && !stack[i]!.holds; i--) stack[i]!.holds = true;
      const paragraph = t.name === "w:r" && top?.name === "w:p" && top.style;
      stack.push({ name: t.name, start: t.start, own: null, style: paragraph, holds: false });
      bounded(stack.length, cuts.length);
    } else if (top?.name === t.name) {
      stack.pop();
      if (t.name === "w:r" && !top.holds && (top.own ?? top.style)) cuts.push([top.start, t.end]);
    }
  }
  return cuts;
}

/**
 * Document Word sans ses passages masqués (Police, « Masqué »), que Word n'imprime pas ; null s'il n'en a pas. Sert au seul
 * contrôle du PDF, qui les croyait perdus.
 */
export const withoutHiddenText = (bytes: Uint8Array) => parMorceaux(visibleText(bytes));

function* visibleText(bytes: Uint8Array): Morceaux<Uint8Array | null> {
  const files = partsOf(bytes, () => true);
  if (!files) return null;
  const styles = yield* hiddenStyles(files["word/styles.xml"] ? strFromU8(files["word/styles.xml"]) : "");
  let changed = false;
  for (const name of Object.keys(files).filter((n) => WORD_PARTS.test(n))) {
    const xml = strFromU8(files[name]!);
    if (!styles.size && !xml.includes("<w:vanish")) continue;
    const cuts = yield* hiddenRuns(xml, styles);
    if (!cuts.length) continue;
    files[name] = strToU8(without(xml, cuts));
    changed = true;
  }
  return changed ? yield* zipParMorceaux(files) : null;
}

const SHAPES = "p:sp|p:pic|p:graphicFrame|p:cxnSp|p:grpSp";

/** Objets masqués dans le volet Sélection : place de chacun, le plus grand quand ils sont l'un dans l'autre. */
function* hiddenShapes(xml: string, containers: string, marker: string): Morceaux<[number, number][]> {
  const cuts: [number, number][] = [];
  if (!xml.includes('hidden="')) return cuts;
  const fatigue = compteur();
  const stack: { name: string; start: number; hidden: boolean | null }[] = [];
  for (const t of tagsOf(xml, `${containers}|${marker}`)) {
    if (fatigue(t.attrs.length)) yield;
    const top = stack.at(-1);
    if (t.name === marker) {
      if (top && top.hidden === null && !t.closes) top.hidden = /^(1|true)$/.test(attr(t.attrs, "hidden") ?? "");
    } else if (!t.closes) {
      if (!t.empty) stack.push({ name: t.name, start: t.start, hidden: null });
      bounded(stack.length, cuts.length);
    } else if (top?.name === t.name) {
      stack.pop();
      if (!top.hidden) continue;
      while (cuts.length && cuts.at(-1)![0] > top.start) cuts.pop();
      cuts.push([top.start, t.end]);
    }
  }
  return cuts;
}

/** Document Word ou PowerPoint sans ses objets masqués, que LibreOffice montrerait ; et leur nombre. */
export const withoutHiddenShapes = (ext: string, bytes: Uint8Array) => parMorceaux(visibleShapes(ext, bytes));

function* visibleShapes(ext: string, bytes: Uint8Array): Morceaux<{ bytes: Uint8Array; removed: number }> {
  const slides = /^ppt[xm]$/.test(ext);
  if (!slides && !/^doc[xm]$/.test(ext)) return { bytes, removed: 0 };
  const wanted = slides ? SLIDE_PARTS : WORD_PARTS;
  const changed = new Map<string, Uint8Array>();
  let removed = 0;
  for (const [name, data] of Object.entries(partsOf(bytes, (n) => wanted.test(n)) ?? {})) {
    const xml = strFromU8(data);
    const cuts = yield* slides ? hiddenShapes(xml, SHAPES, "p:cNvPr") : hiddenShapes(xml, "w:drawing", "wp:docPr");
    if (!cuts.length) continue;
    removed += cuts.length;
    changed.set(name, strToU8(without(xml, cuts)));
  }
  const all = removed ? partsOf(bytes, () => true) : null;
  if (!all) return { bytes, removed: 0 };
  for (const [name, data] of changed) all[name] = data;
  return { bytes: yield* zipParMorceaux(all), removed };
}

/** Ancien format qui peut cacher ou montrer quelque chose à dire : il est alors relu en .docx. Un .doc ne se lit pas d'avance. */
export function mayHide(ext: string, bytes: Uint8Array): boolean {
  if (ext === "doc") return true;
  if (ext === "rtf")
    return /\\(v|deleted|revised|annotation|fldinst)(?![a-z0-9])/.test(Buffer.from(bytes).toString("latin1"));
  if (ext !== "odt") return false;
  return Object.values(partsOf(bytes, (n) => n === "content.xml" || n === "styles.xml") ?? {}).some((x) =>
    /text:display="none"|<text:tracked-changes|<office:annotation[ >]/.test(decode(x)),
  );
}
