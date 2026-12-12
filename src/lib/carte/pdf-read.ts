/**
 * Ma carte (v0.274) : lecture d'une carte PDF déposée par l'établissement (pdf.js via unpdf, rendu @napi-rs/canvas).
 * Rend chaque page en image (aperçu de la mise en page d'origine) et relève chaque texte : position, taille,
 * police (avec ou sans empattement, gras, italique), couleur du texte et couleur du fond sous le texte.
 * Serveur seulement. Les pages tournées gardent leurs textes verrouillés (non modifiables), comme une carte scannée.
 */
import { MAX_CARD_PAGES, fontFromName, layoutItems, type CardItem } from "./rules";

export class CardReadError extends Error {}

export type ReadPage = { n: number; w: number; h: number; ox: number; top: number; rotate: number; png: Buffer; pxW: number; pxH: number };
export type ReadCard = { pages: ReadPage[]; items: CardItem[] };

type RawItem = { page: number; x: number; y: number; w: number; size: number; fontName: string; family: string | null; str: string };

const toHex = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")}`;

/** Fond (médiane du pourtour) et texte (pixels les plus éloignés du fond) dans un rectangle de l'image. */
function sampleColors(data: Uint8ClampedArray, W: number, H: number, box: { x: number; y: number; w: number; h: number }): { bg: string; fg: string } {
  const x0 = Math.max(0, Math.floor(box.x)), y0 = Math.max(0, Math.floor(box.y));
  const x1 = Math.min(W - 1, Math.ceil(box.x + box.w)), y1 = Math.min(H - 1, Math.ceil(box.y + box.h));
  if (x1 <= x0 || y1 <= y0) return { bg: "#ffffff", fg: "#000000" };
  const px = (x: number, y: number) => { const i = (y * W + x) * 4; return [data[i]!, data[i + 1]!, data[i + 2]!] as const; };
  const border: (readonly [number, number, number])[] = [];
  for (let x = x0; x <= x1; x += 1) { border.push(px(x, y0), px(x, y1)); }
  for (let y = y0; y <= y1; y += 1) { border.push(px(x0, y), px(x1, y)); }
  const med = (k: 0 | 1 | 2) => { const v = border.map((p) => p[k]).sort((a, b) => a - b); return v[Math.floor(v.length / 2)]!; };
  const bg = [med(0), med(1), med(2)] as const;
  const inner: { d: number; p: readonly [number, number, number] }[] = [];
  const step = Math.max(1, Math.floor(Math.min(x1 - x0, y1 - y0) / 40));
  for (let y = y0 + 1; y < y1; y += step) for (let x = x0 + 1; x < x1; x += step) {
    const p = px(x, y);
    inner.push({ d: Math.abs(p[0] - bg[0]) + Math.abs(p[1] - bg[1]) + Math.abs(p[2] - bg[2]), p });
  }
  inner.sort((a, b) => b.d - a.d);
  const top = inner.slice(0, Math.max(1, Math.floor(inner.length * 0.08)));
  const avg = (k: 0 | 1 | 2) => top.reduce((s, t) => s + t.p[k], 0) / top.length;
  return { bg: toHex(bg[0], bg[1], bg[2]), fg: top.length && top[0]!.d > 40 ? toHex(avg(0), avg(1), avg(2)) : "#000000" };
}

/** Regroupe les morceaux d'une même ligne (même ligne de base, même police, écart d'au plus ~0,6 lettre). */
function mergeLine(items: RawItem[]): RawItem[] {
  const out: RawItem[] = [];
  for (const it of items) {
    const prev = out[out.length - 1];
    const gap = prev ? it.x - (prev.x + prev.w) : 0;
    if (prev && prev.page === it.page && Math.abs(prev.y - it.y) < prev.size * 0.15 && Math.abs(prev.size - it.size) < 0.3 && prev.fontName === it.fontName
      && gap < it.size * 0.6 && gap > -it.size * 0.3) {
      prev.str += (gap > it.size * 0.12 && !prev.str.endsWith(" ") && !it.str.startsWith(" ") ? " " : "") + it.str;
      prev.w = it.x + it.w - prev.x;
    } else out.push({ ...it });
  }
  return out;
}

type PdfPage = Awaited<ReturnType<Awaited<ReturnType<typeof import("unpdf")["getDocumentProxy"]>>["getPage"]>>;
type Viewport = ReturnType<PdfPage["getViewport"]>;

/** Lignes de texte d'une page (non tournées), dans l'ordre qui donne les identifiants `p{page}-{rang}`. */
async function pageLines(page: PdfPage, vp: Viewport, Util: { transform: (a: number[], b: number[]) => number[] }, n: number): Promise<RawItem[]> {
  await page.getOperatorList(); // charge les polices (noms d'origine dans commonObjs)
  const tc = await page.getTextContent();
  const raw: RawItem[] = [];
  for (const it of tc.items as { str?: string; transform: number[]; width: number; fontName: string }[]) {
    if (!it.str || !it.str.trim()) continue;
    const t = Util.transform(vp.transform as number[], it.transform);
    if (Math.abs(t[1]!) > 0.01 || Math.abs(t[2]!) > 0.01) continue; // texte tourné : verrouillé
    const size = Math.abs(t[3]!);
    if (size < 3) continue;
    raw.push({ page: n, x: t[4]!, y: t[5]!, w: it.width, size, fontName: it.fontName, family: (tc.styles as Record<string, { fontFamily?: string }>)[it.fontName]?.fontFamily ?? null, str: it.str });
  }
  return mergeLine(raw);
}

/** Nom d'origine de la police (« BAAAAA+Alice-Regular »), lu par pdf.js. */
function pdfFontName(page: PdfPage, loadedName: string): string | null {
  try { return (page.commonObjs.get(loadedName) as { name?: string } | null)?.name ?? null; } catch { return null; }
}

/**
 * v0.312 : police d'origine de chaque texte d'une carte déjà lue (cartes déposées avant que la police soit retenue).
 * Même parcours que `readCardPdf`, sans rendu d'image : identifiant du texte → nom de sa police dans le PDF.
 */
export async function readCardFontRefs(bytes: Uint8Array): Promise<Map<string, string>> {
  const { getDocumentProxy, getResolvedPDFJS } = await import("unpdf");
  const doc = await getDocumentProxy(bytes.slice());
  const { Util } = await getResolvedPDFJS();
  const out = new Map<string, string>();
  try {
    for (let n = 1; n <= Math.min(doc.numPages, MAX_CARD_PAGES); n++) {
      const page = await doc.getPage(n);
      if ((page.rotate ?? 0) % 360 !== 0) continue;
      const lines = await pageLines(page, page.getViewport({ scale: 1 }), Util, n);
      lines.forEach((l, i) => {
        const ref = fontFromName(pdfFontName(page, l.fontName), l.family).ref;
        if (ref && l.str.replace(/\s+/g, " ").trim()) out.set(`p${n}-${i}`, ref);
      });
      page.cleanup();
    }
  } finally { await doc.destroy(); }
  return out;
}

/** pdf.js (unpdf) prêt à dessiner sous Node avec @napi-rs/canvas. */
async function pdfWithCanvas() {
  const napi = await import("@napi-rs/canvas");
  const { createCanvas } = napi;
  // pdf.js dessine avec les classes du navigateur : on lui prête celles de @napi-rs/canvas sous Node.
  const gt = globalThis as Record<string, unknown>;
  gt.Path2D ??= napi.Path2D;
  gt.ImageData ??= napi.ImageData;
  gt.DOMMatrix ??= napi.DOMMatrix;
  // Les groupes de transparence (ombres, fondus) demandent des toiles intermédiaires : on fournit la fabrique,
  // sinon la copie de pdf.js embarquée par unpdf ne trouve pas @napi-rs/canvas et le rendu échoue (v0.278).
  class NapiCanvasFactory {
    create(w: number, h: number) { const canvas = createCanvas(Math.max(1, Math.ceil(w)), Math.max(1, Math.ceil(h))); return { canvas, context: canvas.getContext("2d") }; }
    reset(cc: { canvas: { width: number; height: number } }, w: number, h: number) { cc.canvas.width = Math.max(1, Math.ceil(w)); cc.canvas.height = Math.max(1, Math.ceil(h)); }
    destroy(cc: { canvas: { width: number; height: number } | null; context: unknown }) { if (cc.canvas) { cc.canvas.width = 0; cc.canvas.height = 0; } cc.canvas = null; cc.context = null; }
  }
  return { napi, NapiCanvasFactory };
}

/**
 * Carte en ligne (v0.379) : chaque page du PDF final (textes modifiés compris) en image JPEG d'au plus `maxPx` pixels
 * de côté, pour la page publique lue sur téléphone.
 */
export async function renderPdfPages(bytes: Uint8Array, maxPx = 1600): Promise<Buffer[]> {
  const { getDocumentProxy } = await import("unpdf");
  const { napi, NapiCanvasFactory } = await pdfWithCanvas();
  const doc = await getDocumentProxy(bytes.slice(), { CanvasFactory: NapiCanvasFactory } as never);
  const out: Buffer[] = [];
  try {
    for (let n = 1; n <= Math.min(doc.numPages, MAX_CARD_PAGES); n++) {
      const page = await doc.getPage(n);
      const vp = page.getViewport({ scale: 1 });
      const rv = page.getViewport({ scale: Math.min(3, maxPx / Math.max(vp.width, vp.height)) });
      const canvas = napi.createCanvas(Math.round(rv.width), Math.round(rv.height));
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx as never, viewport: rv, canvas: canvas as never } as never).promise;
      out.push(Buffer.from(await canvas.encode("jpeg", 82)));
      page.cleanup();
    }
  } finally { await doc.destroy(); }
  return out;
}

export async function readCardPdf(bytes: Uint8Array): Promise<ReadCard> {
  const { getDocumentProxy, getResolvedPDFJS } = await import("unpdf");
  const { napi, NapiCanvasFactory } = await pdfWithCanvas();
  const { createCanvas, loadImage } = napi;
  let doc;
  try { doc = await getDocumentProxy(bytes.slice(), { CanvasFactory: NapiCanvasFactory } as never); } catch (e) {
    throw new CardReadError(/password/i.test(String(e)) ? "Ce PDF est protégé par un mot de passe : enregistrez-le sans protection." : "Ce fichier n'est pas un PDF lisible.");
  }
  if (doc.numPages > MAX_CARD_PAGES) throw new CardReadError(`La carte fait ${doc.numPages} pages : ${MAX_CARD_PAGES} au plus.`);
  const { Util } = await getResolvedPDFJS();
  const pages: ReadPage[] = [];
  const items: CardItem[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const vp = page.getViewport({ scale: 1 });
    // Une page qui ne se dessine pas est retentée plus petite avant d'abandonner avec un message clair.
    let scale = Math.min(3, 2000 / Math.max(vp.width, vp.height));
    let canvas = createCanvas(1, 1);
    for (let attempt = 0; ; attempt++) {
      const rv = page.getViewport({ scale });
      canvas = createCanvas(Math.round(rv.width), Math.round(rv.height));
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
      try { await page.render({ canvasContext: ctx as never, viewport: rv, canvas: canvas as never } as never).promise; break; } catch (err) {
        console.error(`[ma-carte] rendu de la page ${n} (essai ${attempt + 1})`, err);
        if (attempt >= 1) throw new CardReadError(`La page ${n} de ce PDF n'a pas pu être affichée. Réenregistrez la carte depuis votre logiciel (Fichier › Exporter en PDF, qualité standard) et réessayez.`);
        scale = Math.min(scale, 1200 / Math.max(vp.width, vp.height));
      }
    }
    const png = Buffer.from(await canvas.encode("png"));
    const view = page.view as number[];
    pages.push({ n, w: vp.width, h: vp.height, ox: view[0]!, top: view[3]!, rotate: page.rotate ?? 0, png, pxW: canvas.width, pxH: canvas.height });
    if ((page.rotate ?? 0) % 360 !== 0) continue;
    const lines = await pageLines(page, vp, Util, n);
    const img = await loadImage(png);
    const c2 = createCanvas(img.width, img.height);
    const g = c2.getContext("2d");
    g.drawImage(img, 0, 0);
    const data = g.getImageData(0, 0, img.width, img.height).data as unknown as Uint8ClampedArray;
    lines.forEach((l, i) => {
      const fontName = pdfFontName(page, l.fontName);
      const text = l.str.replace(/\s+/g, " ").trim();
      if (!text) return;
      const colors = sampleColors(data, img.width, img.height, { x: (l.x - l.size * 0.1) * scale, y: (l.y - l.size * 0.95) * scale, w: (l.w + l.size * 0.2) * scale, h: l.size * 1.25 * scale });
      items.push({
        id: `p${n}-${i}`, page: n, x: Math.round(l.x * 100) / 100, y: Math.round(l.y * 100) / 100, w: Math.round(l.w * 100) / 100, size: Math.round(l.size * 100) / 100,
        font: fontFromName(fontName, l.family), color: colors.fg, bg: colors.bg, text: text.slice(0, 300),
      });
    });
    page.cleanup();
  }
  await doc.destroy();
  return { pages, items: layoutItems(items, Object.fromEntries(pages.map((p) => [p.n, p.w]))) };
}
