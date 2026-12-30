/**
 * AltairPDF : briques communes aux outils (écriture, contrôle, images, lecture OCR). Serveur seulement.
 */
import { pushTo } from "@/lib/cache/memo";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFStream, type PDFObject, type PDFRef } from "pdf-lib";
import { keptArchive, isInvoice, lostArchive } from "./archive";
import { openFile } from "./open-pdf";
import { cleanJpeg, cleanPhotos } from "./photo-metadata";
import { logged } from "@/lib/fallback";
import { pluriel } from "@/lib/format/pluriel";
import { completePng, loadImageSafe, readImageHeader } from "@/lib/images/safe-image";
import { tooManyAnnots } from "./stream-bytes";
import { PdfEngineError, runEngine } from "./exec";
import { pageList } from "./parse";
import { blockOrientation, webpAsStored, ensureSize, jpegOrientation } from "./geometry";
import {
  IMAGE_MAX_PIXELS,
  IMAGE_MAX_SIDE,
  OCR_MAX_PAGES_PER_JOB,
  REBUILT_MAX_WORDS,
  RENDER_MAX_PIXELS,
  RENDER_MAX_SIDE,
  TIFF_MAX_PAGES,
} from "./limits";
import { bent, flattenFile, type Bend } from "./flatten";
import { missedIn } from "./ocr-unread";
import { loneFigures } from "./lone-figures";
import { evenLight, strokesOnly } from "./ocr-light";
import { withoutRules } from "./bare-lines";
import { slightTilt, straighten, tiltOfImage } from "./skew";
import { parMorceaux } from "@/lib/files/par-morceaux";
import { embedPixels, pixelsOf, renderPage, writeWorkPng } from "./page-raster";
import { prepareFile, type InputFile, type PreparedPdf } from "./prepare";
import { swept } from "./left-behind";
import { checkPdf, listFiles, type QcCheck } from "./qc";
import { endedTiff, tiffDirs, unreadableTiff } from "./tiff-header";
import { tiffPixels, tiffPlan } from "./tiff-read";
import { isImageFormat, sniffFormat, type RealFormat } from "./sniff";
import { enregistrerPdf } from "@/lib/documents/enregistrer-pdf";

export interface Produced {
  name: string;
  path: string;
  mime: string;
  checks: QcCheck[];
}

export interface ToolRun {
  outputs: Produced[];
  /** Phrases courtes montrées à côté du résultat (limites, choix du moteur, ce qui n'a pas pu être fait). */
  notes: string[];
  /** Données de rapport (analyse, OCR, vérification, comparaison). */
  data?: unknown;
  /** Moteurs réellement utilisés. */
  engines: string[];
}

export type Opts = Record<string, string>;
export const PDF_MIME = "application/pdf";
export { stem } from "./names";

export async function qpdfOk(dir: string, args: string[], what: string) {
  const r = await runEngine("qpdf", args, { cwd: dir });
  if (r.code !== 0 && r.code !== 3)
    throw new PdfEngineError(
      `${what} impossible : ce PDF est abîmé ou écrit de façon inhabituelle. Passez-le d'abord dans « Réparer », puis recommencez.`,
    );
}

/** Petits travaux indépendants menés à plusieurs (`lanes`, trois d'ordinaire), résultats dans l'ordre. Une erreur arrête la suite et ressort une fois tout terminé. */
export async function mapLanes<I, O>(
  items: readonly I[],
  work: (item: I, i: number) => Promise<O>,
  count = 3,
): Promise<O[]> {
  const out: O[] = [];
  let next = 0;
  let failed = false;
  const lane = async () => {
    while (!failed && next < items.length) {
      const i = next++;
      try {
        out[i] = await work(items[i]!, i);
      } catch (e) {
        failed = true;
        throw e;
      }
    }
  };
  const lanes = await Promise.allSettled(Array.from({ length: count }, lane));
  const bad = lanes.find((l) => l.status === "rejected");
  if (bad) throw bad.reason;
  return out;
}

export async function pdfOut(
  dir: string,
  path: string,
  name: string,
  src: PreparedPdf | null,
  expect: Parameters<typeof checkPdf>[2] = {},
): Promise<Produced> {
  // Une copie de PDF d'archivage ou de facture électronique le reste, sinon c'est dit.
  const lost = src?.info.archive && path !== src.path && !(await keptArchive(dir, path, src.path));
  const checks = await checkPdf(dir, path, {
    sourceTextPages: src?.textPages ?? null,
    ...expect,
  });
  if (src?.info.active.signatures && path !== src.path)
    checks.push({
      label: "Signature numérique",
      status: "attention",
      detail: "Le document était signé : cette copie modifiée n'est plus couverte par sa signature. Gardez l'original.",
    });
  if (lost) checks.push(lostArchive(isInvoice(src.info)));
  return { name, path, mime: PDF_MIME, checks };
}

/** Ce qu'il faut dire des pages dont le texte n'est qu'une suite de signes sans sens. `read` : celles lues dans l'image. */
export function garbledNote(
  { garbledPages: pages, oddPages }: Pick<PreparedPdf["info"], "garbledPages" | "oddPages">,
  read: ReadonlySet<number> = new Set(pages),
): string[] {
  const seen = pages.filter((n) => read.has(n));
  const left = pages.length - seen.length;
  return [
    ...(seen.length
      ? [
          `Sur ${pluriel(seen.length, "page", "pages")}, ce PDF ne dit pas quelles lettres il montre (copié, son texte sort en signes sans sens) : elles ont été lues dans l'image par OCR. Relisez le texte et les chiffres avant de vous en servir.`,
        ]
      : []),
    ...(left
      ? [
          `Sur ${pluriel(left, "page", "pages")}, ce PDF ne dit pas quelles lettres il montre : le texte repris y est illisible. Divisez le document en morceaux de ${OCR_MAX_PAGES_PER_JOB} pages pour qu'elles soient lues dans l'image.`,
        ]
      : []),
    ...(oddPages.length
      ? [
          `Quelques passages ressortent en signes sans sens (${pageList(oddPages)}) : ce PDF ne dit pas quelles lettres il y montre. Recopiez-les depuis l'original.`,
        ]
      : []),
  ];
}

/** Refuse, avant de commencer, un document dont tous les mots ne tiendraient pas en mémoire une fois repris un par un. */
export function refuseTooManyWords(pages: string[], into: keyof typeof REBUILT_MAX_WORDS): void {
  let words = 0;
  for (const text of pages) words += text.match(/\S+/g)?.length ?? 0;
  const max = REBUILT_MAX_WORDS[into];
  if (words > max)
    throw new PdfEngineError(
      `Ce document contient ${words.toLocaleString("fr-FR")} mots, ${max.toLocaleString("fr-FR")} au plus en une fois : divisez-le avec « Diviser », puis convertissez chaque partie.`,
    );
}

export async function withPdfLib(
  dir: string,
  p: PreparedPdf,
  edit: (doc: PDFDocument) => Promise<void> | void,
): Promise<string> {
  let doc: PDFDocument;
  try {
    doc = await openFile(dir, p.path);
  } catch (e) {
    if (e instanceof PdfEngineError)
      throw new PdfEngineError(
        "Ce PDF est trop lourd à ouvrir dans l'éditeur : essayez d'abord « Compresser » ou « Réparer ».",
      );
    throw new PdfEngineError("Ce PDF a une structure que l'éditeur ne sait pas lire : essayez d'abord « Réparer ».");
  }
  if (tooManyAnnots(doc))
    throw new PdfEngineError("Ce PDF contient trop de liens et de notes : découpez-le, puis traitez chaque partie.");
  doc.getPages().forEach(ensureSize);
  try {
    await edit(doc);
  } catch (e) {
    if (e instanceof PdfEngineError) throw e;
    // pdf-lib se perd dans un arbre de pages tordu : son message, en anglais, n'aide personne.
    logged("altair-pdf-editeur", null)(e);
    throw new PdfEngineError(
      "Ce PDF est abîmé ou écrit de façon inhabituelle : passez-le d'abord dans « Réparer », puis recommencez.",
    );
  }
  // Vignettes rangées dans le fichier : elles montreraient encore la page d'avant, texte retiré compris.
  for (const page of doc.getPages()) page.node.delete(PDFName.of("Thumb"));
  // Ancien contenu d'une page réécrite, image retirée : plus rien ne les appelle, mais pdf-lib les réécrirait tels quels.
  // Polices, images et pages reprises sont d'abord écrites : jusque-là, rien ne les appelle encore.
  await doc.flush();
  await parMorceaux(swept(doc));
  const out = join(dir, `edit-${randomBytes(6).toString("hex")}.pdf`);
  // Un formulaire garde l'aspect de ses champs : pdf-lib redessinerait à sa façon ceux que personne n'a remplis.
  await writeFile(out, await enregistrerPdf(doc, { useObjectStreams: true, updateFieldAppearances: false }));
  return out;
}

/** Décode une image, déjà remise droite d'après son EXIF (tout format lu par @napi-rs/canvas) en contrôlant sa taille ; HEIC et TIFF passent d'abord par `photoPages`. */
export async function decodeImage(bytes: Uint8Array, name: string, format: RealFormat) {
  if (format === "heic" || format === "tiff")
    throw new PdfEngineError(
      `${name} : une image ${format.toUpperCase()} ne se lit pas ici. Passez-la d'abord dans « Images en PDF ».`,
    );
  // En-tête lu avant décodage (audit cyber CX-05) : une image « bombe » est refusée sans être ouverte.
  const head = readImageHeader(bytes);
  if (!head) throw new PdfEngineError(`${name} : image illisible.`);
  if (head.width > IMAGE_MAX_SIDE || head.height > IMAGE_MAX_SIDE || head.width * head.height > IMAGE_MAX_PIXELS)
    throw new PdfEngineError(
      `${name} : ${head.width} × ${head.height} px, trop grande (${IMAGE_MAX_SIDE} px de côté au plus).`,
    );
  const { loadImage } = await import("@napi-rs/canvas");
  let img;
  try {
    img = await loadImage(Buffer.from(format === "webp" ? webpAsStored(bytes) : bytes));
  } catch {
    throw new PdfEngineError(`${name} : image illisible.`);
  }
  if (img.width > IMAGE_MAX_SIDE || img.height > IMAGE_MAX_SIDE || img.width * img.height > IMAGE_MAX_PIXELS)
    throw new PdfEngineError(
      `${name} : ${img.width} × ${img.height} px, trop grande (${IMAGE_MAX_SIDE} px de côté au plus).`,
    );
  // Le décodeur ne redresse que les JPEG.
  const turn = format === "webp" || format === "png" ? blockOrientation(bytes) : 1;
  return turn === 1 ? img : uprightCanvas(img, turn, null);
}

const INSTALLED_LANGS = new Map<string, boolean>();
export async function assertLang(dir: string, lang: string) {
  if (!/^[a-z]{3}(\+[a-z]{3})*$/.test(lang)) throw new PdfEngineError("Langue inconnue.");
  if (!INSTALLED_LANGS.size) {
    const r = await runEngine("tesseract", ["--list-langs"], { cwd: dir });
    for (const l of (r.stdout.toString("utf8") + r.stderr).split("\n").slice(1))
      if (l.trim()) INSTALLED_LANGS.set(l.trim(), true);
  }
  const missing = lang.split("+").filter((l) => !INSTALLED_LANGS.has(l));
  if (missing.length) throw new PdfEngineError(`Langue non installée sur le serveur : ${missing.join(", ")}.`);
}

export interface OcrWord {
  text: string;
  conf: number;
  page: number;
  line: number;
  /** Cadre du mot en pixels de l'image lue. */
  box: { x: number; y: number; w: number; h: number };
  /** Nombre court lu seul, après la page. */
  alone?: true;
  /** Montant dont les milliers, devant lui, n'ont pas pu être lus. */
  headless?: true;
}

/** Sortie TSV de Tesseract → texte par lignes + mots avec confiance. Règle pure. */
export function parseTesseractTsv(tsv: string, page: number): { text: string; words: OcrWord[] } {
  const rows = tsv.split("\n").slice(1);
  const lines = new Map<string, string[]>();
  const words: OcrWord[] = [];
  const order: string[] = [];
  const read = rows.flatMap((r) => {
    const c = r.split("\t");
    const text = c.slice(11).join("\t").trim();
    return c.length >= 12 && c[0] === "5" && text ? [{ c, text }] : [];
  });
  // Un trait de tableau se lit « | » ou « [ », nettement plus haut que les mots : ce n'est pas du texte.
  const heights = read.map(({ c }) => Number(c[9])).sort((x, y) => x - y);
  const tall = 1.3 * (heights[heights.length >> 1] ?? 0);
  for (const { c, text } of read) {
    if (/^[|[\]]+$/.test(text) && Number(c[9]) > tall) continue;
    const key = `${c[2]}-${c[3]}-${c[4]}`;
    if (!lines.has(key)) {
      lines.set(key, []);
      order.push(key);
    }
    lines.get(key)!.push(text);
    words.push({
      text,
      conf: Math.round(Number(c[10])),
      page,
      line: order.indexOf(key) + 1,
      box: { x: Number(c[6]), y: Number(c[7]), w: Number(c[8]), h: Number(c[9]) },
    });
  }
  return { text: order.map((k) => lines.get(k)!.join(" ")).join("\n"), words };
}

/** Cadre lu sur la page remise à plat → cadre dans l'image d'origine. Règle pure. */
export function unbend(box: OcrWord["box"], bend: Bend, width: number, height: number): OcrWord["box"] {
  const at = (x: number, y: number) => bent(bend, x / width, y / height) * height;
  const [l, r, t, b] = [box.x, box.x + box.w, box.y, box.y + box.h];
  const [top, low] = [Math.min(at(l, t), at(r, t)), Math.max(at(l, b), at(r, b))];
  const y = Math.max(0, Math.floor(top));
  return { x: box.x, y, w: box.w, h: Math.min(height, Math.ceil(low)) - y };
}

/**
 * De deux lectures, la meilleure : chaque mot sûr compte pour, chaque mot douteux contre (une ligne coupée se lit deux fois).
 * Un nombre lu seul ne dit rien de la lecture de la page.
 */
export const merit = (words: OcrWord[]) =>
  words.reduce((n, w) => n + (/[\p{L}\d]{2}/u.test(w.text) && !w.alone ? Math.max(w.conf - 70, -20) : 0), 0);

/** Lecture d'une image telle quelle. `mode` : découpage de Tesseract, 3 = page entière par paragraphes, 11 = mots isolés. */
async function readAsIs(dir: string, img: string, lang: string, page: number, mode: "3" | "11" = "3") {
  const r = await runEngine("tesseract", [img, "stdout", "-l", lang, "--psm", mode, "tsv"], {
    cwd: dir,
    maxOutputBytes: 32 * 1024 * 1024,
  });
  if (r.code !== 0) throw new PdfEngineError("La lecture (OCR) a échoué sur cette image.");
  return parseTesseractTsv(r.stdout.toString("utf8"), page);
}

/** Quantités oubliées par la lecture `seen` d'une image, et retrouvées en les lisant une par une. */
export const forgottenFigures = (dir: string, img: string, page: number, seen: OcrWord[]) =>
  loneFigures(dir, img, seen, page).catch(logged("altair-pdf-chiffres", [] as OcrWord[]));

/**
 * Complète une lecture : `missed` cadres d'écriture sans mot sûr, `again` lit les mots un par un sans chercher de paragraphes.
 * Un mot trouvé rejoint la ligne qui est à sa hauteur. Règle pure, à la seconde lecture près.
 */
export async function withMissed(
  seen: { text: string; words: OcrWord[] },
  missed: OcrWord["box"][],
  again: () => Promise<{ words: OcrWord[] }>,
): Promise<{ text: string; words: OcrWord[] }> {
  if (!missed.length) return seen;
  const holds = (b: OcrWord["box"], a: OcrWord["box"]) => {
    const [x, y] = [a.x + a.w / 2, a.y + a.h / 2];
    return x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
  };
  const found = (await again()).words.filter(
    (w) => w.conf >= 60 && /[\p{L}\d]/u.test(w.text) && missed.some((m) => holds(m, w.box)),
  );
  if (!found.length) return seen;
  const words = seen.words.filter(
    (w) => w.conf >= 60 || !found.some((f) => holds(f.box, w.box) || holds(w.box, f.box)),
  );
  let next = Math.max(0, ...seen.words.map((w) => w.line));
  for (const f of found) {
    const middle = f.box.y + f.box.h / 2;
    const beside = words
      .filter((w) => middle > w.box.y && middle < w.box.y + w.box.h && w.box.h < 2.5 * f.box.h)
      .sort((a, b) => Math.abs(a.box.x - f.box.x) - Math.abs(b.box.x - f.box.x))[0];
    words.push({ ...f, line: beside ? beside.line : ++next });
  }
  const byLine = new Map<number, OcrWord[]>();
  for (const w of words) pushTo(byLine, w.line, w);
  const lines = [...byLine.values()].map((l) => l.sort((a, b) => a.box.x - b.box.x));
  // Une ligne entièrement retrouvée se range à sa hauteur, sans déplacer les autres (colonnes comprises).
  const old = lines.filter((l) => l[0]!.line <= Math.max(0, ...seen.words.map((w) => w.line)));
  for (const l of lines) {
    if (old.includes(l)) continue;
    const at = old.findIndex((o) => o[0]!.box.y > l[0]!.box.y);
    old.splice(at < 0 ? old.length : at, 0, l);
  }
  const placed = old.flatMap((l, i) => l.map((w) => ({ ...w, line: i + 1 })));
  return { text: old.map((l) => l.map((w) => w.text).join(" ")).join("\n"), words: placed };
}

export interface OcrRead {
  text: string;
  /** Mots, aux places de l'image reçue. */
  words: OcrWord[];
  /** Page déformée : mêmes mots, aux places de la page remise à plat. */
  level?: OcrWord[];
  /** Page déformée : mots de la lecture écartée, aux places de l'image reçue. */
  other?: OcrWord[];
}

/**
 * Texte et mots d'une image. Départager deux préparations d'une page oblige à les lire en entier : la lecture est gardée
 * dans le dossier du travail (effacé avec lui), et la page retenue n'est pas lue une seconde fois.
 * `complete` : ce que la lecture laisse de côté est relu mot à mot ; inutile à qui relit déjà toute la page ainsi.
 */
export async function ocrImageFile(
  dir: string,
  img: string,
  lang: string,
  page: number,
  mode: "3" | "11" = "3",
  complete = true,
): Promise<OcrRead> {
  if (mode !== "3") return readImage(dir, img, lang, page, mode, false);
  const { mtimeMs, size } = await stat(img);
  const key = createHash("sha256").update(JSON.stringify([img, mtimeMs, size, lang, complete]));
  const kept = join(dir, `lu-${key.digest("hex").slice(0, 32)}.json`);
  const before = await readFile(kept, "utf8").catch(() => null);
  if (!before) {
    const read = await readImage(dir, img, lang, page, mode, complete);
    await writeFile(kept, JSON.stringify(read));
    return read;
  }
  const read = JSON.parse(before) as OcrRead;
  for (const w of [...read.words, ...(read.level ?? []), ...(read.other ?? [])]) w.page = page;
  return read;
}

/** Une page déformée est lue aussi à plat, et la meilleure des deux lectures est rendue. */
async function readImage(
  dir: string,
  img: string,
  lang: string,
  page: number,
  mode: "3" | "11",
  complete: boolean,
): Promise<OcrRead> {
  const read = async (path: string) => {
    const seen = await readAsIs(dir, path, lang, page, mode);
    if (!complete) return seen;
    const more = await withMissed(seen, await missedIn(path, seen.words), () => readAsIs(dir, path, lang, page, "11"));
    const lone = await forgottenFigures(dir, path, page, more.words);
    return withMissed(
      more,
      lone.map((w) => w.box),
      async () => ({ words: lone }),
    );
  };
  const file = join(dir, `plat-${randomUUID()}.png`);
  const bend = await flattenFile(img, file).catch(logged("altair-pdf-plat", null));
  const plain = await (bend ? readAsIs(dir, img, lang, page, mode) : read(img));
  if (!bend) return plain;
  const flat = await read(file);
  await rm(file, { force: true });
  const { width, height } = readImageHeader(await readFile(img))!;
  const back = flat.words.map((w) => ({ ...w, box: unbend(w.box, bend, width, height) }));
  // À peu près à égalité, la page plate est la bonne : une ligne courbe se lit en morceaux, dont certains deux fois.
  return merit(flat.words) > 0.85 * merit(plain.words)
    ? { text: flat.text, words: back, level: flat.words, other: plain.words }
    : { ...plain, other: back };
}

/**
 * Image posée sur un canevas à fond blanc, prête à être lue ou incorporée, tournée selon `orientation` (code EXIF : 1
 * droite, 3 demi-tour, 6 et 8 quarts de tour, 2, 4, 5 et 7 en miroir). `ground` : `null` garde la transparence.
 */
export async function uprightCanvas(
  img: { width: number; height: number },
  orientation: number,
  ground: string | null = "#fff",
) {
  const { createCanvas } = await import("@napi-rs/canvas");
  const { width: w, height: h } = img;
  const side = orientation >= 5;
  const c = createCanvas(side ? h : w, side ? w : h);
  const g = c.getContext("2d");
  if (ground) {
    g.fillStyle = ground;
    g.fillRect(0, 0, c.width, c.height);
  }
  const m = {
    2: [-1, 0, 0, 1, w, 0],
    3: [-1, 0, 0, -1, w, h],
    4: [1, 0, 0, -1, 0, h],
    5: [0, 1, 1, 0, 0, 0],
    6: [0, 1, -1, 0, h, 0],
    7: [0, -1, -1, 0, h, w],
    8: [0, -1, 1, 0, 0, w],
  }[orientation] ?? [1, 0, 0, 1, 0, 0];
  g.setTransform(m[0]!, m[1]!, m[2]!, m[3]!, m[4]!, m[5]!);
  g.drawImage(img as never, 0, 0);
  return c;
}

/** Image rangée dans un document : son objet et sa taille en points d'image. */
export interface EmbeddedImage {
  ref: PDFRef;
  width: number;
  height: number;
}

/**
 * Incorpore une image dans un PDF. `turn` : quart de tour à appliquer au dessin pour la voir droite (photo de téléphone) ;
 * le JPEG d'origine est alors gardé tel quel, sans perte. `upright` : pixels redressés, pour un placement sans rotation.
 * `cut` : image reçue incomplète, seule sa partie lisible est posée.
 */
export async function embedImage(
  doc: PDFDocument,
  dir: string,
  f: InputFile,
  i: number,
  upright = false,
): Promise<{ image: EmbeddedImage; turn: number; cut?: boolean }> {
  const file = await prepareFile(dir, i, f);
  if (!isImageFormat(file.format)) throw new PdfEngineError(`${f.name} n'est pas une image.`);
  const img = await decodeImage(f.bytes, f.name, file.format);
  const exif = file.format === "jpeg" ? jpegOrientation(f.bytes) : 1;
  if (file.format === "jpeg" && (exif === 1 || (!upright && [3, 6, 8].includes(exif))))
    return { image: await doc.embedJpg(cleanJpeg(f.bytes)), turn: { 1: 0, 3: 180, 6: 270, 8: 90 }[exif]! };
  // `decodeImage` rend déjà l'image droite.
  if (file.format === "jpeg")
    return { image: await doc.embedJpg(await (await uprightCanvas(img, 1)).encode("jpeg", 92)), turn: 0 };
  // Pixels rangés tels quels : dix fois plus vite que le décodeur PNG de pdf-lib, qui tourne sans fin sur un PNG coupé.
  const { width, height } = img;
  const cut = file.format === "png" && !(await completePng(f.bytes));
  return { image: { ref: await embedPixels(doc, await pixelsOf(img), width, height), width, height }, turn: 0, cut };
}

/**
 * Pages d'un TIFF lues ici même : fond transparent, gris ou couleurs de 16 bits, image en carreaux, noir et blanc
 * inversés, que le lecteur de Tesseract refuse ou rend mal. `null` : une page au moins est à lui confier.
 */
async function tiffImages(f: InputFile): Promise<InputFile[] | null> {
  const pages = tiffPlan(f.bytes);
  if (!pages) return null;
  const { createCanvas, ImageData } = await import("@napi-rs/canvas");
  const out: InputFile[] = [];
  for (const [k, page] of pages.entries()) {
    if (page.width > IMAGE_MAX_SIDE || page.height > IMAGE_MAX_SIDE)
      throw new PdfEngineError(
        `${f.name} : ${page.width} × ${page.height} px, trop grande (${IMAGE_MAX_SIDE} px de côté au plus).`,
      );
    const pixels = await parMorceaux(tiffPixels(f.bytes, page)).catch(() => null);
    if (!pixels) return null;
    const c = createCanvas(page.width, page.height);
    c.getContext("2d").putImageData(new ImageData(pixels, page.width, page.height), 0, 0);
    const upright = page.orientation === 1 ? c : await uprightCanvas(c, page.orientation, null);
    out.push({
      name: pages.length > 1 ? `${f.name} (page ${k + 1})` : f.name,
      bytes: new Uint8Array(await upright.encode("png")),
    });
    // Toiles rendues tout de suite, sans attendre le ramasse-miettes.
    for (const x of [c, upright]) x.width = x.height = 1;
  }
  return out;
}

/**
 * Pages d'une image TIFF (télécopie, scanner), chacune en PNG. Le lecteur TIFF de Tesseract tourne dans un programme
 * limité en mémoire et en temps, à l'écart d'ALTAIR ; Poppler en ressort ensuite les images, sans perte.
 */
async function tiffPages(dir: string, i: number, f: InputFile): Promise<InputFile[]> {
  const file = await prepareFile(dir, i, f);
  const count = tiffDirs(f.bytes).length;
  if (count > TIFF_MAX_PAGES) throw new PdfEngineError(`${f.name} : ${count} pages, ${TIFF_MAX_PAGES} au plus.`);
  const own = await tiffImages(f);
  if (own) return own;
  const why = unreadableTiff(f.bytes);
  if (why)
    throw new PdfEngineError(
      `${f.name} : image TIFF ${why === "transparente" ? "à fond transparent" : "en gris 16 bits"}, un format que le serveur ne sait pas lire. Enregistrez-la en PNG ou en JPEG, puis recommencez.`,
    );
  // Une suite de pages mal fermée n'est jamais donnée telle quelle : le lecteur la suivrait sans fin.
  const ended = endedTiff(f.bytes);
  if (ended !== f.bytes) await writeFile(file.path, ended);
  const base = join(dir, `tiff-${i}`);
  // Lecture « une seule ligne » : la plus rapide, son texte n'est pas utilisé.
  const r = await runEngine("tesseract", [file.path, base, "-l", "eng", "--psm", "7", "pdf"], { cwd: dir });
  const info = r.code === 0 ? await runEngine("pdfinfo", [`${base}.pdf`], { cwd: dir }) : null;
  const pages = Number(/^Pages:\s+(\d+)/m.exec(info?.stdout.toString("utf8") ?? "")?.[1] ?? 0);
  if (!pages) throw new PdfEngineError(`${f.name} : image TIFF illisible.`);
  if (pages > TIFF_MAX_PAGES) throw new PdfEngineError(`${f.name} : ${pages} pages, ${TIFF_MAX_PAGES} au plus.`);
  await runEngine("pdfimages", ["-q", "-png", `${base}.pdf`, `${base}-p`], { cwd: dir });
  const files = await listFiles(dir, `tiff-${i}-p`);
  if (files.length !== pages) throw new PdfEngineError(`${f.name} : une page de l'image TIFF n'a pas pu être lue.`);
  const out: InputFile[] = [];
  for (const [k, path] of files.entries())
    out.push({ name: pages > 1 ? `${f.name} (page ${k + 1})` : f.name, bytes: await readFile(path) });
  return out;
}

/**
 * Photos d'un fichier HEIC (iPhone), en JPEG. libheif tourne dans un programme limité en mémoire et en temps, et remet
 * la photo droite : la consigne d'orientation recopiée à côté, comme l'auteur et le lieu, est retirée.
 */
async function heicPhotos(dir: string, i: number, f: InputFile): Promise<InputFile[]> {
  const file = await prepareFile(dir, i, f);
  await runEngine("heif-convert", ["-q", "92", file.path, join(dir, `heic-${i}-p.jpg`)], { cwd: dir });
  const files = await listFiles(dir, `heic-${i}-p`);
  if (!files.length) throw new PdfEngineError(`${f.name} : photo HEIC illisible.`);
  if (files.length > TIFF_MAX_PAGES)
    throw new PdfEngineError(`${f.name} : ${files.length} photos, ${TIFF_MAX_PAGES} au plus.`);
  const out: InputFile[] = [];
  for (const [k, path] of files.entries())
    out.push({
      name: files.length > 1 ? `${f.name} (photo ${k + 1})` : f.name,
      bytes: cleanJpeg(await readFile(path)),
    });
  return out;
}

/** Image telle que les outils savent la poser ou la lire : TIFF et HEIC convertis, les autres laissées telles quelles. */
export async function photoPages(dir: string, i: number, f: InputFile): Promise<InputFile[]> {
  const format = sniffFormat(f.bytes.subarray(0, 2048));
  return format === "tiff" ? tiffPages(dir, i, f) : format === "heic" ? heicPhotos(dir, i, f) : [f];
}

/** Normalise une image d'entrée pour Tesseract : photo de téléphone redressée, WebP, GIF, AVIF et BMP décodés. */
export async function imageForOcr(dir: string, f: InputFile, i: number): Promise<string> {
  const file = await prepareFile(dir, i, f);
  const turn = file.format === "jpeg" ? jpegOrientation(f.bytes) : blockOrientation(f.bytes);
  if ((file.format === "png" || file.format === "jpeg") && turn === 1) return file.path;
  const c = await uprightCanvas(await decodeImage(f.bytes, f.name, file.format), 1);
  const out = join(dir, `ocr-entree-${i}.png`);
  await writeFile(out, await c.encode("png"));
  return out;
}

/** Réponse de `tesseract --psm 0` : quart de tour à appliquer, seulement si la détection est sûre. Règle pure. */
export function parseOsd(out: string): 0 | 90 | 180 | 270 {
  const rot = Number(/^Rotate:\s*(\d+)/m.exec(out)?.[1] ?? 0);
  const conf = Number(/^Orientation confidence:\s*([\d.]+)/m.exec(out)?.[1] ?? 0);
  return conf >= 2 && (rot === 90 || rot === 180 || rot === 270) ? rot : 0;
}

/** Valeur de la lecture d'une image, une fois à plat : départage deux préparations de la même page. */
async function worth(dir: string, path: string): Promise<number> {
  return Math.max(0, merit((await ocrImageFile(dir, path, "fra+eng", 1)).words));
}

export interface UprightImage {
  path: string;
  /** Quart de tour appliqué, sens horaire. */
  turn: 0 | 90 | 180 | 270;
  /** Inclinaison de la page de départ, sens horaire : l'image a d'abord été redressée d'autant, et agrandie pour ne rien couper. */
  tilt: number;
}

/**
 * Page scannée de travers : image remise droite pour la lecture. Photo prise avec une ombre : éclairage aplani si elle se lit
 * mieux ainsi. Page penchée : redressée si elle se lit mieux ainsi. `added` : cette lecture s'ajoute à celle de la page telle
 * quelle, inutile alors de les comparer. `slight` : une pente que la lecture supporte est redressée aussi, pour les tableaux.
 */
export async function uprightForOcr(
  dir: string,
  path: string,
  { added = false, slight = false } = {},
): Promise<UprightImage> {
  const img = await loadImageSafe(await readFile(path)).catch(() => null);
  const tilt = img ? tiltOfImage(img) : 0;
  const flat = path.replace(/\.[a-z]+$/i, "-redresse.png");
  const little = img && !tilt && slight ? slightTilt(img) : 0;
  if (img && little) {
    await writeFile(flat, await straighten(img, little).encode("png"));
    return { ...(await quarterTurned(dir, flat)), tilt: little };
  }
  if (!img || !tilt) return { ...(await quarterTurned(dir, path)), tilt: 0 };
  const straight = straighten(img, tilt);
  await writeFile(flat, await straight.encode("png"));
  // Encore gondolée une fois redressée : ses lignes ne penchent pas toutes pareil, la mise à plat s'en charge mieux.
  if (!added && Math.abs(tilt) <= 6 && (await flattenFile(flat, null).catch(logged("altair-pdf-plat", null))))
    return { ...(await quarterTurned(dir, path)), tilt: 0 };
  const level = await quarterTurned(dir, flat);
  // Bien droite une fois redressée. Tesseract lit autant de mots sur la page penchée : les comparer gardait un tableau dont
  // les montants passent d'une ligne à l'autre.
  if (added || (slight && !slightTilt(straight))) return { ...level, tilt };
  const plain = await quarterTurned(dir, path);
  const better = (await worth(dir, level.path)) > (await worth(dir, plain.path));
  return better ? { ...level, tilt } : { ...plain, tilt: 0 };
}

/** De combien la lecture des traits seuls doit être meilleure pour être retenue. */
const LAST_RESORT = 2;
/** À peu près à égalité, la page éclaircie est la bonne : dans l'ombre, les filets donnent des mots inventés. */
const EVENED = 0.85;

async function quarterTurned(dir: string, path: string): Promise<Omit<UprightImage, "tilt">> {
  const even = await evenLight(path);
  const osd = [even[0] ?? path, "stdout", "--psm", "0", "-l", "osd"];
  const r = await runEngine("tesseract", osd, { cwd: dir }).catch(() => null);
  const turn = r ? parseOsd(r.stdout.toString("utf8") + r.stderr) : 0;
  const plain = await turned(path, turn);
  if (!even.length) return plain;
  let best = { ...plain, worth: await worth(dir, plain.path) };
  const strokes = await strokesOnly(path);
  for (const e of strokes ? [...even, strokes] : even) {
    const clear = await turned(e, turn);
    const value = clear.turn === plain.turn ? await worth(dir, clear.path) : 0;
    // Les traits seuls sortent un mot de l'ombre, mais rongent les chiffres (un 8 devient 3) : en dernier recours seulement.
    if (value > best.worth * (e === strokes ? LAST_RESORT : EVENED)) best = { ...clear, worth: value };
  }
  return { path: best.path, turn: best.turn };
}

async function turned(path: string, turn: 0 | 90 | 180 | 270): Promise<{ path: string; turn: 0 | 90 | 180 | 270 }> {
  if (!turn) return { path, turn: 0 };
  const img = await loadImageSafe(await readFile(path)).catch(() => null);
  if (!img) return { path, turn: 0 };
  const c = await uprightCanvas(img, { 90: 6, 180: 3, 270: 8 }[turn]);
  const out = path.replace(/\.[a-z]+$/i, "-droit.png");
  await writeFile(out, await c.encode("png"));
  return { path: out, turn };
}

/** Définition la plus fine, jusqu'à `want`, dont l'image reste sous les plafonds. Taille de page en points. Règle pure. */
export function cappedDpi(width: number, height: number, want: number): number {
  const bySide = (RENDER_MAX_SIDE * 72) / Math.max(width, height);
  const byArea = 72 * Math.sqrt(RENDER_MAX_PIXELS / (width * height));
  return Math.max(10, Math.floor(Math.min(want, bySide, byArea)));
}

/** Définition de rendu d'une page : `want` points par pouce, moins pour une très grande page (affiche, plan). */
export async function renderDpi(dir: string, path: string, page: number, want: number): Promise<number> {
  const r = await runEngine("pdfinfo", ["-f", String(page), "-l", String(page), path], { cwd: dir });
  const m = /^Page\s+\d+\s+size:\s+([\d.]+)\s+x\s+([\d.]+)/m.exec(r.stdout.toString("utf8"));
  return m ? cappedDpi(Number(m[1]), Number(m[2]), want) : want;
}

/** Page d'un PDF en image à 300 ppp (moins si elle est immense), telle qu'affichée. */
export async function pageImage(dir: string, p: PreparedPdf, page: number): Promise<string> {
  const dpi = await renderDpi(dir, p.viewPath, page, 300);
  const image = await renderPage(dir, p.viewPath, page, dpi, true);
  if (!image) throw new PdfEngineError(`La page ${page} n'a pas pu être lue.`);
  const path = join(dir, `ocr-${page}.png`);
  await writeWorkPng(path, image, dpi);
  return path;
}

/**
 * Images de travail `<nom>.png` et `<nom>-….png` effacées dès qu'elles sont lues : le dossier de travail est en mémoire,
 * et un scan de 60 pages y laissait plus d'un gigaoctet.
 */
export async function eraseImages(dir: string, name: string): Promise<void> {
  for (const f of await readdir(dir))
    if (f.endsWith(".png") && (f === `${name}.png` || f.startsWith(`${name}-`)))
      await rm(join(dir, f), { force: true });
}

/** Même image, remise droite si la page est scannée de travers, et sans les traits de ses tableaux ; `seen` les a encore. */
export async function pageForOcr(dir: string, p: PreparedPdf, page: number): Promise<UprightImage & { seen: string }> {
  return readyForOcr(dir, await pageImage(dir, p, page), 300);
}

/** Même préparation pour une photo ou une image seule. `dpi` : 0 si sa définition n'est pas connue, celle d'une page A4 est alors prise. */
export async function readyForOcr(dir: string, image: string, dpi: number): Promise<UprightImage & { seen: string }> {
  const upright = await uprightForOcr(dir, image, { slight: true });
  const img = await loadImageSafe(await readFile(upright.path));
  const bare = await withoutRules(img, dpi || Math.max(img.width, img.height) / 11.7).catch(
    logged("altair-pdf-traits", null),
  );
  if (!bare) return { ...upright, seen: upright.path };
  const path = image.replace(/\.[a-z]+$/i, "-sans-traits.png");
  await writeFile(path, await bare.encode("png"));
  return { ...upright, path, seen: upright.path };
}

/** Entrées d'un objet rangées en lui, listes comprises : une action peut être écrite dans son lien, son signet ou la précédente. */
export function* innerDicts(o: PDFObject, depth = 0): Generator<PDFDict> {
  // Au-delà, ce n'est plus un document ordinaire : le contrôle final refuse le fichier s'il reste un script.
  if (depth > 60) return;
  if (o instanceof PDFStream) yield* innerDicts(o.dict, depth);
  else if (o instanceof PDFArray) for (const v of o.asArray()) yield* innerDicts(v, depth + 1);
  else if (o instanceof PDFDict) {
    yield o;
    for (const v of o.values()) yield* innerDicts(v, depth + 1);
  }
}

/** Fiche d'un document : auteur, logiciel, dates. */
const INFO_KEYS = [
  "Author",
  "Creator",
  "Producer",
  "CreationDate",
  "ModDate",
  "Title",
  "Subject",
  "Keywords",
  "Company",
];
/** Traces laissées ailleurs que dans la fiche : date de reprise, fiche et chemin d'un PDF inséré, logiciel d'un calque. */
const TRACES = ["PieceInfo", "LastModified", "PTEX.InfoDict", "PTEX.FileName", "CreatorInfo"];

export function stripMetadata(doc: PDFDocument): void {
  // Certificats gardés à côté des signatures (noms compris) : cette réécriture les a déjà rendues caduques.
  for (const k of ["Metadata", "DSS"]) doc.catalog.delete(PDFName.of(k));
  // Pages, mais aussi photos, polices et dessins : une image garde souvent l'auteur et le logiciel de sa retouche.
  for (const [, o] of doc.context.enumerateIndirectObjects()) {
    for (const d of innerDicts(o)) {
      for (const k of TRACES) d.delete(PDFName.of(k));
      // Une page insérée ou numérisée garde parfois la fiche de son document d'origine.
      if (d.has(PDFName.of("Producer"))) for (const k of INFO_KEYS) d.delete(PDFName.of(k));
      if (doc.context.lookup(d.get(PDFName.of("Metadata"))) instanceof PDFStream) d.delete(PDFName.of("Metadata"));
    }
  }
  cleanPhotos(doc);
  // Notes et surlignages : le nom de leur auteur et leurs dates. Le « T » d'un champ de formulaire est son nom à lui.
  for (const page of doc.getPages()) {
    const annots = doc.context.lookup(page.node.get(PDFName.of("Annots")));
    for (const raw of annots instanceof PDFArray ? annots.asArray() : []) {
      const a = doc.context.lookup(raw);
      if (!(a instanceof PDFDict)) continue;
      const field = doc.context.lookup(a.get(PDFName.of("Subtype"))) === PDFName.of("Widget");
      for (const k of [...(field ? [] : ["T"]), "CreationDate", "M"]) a.delete(PDFName.of(k));
    }
  }
  // Dictionnaire Info (auteur, logiciel, dates…) vidé ; la réécriture par qpdf retire ensuite les objets orphelins.
  const info = (doc as unknown as { getInfoDict(): PDFDict }).getInfoDict();
  for (const k of info.keys()) info.delete(k);
}

/** Réécriture par qpdf : seuls les objets encore utilisés sont gardés (scripts ou métadonnées détachés disparus). */
export async function rewriteClean(dir: string, src: string): Promise<string> {
  const out = join(dir, `propre-${randomBytes(6).toString("hex")}.pdf`);
  await qpdfOk(dir, [src, "--object-streams=generate", "--remove-unreferenced-resources=yes", out], "Nettoyage");
  return out;
}
