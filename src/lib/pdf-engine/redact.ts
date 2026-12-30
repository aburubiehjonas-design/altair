/**
 * AltairPDF, « Caviarder » : masquer un mot pour de bon (réécrit à l'audit 360°, chantier 20). Serveur seulement.
 *
 * Ce qui avait été constaté : la page noircie remplaçait bien l'ancienne à l'écran, mais l'ancienne restait rangée dans le
 * fichier (texte récupérable), le mot restait dans le titre, les signets, les notes et les pièces jointes, et sur une page
 * tournée le rectangle noir tombait à côté du mot.
 *
 * Désormais : (1) la page est rendue telle qu'affichée puis noircie, positions lues dans le même repère ; (2) une page
 * scannée est lue par OCR et noircie aussi ; (3) métadonnées, pièces jointes et structure cachée sont retirées, et le mot
 * est effacé de toute chaîne restante ; (4) le fichier est réécrit sans les objets détachés ; (5) le contrôle relit TOUT le
 * fichier produit, pas seulement le texte affiché : un mot retrouvé bloque le téléchargement.
 *
 * Contre-audit (v0.918) : (6) toute page qui porte une image, un mot tracé ou une police illisible est lue à l'œil (OCR),
 * même si elle a aussi du texte ; (7) annotations cachées, calques éteints et contenus hors cadre sont lus et retirés ;
 * (8) une page qui n'a pas pu être lue est annoncée, et le contrôle ne se dit plus « introuvable dans tout le fichier ».
 */
import { pushTo } from "@/lib/cache/memo";
import { compteur, parMorceaux, type Morceaux } from "@/lib/files/par-morceaux";
import { pluriel } from "@/lib/format/pluriel";
import { readFile, writeFile } from "node:fs/promises";
import { setImmediate } from "node:timers/promises";
import { basename, join } from "node:path";
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFRef,
  PDFStream,
  PDFString,
  type PDFObject,
  type PDFPage,
} from "pdf-lib";
import { parseQpdfJson } from "./qpdf-json";
import { openPdf } from "./open-pdf";
import { loadImageSafe } from "@/lib/images/safe-image";
import { PdfEngineError, reportStep, runEngine } from "./exec";
import { readingOrder } from "./right-to-left";
import { pageView } from "./geometry";
import { dropHiddenAppearances, exposeText, storedImage, type StoredImage } from "./hidden";
import {
  assertLang,
  eraseImages,
  mapLanes,
  ocrImageFile,
  pageImage,
  pdfOut,
  renderDpi,
  rewriteClean,
  stem,
  stripMetadata,
  uprightForOcr,
  withPdfLib,
  type OcrWord,
  type Opts,
  type ToolRun,
} from "./helpers";
import { OCR_MAX_PAGES_PER_JOB } from "./limits";
import { evenLight, strokesOnly } from "./ocr-light";
import { withoutNative } from "./ocr-native";
import { tiltOfImage, tiltedSize, untilt } from "./skew";
import { GUESSED, uncovered, unreadIn, unreadNote } from "./ocr-unread";
import { variants } from "./ocr-variants";
import { embedPixels, rasterRgba, renderPage } from "./page-raster";
import { pageByPage } from "./page-by-page";
import { normalizedWords, pageList, plainXml } from "./parse";
import { preparePdf, requirePdfPermission, type InputFile, type PreparedPdf } from "./prepare";

export type BboxWord = { x0: number; y0: number; x1: number; y1: number; text: string };

/** Mots (positions) d'une page, depuis `pdftotext -bbox`. Règle pure. */
export function parseBbox(html: string): { width: number; height: number; words: BboxWord[] }[] {
  const pages: { width: number; height: number; words: BboxWord[] }[] = [];
  for (const pm of html.matchAll(/<page width="([\d.]+)" height="([\d.]+)">([\s\S]*?)<\/page>/g)) {
    const words = [
      ...pm[3]!.matchAll(
        /<word xMin="(-?[\d.]+)" yMin="(-?[\d.]+)" xMax="(-?[\d.]+)" yMax="(-?[\d.]+)">([\s\S]*?)<\/word>/g,
      ),
    ].map((w) => ({
      x0: Number(w[1]),
      y0: Number(w[2]),
      x1: Number(w[3]),
      y1: Number(w[4]),
      text: plainXml(w[5]!),
    }));
    pages.push({ width: Number(pm[1]), height: Number(pm[2]), words });
  }
  return pages;
}

/** Un nombre écrit « 1 234,56 », « 1.234,56 » ou « 1234.56 » ramené à « 1234,56 » ; « 1.500 » à « 1500 ». */
const sameAmount = (n: string) => {
  const at = Math.max(n.lastIndexOf(","), n.lastIndexOf("."));
  if (at < 0) return n;
  const digits = (t: string) => t.replace(/[.,]/g, "");
  return n.length - at - 1 === 3 ? digits(n) : `${digits(n.slice(0, at))},${n.slice(at + 1)}`;
};
type Kind = "mots" | "montant";
/** Lettres qu'un clavier français n'a pas : « Strauß » se tape « Strauss », « Łukasz » « Lukasz ». */
const UNTIED: Record<string, string> = { œ: "oe", æ: "ae", ß: "ss", ø: "o", ł: "l", đ: "d", ð: "d" };
/**
 * Forme comparable : sans accents, casse, espaces ni tirets, lettres liées ou barrées remplacées (« ﬁ », « œ », « ß », « ł »). Un nom ou un long numéro
 * (téléphone, IBAN, SIRET) aussi sans points ; un montant quelle que soit sa ponctuation, sans le signe de la monnaie.
 */
const squash = (s: string, kind: Kind) => {
  const plain = s.normalize("NFKD").replace(/[œæßøłđð]/giu, (c) => UNTIED[c.toLowerCase()]!);
  const t = normalizedWords(plain).join("").replace(/-/g, "");
  return kind === "mots" ? t.replace(/[.,]/g, "") : t.replace(/[€$£]/g, "").replace(/\d[\d.,]*\d/g, sameAmount);
};
/** Lettres et chiffres que l'OCR confond (l, I, 1 ; O, 0 ; rn, m) ramenés à une même forme. */
const ocrForm = (s: string) =>
  s
    .replace(/rn/g, "m")
    .replace(/[1l|!]/g, "i")
    .replace(/0/g, "o")
    .replace(/5/g, "s");
const kindOf = (term: string): Kind =>
  /\p{L}/u.test(term) || (term.match(/\d/g)?.length ?? 0) >= 8 ? "mots" : "montant";

const MONTHS =
  "janvier février mars avril mai juin juillet août septembre octobre novembre décembre janv févr avr juil sept oct nov déc".split(
    " ",
  );
const MONTH_OF = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2, 4, 7, 9, 10, 11, 12];

/**
 * Les écritures d'un même terme : un téléphone français avec 0 ou +33, une date en chiffres ou en lettres, un montant rond
 * avec ses centimes. `inside` : reconnu aussi à l'intérieur d'un mot. Règle pure.
 */
export function spellings(term: string): { text: string; inside: boolean }[] {
  const kind = kindOf(term);
  const own = squash(term, kind);
  // Le chinois et le japonais s'écrivent sans espaces : un nom de deux signes est toujours au milieu d'une phrase.
  const inside = own.length >= 4 || /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(own);
  const more: string[] = [];
  const phone = /^(?:0|33|330|0033|00330)([1-9]\d{8})$/.exec(own)?.[1];
  if (phone && !/\p{L}/u.test(term)) more.push(...["0", "33", "0033", ""].map((p) => p + phone));
  const date =
    /^(\d{1,2})[/. -](\d{1,2})[/. -](\d{4}|\d{2})$/.exec(term.trim()) ??
    /^(\d{1,2})(?:er)?\s+(\p{L}+)\.?\s+(\d{4})$/u.exec(term.trim());
  if (date) {
    const day = Number(date[1]);
    const named = MONTHS.findIndex((m) => squash(m, "mots") === squash(date[2]!, "mots"));
    const month = named >= 0 ? MONTH_OF[named]! : Number(date[2]);
    const year = date[3]!.length === 2 ? `20${date[3]}` : date[3]!;
    const two = (n: number) => String(n).padStart(2, "0");
    if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
      more.push(
        two(day) + two(month) + year,
        `${day}${two(month)}${year}`,
        `${day}${month}${year}`,
        two(day) + month + year,
      );
      more.push(year + two(month) + two(day), two(day) + two(month) + year.slice(2));
      for (const [i, m] of MONTHS.entries())
        if (MONTH_OF[i] === month)
          more.push(...[String(day), two(day), `${day}er`].map((d) => d + squash(m, "mots") + year));
    }
  }
  const all = [...new Set([own, ...more])].filter(Boolean).map((text) => ({ text, inside: inside || text !== own }));
  return kind === "montant" && /^\d+$/.test(own) && !date ? [...all, { text: `${own},00`, inside: false }] : all;
}

/** Un mot cherché, avec ses écritures préparées une seule fois. */
interface Searched {
  term: string;
  forms: { text: string; inside: boolean; kind: Kind }[];
}
const searchFor = (terms: string[], ocr = false): Searched[] =>
  terms.map((term) => ({
    term,
    forms: spellings(term).map(({ text, inside }) => ({
      text: ocr ? ocrForm(text) : text,
      inside,
      // Une date se cherche chiffres collés, comme un nom ; un montant garde sa virgule.
      kind: kindOf(term) === "montant" && !/^\d{6,}$|\p{L}/u.test(text) ? "montant" : "mots",
    })),
  }));

/** Les mots d'un texte, ramenés une seule fois à leur forme comparable. */
interface Readable {
  words: { text: string }[];
  ocr: boolean;
  read: Partial<Record<Kind, string[]>>;
}
const readable = (words: { text: string }[], ocr = false): Readable => ({ words, ocr, read: {} });
const wordsOf = (text: string) => readable(text.split(/\s+/).map((w) => ({ text: w })));

function* hitsOf(at: Readable, { forms }: Searched, tired: (signs: number) => boolean): Morceaux<Set<number>> {
  const hits = new Set<number>();
  for (const { text: t, inside, kind } of forms) {
    let parts = at.read[kind];
    if (!parts) {
      parts = [];
      for (const w of at.words) {
        parts.push(at.ocr ? ocrForm(squash(w.text, kind)) : squash(w.text, kind));
        if (tired(w.text.length)) yield;
      }
      at.read[kind] = parts;
    }
    for (let i = 0; i < parts.length; i++) {
      if (tired(0)) yield;
      if (inside && parts[i]!.includes(t)) hits.add(i);
      if (!parts[i]) continue;
      let acc = "";
      for (let k = i; k < parts.length && acc.length < t.length; k++) {
        acc += parts[k];
        if (acc === t || (inside && acc.length > t.length && acc.startsWith(t) && k > i)) {
          for (let j = i; j <= k; j++) if (parts[j]) hits.add(j);
          break;
        }
        if (!t.startsWith(acc)) break;
      }
    }
  }
  return hits;
}

/** Pour un texte court : tout d'une traite. */
const atOnce = <T>(work: Morceaux<T>): T => {
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
  }
};

/**
 * Mots à masquer d'une page. Un terme de 4 lettres ou plus est aussi reconnu à l'intérieur d'un mot ; un terme écrit en
 * plusieurs morceaux dans le document (« FR76 1234 5678 », « 06 12 34 56 78 ») est reconnu quel que soit l'espacement.
 * `ocr` : les confusions courantes de lecture (l et 1, O et 0) ne font pas échapper un mot. Règle pure.
 */
export function redactionHits(words: { text: string }[], terms: string[], ocr = false): number[] {
  const at = readable(words, ocr);
  const hits = searchFor(terms, ocr).flatMap((s) => [...atOnce(hitsOf(at, s, () => false))]);
  return [...new Set(hits)].sort((a, b) => a - b);
}

/**
 * Mots presque identiques à un nom cherché : une lettre lue de travers (deux à partir de huit lettres), jamais une lettre en
 * plus ou en moins (« matin » n'est pas « Martin »). Une écriture manuscrite ou floue se lit souvent ainsi. Règle pure.
 */
export function nearHits(words: { text: string }[], terms: string[]): { term: string; from: number; to: number }[] {
  const parts = words.map((w) => ocrForm(squash(w.text, "mots")));
  const found: { term: string; from: number; to: number }[] = [];
  for (const term of terms) {
    const t = ocrForm(squash(term, "mots"));
    if (t.length < 5 || !/^\p{L}+$/u.test(squash(term, "mots"))) continue;
    const most = t.length >= 8 ? 2 : 1;
    for (let i = 0; i < parts.length; i++) {
      if (!parts[i]) continue;
      let acc = "";
      for (let k = i; k < parts.length && acc.length < t.length; k++) acc += parts[k];
      let to = i;
      for (let n = parts[i]!.length; n < acc.length; n += parts[to]!.length) to++;
      if (acc.length !== t.length) continue;
      const wrong = [...t].filter((c, j) => c !== acc[j]).length;
      if (wrong >= 1 && wrong <= most) found.push({ term, from: i, to });
    }
  }
  return found;
}

/**
 * Morceaux d'un nom laissés lisibles ailleurs : « Jean Dupont » masqué, mais « M. Dupont » ou « Dupont Jean » non. Rien n'est
 * masqué de plus (« Jean » peut être quelqu'un d'autre) : la personne est prévenue, avec les pages. Règle pure.
 */
export async function loneParts(pages: string[], terms: string[]): Promise<{ word: string; pages: number[] }[]> {
  const parts = new Map<string, { word: string; pages: number[] }>();
  for (const term of terms) {
    const words = term.split(/[\s-]+/).filter((w) => /^\p{L}{4,}$/u.test(w));
    if (term.trim().split(/[\s-]+/).length > 1)
      for (const w of words) parts.set(squash(w, "mots"), { word: w, pages: [] });
  }
  if (!parts.size) return [];
  for (const [i, text] of pages.entries()) {
    const words = text.split(/\s+/).map((w) => ({ text: w }));
    const masked = new Set(redactionHits(words, terms));
    for (const [k, w] of words.entries()) {
      const part = masked.has(k) ? undefined : parts.get(squash(w.text, "mots"));
      if (part && part.pages.at(-1) !== i + 1) part.pages.push(i + 1);
    }
    await setImmediate();
  }
  return [...parts.values()].filter((p) => p.pages.length);
}

/** Le texte contient-il encore l'un des termes ? Même règle que le masquage. Règle pure. */
export const leftoverTerms = (text: string, terms: string[]): string[] =>
  atOnce(leftIn(text, searchFor(terms), () => false));

function* leftIn(text: string, searched: Searched[], tired: (signs: number) => boolean): Morceaux<string[]> {
  const words = wordsOf(text);
  const left: string[] = [];
  for (const s of searched) if ((yield* hitsOf(words, s, tired)).size) left.push(s.term);
  return left;
}

/**
 * `leftoverTerms` pour un document entier, par morceaux : les autres personnes sont servies pendant la recherche (C13-201).
 */
export const leftoverInAll = (text: string, terms: string[]): Promise<string[]> =>
  parMorceaux(leftIn(text, searchFor(terms), compteur()));

/** Cadres à noircir d'une page, en fractions de la page affichée. */
type Box = { x0: number; y0: number; x1: number; y1: number };
/** Ce que les lectures d'une page ont appris, en plus des cadres à noircir. */
interface Doubts {
  /** Lignes que l'OCR n'a pas lues, par page : la dernière lecture compte. */
  dim: Map<number, Box[]>;
  /** Mots nettement lus, à une lettre près d'un mot cherché : laissés visibles et nommés. La dernière lecture compte. */
  alike: Map<number, Set<string>>;
  /** Mots mal lus et presque identiques à un mot cherché : noircis et nommés. */
  hidden: Map<string, Set<number>>;
  /** Mots cherchés reconnus de cette façon. */
  guessed: Set<string>;
  /** Mots lus sur chaque page, toutes lectures confondues. */
  read: Map<number, Set<string>>;
}
type Target = { page: number; boxes: Box[] };

const decodeStr = (o: PDFString | PDFHexString) => {
  try {
    return o.decodeText();
  } catch {
    return o.asString();
  }
};

/** Vide toute chaîne du document (signets, notes, champs, noms) qui contient un terme. Rend le nombre de chaînes vidées. */
export async function scrubStrings(doc: PDFDocument, terms: string[]): Promise<number> {
  let n = 0;
  const searched = searchFor(terms);
  const tired = compteur();
  let pause = false;
  const walk = (o: PDFObject, depth: number): PDFObject | null => {
    if (depth > 40) return null;
    if (o instanceof PDFString || o instanceof PDFHexString) {
      const text = decodeStr(o);
      if (tired((text.length + 40) * terms.length)) pause = true;
      if (!atOnce(leftIn(text, searched, () => false)).length) return null;
      n++;
      return PDFString.of("");
    }
    if (o instanceof PDFDict) {
      for (const [k, v] of o.entries()) {
        const r = walk(v, depth + 1);
        if (r) o.set(k, r);
      }
    } else if (o instanceof PDFArray) {
      for (let i = 0; i < o.size(); i++) {
        const r = walk(o.get(i), depth + 1);
        if (r) o.set(i, r);
      }
    } else if (o instanceof PDFStream) walk(o.dict, depth + 1);
    return null;
  };
  for (const [ref, o] of doc.context.enumerateIndirectObjects()) {
    const r = walk(o, 0);
    if (r) doc.context.assign(ref, r);
    if (!pause) continue;
    pause = false;
    await setImmediate();
  }
  return n;
}

/** Retire ce qui peut porter le mot sans être affiché : pièces jointes, structure de lecture, aperçus, formulaire XFA. */
function dropHidden(doc: PDFDocument): boolean {
  const cat = doc.catalog;
  const names = cat.lookupMaybe(PDFName.of("Names"), PDFDict);
  let attached = false;
  if (names?.has(PDFName.of("EmbeddedFiles"))) {
    names.delete(PDFName.of("EmbeddedFiles"));
    attached = true;
  }
  if (names) names.delete(PDFName.of("JavaScript"));
  for (const k of ["AF", "StructTreeRoot", "MarkInfo", "OpenAction", "AA"]) cat.delete(PDFName.of(k));
  cat.lookupMaybe(PDFName.of("AcroForm"), PDFDict)?.delete(PDFName.of("XFA"));
  for (const page of doc.getPages()) {
    for (const k of ["Thumb", "AF", "B"]) page.node.delete(PDFName.of(k));
    const annots = page.node.lookupMaybe(PDFName.of("Annots"), PDFArray);
    if (!annots) continue;
    for (let i = annots.size() - 1; i >= 0; i--) {
      const a = annots.lookupMaybe(i, PDFDict);
      if (a?.get(PDFName.of("Subtype"))?.toString() === "/FileAttachment") {
        annots.remove(i);
        attached = true;
      }
    }
  }
  return attached;
}

/**
 * Vide la page et n'y laisse que son image, déjà droite. L'objet page est gardé (et non remplacé) : un signet ou un lien
 * qui y mène reste juste, et surtout ne retient plus l'ancien contenu dans le fichier.
 */
function replaceByImage(doc: PDFDocument, page: PDFPage, image: PDFRef) {
  const { shown } = pageView(page);
  const { node } = page;
  const ctx = doc.context;
  for (const [k] of node.entries()) if (!["/Type", "/Parent"].includes(k.toString())) node.delete(k);
  const box = ctx.obj([0, 0, shown.w, shown.h]);
  node.set(PDFName.of("MediaBox"), box);
  node.set(PDFName.of("CropBox"), box);
  node.set(PDFName.of("Rotate"), ctx.obj(0));
  node.set(PDFName.of("Resources"), ctx.obj({ XObject: { Page: image } }));
  node.set(PDFName.of("Contents"), ctx.register(ctx.stream(`q ${shown.w} 0 0 ${shown.h} 0 0 cm /Page Do Q`)));
}

/** Ressources héritées du sommaire des pages : posées sur chaque page, pour ne rien garder d'une page vidée. */
function ownResources(doc: PDFDocument) {
  const key = PDFName.of("Resources");
  const parents = new Set<PDFDict>();
  for (const page of doc.getPages()) {
    const own = page.node.getInheritableAttribute(key);
    if (own) page.node.set(key, own);
    for (let up = page.node.Parent(); up && !parents.has(up); up = up.Parent()) parents.add(up);
  }
  for (const up of parents) up.delete(key);
}

/** Champs de formulaire dont la case n'est plus sur aucune page : retirés (leur aspect contient le texte saisi). */
function pruneFields(doc: PDFDocument) {
  const fields = doc.catalog.lookupMaybe(PDFName.of("AcroForm"), PDFDict)?.lookupMaybe(PDFName.of("Fields"), PDFArray);
  if (!fields) return;
  const shown = new Set<string>();
  for (const page of doc.getPages())
    page.node
      .lookupMaybe(PDFName.of("Annots"), PDFArray)
      ?.asArray()
      .forEach((r) => shown.add(r.toString()));
  const prune = (list: PDFArray, depth: number) => {
    for (let i = list.size() - 1; i >= 0; i--) {
      const f = list.lookupMaybe(i, PDFDict);
      const kids = depth < 20 ? f?.lookupMaybe(PDFName.of("Kids"), PDFArray) : undefined;
      if (kids) prune(kids, depth + 1);
      if (kids ? !kids.size() : !shown.has(list.get(i).toString())) list.remove(i);
    }
  };
  prune(fields, 0);
}

/** Toutes les chaînes d'un PDF (sortie JSON de qpdf), y compris celles qu'aucun lecteur n'affiche. */
async function allStrings(dir: string, path: string): Promise<string> {
  const j = await runEngine("qpdf", ["--json=2", "--json-key=qpdf", path], {
    cwd: dir,
    maxOutputBytes: 256 * 1024 * 1024,
  });
  const out: string[] = [];
  const tired = compteur();
  function* walk(v: unknown): Morceaux<void> {
    if (tired(typeof v === "string" ? v.length : 1)) yield;
    if (typeof v === "string") {
      if (v.startsWith("u:")) out.push(v.slice(2));
      else if (v.startsWith("b:")) out.push(Buffer.from(v.slice(2), "hex").toString("latin1"));
    } else if (Array.isArray(v)) for (const x of v) yield* walk(x);
    else if (v && typeof v === "object") for (const x of Object.values(v)) yield* walk(x);
  }
  await parMorceaux(walk(await parseQpdfJson(j.stdout)));
  return out.join("\n");
}

/** Écart entre deux mots, en lettres changées, ajoutées ou perdues ; `most` + 1 au-delà. Règle pure. */
function lettersApart(a: string, b: string, most: number): number {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + Number(a[i - 1] !== b[j - 1])));
    row = next;
  }
  return Math.min(most + 1, row[b.length]!);
}

/**
 * Noms qu'un mot lu sans aucune certitude peut cacher : jusqu'à deux lettres changées, ajoutées ou perdues (une seule pour un nom
 * de cinq lettres). « Aefèvne » est « Lefèvre » écrit à la main. Règle pure.
 */
export function guessHits(word: string, terms: string[]): string[] {
  const read = ocrForm(squash(word, "mots"));
  if (read.length < 3 || read.length > 40) return [];
  return terms.filter((term) => {
    const t = squash(term, "mots");
    const most = t.length >= 6 ? 2 : 1;
    return t.length >= 5 && t.length <= 40 && /^\p{L}+$/u.test(t) && lettersApart(ocrForm(t), read, most) <= most;
  });
}

async function findTargets(dir: string, p: PreparedPdf, terms: string[]) {
  const targets: Target[] = [];
  const bb = await runEngine("pdftotext", ["-q", "-bbox", "-enc", "UTF-8", p.viewPath, "-"], {
    cwd: dir,
    maxOutputBytes: 256 * 1024 * 1024,
  });
  const view = await openPdf(await readFile(p.viewPath), { updateMetadata: false }).catch(() => null);
  // Mot lu dans la page mais dont la place n'a pas été trouvée : il pourrait rester visible.
  const unplaced = new Map<string, number[]>();
  for (const [i, pg] of (await pageByPage(bb.stdout.toString("utf8"), parseBbox)).entries()) {
    const words = readingOrder(pg.words);
    await setImmediate();
    for (const t of await leftoverInAll(p.textPages[i] ?? "", terms))
      if (!redactionHits(words, [t]).length) pushTo(unplaced, t, i + 1);
    const hits = redactionHits(words, terms);
    if (!hits.length) continue;
    // Page tournée : Poppler donne la taille de la page droite mais les mots dans la page affichée.
    const shown = view ? pageView(view.getPage(i)).shown : { w: pg.width, h: pg.height };
    targets.push({
      page: i + 1,
      boxes: hits.map((h) => {
        const w = words[h]!;
        // Accent d'une capitale (« É ») ou écrit à part de sa lettre : dessiné au-dessus du cadre annoncé par la police, il dépassait du noir.
        const over =
          /[a-zA-Z]\p{M}/u.test(w.text) || /\p{Lu}\p{M}/u.test(w.text.normalize("NFD"))
            ? 0.25 * Math.min(w.x1 - w.x0, w.y1 - w.y0)
            : 0;
        const [dx, dy] = w.x1 - w.x0 >= w.y1 - w.y0 ? [0, over] : [over, 0];
        return {
          x0: (w.x0 - dx) / shown.w,
          y0: (w.y0 - dy) / shown.h,
          x1: (w.x1 + dx) / shown.w,
          y1: w.y1 / shown.h,
        };
      }),
    });
  }
  // Mot présent sans être affiché (calque éteint, hors cadre, aspect de secours) : la page devient son image, sans rien à
  // noircir. Un calque éteint qui contient une image n'est pas lisible : retiré de la même façon.
  const all = await exposeText(dir, p.path);
  const flattened: number[] = [];
  for (const [i, text] of all.pages.entries()) {
    await setImmediate();
    const at = all.looks[i]!;
    if (!(at.hiddenLayer && at.toRead) && !(await leftoverInAll(text, terms)).length) continue;
    if (targets.some((t) => t.page === i + 1)) continue;
    targets.push({ page: i + 1, boxes: [] });
    flattened.push(i + 1);
  }
  // Plus prudent qu'ailleurs : une page presque sans texte est relue dès qu'un mot pourrait y être dessiné au trait.
  const noText = (n: number) => {
    const chars = p.info.textChars[n - 1] ?? 0;
    return !p.info.textPages.includes(n) || (chars < 20 && !all.looks[n - 1]?.onlyText);
  };
  // Caractères « privés » : la police ne dit pas quelles lettres elle dessine.
  const garbled = (i: number) => (all.pages[i]?.match(/[\uE000-\uF8FF\uFFFD]/g)?.length ?? 0) > 3;
  const toRead = Array.from({ length: p.info.pages }, (_, i) => i + 1)
    .filter((n) => noText(n) || all.looks[n - 1]?.toRead || garbled(n - 1))
    .sort((a, b) => Number(noText(b)) - Number(noText(a)) || a - b);
  return {
    targets,
    toRead,
    flattened,
    unplaced,
    all,
    hiddenNote: (await leftoverInAll(all.hiddenAnnots, terms)).length > 0,
  };
}

/** Confiance (sur 100) à partir de laquelle un mot lu par l'OCR n'est pas relu autrement. */
const SURE = 80;
/** Gris que l'œil ne distingue pas du noir, et que l'OCR ne sait plus lire : livré en noir pur. */
const PITCH = 22;
/** Confiance en dessous de laquelle un mot à une lettre près est tenu pour le mot cherché, mal lu. */
const MISREAD = 90;
/** Part de la page au-delà de laquelle un mot deviné n'est pas un mot, mais une tache ou une photo. */
const MOST_GUESSED = 0.05;
/** Autant de vrais mots lus avec certitude : l'image est à l'endroit, inutile de chercher son sens. */
const UPRIGHT_WORDS = 5;

/**
 * Cadres des mots cherchés dans une image, en fractions de l'image. Une lecture par paragraphes (remise droite si elle ne
 * donne rien), puis ce qui n'a pas été lu avec certitude est relu mot à mot : tel quel (tampon, signature), contraste
 * renforcé (écriture pâle), puis incliné. `thorough` : tout est relu, même ce qui paraît sûr (un mot penché se lit parfois
 * en morceaux), quand on sait que le mot est là. L'image et ses variantes sont effacées une fois lues. `seen` reçoit les termes vus.
 */
async function readBoxes(
  dir: string,
  image: string,
  page: number,
  terms: string[],
  seen: Set<string>,
  thorough = false,
  doubts?: Doubts,
): Promise<(Box & { near?: true })[]> {
  const boxes: (Box & { near?: true })[] = [];
  const alike = new Set<string>();
  const all: Box[] = [];
  const known: Box[] = [];
  /** Mots lus sans certitude qui ressemblent à un nom cherché, et places lues avec certitude : ce mot-là n'est alors pas le nom. */
  const guesses: { box: Box; text: string }[] = [];
  const certain: Box[] = [];
  /** Mots devinés sans certitude : à désigner si aucune autre lecture ne fait mieux au même endroit. */
  const weak: Box[] = [];
  let sure = 0;
  const read = async (file: string, mode: "3" | "11", lang: string, back: (b: Box) => Box) => {
    const { words, other } = await ocrImageFile(dir, file, lang, page, mode, false);
    take(words, back, !other);
    // Page déformée, lue deux fois : un mot vu par une seule des deux lectures est masqué aussi.
    if (other) take(other, back, false);
  };
  /** `trusted` : ses mots sûrs dispensent de relire leur place. Jamais sur une page crue déformée, un mot penché y ressemble. */
  const take = (words: OcrWord[], back: (b: Box) => Box, trusted: boolean) => {
    const place = ({ box }: (typeof words)[number]) =>
      back({ x0: box.x, y0: box.y, x1: box.x + box.w, y1: box.y + box.h });
    all.push(...words.filter((w) => w.conf >= GUESSED).map(place));
    weak.push(...words.filter((w) => w.conf < GUESSED && /\p{L}{3}/u.test(w.text)).map(place));
    for (const w of words) {
      if (w.conf < SURE || !/[\p{L}\d]{2}/u.test(w.text)) continue;
      if (trusted) known.push(place(w));
      if (/\p{L}{4}/u.test(w.text)) sure++;
    }
    for (const t of terms)
      for (const h of redactionHits(words, [t], true)) {
        seen.add(t);
        boxes.push(place(words[h]!));
      }
    if (!doubts) return;
    certain.push(...words.filter((w) => w.conf >= MISREAD && /\p{L}{4}/u.test(w.text)).map(place));
    for (const w of words) {
      const close = w.conf < GUESSED ? guessHits(w.text, terms) : [];
      if (!close.length) continue;
      // « Pont » pour « Dupont » : le cadre s'étend sur les lettres que la lecture a perdues, d'un côté ou de l'autre.
      const signs = [...w.text].length;
      const lost = Math.max(0, ...close.map((t) => [...t].length - signs)) + 0.5;
      const { x, y, w: wide, h } = w.box;
      const [dx, dy] = [(lost * wide) / signs, 0.2 * h];
      guesses.push({
        box: place({ ...w, box: { x: x - dx, y: y - dy, w: wide + 2 * dx, h: h + 2 * dy } }),
        text: w.text,
      });
    }
    const read = doubts.read.get(page) ?? new Set<string>();
    doubts.read.set(page, read);
    for (const w of words) if (w.conf >= GUESSED) for (const n of normalizedWords(w.text)) read.add(n);
    const exact = new Set(redactionHits(words, terms, true));
    for (const { term, from, to } of nearHits(words, terms)) {
      const run = words.slice(from, to + 1);
      if (run.some((_, i) => exact.has(from + i))) continue;
      const text = run.map((w) => w.text).join(" ");
      if (run.every((w) => w.conf >= MISREAD)) {
        alike.add(text);
        continue;
      }
      boxes.push(...run.map((w) => ({ ...place(w), near: true as const })));
      doubts.guessed.add(term);
      doubts.hidden.set(text, (doubts.hidden.get(text) ?? new Set()).add(page));
    }
  };
  const { width, height } = await loadImageSafe(await readFile(image)).catch(() => {
    throw new PdfEngineError(`La page ${page} est trop grande pour être traitée.`);
  });
  const share = (w: number, h: number) => (b: Box) => ({ x0: b.x0 / w, y0: b.y0 / h, x1: b.x1 / w, y1: b.y1 / h });
  await read(image, "3", "fra+eng", share(width, height));
  // Photo prise avec une ombre : un nom de la zone sombre échappait à toutes les lectures.
  const clear = await evenLight(image);
  for (const c of clear) await read(c, "3", "fra+eng", share(width, height));
  // Mot traversé par le bord d'une ombre : moitié clair, moitié sombre, il échappait même à l'image éclaircie.
  const strokes = clear.length ? await strokesOnly(image) : null;
  if (strokes) await read(strokes, "3", "fra+eng", share(width, height));
  const seenBest = clear.at(-1) ?? image;
  const lean = await loadImageSafe(await readFile(seenBest));
  const tilted = tiltOfImage(lean) !== 0;
  const upright = tilted ? [seenBest, strokes] : sure < UPRIGHT_WORDS ? [clear[0] ?? image] : [];
  for (const file of upright) {
    if (!file) continue;
    // Page posée de travers : redressée en entier, sinon un mot sur six échappait à la lecture à 5°, quatre sur six à 15°.
    const { path, turn, tilt } = await uprightForOcr(dir, file, { added: true });
    const side = turn === 90 || turn === 270;
    const flat = tilt ? tiltedSize(width, height, tilt) : { w: width, h: height };
    const back = share(side ? flat.h : flat.w, side ? flat.w : flat.h);
    const place = (b: Box) => (tilt ? untilt(unturn(back(b), turn), width, height, tilt) : unturn(back(b), turn));
    if (turn || tilt) await read(path, "3", "fra+eng", place);
  }
  for await (const v of variants(clear.at(-1) ?? image, thorough ? [] : [...known]))
    await read(v.path, "11", "fra", v.back);
  if (doubts) {
    for (const g of guesses) {
      const wide = (g.box.x1 - g.box.x0) * (g.box.y1 - g.box.y0) > MOST_GUESSED;
      if (wide || !uncovered([g.box], [...certain, ...boxes.filter((b) => !b.near)]).length) continue;
      boxes.push({ ...g.box, near: true });
      doubts.hidden.set(g.text, (doubts.hidden.get(g.text) ?? new Set()).add(page));
    }
    const lines = await unreadIn(clear.at(-1) ?? image, all);
    doubts.dim.set(page, [...lines, ...uncovered(weak, [...all, ...boxes])]);
  }
  doubts?.alike.set(page, alike);
  await eraseImages(dir, basename(image, ".png"));
  return boxes;
}

/** Cadre lu dans l'image tournée de `turn` (sens horaire) → cadre dans la page affichée. Règle pure. */
export function unturn(b: { x0: number; y0: number; x1: number; y1: number }, turn: 0 | 90 | 180 | 270) {
  if (turn === 90) return { x0: b.y0, y0: 1 - b.x1, x1: b.y1, y1: 1 - b.x0 };
  if (turn === 180) return { x0: 1 - b.x1, y0: 1 - b.y1, x1: 1 - b.x0, y1: 1 - b.y0 };
  if (turn === 270) return { x0: 1 - b.y1, y0: b.x0, x1: 1 - b.y0, y1: b.x1 };
  return b;
}

/**
 * Images rangées dans le fichier, lues entières : un mot recouvert d'un cache blanc, rogné ou hors du cadre ne se voit pas
 * à l'écran mais s'extrait. Rend les pages à transformer en image : celles qui le contiennent, et celles dont une image
 * n'a pas pu être lue (trop nombreuses).
 */
async function hiddenInImages(dir: string, copy: string, images: StoredImage[], terms: string[], seen: Set<string>) {
  const found: number[] = [];
  const list = images.slice(0, OCR_MAX_PAGES_PER_JOB);
  if (list.length) await assertLang(dir, "fra+eng");
  for (const [i, m] of list.entries()) {
    if (m.pages.every((n) => found.includes(n))) continue;
    reportStep(`Lecture des images du fichier, ${i + 1} sur ${list.length}`);
    const file = await storedImage(dir, copy, m.at);
    if ((await readBoxes(dir, file, m.pages[0]!, terms, seen)).length) found.push(...m.pages);
  }
  const skipped = images.slice(OCR_MAX_PAGES_PER_JOB).flatMap((m) => m.pages);
  return { found: [...new Set(found)], skipped: [...new Set(skipped)].filter((n) => !found.includes(n)) };
}

const DPI = 200;

/** Nombre de mots différents : un même mot trouvé par le texte et par l'OCR ne compte qu'une fois, un morceau de mot non plus. Règle pure. */
export function distinct(boxes: Box[]): number {
  const kept: Box[] = [];
  const area = (b: Box) => (b.x1 - b.x0) * (b.y1 - b.y0);
  for (const b of [...boxes].sort((p, q) => area(q) - area(p))) {
    const [x, y] = [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
    if (!kept.some((k) => x > k.x0 && x < k.x1 && y > k.y0 && y < k.y1)) kept.push(b);
  }
  return kept.length;
}

const MAX_TERMS = 40;

/** Mots et nombres à masquer, séparés par « ; » ou une ligne. Un terme qui ne peut pas être cherché est dit. Règle pure. */
export function redactionTerms(input: string): { terms: string[]; refused: string | null } {
  const all = [...new Set(input.split(/[;\n]/).map((t) => t.trim()))].filter(Boolean);
  const short = all.filter((t) => t.length < 2 || !normalizedWords(t).length);
  const refused = !all.length
    ? "Indiquez au moins un mot ou un nombre à masquer."
    : short.length
      ? `« ${short[0]} » est trop court pour être cherché : deux lettres ou chiffres au moins.`
      : all.length > MAX_TERMS
        ? `${all.length} mots à masquer, ${MAX_TERMS} au plus en une fois.`
        : null;
  return { terms: all, refused };
}

/** Ce que la personne doit savoir du fichier caviardé. */
function deliveryNotes({
  pages,
  flattened,
  unseen,
  blurredNote,
  attached,
  scrubbed,
}: {
  pages: number[];
  flattened: number[];
  unseen: number[];
  blurredNote: string | null | undefined;
  attached: boolean;
  scrubbed: number;
}): string[] {
  return [
    ...(pages.length
      ? [
          `${pageList(pages).replace(/^p/, "P")} : ${pages.length > 1 ? "transformées" : "transformée"} en image avec les mots noircis. Leur texte n'est plus sélectionnable : c'est ce qui rend le masquage définitif.`,
        ]
      : []),
    ...(flattened.length ? [`Contenu caché retiré (calque éteint ou hors du cadre) : ${pageList(flattened)}.`] : []),
    ...(unseen.length
      ? [
          `Un mot à masquer était dans une image recouverte ou rognée, retirée du fichier : ${pageList(unseen)}. Vérifiez ${unseen.length > 1 ? "ces pages" : "cette page"} à l'œil.`,
        ]
      : []),
    ...(blurredNote ? [blurredNote] : []),
    `Retirés aussi : titre, auteur et autres informations cachées${attached ? ", pièces jointes" : ""}${scrubbed ? `, ${pluriel(scrubbed, "mention")} dans les signets, notes ou champs` : ""}.`,
  ];
}

export async function caviarder(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const p = await preparePdf(dir, 0, inputs[0]!);
  requirePdfPermission(p, "modify");
  const { terms, refused } = redactionTerms(o.termes ?? "");
  if (refused) throw new PdfEngineError(refused);
  const found = await findTargets(dir, p, terms);
  const seen = new Set<string>();
  const doubts: Doubts = { dim: new Map(), alike: new Map(), hidden: new Map(), guessed: new Set(), read: new Map() };
  const { targets } = found;
  const toRead = found.toRead.slice(0, OCR_MAX_PAGES_PER_JOB);
  const unread = found.toRead.slice(OCR_MAX_PAGES_PER_JOB).sort((a, b) => a - b);
  if (toRead.length) await assertLang(dir, "fra+eng");
  for (const [i, n] of toRead.entries()) {
    reportStep(`Lecture des images, page ${i + 1} sur ${toRead.length}`);
    const boxes = await readBoxes(dir, await pageImage(dir, p, n), n, terms, seen, false, doubts);
    if (!boxes.length) continue;
    const same = targets.find((x) => x.page === n);
    if (same) same.boxes.push(...boxes);
    else targets.push({ page: n, boxes });
  }
  const isTarget = (n: number) => targets.some((t) => t.page === n);
  const images = found.all.images
    .map((m) => ({ ...m, pages: m.pages.filter((n) => !isTarget(n)) }))
    .filter((m) => m.pages.length);
  const inImages = await hiddenInImages(dir, found.all.copy, images, terms, seen);
  // Le mot est dans une image de ces pages sans avoir été vu à l'affichage : caché, ou lu en morceaux. Lecture complète.
  for (const [i, page] of inImages.found.entries()) {
    reportStep(`Seconde lecture, page ${i + 1} sur ${inImages.found.length}`);
    targets.push({ page, boxes: await readBoxes(dir, await pageImage(dir, p, page), page, terms, seen, true, doubts) });
  }
  const unseen = inImages.found.filter((n) => !targets.find((t) => t.page === n)?.boxes.length).sort((a, b) => a - b);
  // Pages sans mot trouvé mais avec une image impossible à lire à part : aplaties par précaution si un fichier est produit.
  const withInline = found.all.looks.flatMap((l, i) => (l.inlineImage ? [i + 1] : []));
  const caution = [...new Set([...inImages.skipped, ...withInline])].filter((n) => !isTarget(n)).sort((a, b) => a - b);
  if (targets.length) targets.push(...caution.map((page) => ({ page, boxes: [] })));
  targets.sort((a, b) => a.page - b.page);

  const { createCanvas, ImageData } = await import("@napi-rs/canvas");
  let scrubbed = 0;
  let attached = false;
  let masked = 0;
  const edited = await withPdfLib(dir, p, async (doc) => {
    ownResources(doc);
    const blackOut = async (t: (typeof targets)[number], k: number) => {
      reportStep(`Masquage de la page ${k + 1} sur ${targets.length}`);
      const dpi = await renderDpi(dir, p.viewPath, t.page, DPI);
      const img = await renderPage(dir, p.viewPath, t.page, dpi, false);
      if (!img) throw new PdfEngineError(`La page ${t.page} est trop grande pour être traitée.`);
      const c = createCanvas(img.width, img.height);
      const ctx = c.getContext("2d");
      ctx.putImageData(new ImageData(rasterRgba(img), img.width, img.height), 0, 0);
      const cover = (boxes: Box[], color: (x: number, y: number, w: number, h: number) => string) => {
        for (const b of boxes) {
          const [x, y] = [b.x0 * img.width - 3, b.y0 * img.height - 3];
          const [w, h] = [(b.x1 - b.x0) * img.width + 6, (b.y1 - b.y0) * img.height + 6];
          ctx.fillStyle = color(x, y, w, h);
          ctx.fillRect(x, y, w, h);
        }
      };
      // Couleur du papier juste au-dessus et au-dessous : un cadre blanc sur une photo sombre gênerait la relecture.
      const paper = (x: number, y: number, w: number, h: number) => {
        const sum = [0, 0, 0];
        let n = 0;
        for (const at of [y - 3, y + h + 1]) {
          const [left, line] = [Math.max(0, Math.round(x)), Math.round(at)];
          const wide = Math.min(img.width - left, Math.round(w));
          if (line < 0 || line >= img.height || wide < 1) continue;
          const { data } = ctx.getImageData(left, line, wide, 1);
          for (let i = 0; i < data.length; i += 4, n++) for (const c of [0, 1, 2]) sum[c]! += data[i + c]!;
        }
        return n ? `rgb(${sum.map((v) => Math.round(v / n)).join(",")})` : "#fff";
      };
      const done = [...t.boxes];
      // L'image qui sera livrée est relue : un mot encore lisible est noirci à son tour, sinon rien n'est livré.
      const thorough = inImages.found.includes(t.page);
      for (let pass = 0; thorough || toRead.includes(t.page); pass++) {
        const check = join(dir, `cav-relu-${t.page}-${pass}.png`);
        // Cadres couleur papier le temps de la relecture : ce qui est déjà masqué ne ralentit pas l'OCR.
        cover(done, paper);
        await writeFile(check, await c.encode("png"));
        const left = await readBoxes(dir, check, t.page, terms, seen, thorough, doubts);
        if (!left.length) break;
        // Une trace d'encre peut toujours ressembler au mot : seul un mot vraiment lu empêche la livraison.
        if (pass === 3 && left.every((b) => b.near)) {
          done.push(...left);
          break;
        }
        if (pass === 3)
          throw new PdfEngineError(
            `Page ${t.page} : un mot reste lisible après masquage. Aucun fichier n'a été produit.`,
          );
        done.push(...left);
      }
      // Compté après les relectures : un mot trouvé seulement là manquait au nombre annoncé.
      masked += distinct(done);
      cover(done, () => "#000");
      const { data } = ctx.getImageData(0, 0, img.width, img.height);
      // Ombre presque noire : un nom invisible à l'écran y revenait en éclaircissant la photo.
      for (let i = 0; i < data.length; i += 4)
        if (Math.max(data[i]!, data[i + 1]!, data[i + 2]!) < PITCH) data.fill(0, i, i + 3);
      replaceByImage(doc, doc.getPage(t.page - 1), await embedPixels(doc, data, img.width, img.height));
    };
    // Sans relecture par OCR (déjà gourmande), trois pages à la fois.
    await mapLanes(targets, blackOut, toRead.length || inImages.found.length ? 1 : 3);
    if (targets.length) pruneFields(doc);
    attached = dropHidden(doc);
    dropHiddenAppearances(doc);
    stripMetadata(doc);
    scrubbed = await scrubStrings(doc, terms);
  });
  const skippedNote = unread.length
    ? `${pluriel(unread.length, "page avec image non lue", "pages avec image non lues")} (${OCR_MAX_PAGES_PER_JOB} au plus par document) : ${pageList(unread)}. Divisez le document pour les vérifier.`
    : null;
  const places = unreadNote(await withoutNative(dir, p.viewPath, doubts.dim, p.textPages, doubts.read));
  const blurredNote =
    places &&
    `Écriture que la machine n'a pas su lire (floue ou manuscrite) : ${places}. Regardez si un mot à masquer s'y devine.`;
  const named = (list: [string, Iterable<number>][]) =>
    `${list
      .slice(0, 8)
      .map(([word, at]) => `« ${word} » (${pageList([...at].sort((a, b) => a - b))})`)
      .join(", ")}${list.length > 8 ? ` et ${pluriel(list.length - 8, "autre", "autres")}` : ""}`;
  const alikeAt = new Map<string, Set<number>>();
  for (const [n, words] of doubts.alike) for (const w of words) alikeAt.set(w, (alikeAt.get(w) ?? new Set()).add(n));
  const alikeNote = alikeAt.size
    ? `${named([...alikeAt])}. Si c'est le mot à masquer, ajoutez cette écriture à la liste.`
    : null;
  const parts = (await loneParts(found.all.pages, terms)).slice(0, 5);
  const lone = parts.length
    ? `${parts.map((l) => `« ${l.word} » (${pageList(l.pages)})`).join(", ")}. Pour le masquer aussi, ajoutez-le seul à la liste.`
    : null;
  if (!targets.length && !scrubbed && !found.hiddenNote)
    return {
      outputs: [],
      notes: [
        "Aucun de ces mots n'a été trouvé dans le document. Vérifiez l'orthographe et séparez les mots par un point-virgule ; sur un scan flou, un mot peut échapper à la lecture.",
        ...(lone ? [`Écrit autrement dans le document : ${lone}`] : []),
        ...(skippedNote ? [skippedNote] : []),
        ...(alikeNote ? [`À une lettre près, dans une image : ${alikeNote}`] : []),
        ...(blurredNote ? [blurredNote] : []),
      ],
      engines: ["Poppler"],
    };
  // Un terme mal écrit ne doit pas passer pour masqué parce qu'un autre l'a été.
  const texts = [...found.all.pages, found.all.hiddenAnnots, await allStrings(dir, p.path)].join("\n\n");
  const written = new Set(await leftoverInAll(texts, terms));
  const missed = terms.filter((t) => !seen.has(t) && !doubts.guessed.has(t) && !written.has(t));
  const out = await rewriteClean(dir, edited);
  const res = await pdfOut(dir, out, `${stem(p.name)}-caviarde.pdf`, p, { pages: p.info.pages, textMayChange: true });
  // Relecture du fichier produit, tout ce qui pourrait être caché étant rallumé, et de toutes ses chaînes.
  const after = await exposeText(dir, out);
  const leftover = await leftoverInAll(
    [...after.pages, after.hiddenAnnots, await allStrings(dir, out)].join("\n\n"),
    terms,
  );
  res.checks.push({
    label: toRead.length ? "Mots introuvables dans ce qui a pu être lu" : "Mots introuvables dans le fichier produit",
    status: leftover.length ? "echec" : toRead.length ? "attention" : "ok",
    detail: leftover.length
      ? `Encore présents : ${leftover.join(", ")}`
      : (skippedNote ?? (masked ? pluriel(masked, "mot masqué", "mots masqués") : "Mentions cachées retirées")),
  });
  if (missed.length)
    res.checks.push({
      label: missed.length > 1 ? "Mots non trouvés, donc non masqués" : "Mot non trouvé, donc non masqué",
      status: "attention",
      detail: `${missed.map((t) => `« ${t} »`).join(", ")} : vérifiez l'orthographe.`,
    });
  if (found.unplaced.size)
    res.checks.push({
      label: "À vérifier à l'œil : peut-être encore visible",
      status: "attention",
      detail: [...found.unplaced].map(([t, at]) => `« ${t} » (${pageList(at)})`).join(", "),
    });
  if (lone) res.checks.push({ label: "Écrit autrement, non masqué", status: "attention", detail: lone });
  if (doubts.hidden.size)
    res.checks.push({
      label: "Écriture peu lisible, masquée par prudence",
      status: "attention",
      detail: `${named([...doubts.hidden])} : lu ainsi, à une ou deux lettres près du mot cherché.`,
    });
  if (alikeNote) res.checks.push({ label: "Mot ressemblant, laissé visible", status: "attention", detail: alikeNote });
  if (toRead.length)
    res.checks.push({
      label: "Pages scannées ou avec image",
      status: "attention",
      detail: `${pluriel(toRead.length, "page lue", "pages lues")} par OCR : relisez le résultat, un mot manuscrit, flou, très pâle ou très petit peut échapper à la lecture.`,
    });
  return {
    outputs: [res],
    notes: deliveryNotes({
      pages: targets.map((t) => t.page),
      flattened: found.flattened,
      unseen,
      blurredNote,
      attached,
      scrubbed,
    }),
    engines: ["Poppler", "pdf-lib", "qpdf", ...(toRead.length ? ["Tesseract"] : [])],
  };
}
