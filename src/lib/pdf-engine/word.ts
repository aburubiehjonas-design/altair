/**
 * AltairPDF, « PDF en Word » facile à modifier : paragraphes, titres, vrais tableaux et images (chantier 20, tour 10).
 * Serveur seulement. La mise en page à l'identique (cadres fixes) reste dans `office.ts`, au choix de l'utilisateur.
 */
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { openPdf } from "./open-pdf";
import { logged } from "@/lib/fallback";
import { parMorceaux } from "@/lib/files/par-morceaux";
import { loadImageSafe } from "@/lib/images/safe-image";
import { longDocx, type Repeated, type Item, type Section } from "./docx";
import { PdfEngineError, reportStep, runEngine } from "./exec";
import { assertLang, eraseImages, ocrImageFile, pageForOcr, qpdfOk, type OcrWord } from "./helpers";
import { OCR_MAX_PAGES_PER_JOB } from "./limits";
import { FULL_PAGE, listImages, type PageImage } from "./page-objects";
import { pageByPage } from "./page-by-page";
import { rasterRgba, renderPage, renderPages, type Raster } from "./page-raster";
import { centered, pageView } from "./geometry";
import { straightSize, tiltedSize } from "./skew";
import type { PreparedPdf } from "./prepare";
import { RULES_DPI, pageRules, ruledTables, tooVast, type Rules } from "./ruled";
import { searchableScans } from "./hidden-layer";
import { inkOf } from "./ink";
import { drawnWords, findDrawings, labelledBoxes, plainTable } from "./drawings";
import type { PlacedWord } from "./rows";
import { certainWords, scanLayout } from "./scan-words";
import { textFreeCopy } from "./text-edit";
import { linksIn } from "./page-links";
import { uprightText } from "./upright";
import { flowPages, loneFoot, spareRoom, takeBand } from "./word-flow";
import {
  bareLines,
  gatherSigns,
  signedNumbers,
  lettersDrawn,
  looseTables,
  markedWords,
  paperOf,
  parseStyles,
  type PlacedImage,
  type WordPage,
} from "./word-layout";
import { pageItems } from "./word-page";
import { backdropsOnly, isBackdrop, withoutBackdrop } from "./backdrop";
import { enregistrerPdf } from "@/lib/documents/enregistrer-pdf";

const ZOOM = 3;
const IMAGE_DPI = 200;
/** Images reprises au plus dans un document : au-delà, un motif répété à chaque page remplirait la mémoire. */
const MAX_IMAGES = 400;
const BATCH = 20;
/** Définition où se mesurent la couleur et la graisse d'un texte scanné. */
export const SCAN_DPI = 200;

type Where = PageImage & { page: number };

/** Images de chaque page, avec leur cadre en fractions de la page. Vide si le document ne se laisse pas lire. */
async function imagesOf(path: string): Promise<Where[]> {
  const bytes = await readFile(path);
  const doc = await openPdf(bytes, { updateMetadata: false }).catch(() => null);
  if (!doc) return [];
  const found: Where[] = [];
  for (const [i, page] of doc.getPages().entries()) {
    try {
      found.push(...listImages(page).map((m) => ({ ...m, page: i + 1 })));
    } catch {
      // Page dont le dessin ne se lit pas : ses images manquent, son texte reste.
    }
    // Les autres personnes sont servies entre deux pages.
    await setImmediate();
  }
  return found;
}

/** Morceau d'une page rendue : l'image telle qu'elle se voit, rognée et avec sa transparence. */
async function crop(page: Raster, m: { x: number; y: number; w: number; h: number }, scan = false) {
  const { createCanvas, ImageData } = await import("@napi-rs/canvas");
  const x = Math.max(0, Math.round(m.x * page.width));
  const y = Math.max(0, Math.round(m.y * page.height));
  const w = Math.min(page.width - x, Math.round(m.w * page.width));
  const h = Math.min(page.height - y, Math.round(m.h * page.height));
  if (w < 2 || h < 2) return null;
  const row = page.width * page.per;
  const data = new Uint8Array(w * h * page.per);
  for (let r = 0; r < h; r++)
    data.set(page.data.subarray((y + r) * row + x * page.per, (y + r) * row + (x + w) * page.per), r * w * page.per);
  if (scan) {
    // Papier grisé d'un scan ramené au blanc de la page Word.
    const levels = data.filter((_, i) => i % 41 === 0).sort();
    const paper = Math.max(160, levels[Math.floor(levels.length * 0.6)] ?? 255) - 6;
    for (let i = 0; i < data.length; i++) data[i] = Math.min(255, (data[i]! * 255) / paper);
  }
  const c = createCanvas(w, h);
  c.getContext("2d").putImageData(new ImageData(rasterRgba({ width: w, height: h, per: page.per, data }), w, h), 0, 0);
  const png = await c.encode("png");
  // Un logo reste net en PNG ; une photo serait dix fois trop lourde.
  return png.length < 200_000
    ? { bytes: new Uint8Array(png), ext: "png" as const }
    : { bytes: new Uint8Array(await c.encode("jpeg", 88)), ext: "jpg" as const };
}

/** Part de blanc et uniformité d'un morceau de page (fractions), lues un pixel sur quelques-uns. */
export function toneOf(page: Raster, m: { x: number; y: number; w: number; h: number }) {
  const [x0, y0] = [Math.max(0, Math.round(m.x * page.width)), Math.max(0, Math.round(m.y * page.height))];
  const x1 = Math.min(page.width, Math.round((m.x + m.w) * page.width));
  const y1 = Math.min(page.height, Math.round((m.y + m.h) * page.height));
  const step = Math.max(1, Math.floor(Math.sqrt(((x1 - x0) * (y1 - y0)) / 4000)));
  let [low, high, white, count] = [255, 0, 0, 0];
  for (let y = y0; y < y1; y += step)
    for (let x = x0; x < x1; x += step) {
      const v = page.data[(y * page.width + x) * page.per + (page.per > 1 ? 1 : 0)]!;
      low = Math.min(low, v);
      high = Math.max(high, v);
      if (v > 244) white++;
      count++;
    }
  return { flat: count > 0 && high - low < 8, dark: low, white: count ? white / count : 0 };
}

/** Image à peine plus haute que la ligne de texte qu'elle porte, et presque aussi large : l'ombre d'un texte de PowerPoint. */
function hugsText(m: Where, page: WordPage, tight = false): boolean {
  const [x0, y0, x1, y1] = [m.x * page.w, m.y * page.h, (m.x + m.w) * page.w, (m.y + m.h) * page.h];
  const on = page.blocks.flat(2).filter((w) => w.x1 > x0 && w.x0 < x1 && w.y1 > y0 && w.y0 < y1);
  if (!on.length) return false;
  const tall = Math.max(...on.map((w) => w.y1 - w.y0));
  const wide = Math.min(x1, Math.max(...on.map((w) => w.x1))) - Math.max(x0, Math.min(...on.map((w) => w.x0)));
  return y1 - y0 < 2.6 * tall && (tight ? x1 - x0 - wide < 3.5 * tall : wide > 0.3 * (x1 - x0));
}

/**
 * Les deux côtés de l'image se fondent dans le papier : une ombre floue. La boîte d'un schéma a un bord ou un fond. Le haut et
 * le bas ne disent rien : l'ombre de la ligne voisine y déborde. Règle pure.
 */
export function fadesOut(page: Raster, m: { x: number; y: number; w: number; h: number }): boolean {
  const at = (v: number, most: number) => Math.min(most - 1, Math.max(0, Math.round(v * most)));
  const sides = [at(m.x, page.width), at(m.x + m.w, page.width)];
  let [light, count] = [0, 0];
  for (let y = at(m.y + 0.25 * m.h, page.height); y <= at(m.y + 0.75 * m.h, page.height); y++)
    for (const x of sides) {
      count++;
      if (page.data[(y * page.width + x) * page.per + (page.per > 1 ? 1 : 0)]! > 225) light++;
    }
  return light > 0.95 * count;
}
const cyOf = (w: PlacedWord) => (w.y0 + w.y1) / 2;

async function placeImages(dir: string, p: PreparedPdf, pages: WordPage[], scans: Set<number>) {
  /** Pages écrites qu'une image remplit : elle sera reprise derrière le texte, ou laissée. */
  const filled = new Set<number>();
  const shown = (await imagesOf(p.viewPath)).filter((m) => {
    const page = pages[m.page - 1];
    if (!page || m.w * page.w < 6 || m.h * page.h < 6) return false;
    // Fond de page, ou scan sous un texte déjà lu : il prendrait toute la page à lui seul.
    if (!page.blocks.length || m.w * m.h < FULL_PAGE) return true;
    if (!scans.has(m.page)) filled.add(m.page);
    return false;
  });
  const under = (m: Where) => {
    const page = pages[m.page - 1]!;
    return page.blocks.flat(2).some((w) => {
      const [x, y] = [(w.x0 + w.x1) / 2 / page.w, (w.y0 + w.y1) / 2 / page.h];
      return x > m.x && x < m.x + m.w && y > m.y && y < m.y + m.h;
    });
  };
  // Page scannée en une ou plusieurs bandes : son texte a été lu, l'image de ce texte ferait double emploi.
  const all = shown.filter((m) => !scans.has(m.page) || !under(m));
  const kept = all.slice(0, MAX_IMAGES);
  // Un texte posé sur une image est repris comme texte : l'image est alors prise sans lui.
  let bare = p.viewPath;
  if (kept.some(under)) {
    bare = join(dir, "word-sans-texte.pdf");
    await writeFile(bare, await textFreeCopy(dir, p.viewPath));
  }
  const same = new Map<string, Uint8Array>();
  const drawn: string[] = [];
  for (const n of [...new Set(kept.map((m) => m.page))]) {
    const render = await renderPage(dir, bare, n, IMAGE_DPI, false);
    if (!render) continue;
    const page = pages[n - 1]!;
    const isShadow = (m: Where, tight = false) =>
      !page.scan && hugsText(m, page, tight) && toneOf(render, m).white > 0.4 && (!tight || fadesOut(render, m));
    // Les ombres de trois lignes d'un menu se touchent : prises pour un schéma, elles emportaient leur texte dans une image.
    const [shadows, here] = [[] as Where[], [] as Where[]];
    for (const k of kept) if (k.page === n) (isShadow(k, true) ? shadows : here).push(k);
    const shade = (m: Where) => {
      const [x0, y0] = [m.x * page.w, m.y * page.h];
      (page.shadows ??= []).push({ x0, y0, x1: x0 + m.w * page.w, y1: y0 + m.h * page.h });
    };
    shadows.forEach(shade);
    const boxes = here.map((m) => ({
      x0: m.x * page.w,
      y0: m.y * page.h,
      x1: (m.x + m.w) * page.w,
      y1: (m.y + m.h) * page.h,
    }));
    const inSchema = new Set<Where>();
    const schemas = page.scan ? [] : labelledBoxes(boxes, page.blocks.flat(), page.w * page.h);
    const written = schemas.length ? await renderPage(dir, p.viewPath, n, IMAGE_DPI, false) : null;
    for (const { box, from, words } of written ? schemas : []) {
      const [w, h] = [box.x1 - box.x0, box.y1 - box.y0];
      const cut = await crop(written!, { x: box.x0 / page.w, y: box.y0 / page.h, w: w / page.w, h: h / page.h });
      if (!cut) continue;
      const alt = [...words].map((x) => x.text).join(" ");
      page.images.push({ x: box.x0, y: box.y0, w, h, ...cut, alt });
      drawn.push(alt);
      for (const i of from) inSchema.add(here[i]!);
      page.blocks = page.blocks
        .map((b) => b.map((l) => l.filter((x) => !words.has(x))).filter((l) => l.length))
        .filter((b) => b.length);
    }
    for (const m of here) {
      if (inSchema.has(m)) continue;
      // L'ombre d'un texte déjà repris le doublerait d'un fantôme gris ; un bandeau de couleur, lui, n'est pas blanc.
      if (isShadow(m)) {
        shade(m);
        continue;
      }
      const cut = await crop(render, m);
      if (!cut) continue;
      // Le logo répété sur chaque page n'est rangé qu'une fois.
      const key = createHash("sha256").update(cut.bytes).digest("hex");
      const bytes = same.get(key) ?? cut.bytes;
      same.set(key, bytes);
      page.images.push({
        x: m.x * page.w,
        y: m.y * page.h,
        w: m.w * page.w,
        h: m.h * page.h,
        bytes,
        ext: cut.ext,
      } satisfies PlacedImage);
    }
  }
  return { left: all.length - kept.length, drawn: drawn.join(" "), filled };
}

/** Définition d'un fond de page : assez pour l'imprimer, sans alourdir le document. */
const BACK_DPI = 150;

/**
 * Fonds de page repris derrière le texte (`page.back`). Rend de quoi effacer ces fonds d'une page rendue à `RULES_DPI` : un
 * trait ou un aplat de la photo n'est ni un tableau ni un encadré.
 */
async function takeBackdrops(dir: string, path: string, pages: WordPage[], filled: ReadonlySet<number>) {
  type Seen = Map<number, Raster>;
  const none = async (seen: Seen) => seen;
  const only = filled.size ? await backdropsOnly(dir, path, filled) : null;
  if (!only) return none;
  const same = new Map<string, NonNullable<WordPage["back"]>>();
  for (const [i, n] of only.pages.entries()) {
    reportStep(`Reprise du fond de page ${i + 1} sur ${only.pages.length}`);
    const [seen, back] = [
      await renderPage(dir, path, n, RULES_DPI, false),
      await renderPage(dir, only.path, n, RULES_DPI, false),
    ];
    const page = pages[n - 1]!;
    const over = [
      ...page.images.map((m) => ({ x0: m.x, y0: m.y, x1: m.x + m.w, y1: m.y + m.h })),
      ...(page.shadows ?? []),
    ];
    await setImmediate();
    if (!seen || !back || !isBackdrop(seen, back, RULES_DPI / 72, page.blocks.flat(2), over)) continue;
    const whole = await renderPage(dir, only.path, n, BACK_DPI, false);
    const cut = whole && (await crop(whole, { x: 0, y: 0, w: 1, h: 1 }));
    if (!cut) continue;
    // Le même décor sur chaque page n'est rangé qu'une fois.
    const key = createHash("sha256").update(cut.bytes).digest("hex");
    if (!same.has(key)) same.set(key, cut);
    page.back = same.get(key)!;
  }
  return async (seen: Seen): Promise<Seen> => {
    const runs = [...seen.keys()].filter((n) => pages[n - 1]?.back).map((n): [number, number] => [n, n]);
    if (!runs.length) return seen;
    const backs = await renderPages(dir, only.path, runs, RULES_DPI);
    const bare: Seen = new Map();
    for (const [n, image] of seen) {
      bare.set(n, withoutBackdrop(image, backs.get(n)));
      await setImmediate();
    }
    return bare;
  };
}

/** Couleur et épaisseur de trait d'une zone d'une page scannée, en points. */
export function lookAt(page: Raster | null, b: { x0: number; y0: number; x1: number; y1: number }) {
  const ink = page && inkOf(page, SCAN_DPI / 72, b);
  return ink ? { color: ink.color, stem: (ink.stem * 72) / SCAN_DPI } : null;
}

/**
 * Pages sans texte lues par OCR, et remises droites. Une page dont on ne tire presque rien (photo, page blanche) garde son
 * image.
 */
export async function readScans(dir: string, source: PreparedPdf, path: string, pages: { blocks: PlacedWord[][][] }[]) {
  const bare = pages.flatMap((p, i) => (p.blocks.length ? [] : [i + 1]));
  const words = new Map<number, ScanWords>();
  if (bare.length > OCR_MAX_PAGES_PER_JOB) {
    if (bare.length < pages.length) return { path, words };
    throw new PdfEngineError(
      `${bare.length} pages scannées à lire, ${OCR_MAX_PAGES_PER_JOB} au plus en une fois : divisez le document.`,
    );
  }
  if (bare.length) await assertLang(dir, "fra+eng");
  const turns: string[] = [];
  const leaning: Leaning[] = [];
  for (const [i, n] of bare.entries()) {
    reportStep(`Lecture de la page scannée ${i + 1} sur ${bare.length}`);
    const page = await pageForOcr(dir, { ...source, viewPath: path }, n);
    const read = await ocrImageFile(dir, page.path, "fra+eng", n);
    const { width, height } = await loadImageSafe(await readFile(page.path));
    await eraseImages(dir, `ocr-${n}`);
    if (read.words.filter((w) => w.conf >= 60 && /[\p{L}\d]{2}/u.test(w.text)).length < 3) continue;
    const cut = page.tilt ? sameSize(read.words, width, height, page.tilt) : null;
    words.set(n, cut ?? { width, list: read.words, grown: page.tilt !== 0 });
    if (page.tilt) leaning.push({ n, turn: page.turn, tilt: page.tilt, grown: !cut });
    else if (page.turn) turns.push(`--rotate=+${page.turn}:${n}`);
  }
  if (!turns.length && !leaning.length) return { path, words };
  const out = join(dir, "scans-droits.pdf");
  await qpdfOk(dir, [path, ...turns, out], "remettre droites les pages scannées");
  if (leaning.length) await levelPages(out, leaning);
  return { path: out, words };
}

/** Mots d'une page scannée, dans une image large de `width`. `grown` : la page redressée est plus grande que l'original. */
interface ScanWords {
  width: number;
  list: OcrWord[];
  grown?: boolean;
}

/**
 * Page redressée ramenée à son format de départ, quand aucun mot n'est dans les bords ajoutés : une feuille A4 un peu penchée
 * donnait une page de 606 points sur 850. `null` si un mot y perdrait. Règle pure.
 */
export function sameSize(list: OcrWord[], width: number, height: number, tilt: number): ScanWords | null {
  const { w, h } = straightSize(width, height, tilt);
  const [dx, dy] = [(width - w) / 2, (height - h) / 2];
  const fits = list.every(({ box: b }) => b.x >= dx && b.y >= dy && b.x + b.w <= dx + w && b.y + b.h <= dy + h);
  if (!fits || w <= 0 || h <= 0) return null;
  return { width: w, list: list.map((o) => ({ ...o, box: { ...o.box, x: o.box.x - dx, y: o.box.y - dy } })) };
}

interface Leaning {
  n: number;
  turn: number;
  tilt: number;
  grown: boolean;
}
/** Pages penchées, posées droites sur une page de même format, ou assez grande pour ne rien couper (`grown`). */
async function levelPages(path: string, pages: Leaning[]) {
  const doc = await openPdf(await readFile(path), { updateMetadata: false });
  for (const { n, turn, tilt, grown } of pages) {
    const page = doc.getPage(n - 1);
    const { box, rot, shown } = pageView(page);
    const side = turn === 90 || turn === 270;
    const [w, h] = side ? [shown.h, shown.w] : [shown.w, shown.h];
    const size = grown ? tiltedSize(w, h, tilt) : { w, h };
    const { x, y, width, height } = box;
    const whole = await doc.embedPage(page, { left: x, bottom: y, right: x + width, top: y + height });
    doc.removePage(n - 1);
    const level = doc.insertPage(n - 1, [size.w, size.h]);
    level.drawPage(whole, centered(size.w / 2, size.h / 2, { w: width, h: height }, tilt - rot - turn));
  }
  await writeFile(path, await enregistrerPdf(doc));
}

/** Dessins d'une page, hors de ses images et de ses tableaux tracés. Un graphique à quadrillage n'est pas un tableau. */
function drawingsOf(page: WordPage, rules: Rules | undefined, image: Raster, paper: string | null, scan: boolean) {
  const words = page.blocks.flat(2);
  const tables = rules ? ruledTables(words, rules) : [];
  const filled = tables.filter((g) => {
    const cells = g.rows.flatMap((r) => r.cells).filter((c) => c.start);
    return cells.filter((c) => c.words.length).length > 0.25 * cells.length;
  });
  const lined = new Set(tables.flatMap((g) => [...g.words]));
  const free = looseTables(
    words.filter((w) => !lined.has(w)),
    page.w,
  );
  const skip = [
    ...page.images.map((m) => ({ x0: m.x, y0: m.y, x1: m.x + m.w, y1: m.y + m.h })),
    ...(page.shadows ?? []),
    ...filled.map((g) => ({ x0: g.xs[0]!, y0: g.y0, x1: g.xs.at(-1)!, y1: g.y1 })),
    // Une ligne sur deux en gris : les fonds sont ceux des cases, pas un dessin.
    ...(scan ? [] : free.flatMap((g) => plainTable(image, RULES_DPI / 72, g) ?? [])),
  ];
  return findDrawings(image, RULES_DPI / 72, page.blocks.flat(), rules, skip, paper, scan ? 70 : undefined);
}

/**
 * Traits de chaque page, et ses dessins repris en images avec leurs étiquettes, qui quittent alors le texte courant.
 * `vast` : pages trop grandes pour cela, dont seul le texte est repris.
 */
async function takeDrawings(
  dir: string,
  path: string,
  pages: WordPage[],
  paper: (page: number) => string | null,
  scans: Set<number>,
  bare: (seen: Map<number, Raster>) => Promise<Map<number, Raster>>,
) {
  const rules = new Map<number, Rules>();
  const drawn: string[] = [];
  let drawings = 0;
  let vast = pages.length;
  for (let from = 1; from <= pages.length; from += BATCH) {
    reportStep(`Recherche des tableaux et des dessins, page ${from} sur ${pages.length}`);
    const seen = await bare(
      await renderPages(dir, path, [[from, Math.min(pages.length, from + BATCH - 1)]], RULES_DPI),
    );
    for (const [n, image] of seen) {
      // Une page très remplie demande un vingtième de seconde : les autres personnes sont servies avant la suivante (C13-198).
      await setImmediate();
      if (tooVast(image)) continue;
      vast--;
      const page = pages[n - 1]!;
      const words = page.blocks.flat(2);
      const all = pageRules(words, image, page.w, page.h);
      if (all) rules.set(n, all);
      const seenHere = words.length ? drawingsOf(page, all, image, paper(n), scans.has(n)) : null;
      page.panels = seenHere?.panels ?? [];
      const found = seenHere?.drawings ?? [];
      const sharp = found.length ? await renderPage(dir, path, n, IMAGE_DPI, false) : null;
      if (!sharp) continue;
      for (const b of found) {
        const at = { x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0 };
        const part = { x: at.x / page.w, y: at.y / page.h, w: at.w / page.w, h: at.h / page.h };
        const taken = drawnWords(words, [b]);
        // Bout du fond pâle d'une ligne de tableau : la couleur de la ligne le remplace.
        const beside = () => words.some((w) => cyOf(w) > b.y0 && cyOf(w) < b.y1);
        const tone = !page.scan && !taken.size && at.h < 40 ? toneOf(sharp, part) : null;
        if (tone?.flat && tone.dark > 150 && beside()) continue;
        const cut = await crop(sharp, part, page.scan);
        if (!cut) continue;
        const alt = [...taken].map((w) => w.text).join(" ");
        page.images.push({ ...at, ...cut, alt });
        drawn.push(alt);
        drawings++;
        page.blocks = page.blocks
          .map((x) => x.map((l) => l.filter((w) => !taken.has(w))).filter((l) => l.length))
          .filter((x) => x.length);
        const free = (x: number, y: number) => x < b.x0 || x > b.x1 || y < b.y0 || y > b.y1;
        const left = rules.get(n);
        if (left)
          rules.set(n, {
            across: left.across.filter((r) => free((r.from + r.to) / 2, r.at)),
            down: left.down.filter((r) => free(r.at, (r.from + r.to) / 2)),
            edges: left.edges?.filter((r) => free((r.from + r.to) / 2, r.at)),
          });
      }
    }
  }
  return { rules, drawings, drawn: drawn.join(" "), vast };
}

/**
 * Mots soulignés et barrés, lus sur la page rendue sans son texte. Toute page de texte est regardée : un trait court ou collé
 * aux lettres ne se voit pas dans les traits de la page entière.
 */
async function markWords(dir: string, path: string, pages: WordPage[]) {
  if (!pages.some((p) => !p.scan && p.blocks.length)) return;
  reportStep("Recherche des mots soulignés et barrés");
  const bare = join(dir, "word-traits.pdf");
  // Un soulignement perdu ne vaut pas de refuser tout le document.
  const copy = await textFreeCopy(dir, path).catch(logged("altair-pdf.traits-sous-les-mots", null));
  if (!copy) return;
  await writeFile(bare, copy);
  for (let from = 1; from <= pages.length; from += BATCH) {
    const seen = await renderPages(dir, bare, [[from, Math.min(pages.length, from + BATCH - 1)]], RULES_DPI);
    for (const [n, image] of seen) {
      const page = pages[n - 1]!;
      if (page.scan || !page.blocks.length || tooVast(image)) continue;
      const words = page.blocks.flat(2);
      if (!lettersDrawn(image, page.w, words)) page.marks = markedWords(words, bareLines(image, page.w, page.h));
      await setImmediate();
    }
  }
}

/** Marges communes aux pages d'une même taille : là où commence et finit vraiment le contenu. */
function marginOf(pages: WordPage[]): Section["margin"] {
  const [{ w, h }] = pages as [WordPage];
  const boxes = pages.flatMap((p) => [
    ...p.blocks.flat(2),
    ...p.images.map((m) => ({ x0: m.x, y0: m.y, x1: m.x + m.w, y1: m.y + m.h })),
  ]);
  const inside = (v: number, most: number) => Math.min(most, Math.max(8, v));
  if (!boxes.length) return { top: 36, right: 36, bottom: 36, left: 36 };
  const edge = (pick: (b: (typeof boxes)[number]) => number, by: (a: number, b: number) => number) =>
    boxes.reduce((m, b) => by(m, pick(b)), pick(boxes[0]!));
  const left = inside(edge((b) => b.x0, Math.min) - 2, w * 0.3);
  return {
    left,
    // Un texte aligné à gauche ne remplit pas ses lignes : la marge de droite n'est pas plus large que celle de gauche.
    right: Math.min(inside(w - edge((b) => b.x1, Math.max) - 2, w * 0.3), Math.max(left, 20)),
    top: inside(
      edge((b) => b.y0, Math.min),
      h * 0.3,
    ),
    bottom: Math.min(inside(h - edge((b) => b.y1, Math.max) - 12, h * 0.3), 30),
  };
}

const isBeside = (x: Item) => x.kind === "table" && !x.borders && x.rows.length === 1;

/** Écrit le document Word et rend son chemin, avec ce qu'il faut dire à l'utilisateur. */
export async function editableWord(
  dir: string,
  source: PreparedPdf,
  title: string,
): Promise<{
  file: string;
  /** Le même document, textes et espaces réduits à cette part de leur taille, ou en présentation simple. */
  again: (tight: number, simple?: boolean) => Promise<string>;
  /** Des colonnes y sont côte à côte. */
  beside: boolean;
  tables: number;
  images: number;
  left: number;
  drawings: number;
  drawn: string;
  vast: number;
  scans: number;
  read: string;
  /** Pages dont le texte invisible a été remplacé par une relecture de l'image. */
  reread: number[];
  /** Nombres suivis d'un exposant : [collé, séparé]. */
  signed: [string, string][];
}> {
  const upright = await uprightText(dir, source.viewPath);
  // Scan rendu cherchable : son texte invisible n'a ni taille ni graisse, l'image les donne. Elle est relue comme un scan simple.
  // Texte aux signes sans sens : lui aussi ne se lit que dans l'image.
  const layered = new Set([
    ...(await searchableScans(upright.path).catch(logged("altair-pdf-scans-cherchables", new Set<number>()))),
    ...source.info.garbledPages,
  ]);
  const bare = upright.pages.map((page, i) => (layered.has(i + 1) ? { ...page, blocks: [] } : page));
  const many = bare.filter((page) => !page.blocks.length).length > OCR_MAX_PAGES_PER_JOB;
  const scans = await readScans(dir, source, upright.path, many ? upright.pages : bare);
  const p = { ...source, viewPath: scans.path };
  const layout = upright.pages;
  const reread = [...layered].filter((n) => scans.words.has(n));
  const html = await runEngine(
    "pdftohtml",
    ["-xml", "-i", "-stdout", "-q", "-fontfullname", "-zoom", String(ZOOM), p.viewPath],
    { cwd: dir, maxOutputBytes: 512 * 1024 * 1024 },
  );
  const fonts: Parameters<typeof parseStyles>[2] = new Map();
  const styles = await pageByPage(html.stdout.toString("utf8"), (page) => parseStyles(page, ZOOM, fonts));
  const pages: WordPage[] = layout.map((l, i) => ({ ...l, zones: styles[i] ?? [], images: [] }));
  reportStep("Reprise des images");
  // Page tournée : Poppler donne la taille de la page droite, mais pose les mots dans la page affichée.
  const shown = await renderPages(dir, p.viewPath, [[1, pages.length]], 9);
  // Fond de couleur commun à toutes les pages : c'est la couleur du document, pas celle de chaque paragraphe.
  const papers = new Set(pages.map((_, i) => (scans.words.has(i + 1) ? null : paperOf(shown.get(i + 1)))));
  const paper = papers.size === 1 ? [...papers][0]! : null;
  for (const [n, r] of shown) {
    const page = pages[n - 1]!;
    if (r.width > r.height !== page.w > page.h) [page.w, page.h] = [page.h, page.w];
  }
  const read: string[] = [];
  for (const [n, words] of scans.words) {
    const page = pages[n - 1]!;
    const seen = await renderPage(dir, p.viewPath, n, SCAN_DPI, false);
    // Page agrandie pour ne rien couper : sa taille est celle de la page redressée, pas celle du fichier reçu.
    if (words.grown && seen) [page.w, page.h] = [(seen.width * 72) / SCAN_DPI, (seen.height * 72) / SCAN_DPI];
    const scale = page.w / words.width;
    Object.assign(
      page,
      scanLayout(certainWords(words.list, true), scale, (b) => lookAt(seen, b)),
      { scan: true },
    );
    read.push(...page.blocks.flat(2).map((w) => w.text));
  }
  const photographed = new Set(scans.words.keys());
  // Trop nombreuses, ou presque sans mot : leur texte est repris tel quel, et leurs dessins se cherchent dans l'image.
  for (const n of layered)
    if (!photographed.has(n) && pages[n - 1]?.blocks.length) {
      pages[n - 1]!.scan = true;
      photographed.add(n);
    }
  const { left, drawn: written, filled } = await placeImages(dir, p, pages, photographed);
  const bareOf = await takeBackdrops(dir, p.viewPath, pages, filled).catch(
    logged("altair-pdf-fonds", async (seen: Map<number, Raster>) => seen),
  );
  const { rules, drawings, drawn, vast } = await takeDrawings(
    dir,
    p.viewPath,
    pages,
    (n) => (pages[n - 1]?.back ? null : paperOf(shown.get(n))),
    photographed,
    bareOf,
  );

  const signed: [string, string][] = [];
  for (const page of pages) {
    if (page.scan) continue;
    page.blocks = gatherSigns(page.blocks);
    signed.push(...signedNumbers(page.blocks.flat(2)));
    await setImmediate();
  }
  await markWords(dir, p.viewPath, pages);
  const linked = await linksIn(dir, p.viewPath);
  if (linked.length === pages.length) pages.forEach((page, i) => (page.links = linked[i]!.links));

  const groups: { from: number; pages: WordPage[] }[] = [];
  pages.forEach((page, i) => {
    const last = groups.at(-1);
    const [a] = last?.pages ?? [];
    if (last && a && Math.abs(a.w - page.w) < 2 && Math.abs(a.h - page.h) < 2) last.pages.push(page);
    else groups.push({ from: i + 1, pages: [page] });
  });
  let tables = 0;
  const sections: Section[] = [];
  /** Les mêmes pages en présentation simple, si la première ne tient pas. */
  const plains: Section[] = [];
  let shift = 0;
  for (const g of groups) {
    const sides = marginOf(g.pages);
    const { w, h } = g.pages[0]!;
    const rulesAt = (i: number) => rules.get(g.from + i);
    const top = await parMorceaux(takeBand(g.pages, rulesAt, "top", g.from, pages.length));
    const bottom =
      pages.length === 1
        ? loneFoot(pages[0]!)
        : await parMorceaux(takeBand(g.pages, rulesAt, "bottom", g.from, pages.length));
    const margin = { ...marginOf(g.pages), left: sides.left, right: sides.right };
    const section: Section = { w, h, margin, pages: [] };
    const printed = bottom?.shift ?? top?.shift ?? shift;
    if (printed !== shift) section.start = Math.max(0, g.from + printed);
    const opensEven = (g.from + printed) % 2 === 0;
    const repeated = async (
      band: typeof top,
      edge: (b: { y0: number; y1: number }) => number,
    ): Promise<Repeated | undefined> => {
      if (!band) return undefined;
      const sides = band.other ? [band, band.other] : [band];
      const whole = { y0: Math.min(...sides.map((b) => b.y0)), y1: Math.max(...sides.map((b) => b.y1)) };
      const itemsOf = async (b: { page: WordPage; from: number }) => {
        const n = g.from + b.from;
        const image = (await bareOf(await renderPages(dir, p.viewPath, [[n, n]], RULES_DPI))).get(n);
        const seen = image && { image, scale: RULES_DPI / 72, paper: b.page.back ? null : paper };
        const items = pageItems(b.page, rules.get(n), seen, { ...margin, top: whole.y0 });
        return items.map((x) => (x.kind === "para" ? { ...x, title: 0 as const } : x));
      };
      const [one, two] = [await itemsOf(band), band.other && (await itemsOf(band.other))];
      const oneIsEven = opensEven === (band.from % 2 === 0);
      return {
        items: two && oneIsEven ? two : one,
        ...(two ? { even: oneIsEven ? one : two } : {}),
        edge: edge(whole),
        cover: band.cover,
      };
    };
    section.opensEven = opensEven;
    section.top = await repeated(top, (b) => b.y0);
    section.bottom = await repeated(bottom, (b) => Math.max(0, h - b.y1));
    shift = printed;
    const plain: Section = { ...section, pages: [] };
    for (let at = 0; at < g.pages.length; at += BATCH) {
      const part = g.pages.slice(at, at + BATCH);
      const first = g.from + at;
      reportStep(`Paragraphes et tableaux, page ${first} sur ${pages.length}`);
      const seen = await bareOf(await renderPages(dir, p.viewPath, [[first, first + part.length - 1]], RULES_DPI));
      for (const [i, page] of part.entries()) {
        await setImmediate();
        const image = seen.get(first + i);
        const seenAs = image && { image, scale: RULES_DPI / 72, paper: page.back ? null : paper };
        const items = pageItems(page, rules.get(first + i), seenAs, margin);
        tables += items.filter((x) => x.kind === "table" && x.rows.length > 1).length;
        section.pages.push(items);
        await setImmediate();
        plain.pages.push(pageItems(page, rules.get(first + i), seenAs, margin, true));
      }
    }
    const ends = g.pages.map((page) =>
      Math.max(0, ...page.blocks.flat(2).map((x) => x.y1), ...page.images.map((m) => m.y + m.h)),
    );
    // Le texte s'arrête au pied, ou à la marge.
    const floor = h - Math.max(margin.bottom, bottom ? h - bottom.y0 : 0);
    for (const one of [section, plain]) {
      // Des fonds différents tiennent chacun à leur page : le texte n'y passe pas de l'une à l'autre.
      const backs = g.pages.map((page) => page.back ?? null);
      const common = backs.every((b) => b === backs[0]);
      const flow = common ? flowPages(one.pages, ends, h) : { pages: one.pages, joined: 0 };
      if (backs.some(Boolean)) one.backs = common ? backs.slice(0, 1) : backs;
      one.pages = flow.pages;
      // Le texte s'arrête où il s'arrêtait : les lignes ajoutées passent d'elles-mêmes à la page suivante.
      if (flow.joined) one.margin = { ...margin, bottom: Math.max(8, h - Math.max(...ends) - 6) };
      else one.pages.forEach((items, i) => spareRoom(items, floor - ends[i]!, 0.05 * h));
    }
    sections.push(section);
    plains.push(plain);
  }
  const file = join(dir, "document.docx");
  await writeFile(file, await longDocx(sections, title, paper));
  const again = async (tight: number, simple = false) => {
    const path = join(dir, `document-${simple ? "simple" : Math.round(tight * 100)}.docx`);
    await writeFile(path, await longDocx(simple ? plains : sections, title, paper, tight));
    return path;
  };
  const images = pages.reduce((n, x) => n + x.images.length, 0) - drawings;
  return {
    file,
    again,
    beside: sections.some((s) => s.pages.some((items) => items.some(isBeside))),
    tables,
    images,
    left,
    drawings,
    drawn: `${drawn} ${written}`.trim(),
    vast,
    scans: scans.words.size,
    read: read.join(" "),
    reread,
    signed,
  };
}
