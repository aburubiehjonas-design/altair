/**
 * AltairPDF, « PDF en Word » facile à modifier : paragraphes, titres, vrais tableaux et images (chantier 20, tour 10).
 * Serveur seulement. La mise en page à l'identique (cadres fixes) reste dans `office.ts`, au choix de l'utilisateur.
 */
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import { pdfLibCanLoad } from "@/lib/files/pdf-sandbox";
import { docx, type Section } from "./docx";
import { reportStep, runEngine } from "./exec";
import { listImages, type PageImage } from "./page-objects";
import { rasterRgba, renderPage, renderPages, type Raster } from "./page-raster";
import type { PreparedPdf } from "./prepare";
import { RULES_DPI, pageRules } from "./ruled";
import { textFreeCopy } from "./text-edit";
import { uprightText } from "./upright";
import { pageItems, paperOf, parseStyles, type PlacedImage, type WordPage } from "./word-layout";

const ZOOM = 3;
const IMAGE_DPI = 200;
/** Images reprises au plus dans un document : au-delà, un motif répété à chaque page remplirait la mémoire. */
const MAX_IMAGES = 400;
const BATCH = 20;

type Where = PageImage & { page: number };

/** Images de chaque page, avec leur cadre en fractions de la page. Vide si le document ne se laisse pas lire. */
async function imagesOf(path: string): Promise<Where[]> {
  const bytes = await readFile(path);
  if (!(await pdfLibCanLoad(bytes))) return [];
  const doc = await PDFDocument.load(bytes, { updateMetadata: false }).catch(() => null);
  if (!doc) return [];
  return doc.getPages().flatMap((page, i) => {
    try {
      return listImages(page).map((m) => ({ ...m, page: i + 1 }));
    } catch {
      return [];
    }
  });
}

/** Morceau d'une page rendue : l'image telle qu'elle se voit, rognée et avec sa transparence. */
async function crop(page: Raster, m: PageImage) {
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
  const c = createCanvas(w, h);
  c.getContext("2d").putImageData(new ImageData(rasterRgba({ width: w, height: h, per: page.per, data }), w, h), 0, 0);
  const png = await c.encode("png");
  // Un logo reste net en PNG ; une photo serait dix fois trop lourde.
  return png.length < 200_000
    ? { bytes: new Uint8Array(png), ext: "png" as const }
    : { bytes: new Uint8Array(await c.encode("jpeg", 88)), ext: "jpg" as const };
}

async function placeImages(dir: string, p: PreparedPdf, pages: WordPage[]): Promise<number> {
  const all = (await imagesOf(p.viewPath)).filter((m) => {
    const page = pages[m.page - 1];
    if (!page || m.w * page.w < 6 || m.h * page.h < 6) return false;
    // Fond de page, ou scan sous un texte déjà lu : il prendrait toute la page à lui seul.
    return !page.blocks.length || m.w * m.h < 0.8;
  });
  const kept = all.slice(0, MAX_IMAGES);
  const under = (m: Where) => {
    const page = pages[m.page - 1]!;
    return page.blocks.flat(2).some((w) => {
      const [x, y] = [(w.x0 + w.x1) / 2 / page.w, (w.y0 + w.y1) / 2 / page.h];
      return x > m.x && x < m.x + m.w && y > m.y && y < m.y + m.h;
    });
  };
  // Un texte posé sur une image est repris comme texte : l'image est alors prise sans lui.
  let bare = p.viewPath;
  if (kept.some(under)) {
    bare = join(dir, "word-sans-texte.pdf");
    await writeFile(bare, await textFreeCopy(dir, p.viewPath));
  }
  const same = new Map<string, Uint8Array>();
  for (const n of [...new Set(kept.map((m) => m.page))]) {
    const render = await renderPage(dir, bare, n, IMAGE_DPI, false);
    if (!render) continue;
    const page = pages[n - 1]!;
    for (const m of kept.filter((k) => k.page === n)) {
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
  return all.length - kept.length;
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

/** Écrit le document Word et rend son chemin, avec ce qu'il faut dire à l'utilisateur. */
export async function editableWord(
  dir: string,
  source: PreparedPdf,
  title: string,
): Promise<{ file: string; tables: number; images: number; left: number }> {
  const upright = await uprightText(dir, source.viewPath);
  const p = { ...source, viewPath: upright.path };
  const layout = upright.pages;
  const html = await runEngine(
    "pdftohtml",
    ["-xml", "-i", "-stdout", "-q", "-fontfullname", "-zoom", String(ZOOM), p.viewPath],
    { cwd: dir, maxOutputBytes: 512 * 1024 * 1024 },
  );
  const styles = parseStyles(html.stdout.toString("utf8"), ZOOM);
  const pages: WordPage[] = layout.map((l, i) => ({ ...l, zones: styles[i] ?? [], images: [] }));
  reportStep("Reprise des images");
  // Page tournée : Poppler donne la taille de la page droite, mais pose les mots dans la page affichée.
  const shown = await renderPages(dir, p.viewPath, [[1, pages.length]], 9);
  // Fond de couleur commun à toutes les pages : c'est la couleur du document, pas celle de chaque paragraphe.
  const papers = new Set(pages.map((_, i) => paperOf(shown.get(i + 1))));
  const paper = papers.size === 1 ? [...papers][0]! : null;
  for (const [n, r] of shown) {
    const page = pages[n - 1]!;
    if (r.width > r.height !== page.w > page.h) [page.w, page.h] = [page.h, page.w];
  }
  const left = await placeImages(dir, p, pages);

  const groups: { from: number; pages: WordPage[] }[] = [];
  pages.forEach((page, i) => {
    const last = groups.at(-1);
    const [a] = last?.pages ?? [];
    if (last && a && Math.abs(a.w - page.w) < 2 && Math.abs(a.h - page.h) < 2) last.pages.push(page);
    else groups.push({ from: i + 1, pages: [page] });
  });
  let tables = 0;
  const sections: Section[] = [];
  for (const g of groups) {
    const margin = marginOf(g.pages);
    const section: Section = { w: g.pages[0]!.w, h: g.pages[0]!.h, margin, pages: [] };
    for (let at = 0; at < g.pages.length; at += BATCH) {
      const part = g.pages.slice(at, at + BATCH);
      const first = g.from + at;
      reportStep(`Paragraphes et tableaux, page ${first} sur ${pages.length}`);
      const seen = await renderPages(dir, p.viewPath, [[first, first + part.length - 1]], RULES_DPI);
      for (const [i, page] of part.entries()) {
        const image = seen.get(first + i);
        const rules = image && pageRules(page.blocks.flat(2), image, page.w, page.h);
        const items = pageItems(page, rules, image && { image, scale: RULES_DPI / 72, paper }, margin);
        tables += items.filter((x) => x.kind === "table").length;
        section.pages.push(items);
      }
    }
    sections.push(section);
  }
  const file = join(dir, "document.docx");
  await writeFile(file, docx(sections, title, paper));
  return { file, tables, images: pages.reduce((n, x) => n + x.images.length, 0), left };
}
