/** ALTAÏR PDF : images et pièces jointes extraites, PDF vers images, images vers PDF. */
import { pluriel } from "@/lib/format/pluriel";
import { readFile, writeFile, stat } from "node:fs/promises";
import { join, basename } from "node:path";
import { PDFDocument, drawImage, degrees } from "pdf-lib";
import { runEngine, PdfEngineError, reportStep } from "./exec";
import {
  type ToolRun,
  qpdfOk,
  stem,
  type Opts,
  type Produced,
  mapLanes,
  photoPages,
  embedImage,
  pdfOut,
} from "./helpers";
import { RENDER_MAX_PAGES, IMAGE_MAX_PIXELS, IMAGES_MAX_TOTAL_BYTES, frBytes } from "./limits";
import { renderPage, rasterRgba, withDpi } from "./page-raster";
import { type PreparedPdf, type InputFile, preparePdf, requirePdfPermission } from "./prepare";
import { listFiles, checkImage } from "./qc";
import { joinedFiles, joinedContent } from "./attachments";
import { onPages } from "./signature-verdict";
import { loadImageSafe } from "@/lib/images/safe-image";
import { type RealFormat } from "./sniff";
import { enregistrerPdf } from "@/lib/documents/enregistrer-pdf";
import { imageRows, zipOut, pagesOrThrow, withZip } from "./tools-shared";

/** Au-delà, l'image et son masque restent deux fichiers : les réunir demanderait trop de mémoire. */
const ALPHA_MAX_PIXELS = 12_000_000;
/** Colonnes « object ID » : numéro et génération ; une image écrite dans la page (« [inline] ») n'en a pas. */
const imageId = (row: string[]) => (/^\d+$/.test(row[10] ?? "") ? `${row[10]} ${row[11]}` : null);

/**
 * Chaque image une seule fois : un logo répété sur 40 pages n'est rangé qu'une fois dans le PDF, mais Poppler l'écrit à chaque
 * page. Logo détouré : le PDF range à part les couleurs et la transparence, réunies ici dans un seul PNG.
 */
async function separateImages(dir: string, pdf: string, files: string[]): Promise<string[]> {
  const rows = await imageRows(dir, pdf);
  if (rows.length !== files.length) return files;
  const { createCanvas } = await import("@napi-rs/canvas");
  const out: string[] = [];
  const seen = new Set<string>();
  let repeated = false;
  for (const [i, file] of files.entries()) {
    const id = imageId(rows[i]!);
    if (rows[i]![2] !== "smask" && rows[i]![2] !== "mask") repeated = id !== null && seen.has(id);
    if (repeated) continue;
    if (id) seen.add(id);
    const [mask, type] = [files[i + 1], rows[i + 1]?.[2]];
    if (rows[i]![2] === "smask" && out.at(-1)?.endsWith("-detoure.png")) continue;
    const pixels = Number(rows[i]![3]) * Number(rows[i]![4]);
    if (rows[i]![2] !== "image" || type !== "smask" || !mask || pixels > ALPHA_MAX_PIXELS) {
      out.push(file);
      continue;
    }
    const [color, alpha] = await Promise.all([file, mask].map(async (f) => loadImageSafe(await readFile(f)))).catch(
      () => [],
    );
    if (!color || !alpha) {
      out.push(file);
      continue;
    }
    const { width, height } = color;
    const draw = (img: typeof color) => {
      const ctx = createCanvas(width, height).getContext("2d");
      ctx.drawImage(img, 0, 0, width, height);
      return ctx;
    };
    const base = draw(color);
    const pixelsOf = base.getImageData(0, 0, width, height);
    const see = draw(alpha).getImageData(0, 0, width, height).data;
    for (let k = 0; k < see.length; k += 4) pixelsOf.data[k + 3] = see[k]!;
    base.putImageData(pixelsOf, 0, 0);
    const path = file.replace(/\.\w+$/, "-detoure.png");
    await writeFile(path, await base.canvas.encode("png"));
    out.push(path);
  }
  return out;
}

/**
 * Pages qui apportent au moins une image pas encore vue : un logo repris sur toutes les pages n'est ainsi écrit qu'une
 * fois sur le disque (C13-161). `null` : toutes.
 */
async function pagesWithNewImages(dir: string, p: PreparedPdf): Promise<number[] | null> {
  const seen = new Set<string>();
  const pages = new Set<number>();
  const all = new Set<number>();
  for (const row of await imageRows(dir, p.path)) {
    const [page, id] = [Number(row[0]), imageId(row)];
    if (!Number.isInteger(page) || page < 1 || page > p.info.pages) return null;
    all.add(page);
    if (id && seen.has(id)) continue;
    if (id) seen.add(id);
    pages.add(page);
  }
  return pages.size && pages.size < all.size ? [...pages] : null;
}

export async function extraireImages(dir: string, inputs: InputFile[]): Promise<ToolRun> {
  const p = await preparePdf(dir, 0, inputs[0]!);
  requirePdfPermission(p, "copy");
  // Une image peut être rangée dans un dessin de la page, ou écrite dans la page même : Poppler les voit toutes.
  if (!p.info.imagesCount && !(await imageRows(dir, p.path)).length)
    return { outputs: [], notes: ["Ce PDF ne contient aucune image."], engines: ["Poppler"] };
  // Les photos gardent leurs octets ; une page de fax (CCITT, JBIG2), illisible hors d'un PDF, devient un PNG sans perte ;
  // une image JPEG 2000 aussi : ni Windows, ni les navigateurs, ni Word ne l'ouvrent.
  const useful = await pagesWithNewImages(dir, p);
  const src = useful ? join(dir, "pages-utiles.pdf") : p.path;
  if (useful) await qpdfOk(dir, [p.path, "--pages", ".", useful.join(","), "--", src], "Extraction");
  await runEngine("pdfimages", ["-q", "-png", "-j", src, join(dir, "img")], { cwd: dir });
  const all = await listFiles(dir, "img-");
  if (!all.length) throw new PdfEngineError("Aucune image n'a pu être extraite.");
  const files = await separateImages(dir, src, all);
  const data = files.map((f) => ({
    name: `${stem(p.name)}-${basename(f).replace(/^img-/, "")}`,
    read: () => readFile(f),
  }));
  return {
    outputs: [await zipOut(dir, data, `${stem(p.name)}-images.zip`)],
    notes: [
      `${pluriel(files.length, "image extraite")} sans perte de qualité. Une image répétée n'est donnée qu'une fois.`,
    ],
    engines: ["Poppler"],
  };
}

/** Contenu réuni en mémoire le temps d'écrire l'archive : un petit PDF peut en déplier des gigaoctets. */
const JOINED_MAX_BYTES = 256 * 1024 * 1024;

export async function extrairePiecesJointes(dir: string, inputs: InputFile[]): Promise<ToolRun> {
  const p = await preparePdf(dir, 0, inputs[0]!);
  requirePdfPermission(p, "copy");
  const all = await joinedFiles(dir, p.path);
  if (!all.length) return { outputs: [], notes: ["Ce PDF ne contient aucune pièce jointe."], engines: ["qpdf"] };
  const files: { name: string; read: () => Promise<Uint8Array> }[] = [];
  let room = JOINED_MAX_BYTES;
  for (const f of all.slice(0, 200)) {
    const data = await joinedContent(dir, p.path, f);
    if (!data || data.length > room) continue;
    room -= data.length;
    files.push({ name: f.name, read: () => Promise.resolve(data) });
  }
  const pages = [...new Set(all.flatMap((f) => f.page ?? []))];
  if (!files.length) throw new PdfEngineError("Les pièces jointes de ce PDF sont abîmées : aucune n'a pu être lue.");
  return {
    outputs: [await zipOut(dir, files, `${stem(p.name)}-pieces-jointes.zip`)],
    notes: [
      `${pluriel(files.length, "pièce jointe")}. ALTAIR ne les ouvre pas : vérifiez leur provenance avant de les ouvrir (elles peuvent contenir un virus).`,
      ...(pages.length ? [`Certaines sont posées sur une page (${onPages(pages)}).`] : []),
      ...(files.length < all.length
        ? [
            `${pluriel(all.length - files.length, "pièce jointe")} de ce PDF ${all.length - files.length > 1 ? "manquent" : "manque"} dans l'archive (abîmée, trop lourde, ou au-delà de 200).`,
          ]
        : []),
    ],
    engines: ["qpdf"],
  };
}

// ───────────────────────────── Convertir ─────────────────────────────

export async function pdfVersImage(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const p = await preparePdf(dir, 0, inputs[0]!);
  requirePdfPermission(p, "copy");
  const format = (["jpeg", "png", "webp", "tiff"].includes(o.format ?? "") ? o.format : "jpeg") as
    "jpeg" | "png" | "webp" | "tiff";
  const dpi = ["96", "150", "300"].includes(o.dpi ?? "") ? o.dpi! : "150";
  const pages = pagesOrThrow(o.pages, p.info.pages);
  if (pages.length > RENDER_MAX_PAGES)
    throw new PdfEngineError(`${pages.length} pages demandées, ${RENDER_MAX_PAGES} au plus en une fois.`);
  const wanted = [...new Set(pages)];
  const canvas = format === "webp" || format === "png" ? await import("@napi-rs/canvas") : null;
  /** PNG et WebP : compressés par le canevas, dix fois plus vite que par Poppler. */
  const drawn = async (pg: number, path: string) => {
    const img = await renderPage(dir, p.viewPath, pg, Number(dpi), false);
    if (!img)
      throw new PdfEngineError(`La page ${pg} n'a pas pu être rendue : baissez la résolution si elle est très grande.`);
    if (img.width * img.height > IMAGE_MAX_PIXELS)
      throw new PdfEngineError(`La page ${pg} est trop grande pour être convertie : baissez la résolution.`);
    const c = canvas!.createCanvas(img.width, img.height);
    c.getContext("2d").putImageData(new canvas!.ImageData(rasterRgba(img), img.width, img.height), 0, 0);
    await writeFile(path, format === "png" ? withDpi(await c.encode("png"), Number(dpi)) : await c.encode("webp", 88));
  };
  const flag = format === "jpeg" ? ["-jpeg", "-jpegopt", "quality=90"] : ["-tiff", "-tiffcompression", "lzw"];
  const ext = format === "jpeg" ? "jpg" : format === "tiff" ? "tif" : format;
  const convert = async (pg: number, i: number): Promise<Produced> => {
    reportStep(`Page ${i + 1} sur ${wanted.length}`);
    const prefix = join(dir, `rendu-${pg}`);
    const path = `${prefix}.${ext}`;
    if (canvas) await drawn(pg, path);
    else {
      const n = String(pg);
      const args = ["-q", "-r", dpi, ...flag, "-f", n, "-l", n, "-singlefile", p.viewPath, prefix];
      const r = await runEngine("pdftoppm", args, { cwd: dir });
      if (r.code !== 0) throw new PdfEngineError(`La page ${pg} n'a pas pu être rendue.`);
    }
    const fmt: RealFormat = format;
    return {
      name: `${stem(p.name)}-p${pg}.${ext}`,
      path,
      mime: format === "jpeg" ? "image/jpeg" : `image/${format}`,
      checks: await checkImage(path, { format: fmt }),
    };
  };
  let total = 0;
  let count = 0;
  const bounded = async (pg: number, i: number) => {
    const made = await convert(pg, i);
    total += (await stat(made.path)).size;
    // Refus dès les premières pages quand la suite ne tiendra pas : inutile d'attendre plusieurs minutes.
    count++;
    const expected = count < 4 ? total : (total / count) * wanted.length;
    if (total > IMAGES_MAX_TOTAL_BYTES || expected > 1.5 * IMAGES_MAX_TOTAL_BYTES)
      throw new PdfEngineError(
        `Ces images dépassent ${frBytes(IMAGES_MAX_TOTAL_BYTES)} au total : choisissez moins de pages, une résolution plus basse ou le format JPG.`,
      );
    return made;
  };
  // À 300 ppp les images pèsent lourd en mémoire : deux à la fois.
  const outputs = await mapLanes(wanted, bounded, dpi === "300" ? 2 : 3);
  return {
    outputs: await withZip(dir, outputs, `${stem(p.name)}-images.zip`),
    notes: [`${pluriel(wanted.length, "page")} en ${format.toUpperCase()} à ${dpi} ppp.`],
    engines: ["Poppler"],
  };
}

/** Définition sous laquelle une image agrandie paraît floue. */
const SHARP_DPI = 72;

export async function imagesVersPdf(dir: string, files: InputFile[], o: Opts): Promise<ToolRun> {
  const doc = await PDFDocument.create();
  const inputs: InputFile[] = [];
  for (const [i, f] of files.entries()) inputs.push(...(await photoPages(dir, 1000 + i, f)));
  const a4 = o.page !== "image";
  const cut: string[] = [];
  for (const [i, f] of inputs.entries()) {
    reportStep(`Image ${i + 1} sur ${inputs.length}`);
    // Photo de téléphone : souvent rangée couchée avec une consigne d'orientation (EXIF) que le PDF ignore.
    const { image: embedded, turn, cut: missing } = await embedImage(doc, dir, f, i);
    if (missing) cut.push(f.name);
    const [w, h] = turn === 90 || turn === 270 ? [embedded.height, embedded.width] : [embedded.width, embedded.height];
    let s = 72 / 150;
    let [x, y] = [0, 0];
    let page;
    if (a4) {
      const [W, H] = w > h ? [841.89, 595.28] : [595.28, 841.89];
      const m = 28;
      // Un petit logo n'est pas étiré sur toute la page : il deviendrait flou.
      s = Math.min((W - 2 * m) / w, (H - 2 * m) / h, 72 / SHARP_DPI);
      page = doc.addPage([W, H]);
      [x, y] = [(W - w * s) / 2, (H - h * s) / 2];
    } else page = doc.addPage([w * s, h * s]);
    page.pushOperators(
      ...drawImage(page.node.newXObject("Image", embedded.ref), {
        x: turn === 90 || turn === 180 ? x + w * s : x,
        y: turn === 180 || turn === 270 ? y + h * s : y,
        width: embedded.width * s,
        height: embedded.height * s,
        rotate: degrees(turn),
        xSkew: degrees(0),
        ySkew: degrees(0),
      }),
    );
  }
  const out = join(dir, "images.pdf");
  await writeFile(out, await enregistrerPdf(doc));
  const name = `${stem(files[0]!.name)}${files.length > 1 ? "-et-autres" : ""}.pdf`;
  const res = await pdfOut(dir, out, name, null, { pages: inputs.length });
  if (cut.length)
    res.checks.push({
      label: "Image reçue incomplète",
      status: "attention",
      detail: `${cut.slice(0, 5).join(", ")} : la partie manquante est blanche. Envoyez-la à nouveau.`,
    });
  return {
    outputs: [res],
    notes: [
      `${pluriel(inputs.length, "image")}, une par page${a4 ? " (A4)" : ""}. Pour rendre le texte cherchable, passez ensuite le PDF dans « Rendre un scan cherchable ».`,
    ],
    engines: ["pdf-lib"],
  };
}
