/**
 * AltairPDF : signets et liens internes gardés quand des pages changent de fichier (chantier 20, tour 12). Serveur seulement.
 *
 * qpdf ne reprend le sommaire que d'un seul document : une fusion ou une division perdait les signets, et les liens d'une
 * table des matières ne menaient plus nulle part. À l'inverse, une extraction gardait le titre des chapitres retirés.
 */
import { readFile, writeFile } from "node:fs/promises";
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFString,
  type PDFContext,
  type PDFObject,
} from "pdf-lib";
import { openPdf } from "./open-pdf";
import type { PreparedPdf } from "./prepare";
import { forgotten } from "./left-behind";
import { tooManyAnnots } from "./stream-bytes";
import { enregistrerPdf } from "@/lib/documents/enregistrer-pdf";
import { parMorceaux } from "@/lib/files/par-morceaux";

/** Position dans une page : les paramètres qui suivent la page dans une destination PDF (« XYZ 0 700 null »). */
type Spot = { page: number; view: (string | number | null)[] };
export type Bookmark = { title: string; to: Spot | null; url?: string; open: boolean; kids: Bookmark[] };
/**
 * `links` : par page, la page visée par chaque annotation dans l'ordre (null : pas un lien vers une page).
 * `lang` : langue du texte (« fr-FR »), dont se sert la lecture à voix haute.
 */
export type Guide = {
  marks: Bookmark[];
  names: Map<string, Spot>;
  links: Map<number, (Spot | null)[]>;
  lang?: string;
};
export const emptyGuide = (): Guide => ({ marks: [], names: new Map(), links: new Map() });

/** Au-delà, le sommaire vient d'un fichier fabriqué pour nuire. */
const MAX_MARKS = 5000;
const MAX_DEPTH = 24;
/** Réécrire un fichier plus lourd prendrait plus de mémoire que n'en a le serveur. */
const MAX_BYTES = 150 * 1024 * 1024;

const N = PDFName.of;
const textOf = (o: PDFObject | undefined) =>
  o instanceof PDFString || o instanceof PDFHexString ? o.decodeText() : o instanceof PDFName ? o.decodeText() : null;

function pagesByRef(doc: PDFDocument): Map<string, number> {
  return new Map(doc.getPages().map((p, i) => [p.ref.toString(), i + 1]));
}

function spotOf(c: PDFContext, pages: Map<string, number>, raw: PDFObject | undefined): Spot | null {
  let o = c.lookup(raw);
  if (o instanceof PDFDict) o = c.lookup(o.get(N("D")));
  if (!(o instanceof PDFArray) || !o.size()) return null;
  const ref = o.get(0);
  const page = ref instanceof PDFRef ? pages.get(ref.toString()) : undefined;
  if (!page) return null;
  const view = o
    .asArray()
    .slice(1, 6)
    .map((v) => {
      const x = c.lookup(v);
      return x instanceof PDFNumber ? x.asNumber() : x instanceof PDFName ? x.decodeText() : null;
    });
  return { page, view: view.length ? view : ["Fit"] };
}

function namesOf(doc: PDFDocument, pages: Map<string, number>): Map<string, Spot> {
  const c = doc.context;
  const found = new Map<string, Spot>();
  const add = (key: string | null, value: PDFObject | undefined) => {
    const spot = key === null ? null : spotOf(c, pages, value);
    if (key !== null && spot) found.set(key, spot);
  };
  const old = c.lookup(doc.catalog.get(N("Dests")));
  if (old instanceof PDFDict) for (const [k, v] of old.entries()) add(k.decodeText(), v);
  const tree = c.lookup(doc.catalog.get(N("Names")));
  const todo = [tree instanceof PDFDict ? tree.get(N("Dests")) : undefined];
  const seen = new Set<PDFObject>();
  while (todo.length) {
    const node = c.lookup(todo.pop());
    if (!(node instanceof PDFDict) || seen.has(node)) continue;
    seen.add(node);
    const kids = c.lookup(node.get(N("Kids")));
    if (kids instanceof PDFArray) todo.push(...kids.asArray());
    const names = c.lookup(node.get(N("Names")));
    if (names instanceof PDFArray)
      for (let i = 0; i + 1 < names.size(); i += 2) add(textOf(c.lookup(names.get(i))), names.get(i + 1));
  }
  return found;
}

/** Page visée par un signet ou un lien : destination écrite, nommée, ou action « aller à ». */
function targetOf(c: PDFContext, d: PDFDict, pages: Map<string, number>, names: Map<string, Spot>) {
  const action = c.lookup(d.get(N("A")));
  const go = action instanceof PDFDict && c.lookup(action.get(N("S"))) === N("GoTo") ? action.get(N("D")) : undefined;
  const raw = d.get(N("Dest")) ?? go;
  if (!raw) return { spot: null, name: null };
  const name = textOf(c.lookup(raw));
  return { spot: name === null ? spotOf(c, pages, raw) : (names.get(name) ?? null), name };
}

const annotsOf = (doc: PDFDocument, page: number) => {
  const list = doc.context.lookup(doc.getPage(page - 1).node.get(N("Annots")));
  return (list instanceof PDFArray ? list.asArray() : []).map((raw) => doc.context.lookup(raw));
};
const isLink = (c: PDFContext, a: PDFObject | undefined): a is PDFDict =>
  a instanceof PDFDict && c.lookup(a.get(N("Subtype"))) === N("Link");

/** Liens qui visent directement une page (sommaire d'un document Word) : qpdf efface leur cible en déplaçant les pages. */
function linksOf(doc: PDFDocument, pages: Map<string, number>): Guide["links"] {
  const found: Guide["links"] = new Map();
  for (let page = 1; page <= doc.getPageCount(); page++) {
    const spots = annotsOf(doc, page).map((a) =>
      isLink(doc.context, a) ? targetOf(doc.context, a, pages, new Map()).spot : null,
    );
    if (spots.some(Boolean)) found.set(page, spots);
  }
  return found;
}

/** Sommaire, destinations nommées et liens internes d'un document. */
export function readGuide(doc: PDFDocument): Guide {
  const c = doc.context;
  const pages = pagesByRef(doc);
  const names = namesOf(doc, pages);
  const seen = new Set<PDFObject>();
  const level = (first: PDFObject | undefined, depth: number): Bookmark[] => {
    const out: Bookmark[] = [];
    for (let at = c.lookup(first); at instanceof PDFDict; at = c.lookup(at.get(N("Next")))) {
      if (seen.has(at) || seen.size >= MAX_MARKS || depth > MAX_DEPTH) break;
      seen.add(at);
      const action = c.lookup(at.get(N("A")));
      const url = action instanceof PDFDict ? textOf(c.lookup(action.get(N("URI")))) : null;
      const count = c.lookup(at.get(N("Count")));
      out.push({
        title: textOf(c.lookup(at.get(N("Title")))) ?? "",
        to: targetOf(c, at, pages, names).spot,
        ...(url && /^(https?:\/\/|mailto:)/i.test(url) ? { url } : {}),
        open: !(count instanceof PDFNumber && count.asNumber() < 0),
        kids: level(at.get(N("First")), depth + 1),
      });
    }
    return out;
  };
  const root = c.lookup(doc.catalog.get(N("Outlines")));
  const lang = textOf(c.lookup(doc.catalog.get(N("Lang"))));
  return {
    marks: root instanceof PDFDict ? level(root.get(N("First")), 0) : [],
    names,
    links: linksOf(doc, pages),
    ...(lang && /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(lang) ? { lang } : {}),
  };
}

/**
 * Signets dont la page est dans le nouveau fichier. Un chapitre retiré disparaît avec son titre ; ceux de ses sous-chapitres
 * encore présents remontent d'un cran. Règle pure.
 */
export function keptMarks(marks: Bookmark[], where: (page: number) => number | undefined): Bookmark[] {
  return marks.flatMap((m) => {
    const kids = keptMarks(m.kids, where);
    const page = m.to ? where(m.to.page) : undefined;
    if (page) return [{ ...m, to: { ...m.to!, page }, kids }];
    if (m.to || (!m.url && !kids.length)) return kids;
    // Titre de partie sans page à lui, ou adresse web dans un sommaire gardé.
    return [{ ...m, to: null, kids }];
  });
}

function writeMarks(doc: PDFDocument, marks: Bookmark[]): void {
  const c = doc.context;
  if (!marks.length) {
    doc.catalog.delete(N("Outlines"));
    if (c.lookup(doc.catalog.get(N("PageMode"))) === N("UseOutlines")) doc.catalog.delete(N("PageMode"));
    return;
  }
  const dest = (s: Spot) => c.obj([doc.getPage(s.page - 1).ref, ...viewOf(s)]);
  const fill = (parent: PDFRef, list: Bookmark[]): { first: PDFRef; last: PDFRef; shown: number } => {
    const refs = list.map(() => c.nextRef());
    let shown = 0;
    list.forEach((m, i) => {
      const item = c.obj({ Title: PDFHexString.fromText(m.title), Parent: parent }) as PDFDict;
      if (i) item.set(N("Prev"), refs[i - 1]!);
      if (refs[i + 1]) item.set(N("Next"), refs[i + 1]!);
      if (m.to) item.set(N("Dest"), dest(m.to));
      else if (m.url) item.set(N("A"), c.obj({ S: "URI", URI: PDFString.of(m.url) }));
      shown++;
      if (m.kids.length) {
        const below = fill(refs[i]!, m.kids);
        item.set(N("First"), below.first);
        item.set(N("Last"), below.last);
        item.set(N("Count"), PDFNumber.of(m.open ? below.shown : -below.shown));
        if (m.open) shown += below.shown;
      }
      c.assign(refs[i]!, item);
    });
    return { first: refs[0]!, last: refs.at(-1)!, shown };
  };
  const root = c.nextRef();
  const top = fill(root, marks);
  c.assign(root, c.obj({ Type: "Outlines", First: top.first, Last: top.last, Count: top.shown }));
  doc.catalog.set(N("Outlines"), root);
}

const viewOf = (s: Spot) => s.view.map((v) => (typeof v === "string" ? N(v) : v));

/** Un morceau du fichier produit : les pages `pages` (dans l'ordre) d'un document, sous un signet à son nom si `title`. */
export type Part = { guide: Guide; pages: number[]; title?: string };

const LAYER_OFF = N("AltairOff");
/** Calque que le document ne déclare pas : les lecteurs l'ignorent et montrent tout ; le déclarer cacherait du contenu. */
const LAYER_LOST = N("AltairLibre");

/** Tous les calques décrits dans le fichier, déclarés ou non. */
const layersOf = (doc: PDFDocument): [PDFRef, PDFDict][] =>
  doc.context
    .enumerateIndirectObjects()
    .flatMap(([ref, o]) =>
      o instanceof PDFDict && doc.context.lookup(o.get(N("Type"))) === N("OCG") ? [[ref, o] as [PDFRef, PDFDict]] : [],
    );

/** Calques éteints par défaut dans un document. */
function layersShut(doc: PDFDocument): { all: PDFDict[]; off: Set<PDFDict> } {
  const c = doc.context;
  const props = c.lookup(doc.catalog.get(N("OCProperties")));
  const list = (o: PDFObject | undefined) => {
    const a = c.lookup(o);
    return (a instanceof PDFArray ? a.asArray() : []).map((r) => c.lookup(r)).filter((d) => d instanceof PDFDict);
  };
  if (!(props instanceof PDFDict)) return { all: [], off: new Set() };
  const all = list(props.get(N("OCGs")));
  const d = c.lookup(props.get(N("D")));
  if (!(d instanceof PDFDict)) return { all, off: new Set() };
  const off = new Set(c.lookup(d.get(N("BaseState"))) === N("OFF") ? all : []);
  for (const g of list(d.get(N("ON")))) off.delete(g);
  for (const g of list(d.get(N("OFF")))) off.add(g);
  return { all, off };
}

/** Copie dont chaque calque éteint ou non déclaré porte une marque, relue après la fusion ; le fichier tel quel s'il n'en a pas. `split` : pour une découpe, qui oublie jusqu'aux calques allumés. */
export async function tagLayers(path: string, copy: string, split = false): Promise<string> {
  const bytes = await readFile(path);
  // Un document sans calque, de loin le plus courant, n'est pas réécrit.
  if (bytes.length > MAX_BYTES) return path;
  const doc = await openPdf(bytes, { updateMetadata: false }).catch(() => null);
  if (!doc) return path;
  const { all, off } = layersShut(doc);
  const known = new Set(all);
  const lost = layersOf(doc).filter(([, g]) => !known.has(g));
  if (!off.size && !lost.length && !(split && all.length)) return path;
  for (const [, g] of lost) g.set(LAYER_LOST, N("Oui"));
  for (const g of off) if (!g.has(LAYER_LOST)) g.set(LAYER_OFF, N("Oui"));
  await writeFile(copy, await enregistrerPdf(doc, { useObjectStreams: true, updateFieldAppearances: false }));
  return copy;
}

/** Calques du document réunis dans son réglage, ceux qui étaient éteints le restent. */
export function applyLayers(doc: PDFDocument): void {
  if (doc.catalog.has(N("OCProperties"))) return;
  const c = doc.context;
  const all: PDFRef[] = [];
  const off: PDFRef[] = [];
  for (const [ref, o] of layersOf(doc)) {
    const lost = o.has(LAYER_LOST);
    o.delete(LAYER_LOST);
    if (lost) continue;
    all.push(ref);
    if (o.has(LAYER_OFF)) off.push(ref);
    o.delete(LAYER_OFF);
  }
  if (all.length) doc.catalog.set(N("OCProperties"), c.obj({ OCGs: all, D: { Order: all, OFF: off } }));
}

/** Écrit le sommaire du fichier produit et rebranche les liens internes sur les pages gardées. */
export function applyGuide(doc: PDFDocument, parts: Part[]): void {
  const c = doc.context;
  const now = pagesByRef(doc);
  const marks: Bookmark[] = [];
  let before = 0;
  for (const part of parts) {
    const place = new Map<number, number>();
    part.pages.forEach((n, i) => place.has(n) || place.set(n, before + i + 1));
    const where = (n: number) => place.get(n);
    const kept = keptMarks(part.guide.marks, where);
    if (part.title === undefined) marks.push(...kept);
    else marks.push({ title: part.title, to: { page: before + 1, view: ["Fit"] }, open: kept.length < 30, kids: kept });
    for (const [i, from] of part.pages.entries()) {
      const direct = part.guide.links.get(from);
      if (!direct && !part.guide.names.size) continue;
      const annots = annotsOf(doc, before + i + 1);
      for (const [k, a] of annots.entries()) {
        if (!isLink(c, a)) continue;
        const { spot: read, name } = targetOf(c, a, now, part.guide.names);
        const spot = name === null ? direct?.length === annots.length && direct[k] : read;
        if (!spot) continue;
        const page = where(spot.page);
        a.delete(N("A"));
        a.delete(N("Dest"));
        if (page) a.set(N("Dest"), c.obj([doc.getPage(page - 1).ref, ...viewOf(spot)]));
      }
    }
    before += part.pages.length;
  }
  writeMarks(doc, marks);
  // Langue commune à tous les documents réunis ; des langues différentes ne se résument pas en une seule.
  const lang = parts[0]?.guide.lang;
  if (lang && parts.every((p) => p.guide.lang === lang)) doc.catalog.set(N("Lang"), PDFString.of(lang));
  // Les liens portent maintenant leur page : les noms, qui citent parfois des chapitres retirés, ne servent plus.
  doc.catalog.delete(N("Dests"));
  const names = c.lookup(doc.catalog.get(N("Names")));
  if (names instanceof PDFDict) names.delete(N("Dests"));
}

/** Sommaire d'un document de travail ; null s'il n'en a pas, ou s'il est trop lourd pour être lu. */
export async function guideOf(p: PreparedPdf): Promise<Guide | null> {
  const bytes = await readFile(p.path);
  if (bytes.length > MAX_BYTES) return null;
  const doc = await openPdf(bytes, { updateMetadata: false }).catch(() => null);
  if (!doc || tooManyAnnots(doc)) return null;
  const guide = readGuide(doc);
  return guide.marks.length || guide.names.size || guide.links.size || guide.lang ? guide : null;
}

/**
 * Remet sommaire et liens dans `file` (réécrit sur place). Faux si le fichier ne s'y prête pas : il reste tel quel.
 * `layers` : fichier fait d'une copie de `tagLayers`, dont le réglage des calques est à refaire. `removed` : des pages du document
 * n'y sont plus, ce que le fichier disait d'elles part aussi.
 */
export async function carryGuide(file: string, parts: Part[], layers: boolean, removed = false): Promise<boolean> {
  const bytes = await readFile(file);
  if (bytes.length > MAX_BYTES) return false;
  const doc = await openPdf(bytes, { updateMetadata: false }).catch(() => null);
  if (!doc || doc.getPageCount() !== parts.reduce((n, p) => n + p.pages.length, 0)) return false;
  if (tooManyAnnots(doc)) return false;
  applyGuide(doc, parts);
  if (layers) applyLayers(doc);
  await parMorceaux(forgotten(doc, removed));
  await writeFile(file, await enregistrerPdf(doc, { useObjectStreams: true, updateFieldAppearances: false }));
  return true;
}
