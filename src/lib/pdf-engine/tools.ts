/**
 * ALTAÏR PDF : les outils (v0.664). Serveur seulement, appelés par `run.ts` dans un dossier de travail isolé.
 *
 * Moteurs (tous libres, sans clé ni service extérieur, licences vérifiées dans INTEGRATION_REGISTRY.md) :
 * - qpdf (Apache-2.0) : fusion, découpe, extraction, ordre, rotation, chiffrement AES-256, déchiffrement, réparation,
 *   compression sans perte, pièces jointes ;
 * - Poppler (GPL, appelé comme programme séparé) : rendu des pages, texte natif, images incorporées, positions des mots ;
 * - Ghostscript (AGPL, programme séparé non modifié, `-dSAFER`) : compression avec rééchantillonnage, réparation de secours ;
 * - Tesseract 5 (Apache-2.0) : OCR, couche de texte invisible posée sur la page d'origine (qualité d'image inchangée) ;
 * - pdf-lib (MIT) : pages blanches, numéros, filigrane, recadrage, assainissement, métadonnées, images vers PDF ;
 * - @napi-rs/canvas (MIT) : images ; U²-Netp (Apache-2.0, déjà dans ALTAIR) : détourage des photos produits.
 *
 * Chaque fichier produit passe par le contrôle qualité (`qc.ts`) avant d'être proposé.
 */
import { pluriel } from "@/lib/format/pluriel";
import { randomBytes } from "node:crypto";
import { readFile, writeFile, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { zipSync } from "fflate";
import fontkit from "@pdf-lib/fontkit";
import {
  LineCapStyle,
  PDFDocument,
  PDFHexString,
  beginText,
  clip,
  endPath,
  endText,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  setCharacterSpacing,
  setFillingRgbColor,
  setFontAndSize,
  setTextMatrix,
  showText,
  PDFName,
  PDFDict,
  PDFArray,
  StandardFonts,
  degrees,
  rgb,
  type PDFObject,
} from "pdf-lib";
import { EDIT_COLORS, parseEdits, shownSize, toPdfPoint, type Edit } from "./annotate";
import { alignShift, docFonts, encodeWith, fontVerdict, textFreeCopy, textWidth, type FontVerdict } from "./text-edit";
import { checkFinancialText, type FinanceReport } from "./finance-check";
import { PdfEngineError, oneJobAtATime, qpdfArgFile, runEngine, withWorkDir } from "./exec";
import { inspectPdf, passwordArgs, type PdfInspection } from "./inspect";
import {
  IMAGE_MAX_PIXELS,
  IMAGE_MAX_SIDE,
  OCR_MAX_PAGES_PER_JOB,
  RENDER_MAX_PAGES,
  TARGET_SIZE_MAX_ATTEMPTS,
  frBytes,
} from "./limits";
import { hasActiveContent, normalizedWords, parsePageRanges, splitPages } from "./parse";
import { prepareFile, preparePdf, requirePdfPermission, type InputFile, type PreparedPdf } from "./prepare";
import { checkImage, checkPdf, listFiles, pageInk, qcVerdict, samplePages, type QcCheck } from "./qc";
import { verifySignatures, type SignatureReport } from "./signatures";
import { lineDiff, type DiffLine } from "./diff";
import { OFFICE_RUNNERS } from "./office";
import { isImageFormat, type RealFormat } from "./sniff";
import { loadImageSafe, readImageHeader } from "@/lib/images/safe-image";
import { pdfLibCanLoad } from "@/lib/files/pdf-sandbox";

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

type Opts = Record<string, string>;
const PDF_MIME = "application/pdf";
const stem = (name: string) =>
  basename(name)
    .replace(/\.[^.]+$/, "")
    .slice(0, 80) || "document";
const optBool = (o: Opts, k: string, d: boolean) => (o[k] === undefined ? d : o[k] === "1" || o[k] === "true");
const optNum = (o: Opts, k: string, d: number, min: number, max: number) => {
  const n = Number(o[k]);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : d;
};

function pagesOrThrow(input: string | undefined, total: number, emptyMeansAll = true): number[] {
  if (!input?.trim() && !emptyMeansAll) throw new PdfEngineError("Indiquez les pages (exemple : 1-3, 5).");
  const r = parsePageRanges(input ?? "", total);
  if ("error" in r) throw new PdfEngineError(r.error);
  return r.pages;
}

async function inkOf(dir: string, p: PreparedPdf): Promise<(number | null)[]> {
  // Encre de chaque page de la source (rendu 24 ppp) : sert à repérer une page devenue blanche par erreur.
  const pages = samplePages(p.info.pages, 400);
  const ink = await pageInk(dir, p.path, pages);
  const all: (number | null)[] = Array(p.info.pages).fill(null);
  pages.forEach((pg, i) => (all[pg - 1] = ink[i]!));
  return all;
}

async function qpdfOk(dir: string, args: string[], what: string) {
  const r = await runEngine("qpdf", args, { cwd: dir });
  if (r.code !== 0 && r.code !== 3)
    throw new PdfEngineError(
      `${what} : qpdf a échoué (code ${r.code}${r.stderr.trim() ? `, ${r.stderr.trim().split("\n")[0]!.slice(0, 160)}` : ""}).`,
    );
}

async function pdfOut(
  dir: string,
  path: string,
  name: string,
  src: PreparedPdf | null,
  expect: Parameters<typeof checkPdf>[2] = {},
): Promise<Produced> {
  const checks = await checkPdf(dir, path, {
    sourceTextPages: src?.textPages ?? null,
    ...expect,
  });
  return { name, path, mime: PDF_MIME, checks };
}

function zipOut(dir: string, files: { name: string; data: Uint8Array }[], name: string): Promise<Produced> {
  const used = new Set<string>();
  const entries: Record<string, Uint8Array> = {};
  for (const f of files) {
    let n = f.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(0, 120) || "fichier";
    while (used.has(n)) n = `1-${n}`;
    used.add(n);
    entries[n] = f.data;
  }
  const zip = zipSync(entries, { level: 6 });
  const path = join(dir, `sortie-${Date.now()}.zip`);
  return writeFile(path, zip).then(() => ({
    name,
    path,
    mime: "application/zip",
    checks: [
      {
        label: "Archive",
        status: zip.length > 22 ? "ok" : "echec",
        detail: `${files.length} fichier${files.length > 1 ? "s" : ""}`,
      },
    ] as QcCheck[],
  }));
}

// ───────────────────────────── Organiser ─────────────────────────────

async function fusionner(dir: string, inputs: InputFile[]): Promise<ToolRun> {
  const pdfs: PreparedPdf[] = [];
  for (const [i, f] of inputs.entries()) {
    const p = await preparePdf(dir, i, f);
    requirePdfPermission(p, "assemble");
    pdfs.push(p);
  }
  const out = join(dir, "fusion.pdf");
  await qpdfOk(dir, ["--empty", "--pages", ...pdfs.map((p) => p.path), "--", out], "Fusion");
  const total = pdfs.reduce((s, p) => s + p.info.pages, 0);
  const text = pdfs.flatMap((p) => p.textPages);
  return {
    outputs: [
      await pdfOut(dir, out, `${stem(inputs[0]!.name)}-fusion.pdf`, null, { pages: total, sourceTextPages: text }),
    ],
    notes: [`${pdfs.length} documents, ${total} pages, dans l'ordre choisi.`],
    engines: ["qpdf"],
  };
}

async function diviser(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const p = await preparePdf(dir, 0, inputs[0]!);
  requirePdfPermission(p, "assemble");
  const size = optNum(o, "taille", 1, 1, 1000);
  if (p.info.pages <= size)
    throw new PdfEngineError(`Le document n'a que ${pluriel(p.info.pages, "page")} : rien à diviser.`);
  await qpdfOk(dir, [p.path, `--split-pages=${size}`, join(dir, "part-%d.pdf")], "Découpe");
  const parts = await listFiles(dir, "part-");
  const outputs: Produced[] = [];
  for (const [i, path] of parts.entries()) {
    const from = i * size + 1;
    const to = Math.min(p.info.pages, from + size - 1);
    const map = Array.from({ length: to - from + 1 }, (_, k) => from + k);
    outputs.push(
      await pdfOut(dir, path, `${stem(p.name)}-p${from}${to > from ? `-${to}` : ""}.pdf`, p, {
        pages: map.length,
        pageMap: map,
      }),
    );
  }
  if (outputs.length > 1)
    outputs.push(
      await zipOut(
        dir,
        await Promise.all(outputs.map(async (x) => ({ name: x.name, data: await readFile(x.path) }))),
        `${stem(p.name)}-pages.zip`,
      ),
    );
  return {
    outputs,
    notes: [`${parts.length} fichiers de ${size} page${size > 1 ? "s" : ""} au plus.`],
    engines: ["qpdf"],
  };
}

async function reorder(dir: string, p: PreparedPdf, pages: number[], name: string, note: string): Promise<ToolRun> {
  requirePdfPermission(p, "assemble");
  const out = join(dir, "pages.pdf");
  await qpdfOk(dir, [p.path, "--pages", ".", pages.join(","), "--", out], "Pages");
  return {
    outputs: [await pdfOut(dir, out, name, p, { pages: pages.length, pageMap: pages, sourceInk: await inkOf(dir, p) })],
    notes: [note],
    engines: ["qpdf"],
  };
}

async function extraire(dir: string, inputs: InputFile[], o: Opts) {
  const p = await preparePdf(dir, 0, inputs[0]!);
  const pages = pagesOrThrow(o.pages, p.info.pages, false);
  return reorder(dir, p, pages, `${stem(p.name)}-extrait.pdf`, `${pluriel(pages.length, "page gardée")}.`);
}

async function supprimer(dir: string, inputs: InputFile[], o: Opts) {
  const p = await preparePdf(dir, 0, inputs[0]!);
  const drop = new Set(pagesOrThrow(o.pages, p.info.pages, false));
  const keep = Array.from({ length: p.info.pages }, (_, i) => i + 1).filter((n) => !drop.has(n));
  if (!keep.length) throw new PdfEngineError("Toutes les pages seraient retirées : gardez au moins une page.");
  return reorder(
    dir,
    p,
    keep,
    `${stem(p.name)}-sans-pages.pdf`,
    `${pluriel(drop.size, "page retirée")}, ${pluriel(keep.length, "gardée")}.`,
  );
}

async function organiser(dir: string, inputs: InputFile[], o: Opts) {
  const p = await preparePdf(dir, 0, inputs[0]!);
  const pages = pagesOrThrow(o.ordre, p.info.pages, false);
  const dup = pages.length - new Set(pages).size;
  const gone = p.info.pages - new Set(pages).size;
  return reorder(
    dir,
    p,
    pages,
    `${stem(p.name)}-organise.pdf`,
    `${pluriel(pages.length, "page")}${dup ? `, ${pluriel(dup, "dupliquée")}` : ""}${gone ? `, ${pluriel(gone, "retirée")}` : ""}.`,
  );
}

async function pivoter(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const p = await preparePdf(dir, 0, inputs[0]!);
  requirePdfPermission(p, "assemble");
  const angle = ["90", "180", "270"].includes(o.angle ?? "") ? o.angle! : "90";
  const pages = pagesOrThrow(o.pages, p.info.pages);
  const out = join(dir, "pivot.pdf");
  await qpdfOk(dir, [p.path, `--rotate=+${angle}:${pages.join(",")}`, out], "Rotation");
  return {
    outputs: [await pdfOut(dir, out, `${stem(p.name)}-pivote.pdf`, p, { pages: p.info.pages })],
    notes: [`${pluriel(pages.length, "page tournée")} de ${angle}°.`],
    engines: ["qpdf"],
  };
}

async function withPdfLib(
  dir: string,
  p: PreparedPdf,
  edit: (doc: PDFDocument) => Promise<void> | void,
): Promise<string> {
  let doc: PDFDocument;
  const bytes = await readFile(p.path);
  // Flux compressés bornés avant pdf-lib (audit cyber CX-08) : une « bombe » PDF ne gonfle plus la mémoire du serveur.
  if (!pdfLibCanLoad(bytes))
    throw new PdfEngineError(
      "Ce PDF est trop lourd à ouvrir dans l'éditeur : essayez d'abord « Compresser » ou « Réparer ».",
    );
  try {
    doc = await PDFDocument.load(bytes, { updateMetadata: false });
  } catch {
    throw new PdfEngineError("Ce PDF a une structure que l'éditeur ne sait pas lire : essayez d'abord « Réparer ».");
  }
  await edit(doc);
  const out = join(dir, `edit-${Date.now()}.pdf`);
  await writeFile(out, await doc.save({ useObjectStreams: true }));
  return out;
}

async function pagesBlanches(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const p = await preparePdf(dir, 0, inputs[0]!);
  requirePdfPermission(p, "assemble");
  const after = [...new Set(pagesOrThrow(o.pages, p.info.pages, false))].sort((a, b) => b - a);
  const out = await withPdfLib(dir, p, (doc) => {
    for (const a of after) {
      const ref = doc.getPage(a - 1);
      const { width, height } = ref.getSize();
      doc.insertPage(a, [width, height]);
    }
  });
  const map: number[] = [];
  const set = new Set(after);
  for (let i = 1; i <= p.info.pages; i++) {
    map.push(i);
    if (set.has(i)) map.push(0);
  }
  return {
    outputs: [
      await pdfOut(dir, out, `${stem(p.name)}-pages-blanches.pdf`, p, {
        pages: p.info.pages + after.length,
        pageMap: map,
      }),
    ],
    notes: [`${pluriel(after.length, "page blanche ajoutée")}.`],
    engines: ["pdf-lib"],
  };
}

async function numeroter(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const p = await preparePdf(dir, 0, inputs[0]!);
  requirePdfPermission(p, "modify");
  const pos = o.position ?? "bas-centre";
  const fmt = o.format ?? "n/t";
  const out = await withPdfLib(dir, p, async (doc) => {
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const total = doc.getPageCount();
    doc.getPages().forEach((page, i) => {
      const label = fmt === "n" ? `${i + 1}` : fmt === "page" ? `Page ${i + 1} sur ${total}` : `${i + 1} / ${total}`;
      const { width, height } = page.getSize();
      const size = 9;
      const w = font.widthOfTextAtSize(label, size);
      const x = pos === "bas-centre" ? (width - w) / 2 : width - w - 28;
      const y = pos === "haut-droite" ? height - 24 : 18;
      page.drawText(label, { x, y, size, font, color: rgb(0.25, 0.25, 0.3) });
    });
  });
  return {
    outputs: [await pdfOut(dir, out, `${stem(p.name)}-numerote.pdf`, p, { pages: p.info.pages })],
    notes: ["Numéros ajoutés par-dessus le contenu, sans rien déplacer."],
    engines: ["pdf-lib"],
  };
}

async function filigrane(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const p = await preparePdf(dir, 0, inputs[0]!);
  requirePdfPermission(p, "modify");
  const text = (o.texte ?? "COPIE").trim().slice(0, 60) || "COPIE";
  const opacity = optNum(o, "opacite", 15, 5, 60) / 100;
  const out = await withPdfLib(dir, p, async (doc) => {
    const font = await doc.embedFont(StandardFonts.HelveticaBold);
    try {
      font.encodeText(text);
    } catch {
      throw new PdfEngineError("Ce texte contient des caractères que la police du filigrane ne sait pas écrire.");
    }
    for (const page of doc.getPages()) {
      const { width, height } = page.getSize();
      const size = Math.min(96, (Math.hypot(width, height) * 0.7) / Math.max(4, text.length * 0.6));
      const w = font.widthOfTextAtSize(text, size);
      const ang = Math.atan2(height, width);
      page.drawText(text, {
        x: width / 2 - (w / 2) * Math.cos(ang) + (size / 3) * Math.sin(ang),
        y: height / 2 - (w / 2) * Math.sin(ang) - (size / 3) * Math.cos(ang),
        size,
        font,
        color: rgb(0.55, 0.1, 0.12),
        opacity,
        rotate: degrees((ang * 180) / Math.PI),
      });
    }
  });
  return {
    outputs: [await pdfOut(dir, out, `${stem(p.name)}-filigrane.pdf`, p, { pages: p.info.pages, minRetention: 0.95 })],
    notes: [`« ${text} » à ${Math.round(opacity * 100)} % d'opacité sur chaque page.`],
    engines: ["pdf-lib"],
  };
}

/** Police de remplacement, dite au résultat comme elle l'a été avant l'enregistrement. */
function fontNote(text: string, v: FontVerdict): string {
  const what = `« ${text.slice(0, 40)}${text.length > 40 ? "…" : ""} »`;
  if (v.mode === "meme") return `${what} : même police que le PDF (${v.police}).`;
  const letters = v.manquantes.length ? ` (absent du PDF : ${v.manquantes.join(" ")})` : "";
  return v.mode === "famille"
    ? `${what} : même famille de police, version complète ${v.police}${letters}.`
    : `${what} : police proche ${v.police}${letters}.`;
}

/** Outil « Modifier » (v0.683) : texte, surlignage, dessin, forme, signature dessinée et masque blanc, posés par-dessus. */
async function modifier(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const p = await preparePdf(dir, 0, inputs[0]!);
  requirePdfPermission(p, "modify");
  const edits = parseEdits(o.modifs ?? "", p.info.pages);
  const masks = edits.filter((e) => e.t === "masquer").length;
  const replaced = edits.filter((e) => e.t === "remplacer").length;
  const { out, fontNotes } = await applyEdits(dir, p, edits);
  const count = (t: string) => edits.filter((e) => e.t === t).length;
  const parts = [
    ["texte", "texte", "textes"],
    ["surligner", "surlignage", "surlignages"],
    ["dessin", "dessin ou signature", "dessins ou signatures"],
    ["forme", "forme", "formes"],
    ["masquer", "masque", "masques"],
    ["remplacer", "ligne de texte réécrite", "lignes de texte réécrites"],
  ]
    .map(([t, one, many]) => (count(t!) ? pluriel(count(t!), one!, many) : ""))
    .filter(Boolean)
    .join(", ");
  return {
    outputs: [await pdfOut(dir, out, `${stem(p.name)}-modifie.pdf`, p, { pages: p.info.pages, minRetention: 0.95 })],
    notes: [
      `Ajouté par-dessus le contenu : ${parts}.`,
      ...fontNotes,
      ...(replaced
        ? [
            "Chaque ligne réécrite repose sur le fond exact de la page ; l'ancien texte reste dessous, invisible (« Caviarder » le supprime vraiment).",
          ]
        : []),
      ...(masks
        ? [
            "Le masque blanc cache le contenu à l'écran et à l'impression, mais le texte reste dessous : pour le supprimer vraiment, utilisez « Caviarder ».",
          ]
        : []),
    ],
    engines: replaced ? ["pdf-lib", "Ghostscript", "Poppler", "qpdf"] : ["pdf-lib", "qpdf"],
  };
}

/**
 * Pose les ajouts dans une copie du PDF (commun à l'outil et à l'aperçu exact) ; renvoie le fichier et les polices
 * de remplacement utilisées.
 */
export async function applyEdits(
  dir: string,
  p: PreparedPdf,
  edits: Edit[],
): Promise<{ out: string; fontNotes: string[] }> {
  const replaced = edits.filter((e): e is Extract<Edit, { t: "remplacer" }> => e.t === "remplacer");
  // Fond exact des pages, sans aucun texte : posé sous chaque ligne réécrite (jamais de rectangle blanc).
  const background = replaced.length ? await PDFDocument.load(await textFreeCopy(dir, p.path)) : null;
  const fontNotes: string[] = [];
  const out = await withPdfLib(dir, p, async (doc) => {
    doc.registerFontkit(fontkit);
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const pages = doc.getPages();
    const fonts = replaced.length ? docFonts(doc) : [];
    const fallbacks = new Map<string, Awaited<ReturnType<typeof doc.embedFont>>>();
    const bgPages = new Map<number, Awaited<ReturnType<typeof doc.embedPage>>>();
    let fontKey = 0;
    for (const e of edits) {
      const page = pages[e.p - 1]!;
      const box = page.getCropBox();
      const rot = page.getRotation().angle;
      const at = (fx: number, fy: number) => toPdfPoint(fx, fy, box, rot);
      const rect = (b: { x: number; y: number; w: number; h: number }) => {
        const a = at(b.x, b.y);
        const c = at(b.x + b.w, b.y + b.h);
        return {
          x: Math.min(a.x, c.x),
          y: Math.min(a.y, c.y),
          width: Math.abs(c.x - a.x),
          height: Math.abs(c.y - a.y),
        };
      };
      if (e.t === "remplacer") {
        // 1. L'ancienne ligne est recouverte par le fond exact de la page (copie sans texte), découpé au cadre de la ligne.
        let bg = bgPages.get(e.p);
        if (!bg) {
          const src = background!.getPage(e.p - 1);
          bg = await doc.embedPage(src);
          bgPages.set(e.p, bg);
        }
        const mb = page.getMediaBox();
        const pad = 0.6 / Math.max(shownSize(box, rot).h, 1);
        const r = rect({ x: e.x, y: Math.max(0, e.y - pad), w: e.w, h: Math.min(1, e.h + 2 * pad) });
        page.pushOperators(pushGraphicsState(), rectangle(r.x - 0.6, r.y, r.width + 1.2, r.height), clip(), endPath());
        // Ghostscript peut ranger la page tournée « à plat » : on la pose alors avec la même rotation que la page.
        const turn = (((rot - background!.getPage(e.p - 1).getRotation().angle) % 360) + 360) % 360;
        const flat = turn === 90 || turn === 270 ? { w: mb.height, h: mb.width } : { w: mb.width, h: mb.height };
        const anchor = {
          0: { x: mb.x, y: mb.y },
          90: { x: mb.x + mb.width, y: mb.y },
          180: { x: mb.x + mb.width, y: mb.y + mb.height },
          270: { x: mb.x, y: mb.y + mb.height },
        }[turn as 0 | 90 | 180 | 270];
        page.drawPage(bg, { ...anchor, width: flat.w, height: flat.h, rotate: degrees(turn) });
        page.pushOperators(popGraphicsState());
        if (!e.v) continue;
        // 2. La nouvelle ligne, sur la même ligne de base, dans la police du PDF si toutes ses lettres y sont.
        const { verdict, font: docFont, fallback } = await fontVerdict(dir, fonts, e.f, e.o, e.v);
        // Taille et ligne de base tirées du cadre exact lu par Poppler (hauteur = ascendante + descendante de la police).
        const shown = shownSize(box, rot);
        const span = docFont ? docFont.ascent + docFont.descent : 0;
        const size = span > 0.5 ? Math.round(((e.h * shown.h) / span) * 100) / 100 : e.s;
        const same = verdict.mode === "meme" && docFont ? encodeWith(docFont.codes, e.v).hex : null;
        let ff: Awaited<ReturnType<typeof doc.embedFont>> | null = null;
        if (same === null) {
          ff = fallbacks.get(fallback!.file) ?? null;
          if (!ff) {
            ff = await doc.embedFont(await readFile(fallback!.file), { subset: true });
            fallbacks.set(fallback!.file, ff);
          }
        }
        // Largeur exacte de la nouvelle ligne (chasses de la police) : une ligne centrée ou à droite garde son axe.
        const oldW = e.w * shown.w;
        const em = same !== null ? textWidth(docFont!, same) : null;
        const newW = ff
          ? ff.widthOfTextAtSize(e.v, size)
          : em !== null
            ? em * size
            : (oldW * e.v.length) / Math.max(1, e.o.length);
        const left = Math.min(
          Math.max(0, e.x + alignShift(e.a, oldW, newW) / shown.w),
          Math.max(0, 1 - newW / shown.w),
        );
        const base = at(
          e.a === "g" ? e.x : left,
          Math.min(1, docFont && span > 0.5 ? e.y + (e.h * docFont.ascent) / span : e.y + (e.s * 0.8) / shown.h),
        );
        const [cr, cg, cb] = [1, 3, 5].map((i) => parseInt(e.k.slice(i, i + 2), 16) / 255) as [number, number, number];
        if (same !== null && docFont) {
          const key = `AltT${fontKey++}`;
          page.node.setFontDictionary(PDFName.of(key), docFont.ref);
          const a = (rot * Math.PI) / 180;
          const [cos, sin] = [Math.round(Math.cos(a)), Math.round(Math.sin(a))];
          page.pushOperators(
            pushGraphicsState(),
            setFillingRgbColor(cr, cg, cb),
            beginText(),
            setFontAndSize(key, size),
            setCharacterSpacing(0),
            setTextMatrix(cos, sin, -sin, cos, base.x, base.y),
            showText(PDFHexString.of(same)),
            endText(),
            popGraphicsState(),
          );
        } else {
          page.drawText(e.v, { x: base.x, y: base.y, size, font: ff!, color: rgb(cr, cg, cb), rotate: degrees(rot) });
          fontNotes.push(fontNote(e.v, verdict));
        }
      } else if (e.t === "texte") {
        const color = rgb(...EDIT_COLORS[e.c]);
        const shown = shownSize(box, rot);
        e.v.split("\n").forEach((line, i) => {
          if (!line) return;
          try {
            font.encodeText(line);
          } catch {
            throw new PdfEngineError(
              `« ${line.slice(0, 30)} » contient un caractère que la police ne sait pas écrire.`,
            );
          }
          const base = at(e.x, Math.min(1, e.y + (e.s * 0.8 + i * e.s * 1.2) / shown.h));
          page.drawText(line, { x: base.x, y: base.y, size: e.s, font, color, rotate: degrees(rot) });
        });
      } else if (e.t === "surligner") {
        page.drawRectangle({ ...rect(e), color: rgb(...EDIT_COLORS[e.c]), opacity: 0.35 });
      } else if (e.t === "masquer") {
        page.drawRectangle({ ...rect(e), color: rgb(1, 1, 1) });
      } else if (e.t === "forme") {
        page.drawRectangle({ ...rect(e), borderColor: rgb(...EDIT_COLORS[e.c]), borderWidth: e.e });
      } else {
        const color = rgb(...EDIT_COLORS[e.c]);
        for (const stroke of e.pts) {
          const pts = stroke.map(([x, y]) => at(x, y));
          if (pts.length === 1) page.drawCircle({ x: pts[0]!.x, y: pts[0]!.y, size: e.e / 2, color });
          for (let i = 1; i < pts.length; i++)
            page.drawLine({ start: pts[i - 1]!, end: pts[i]!, thickness: e.e, color, lineCap: LineCapStyle.Round });
        }
      }
    }
  });
  return { out, fontNotes };
}

/**
 * Aperçu exact de « Modifier le texte » : la page seule, avec ses lignes corrigées posées par le même code que
 * l'enregistrement, rendue par Poppler à 100 ppp (même taille que la page affichée). Rien n'est gardé.
 */
export async function previewTextEdits(f: InputFile, page: number, modifs: string): Promise<string> {
  return oneJobAtATime(() =>
    withWorkDir(async (dir) => {
      const src = await preparePdf(dir, 0, f);
      requirePdfPermission(src, "modify");
      const n = Math.min(Math.max(1, Math.floor(page) || 1), src.info.pages);
      const edits = parseEdits(modifs, src.info.pages).filter((e) => e.t === "remplacer" && e.p === n);
      if (!edits.length) throw new PdfEngineError("Aucune ligne corrigée sur cette page.");
      const single = join(dir, "page-seule.pdf");
      await qpdfOk(dir, [src.path, "--pages", ".", String(n), "--", single], "Aperçu");
      const p = await preparePdf(dir, 1, { name: src.name, bytes: await readFile(single) });
      const { out } = await applyEdits(
        dir,
        p,
        edits.map((e) => ({ ...e, p: 1 })),
      );
      const r = await runEngine(
        "pdftoppm",
        ["-q", "-r", "100", "-singlefile", "-jpeg", "-jpegopt", "quality=80", out, join(dir, "apercu")],
        { cwd: dir },
      );
      if (r.code !== 0) throw new PdfEngineError("L'aperçu n'a pas pu être affiché.");
      return `data:image/jpeg;base64,${(await readFile(join(dir, "apercu.jpg"))).toString("base64")}`;
    }),
  );
}

async function recadrer(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const p = await preparePdf(dir, 0, inputs[0]!);
  requirePdfPermission(p, "modify");
  const mm = optNum(o, "marge", 10, 1, 80);
  const pts = (mm * 72) / 25.4;
  const pages = new Set(pagesOrThrow(o.pages, p.info.pages));
  const out = await withPdfLib(dir, p, (doc) => {
    doc.getPages().forEach((page, i) => {
      if (!pages.has(i + 1)) return;
      const box = page.getCropBox();
      if (box.width <= pts * 2 + 36 || box.height <= pts * 2 + 36)
        throw new PdfEngineError(`Page ${i + 1} trop petite pour rogner ${mm} mm de chaque côté.`);
      page.setCropBox(box.x + pts, box.y + pts, box.width - 2 * pts, box.height - 2 * pts);
    });
  });
  return {
    outputs: [await pdfOut(dir, out, `${stem(p.name)}-recadre.pdf`, p, { pages: p.info.pages, minRetention: 0.6 })],
    notes: [
      `${mm} mm rognés de chaque côté sur ${pluriel(pages.size, "page")}. Le contenu hors cadre reste dans le fichier (masqué) : pour l'effacer vraiment, utilisez « Caviarder ».`,
    ],
    engines: ["pdf-lib"],
  };
}

async function extraireImages(dir: string, inputs: InputFile[]): Promise<ToolRun> {
  const p = await preparePdf(dir, 0, inputs[0]!);
  requirePdfPermission(p, "copy");
  if (!p.info.imagesCount) return { outputs: [], notes: ["Ce PDF ne contient aucune image."], engines: ["Poppler"] };
  await runEngine("pdfimages", ["-q", "-all", p.path, join(dir, "img")], { cwd: dir });
  const files = await listFiles(dir, "img-");
  if (!files.length) throw new PdfEngineError("Aucune image n'a pu être extraite.");
  const data = await Promise.all(
    files.map(async (f) => ({ name: `${stem(p.name)}-${basename(f).replace(/^img-/, "")}`, data: await readFile(f) })),
  );
  return {
    outputs: [await zipOut(dir, data, `${stem(p.name)}-images.zip`)],
    notes: [`${pluriel(files.length, "image extraite")} dans leur format d'origine (pas de recompression).`],
    engines: ["Poppler"],
  };
}

async function extrairePiecesJointes(dir: string, inputs: InputFile[]): Promise<ToolRun> {
  const p = await preparePdf(dir, 0, inputs[0]!);
  requirePdfPermission(p, "copy");
  const j = await runEngine("qpdf", ["--json=2", "--json-key=attachments", p.path], { cwd: dir });
  const att =
    (JSON.parse(j.stdout.toString("utf8")) as { attachments?: Record<string, { preferredname?: string }> })
      .attachments ?? {};
  const keys = Object.keys(att);
  if (!keys.length) return { outputs: [], notes: ["Ce PDF ne contient aucune pièce jointe."], engines: ["qpdf"] };
  const files: { name: string; data: Uint8Array }[] = [];
  for (const k of keys.slice(0, 200)) {
    const r = await runEngine("qpdf", [p.path, await qpdfArgFile(dir, [`--show-attachment=${k}`])], { cwd: dir });
    if (r.code === 0) files.push({ name: att[k]!.preferredname ?? k, data: r.stdout });
  }
  return {
    outputs: [await zipOut(dir, files, `${stem(p.name)}-pieces-jointes.zip`)],
    notes: [
      `${pluriel(files.length, "pièce jointe")}. ALTAÏR ne les ouvre pas : vérifiez leur provenance avant de les ouvrir (elles peuvent contenir un virus).`,
    ],
    engines: ["qpdf"],
  };
}

// ───────────────────────────── Convertir ─────────────────────────────

async function pdfVersImage(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const p = await preparePdf(dir, 0, inputs[0]!);
  requirePdfPermission(p, "copy");
  const format = (["jpeg", "png", "webp", "tiff"].includes(o.format ?? "") ? o.format : "jpeg") as
    "jpeg" | "png" | "webp" | "tiff";
  const dpi = ["96", "150", "300"].includes(o.dpi ?? "") ? o.dpi! : "150";
  const pages = pagesOrThrow(o.pages, p.info.pages);
  if (pages.length > RENDER_MAX_PAGES)
    throw new PdfEngineError(`${pages.length} pages demandées, ${RENDER_MAX_PAGES} au plus en une fois.`);
  const flag =
    format === "jpeg"
      ? ["-jpeg", "-jpegopt", "quality=90"]
      : format === "tiff"
        ? ["-tiff", "-tiffcompression", "lzw"]
        : ["-png"];
  const outputs: Produced[] = [];
  const { loadImage, createCanvas } =
    format === "webp" ? await import("@napi-rs/canvas") : { loadImage: null, createCanvas: null };
  for (const pg of [...new Set(pages)]) {
    const prefix = join(dir, `rendu-${pg}`);
    const r = await runEngine(
      "pdftoppm",
      ["-q", "-r", dpi, ...flag, "-f", String(pg), "-l", String(pg), "-singlefile", p.path, prefix],
      { cwd: dir },
    );
    const ext = format === "jpeg" ? "jpg" : format === "tiff" ? "tif" : "png";
    let path = `${prefix}.${ext}`;
    if (r.code !== 0) throw new PdfEngineError(`La page ${pg} n'a pas pu être rendue.`);
    if (format === "webp" && loadImage && createCanvas) {
      const img = await loadImageSafe(await readFile(path)).catch(() => {
        throw new PdfEngineError(`La page ${pg} est trop grande pour être convertie : baissez la résolution.`);
      });
      const c = createCanvas(img.width, img.height);
      c.getContext("2d").drawImage(img, 0, 0);
      path = `${prefix}.webp`;
      await writeFile(path, await c.encode("webp", 88));
    }
    const fmt: RealFormat = format;
    outputs.push({
      name: `${stem(p.name)}-p${pg}.${format === "jpeg" ? "jpg" : format === "tiff" ? "tif" : format}`,
      path,
      mime: format === "jpeg" ? "image/jpeg" : `image/${format}`,
      checks: await checkImage(path, { format: fmt }),
    });
  }
  if (outputs.length > 1)
    outputs.push(
      await zipOut(
        dir,
        await Promise.all(outputs.map(async (x) => ({ name: x.name, data: await readFile(x.path) }))),
        `${stem(p.name)}-images.zip`,
      ),
    );
  return {
    outputs,
    notes: [`${pluriel(pages.length, "page")} en ${format.toUpperCase()} à ${dpi} ppp.`],
    engines: ["Poppler"],
  };
}

/** Décode une image (tout format lu par @napi-rs/canvas) en contrôlant sa taille ; HEIC refusé clairement. */
async function decodeImage(bytes: Uint8Array, name: string, format: RealFormat) {
  if (format === "heic")
    throw new PdfEngineError(
      `${name} : le format HEIC (iPhone) n'est pas encore lu par ALTAÏR. Sur iPhone, Réglages › Appareil photo › Formats › « Le plus compatible ».`,
    );
  if (format === "tiff")
    throw new PdfEngineError(
      `${name} : les images TIFF ne sont pas encore lues en entrée (elles sont produites depuis un PDF).`,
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
    img = await loadImage(Buffer.from(bytes));
  } catch {
    throw new PdfEngineError(`${name} : image illisible.`);
  }
  if (img.width > IMAGE_MAX_SIDE || img.height > IMAGE_MAX_SIDE || img.width * img.height > IMAGE_MAX_PIXELS)
    throw new PdfEngineError(
      `${name} : ${img.width} × ${img.height} px, trop grande (${IMAGE_MAX_SIDE} px de côté au plus).`,
    );
  return img;
}

async function imagesVersPdf(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const doc = await PDFDocument.create();
  const a4 = o.page !== "image";
  const { createCanvas } = await import("@napi-rs/canvas");
  for (const [i, f] of inputs.entries()) {
    const file = await prepareFile(dir, i, f);
    if (!isImageFormat(file.format)) throw new PdfEngineError(`${f.name} n'est pas une image.`);
    const img = await decodeImage(f.bytes, f.name, file.format);
    let embedded;
    if (file.format === "jpeg") embedded = await doc.embedJpg(f.bytes);
    else if (file.format === "png") embedded = await doc.embedPng(f.bytes);
    else {
      const c = createCanvas(img.width, img.height);
      c.getContext("2d").drawImage(img, 0, 0);
      embedded = await doc.embedPng(await c.encode("png"));
    }
    if (a4) {
      const [W, H] = img.width > img.height ? [841.89, 595.28] : [595.28, 841.89];
      const m = 28;
      const s = Math.min((W - 2 * m) / img.width, (H - 2 * m) / img.height);
      const page = doc.addPage([W, H]);
      page.drawImage(embedded, {
        x: (W - img.width * s) / 2,
        y: (H - img.height * s) / 2,
        width: img.width * s,
        height: img.height * s,
      });
    } else {
      const s = 72 / 150;
      const page = doc.addPage([img.width * s, img.height * s]);
      page.drawImage(embedded, { x: 0, y: 0, width: img.width * s, height: img.height * s });
    }
  }
  const out = join(dir, "images.pdf");
  await writeFile(out, await doc.save());
  return {
    outputs: [
      await pdfOut(dir, out, `${stem(inputs[0]!.name)}${inputs.length > 1 ? "-et-autres" : ""}.pdf`, null, {
        pages: inputs.length,
      }),
    ],
    notes: [
      `${pluriel(inputs.length, "image")}, une par page${a4 ? " (A4)" : ""}. Pour rendre le texte cherchable, passez ensuite le PDF dans « Rendre un scan cherchable ».`,
    ],
    engines: ["pdf-lib"],
  };
}

async function pdfVersTexte(dir: string, inputs: InputFile[]): Promise<ToolRun> {
  const p = await preparePdf(dir, 0, inputs[0]!);
  requirePdfPermission(p, "copy");
  const r = await runEngine("pdftotext", ["-q", "-layout", "-enc", "UTF-8", p.path, "-"], {
    cwd: dir,
    maxOutputBytes: 128 * 1024 * 1024,
  });
  const text = r.stdout.toString("utf8");
  const out = join(dir, "texte.txt");
  await writeFile(out, text);
  const empty = p.info.pages - p.info.textPages.length;
  const checks: QcCheck[] = [
    {
      label: "Texte extrait",
      status: text.replace(/\s/g, "").length ? "ok" : "echec",
      detail: `${text.length} caractères`,
    },
  ];
  if (empty)
    checks.push({
      label: "Pages sans texte",
      status: "attention",
      detail: `${pluriel(empty, "page scannée")} sans texte : utilisez « Lire le texte » (OCR).`,
    });
  return {
    outputs: [{ name: `${stem(p.name)}.txt`, path: out, mime: "text/plain; charset=utf-8", checks }],
    notes: [],
    engines: ["Poppler"],
  };
}

// ───────────────────────────── OCR ─────────────────────────────

const INSTALLED_LANGS = new Map<string, boolean>();
async function assertLang(dir: string, lang: string) {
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
}

/** Sortie TSV de Tesseract → texte par lignes + mots avec confiance. Règle pure. */
export function parseTesseractTsv(tsv: string, page: number): { text: string; words: OcrWord[] } {
  const rows = tsv.split("\n").slice(1);
  const lines = new Map<string, string[]>();
  const words: OcrWord[] = [];
  const order: string[] = [];
  for (const r of rows) {
    const c = r.split("\t");
    if (c.length < 12 || c[0] !== "5") continue;
    const text = c.slice(11).join("\t").trim();
    if (!text) continue;
    const key = `${c[2]}-${c[3]}-${c[4]}`;
    if (!lines.has(key)) {
      lines.set(key, []);
      order.push(key);
    }
    lines.get(key)!.push(text);
    words.push({ text, conf: Math.round(Number(c[10])), page, line: order.indexOf(key) + 1 });
  }
  return { text: order.map((k) => lines.get(k)!.join(" ")).join("\n"), words };
}

async function ocrImageFile(dir: string, img: string, lang: string, page: number) {
  const r = await runEngine("tesseract", [img, "stdout", "-l", lang, "--psm", "3", "tsv"], {
    cwd: dir,
    maxOutputBytes: 32 * 1024 * 1024,
  });
  if (r.code !== 0) throw new PdfEngineError("La lecture (OCR) a échoué sur cette image.");
  return parseTesseractTsv(r.stdout.toString("utf8"), page);
}

/** Normalise une image d'entrée en PNG lisible par Tesseract (WebP, GIF, AVIF, BMP passent par le décodeur). */
async function imageForOcr(dir: string, f: InputFile, i: number): Promise<string> {
  const file = await prepareFile(dir, i, f);
  if (file.format === "jpeg" || file.format === "png") return file.path;
  const img = await decodeImage(f.bytes, f.name, file.format);
  const { createCanvas } = await import("@napi-rs/canvas");
  const c = createCanvas(img.width, img.height);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, img.width, img.height);
  ctx.drawImage(img, 0, 0);
  const out = join(dir, `ocr-entree-${i}.png`);
  await writeFile(out, await c.encode("png"));
  return out;
}

interface ReadResult {
  text: string;
  words: OcrWord[];
  nativePages: number[];
  ocrPages: number[];
  meanConf: number | null;
}

/** Texte d'un PDF ou d'une image : texte natif quand il existe, OCR seulement sur les pages qui n'en ont pas. */
async function readDocument(dir: string, f: InputFile, lang: string): Promise<ReadResult> {
  const head = await prepareFile(dir, 99, f);
  if (head.format !== "pdf") {
    await assertLang(dir, lang);
    const r = await ocrImageFile(dir, await imageForOcr(dir, f, 0), lang, 1);
    return { ...r, nativePages: [], ocrPages: [1], meanConf: mean(r.words) };
  }
  const p = await preparePdf(dir, 0, f);
  requirePdfPermission(p, "copy");
  const toOcr = Array.from({ length: p.info.pages }, (_, i) => i + 1).filter((n) => !p.info.textPages.includes(n));
  if (toOcr.length > OCR_MAX_PAGES_PER_JOB)
    throw new PdfEngineError(
      `${toOcr.length} pages à lire par OCR, ${OCR_MAX_PAGES_PER_JOB} au plus en une fois : divisez le document.`,
    );
  if (toOcr.length) await assertLang(dir, lang);
  const texts: string[] = [];
  const words: OcrWord[] = [];
  for (let pg = 1; pg <= p.info.pages; pg++) {
    if (!toOcr.includes(pg)) {
      texts.push(p.textPages[pg - 1] ?? "");
      continue;
    }
    const prefix = join(dir, `ocr-${pg}`);
    await runEngine(
      "pdftoppm",
      ["-q", "-r", "300", "-gray", "-png", "-f", String(pg), "-l", String(pg), "-singlefile", p.path, prefix],
      { cwd: dir },
    );
    const r = await ocrImageFile(dir, `${prefix}.png`, lang, pg);
    texts.push(r.text);
    words.push(...r.words);
  }
  return {
    text: texts.join("\n\f"),
    words,
    nativePages: p.info.textPages,
    ocrPages: toOcr,
    meanConf: mean(words),
  };
}

const mean = (w: OcrWord[]) =>
  w.length ? Math.round(w.reduce((s, x) => s + Math.max(0, x.conf), 0) / w.length) : null;
export const LOW_CONFIDENCE = 70;

async function ocrTexte(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const lang = o.lang || "fra+eng";
  const r = await readDocument(dir, inputs[0]!, lang);
  const out = join(dir, "texte-ocr.txt");
  await writeFile(out, r.text.replace(/\f/g, ""));
  const doubtful = r.words.filter((w) => w.conf < LOW_CONFIDENCE && /[\p{L}\p{N}]/u.test(w.text));
  const checks: QcCheck[] = [
    {
      label: "Texte lu",
      status: r.text.replace(/\s/g, "").length ? "ok" : "echec",
      detail: `${r.text.length} caractères`,
    },
  ];
  if (r.ocrPages.length)
    checks.push({
      label: "Confiance de la lecture",
      status: (r.meanConf ?? 0) >= 85 && doubtful.length / Math.max(1, r.words.length) < 0.05 ? "ok" : "attention",
      detail: `${r.meanConf ?? 0} % en moyenne, ${pluriel(doubtful.length, "mot")} douteux à relire`,
    });
  return {
    outputs: [{ name: `${stem(inputs[0]!.name)}-texte.txt`, path: out, mime: "text/plain; charset=utf-8", checks }],
    notes: [
      r.nativePages.length ? `${pluriel(r.nativePages.length, "page")} avec texte natif, lues sans OCR.` : "",
      r.ocrPages.length ? `${pluriel(r.ocrPages.length, "page")} lues par OCR (Tesseract, ${lang}).` : "",
    ].filter(Boolean),
    data: {
      kind: "ocr",
      text: r.text.slice(0, 200_000),
      doubtful: doubtful.slice(0, 300),
      meanConf: r.meanConf,
      ocrPages: r.ocrPages,
    },
    engines: r.ocrPages.length ? ["Poppler", "Tesseract"] : ["Poppler"],
  };
}

async function ocrPdf(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const lang = o.lang || "fra+eng";
  const p = await preparePdf(dir, 0, inputs[0]!);
  requirePdfPermission(p, "modify");
  const toOcr = Array.from({ length: p.info.pages }, (_, i) => i + 1).filter((n) => !p.info.textPages.includes(n));
  if (!toOcr.length)
    return {
      outputs: [],
      notes: ["Toutes les pages ont déjà du texte cherchable : aucun OCR nécessaire."],
      engines: ["Poppler"],
      data: { kind: "ocr-pdf", ocrPages: [] },
    };
  if (toOcr.length > OCR_MAX_PAGES_PER_JOB)
    throw new PdfEngineError(
      `${toOcr.length} pages à lire, ${OCR_MAX_PAGES_PER_JOB} au plus en une fois : divisez le document.`,
    );
  await assertLang(dir, lang);
  // Couche de texte seule (textonly_pdf), posée ensuite sur la page d'origine : l'image ne change pas.
  const layers: string[] = [];
  const words: OcrWord[] = [];
  for (const pg of toOcr) {
    const prefix = join(dir, `ocr-${pg}`);
    await runEngine(
      "pdftoppm",
      ["-q", "-r", "300", "-gray", "-png", "-f", String(pg), "-l", String(pg), "-singlefile", p.path, prefix],
      { cwd: dir },
    );
    const r = await runEngine(
      "tesseract",
      [`${prefix}.png`, `${prefix}-texte`, "-l", lang, "--psm", "3", "-c", "textonly_pdf=1", "pdf", "tsv"],
      { cwd: dir },
    );
    if (r.code !== 0) throw new PdfEngineError(`La lecture de la page ${pg} a échoué.`);
    layers.push(`${prefix}-texte.pdf`);
    try {
      words.push(...parseTesseractTsv(await readFile(`${prefix}-texte.tsv`, "utf8"), pg).words);
    } catch {
      /* TSV absent : la confiance n'est pas affichée pour cette page */
    }
  }
  const layer = join(dir, "couche-texte.pdf");
  await qpdfOk(dir, ["--empty", "--pages", ...layers, "--", layer], "OCR");
  // La couche est mise à l'échelle de chaque page d'origine (pages de tailles différentes) par pdf-lib.
  const out = await withPdfLib(dir, p, async (doc) => {
    const src = await PDFDocument.load(await readFile(layer));
    const embedded = await doc.embedPdf(src, src.getPageIndices());
    toOcr.forEach((pg, i) => {
      const page = doc.getPage(pg - 1);
      const box = page.getMediaBox();
      const rot = page.getRotation().angle % 360;
      const swap = rot === 90 || rot === 270;
      page.drawPage(embedded[i]!, {
        x: box.x,
        y: box.y,
        width: swap ? box.height : box.width,
        height: swap ? box.width : box.height,
      });
    });
  });
  const res = await pdfOut(dir, out, `${stem(p.name)}-cherchable.pdf`, p, {
    pages: p.info.pages,
    sourceInk: await inkOf(dir, p),
  });
  const after = await runEngine("pdftotext", ["-q", "-enc", "UTF-8", out, "-"], {
    cwd: dir,
    maxOutputBytes: 128 * 1024 * 1024,
  });
  const afterPages = splitPages(after.stdout.toString("utf8"), p.info.pages);
  const stillEmpty = toOcr.filter((pg) => (afterPages[pg - 1] ?? "").replace(/\s/g, "").length < 5);
  res.checks.push({
    label: "Texte cherchable ajouté",
    status: stillEmpty.length === toOcr.length ? "echec" : stillEmpty.length ? "attention" : "ok",
    detail: stillEmpty.length
      ? `Aucun texte reconnu ${stillEmpty.length > 1 ? "pages" : "page"} ${stillEmpty.join(", ")}`
      : `${pluriel(toOcr.length, "page")}`,
  });
  const m = mean(words);
  if (m !== null)
    res.checks.push({
      label: "Confiance de la lecture",
      status: m >= 85 ? "ok" : "attention",
      detail: `${m} % en moyenne`,
    });
  return {
    outputs: [res],
    notes: [
      `${pluriel(toOcr.length, "page lue")} par OCR (${lang}) ; l'aspect des pages est inchangé, seul un texte invisible est ajouté.`,
    ],
    data: { kind: "ocr-pdf", ocrPages: toOcr, meanConf: m },
    engines: ["Poppler", "Tesseract", "qpdf", "pdf-lib"],
  };
}

async function verifierFacture(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const r = await readDocument(dir, inputs[0]!, o.lang || "fra+eng");
  const text = r.text.replace(/\f/g, "");
  const report: FinanceReport = checkFinancialText(text);
  const doubtful = r.words.filter((w) => w.conf < LOW_CONFIDENCE && /\d/.test(w.text));
  return {
    outputs: [],
    notes: [
      report.verdict === "ok"
        ? "Calculs cohérents sur ce qui a été lu."
        : report.verdict === "incoherent"
          ? "Au moins un calcul ne tombe pas juste : vérifiez avant de payer ou de saisir."
          : "Des passages demandent une vérification humaine.",
      "Aucun montant n'est corrigé automatiquement : la valeur lue reste celle affichée.",
    ],
    data: {
      kind: "facture",
      report,
      text: text.slice(0, 100_000),
      doubtfulNumbers: doubtful.slice(0, 100),
      ocrPages: r.ocrPages,
    },
    engines: r.ocrPages.length ? ["Poppler", "Tesseract"] : ["Poppler"],
  };
}

// ───────────────────────────── Protéger ─────────────────────────────

async function analyser(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const f = { ...inputs[0]!, password: o.password || inputs[0]!.password };
  const file = await prepareFile(dir, 0, f);
  if (file.format !== "pdf") throw new PdfEngineError(`${f.name} n'est pas un PDF.`);
  const info: PdfInspection = await inspectPdf(dir, file.path, { password: f.password, size: file.size });
  const sigs: SignatureReport | null =
    info.locked || !info.active.signatures ? null : await verifySignatures(await readFile(file.path));
  return { outputs: [], notes: [], data: { kind: "analyse", info, signatures: sigs }, engines: ["qpdf", "Poppler"] };
}

function strongEnough(pw: string, label: string) {
  if (pw.length < 8) throw new PdfEngineError(`${label} : 8 caractères au moins.`);
  if (pw.length > 127) throw new PdfEngineError(`${label} : 127 caractères au plus.`);
  if (/[\r\n]/.test(pw)) throw new PdfEngineError(`${label} : retours à la ligne interdits.`);
}

async function encryptTo(dir: string, src: string, out: string, user: string, owner: string, o: Opts) {
  const print = optBool(o, "impression", true) ? "full" : "none";
  const extract = optBool(o, "copie", false) ? "y" : "n";
  const modify = optBool(o, "modification", false) ? "all" : "none";
  const args = await qpdfArgFile(dir, [
    "--encrypt",
    user,
    owner,
    "256",
    `--print=${print}`,
    `--extract=${extract}`,
    `--modify=${modify}`,
    "--",
  ]);
  await qpdfOk(dir, [src, args, out], "Protection");
}

async function proteger(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const p = await preparePdf(dir, 0, inputs[0]!);
  if (p.info.encryption && !p.ownerMatched)
    throw new PdfEngineError(
      "Ce PDF est déjà protégé : utilisez « Changer le mot de passe » avec son mot de passe propriétaire.",
    );
  const user = o.ouverture ?? "";
  strongEnough(user, "Mot de passe d'ouverture");
  const owner = o.proprietaire || `${user}#${randomBytes(24).toString("base64url")}`;
  if (o.proprietaire) strongEnough(owner, "Mot de passe propriétaire");
  const out = join(dir, "protege.pdf");
  await encryptTo(dir, p.path, out, user, owner, o);
  return {
    outputs: [
      await pdfOut(dir, out, `${stem(p.name)}-protege.pdf`, p, {
        pages: p.info.pages,
        openPassword: user,
        mustBeEncrypted: true,
      }),
    ],
    notes: [
      "Chiffrement AES-256. ALTAÏR ne garde aucun mot de passe : notez-le, il ne pourra pas être retrouvé.",
      o.proprietaire
        ? ""
        : "Sans mot de passe propriétaire, un mot de passe aléatoire est posé : les droits ne pourront plus être changés.",
    ].filter(Boolean),
    engines: ["qpdf"],
  };
}

async function deverrouiller(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const f = { ...inputs[0]!, password: o.password || inputs[0]!.password };
  if (!f.password) throw new PdfEngineError("Indiquez le mot de passe du document.");
  const p = await preparePdf(dir, 0, f);
  if (!p.info.encryption) throw new PdfEngineError("Ce PDF n'est pas protégé : rien à déverrouiller.");
  const restricted = Object.entries(p.info.permissions).some(([, v]) => !v);
  if (restricted && !p.ownerMatched)
    throw new PdfEngineError(
      "Ce mot de passe ouvre le document mais ses droits limitent la copie ou la modification : il faut le mot de passe propriétaire pour en faire une copie libre.",
      { reason: "restriction" },
    );
  return {
    outputs: [
      await pdfOut(dir, p.path, `${stem(p.name)}-deverrouille.pdf`, p, { pages: p.info.pages, mustBeDecrypted: true }),
    ],
    notes: ["Copie sans mot de passe. Le document d'origine reste inchangé de votre côté."],
    engines: ["qpdf"],
  };
}

async function changerMotDePasse(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const f = { ...inputs[0]!, password: o.password || inputs[0]!.password };
  if (!f.password) throw new PdfEngineError("Indiquez le mot de passe actuel.");
  const p = await preparePdf(dir, 0, f);
  if (!p.info.encryption) throw new PdfEngineError("Ce PDF n'a pas de mot de passe : utilisez « Protéger ».");
  if (!p.ownerMatched)
    throw new PdfEngineError("Il faut le mot de passe propriétaire du document pour changer sa protection.", {
      reason: "restriction",
    });
  const user = o.ouverture ?? "";
  strongEnough(user, "Nouveau mot de passe");
  const out = join(dir, "nouveau.pdf");
  const perms = {
    impression: p.info.permissions.print ? "1" : "0",
    copie: p.info.permissions.copy ? "1" : "0",
    modification: p.info.permissions.modify ? "1" : "0",
  };
  await encryptTo(dir, p.path, out, user, f.password, perms);
  return {
    outputs: [
      await pdfOut(dir, out, `${stem(p.name)}-nouveau-mot-de-passe.pdf`, p, {
        pages: p.info.pages,
        openPassword: user,
        mustBeEncrypted: true,
      }),
    ],
    notes: ["Mêmes droits qu'avant ; le mot de passe propriétaire ne change pas."],
    engines: ["qpdf"],
  };
}

const ACTIVE_ACTIONS = new Set([
  "/JavaScript",
  "/Launch",
  "/SubmitForm",
  "/ImportData",
  "/RichMediaExecute",
  "/Rendition",
  "/GoToE",
]);

function drop(dict: PDFDict, key: string): number {
  dict.delete(PDFName.of(key));
  return 1;
}

/** Retire scripts, actions automatiques, contenus multimédias et (au choix) pièces jointes. Rend le nombre d'éléments retirés. */
function stripActive(doc: PDFDocument, removeAttachments: boolean): number {
  let n = 0;
  const cat = doc.catalog;
  for (const k of ["OpenAction", "AA"]) if (cat.has(PDFName.of(k))) n += drop(cat, k);
  const names = cat.lookupMaybe(PDFName.of("Names"), PDFDict);
  if (names) {
    for (const k of ["JavaScript", ...(removeAttachments ? ["EmbeddedFiles"] : [])])
      if (names.has(PDFName.of(k))) n += drop(names, k);
  }
  // Fichiers associés (PDF 2.0, /AF) : autre chemin vers les pièces jointes.
  if (removeAttachments && cat.has(PDFName.of("AF"))) n += drop(cat, "AF");
  const form = cat.lookupMaybe(PDFName.of("AcroForm"), PDFDict);
  if (form?.has(PDFName.of("XFA"))) n += drop(form, "XFA");
  for (const page of doc.getPages()) {
    const node = page.node;
    if (node.has(PDFName.of("AA"))) n += drop(node, "AA");
    if (removeAttachments && node.has(PDFName.of("AF"))) n += drop(node, "AF");
    const annots = node.lookupMaybe(PDFName.of("Annots"), PDFArray);
    if (!annots) continue;
    const keep: PDFObject[] = [];
    for (let i = 0; i < annots.size(); i++) {
      const ref: PDFObject = annots.get(i);
      const a: PDFDict | undefined = doc.context.lookupMaybe(ref, PDFDict);
      if (!a) continue;
      const sub = a.get(PDFName.of("Subtype"))?.toString();
      const action = a.lookupMaybe(PDFName.of("A"), PDFDict);
      const s = action?.get(PDFName.of("S"))?.toString();
      const bad =
        (s && ACTIVE_ACTIONS.has(s)) ||
        sub === "/RichMedia" ||
        sub === "/Screen" ||
        sub === "/Movie" ||
        sub === "/Sound" ||
        (removeAttachments && sub === "/FileAttachment");
      if (bad) n++;
      else {
        if (a.has(PDFName.of("AA"))) n += drop(a, "AA");
        keep.push(ref);
      }
    }
    node.set(PDFName.of("Annots"), doc.context.obj(keep));
  }
  return n;
}

function stripMetadata(doc: PDFDocument): void {
  doc.catalog.delete(PDFName.of("Metadata"));
  doc.catalog.delete(PDFName.of("PieceInfo"));
  for (const page of doc.getPages()) {
    page.node.delete(PDFName.of("Metadata"));
    page.node.delete(PDFName.of("PieceInfo"));
  }
  // Dictionnaire Info (auteur, logiciel, dates…) vidé ; la réécriture par qpdf retire ensuite les objets orphelins.
  const info = (doc as unknown as { getInfoDict(): PDFDict }).getInfoDict();
  for (const k of info.keys()) info.delete(k);
}

/** Réécriture par qpdf : seuls les objets encore utilisés sont gardés (scripts ou métadonnées détachés disparus). */
async function rewriteClean(dir: string, src: string): Promise<string> {
  const out = join(dir, `propre-${Date.now()}.pdf`);
  await qpdfOk(dir, [src, "--object-streams=generate", "--remove-unreferenced-resources=yes", out], "Nettoyage");
  return out;
}

async function verifyClean(dir: string, path: string, size: number) {
  const info = await inspectPdf(dir, path, { size });
  return info;
}

async function assainir(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const p = await preparePdf(dir, 0, inputs[0]!);
  requirePdfPermission(p, "modify");
  const removeAtt = optBool(o, "pieces", true);
  let removed = 0;
  const out = await rewriteClean(
    dir,
    await withPdfLib(dir, p, (doc) => {
      removed = stripActive(doc, removeAtt);
      stripMetadata(doc);
    }),
  );
  const res = await pdfOut(dir, out, `${stem(p.name)}-assaini.pdf`, p, { pages: p.info.pages });
  const after = await verifyClean(dir, out, (await stat(out)).size);
  const left = { ...after.active, embeddedFiles: removeAtt ? after.active.embeddedFiles : false, signatures: 0 };
  res.checks.push({
    label: "Contenu actif retiré",
    status: hasActiveContent(left) ? "echec" : "ok",
    detail: hasActiveContent(left)
      ? "Des scripts ou actions restent dans le fichier."
      : `${pluriel(removed, "élément retiré")}`,
  });
  res.checks.push(await metadataCheck(dir, out));
  return {
    outputs: [res],
    notes: [
      "Scripts, actions automatiques, multimédia" + (removeAtt ? ", pièces jointes" : "") + " et métadonnées retirés.",
      p.info.active.signatures ? "Attention : modifier un PDF signé invalide sa signature." : "",
    ].filter(Boolean),
    engines: ["pdf-lib", "qpdf"],
  };
}

async function metadataCheck(dir: string, path: string): Promise<QcCheck> {
  const j = await runEngine("qpdf", ["--json=2", "--json-key=qpdf", path], {
    cwd: dir,
    maxOutputBytes: 256 * 1024 * 1024,
  });
  const s = j.stdout.toString("utf8");
  const left = [
    "/Author",
    "/Creator",
    "/Producer",
    "/CreationDate",
    "/ModDate",
    "/Title",
    "/Subject",
    "/Keywords",
  ].filter((k) => s.includes(`"${k}"`));
  const xmp = s.includes('"/Type": "/Metadata"');
  return {
    label: "Métadonnées effacées",
    status: left.length || xmp ? "echec" : "ok",
    detail:
      left.length || xmp
        ? `Restent : ${[...left, ...(xmp ? ["XMP"] : [])].join(", ")}`
        : "Auteur, logiciel, dates, XMP",
  };
}

async function metadonnees(dir: string, inputs: InputFile[]): Promise<ToolRun> {
  const p = await preparePdf(dir, 0, inputs[0]!);
  requirePdfPermission(p, "modify");
  const out = await rewriteClean(dir, await withPdfLib(dir, p, (doc) => stripMetadata(doc)));
  const res = await pdfOut(dir, out, `${stem(p.name)}-sans-metadonnees.pdf`, p, { pages: p.info.pages });
  res.checks.push(await metadataCheck(dir, out));
  return { outputs: [res], notes: [], engines: ["pdf-lib", "qpdf"] };
}

/** Mots (positions) d'une page, depuis `pdftotext -bbox`. Règle pure. */
export function parseBbox(
  html: string,
): { width: number; height: number; words: { x0: number; y0: number; x1: number; y1: number; text: string }[] }[] {
  const pages: ReturnType<typeof parseBbox> = [];
  const decode = (s: string) =>
    s
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'");
  for (const pm of html.matchAll(/<page width="([\d.]+)" height="([\d.]+)">([\s\S]*?)<\/page>/g)) {
    const words = [
      ...pm[3]!.matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([\s\S]*?)<\/word>/g),
    ].map((w) => ({
      x0: Number(w[1]),
      y0: Number(w[2]),
      x1: Number(w[3]),
      y1: Number(w[4]),
      text: decode(w[5]!),
    }));
    pages.push({ width: Number(pm[1]), height: Number(pm[2]), words });
  }
  return pages;
}

/** Mots à masquer d'une page : suites de mots égales (sans accents ni casse) à l'un des termes. Règle pure. */
export function redactionHits(words: { text: string }[], terms: string[]): number[] {
  const norm = (s: string) => normalizedWords(s).join(" ");
  const nw = words.map((w) => norm(w.text));
  const hits = new Set<number>();
  for (const t of terms) {
    const tw = normalizedWords(t);
    if (!tw.length) continue;
    for (let i = 0; i + tw.length <= nw.length; i++) {
      let ok = true;
      for (let k = 0; k < tw.length && ok; k++)
        ok = nw[i + k] === tw[k] || (tw.length === 1 && nw[i + k]!.includes(tw[0]!) && tw[0]!.length >= 4);
      if (ok) for (let k = 0; k < tw.length; k++) hits.add(i + k);
    }
  }
  return [...hits];
}

async function caviarder(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const p = await preparePdf(dir, 0, inputs[0]!);
  requirePdfPermission(p, "modify");
  const terms = (o.termes ?? "")
    .split(";")
    .map((t) => t.trim())
    .filter((t) => t.length >= 2)
    .slice(0, 40);
  if (!terms.length) throw new PdfEngineError("Indiquez au moins un mot ou un nombre à masquer.");
  const bb = await runEngine("pdftotext", ["-q", "-bbox", "-enc", "UTF-8", p.path, "-"], {
    cwd: dir,
    maxOutputBytes: 256 * 1024 * 1024,
  });
  const pages = parseBbox(bb.stdout.toString("utf8"));
  const targets = pages.map((pg, i) => ({ i, pg, hits: redactionHits(pg.words, terms) })).filter((x) => x.hits.length);
  if (!targets.length)
    return {
      outputs: [],
      notes: [
        "Aucun de ces mots n'a été trouvé dans le texte du document (une page scannée doit d'abord passer par l'OCR).",
      ],
      engines: ["Poppler"],
    };
  const { createCanvas } = await import("@napi-rs/canvas");
  const DPI = 200;
  const out = await withPdfLib(dir, p, async (doc) => {
    for (const t of targets) {
      const prefix = join(dir, `cav-${t.i + 1}`);
      await runEngine(
        "pdftoppm",
        ["-q", "-r", String(DPI), "-png", "-f", String(t.i + 1), "-l", String(t.i + 1), "-singlefile", p.path, prefix],
        { cwd: dir },
      );
      const img = await loadImageSafe(await readFile(`${prefix}.png`)).catch(() => {
        throw new PdfEngineError(`La page ${t.i + 1} est trop grande pour être traitée.`);
      });
      const c = createCanvas(img.width, img.height);
      const ctx = c.getContext("2d");
      ctx.drawImage(img, 0, 0);
      ctx.fillStyle = "#000";
      const sx = img.width / t.pg.width,
        sy = img.height / t.pg.height;
      for (const h of t.hits) {
        const w = t.pg.words[h]!;
        ctx.fillRect(w.x0 * sx - 2, w.y0 * sy - 2, (w.x1 - w.x0) * sx + 4, (w.y1 - w.y0) * sy + 4);
      }
      const png = await doc.embedPng(await c.encode("png"));
      const page = doc.getPage(t.i);
      const box = page.getMediaBox();
      // La page caviardée est remplacée par son image : plus aucun texte, objet ou calque caché sous le rectangle noir.
      const fresh = doc.insertPage(t.i, [box.width, box.height]);
      fresh.drawImage(png, { x: 0, y: 0, width: box.width, height: box.height });
      doc.removePage(t.i + 1);
    }
  });
  const res = await pdfOut(dir, out, `${stem(p.name)}-caviarde.pdf`, p, { pages: p.info.pages, textMayChange: true });
  const after = await runEngine("pdftotext", ["-q", "-enc", "UTF-8", out, "-"], {
    cwd: dir,
    maxOutputBytes: 128 * 1024 * 1024,
  });
  const leftover = terms.filter((t) =>
    normalizedWords(after.stdout.toString("utf8")).join(" ").includes(normalizedWords(t).join(" ")),
  );
  res.checks.push({
    label: "Mots introuvables dans le fichier produit",
    status: leftover.length ? "echec" : "ok",
    detail: leftover.length
      ? `Encore présents : ${leftover.join(", ")}`
      : `${pluriel(
          targets.reduce((s, t) => s + t.hits.length, 0),
          "mot masqué",
        )}`,
  });
  return {
    outputs: [res],
    notes: [
      `${targets.length > 1 ? "Pages" : "Page"} ${targets.map((t) => t.i + 1).join(", ")} : ${targets.length > 1 ? "transformées" : "transformée"} en image avec les mots noircis : leur texte n'est plus sélectionnable (c'est ce qui rend le masquage définitif).`,
    ],
    engines: ["Poppler", "pdf-lib"],
  };
}

async function signatures(dir: string, inputs: InputFile[]): Promise<ToolRun> {
  const file = await prepareFile(dir, 0, inputs[0]!);
  if (file.format !== "pdf") throw new PdfEngineError("Ce fichier n'est pas un PDF.");
  const rep = await verifySignatures(await readFile(file.path));
  return {
    outputs: [],
    notes: rep.signatures.length
      ? [
          "Intégrité vérifiée par calcul (empreinte et signature). La confiance dans l'émetteur (liste de confiance européenne) n'est pas encore contrôlée.",
        ]
      : ["Aucune signature numérique dans ce PDF. Une image de signature n'est pas une signature numérique."],
    data: { kind: "signatures", report: rep },
    engines: ["node-forge"],
  };
}

// ───────────────────────────── Réparer et alléger ─────────────────────────────

async function reparer(dir: string, inputs: InputFile[]): Promise<ToolRun> {
  const file = await prepareFile(dir, 0, inputs[0]!);
  if (file.format !== "pdf")
    throw new PdfEngineError("Ce fichier ne commence pas comme un PDF : il ne peut pas être réparé.");
  const pw = await passwordArgs(dir, inputs[0]!.password);
  const declared =
    Number(
      (await runEngine("qpdf", [...pw, "--show-npages", file.path], { cwd: dir })).stdout.toString("utf8").trim(),
    ) || null;
  const attempts: { engine: string; path: string }[] = [];
  const q = join(dir, "repare-qpdf.pdf");
  const r1 = await runEngine("qpdf", [...pw, "--decrypt", "--object-streams=generate", file.path, q], { cwd: dir });
  if (r1.code === 0 || r1.code === 3) attempts.push({ engine: "qpdf", path: q });
  const g = join(dir, "repare-gs.pdf");
  if (!inputs[0]!.password) {
    const r2 = await runEngine(
      "gs",
      ["-q", "-dSAFER", "-dNOPAUSE", "-dBATCH", "-sDEVICE=pdfwrite", `-sOutputFile=${g}`, file.path],
      { cwd: dir },
    ).catch(() => null);
    if (r2 && r2.code === 0) attempts.push({ engine: "Ghostscript", path: g });
  }
  let best: { engine: string; path: string; checks: QcCheck[]; pages: number } | null = null;
  for (const a of attempts) {
    const checks = await checkPdf(dir, a.path, { pages: null });
    const pages =
      Number((await runEngine("qpdf", ["--show-npages", a.path], { cwd: dir })).stdout.toString("utf8").trim()) || 0;
    const v = qcVerdict(checks);
    const score = (v === "ok" ? 2 : v === "attention" ? 1 : 0) * 100000 + pages;
    const bestScore = best
      ? (qcVerdict(best.checks) === "ok" ? 2 : qcVerdict(best.checks) === "attention" ? 1 : 0) * 100000 + best.pages
      : -1;
    if (score > bestScore) best = { ...a, checks, pages };
  }
  if (!best || qcVerdict(best.checks) === "echec")
    throw new PdfEngineError(
      "Réparation impossible : ni qpdf ni Ghostscript n'ont pu reconstruire un PDF lisible. Les données sont probablement perdues.",
    );
  const partial = declared != null && best.pages < declared;
  best.checks.push({
    label: "Pages récupérées",
    status: partial ? "attention" : "ok",
    detail:
      declared != null
        ? `${best.pages} sur ${declared} annoncées`
        : `${best.pages} (nombre d'origine illisible : impossible de savoir s'il en manque)`,
  });
  return {
    outputs: [{ name: `${stem(file.name)}-repare.pdf`, path: best.path, mime: PDF_MIME, checks: best.checks }],
    notes: [
      partial
        ? `Récupération PARTIELLE : ${pluriel(declared! - best.pages, "page perdue")}.`
        : `Reconstruit par ${best.engine}, structure vérifiée, pages affichées.`,
    ],
    engines: attempts.map((a) => a.engine),
  };
}

const GS_PRESET: Record<string, { settings: string; dpi: number }> = {
  equilibre: { settings: "/ebook", dpi: 150 },
  maximal: { settings: "/screen", dpi: 96 },
};

async function gsCompress(dir: string, src: string, out: string, dpi: number, settings: string) {
  const r = await runEngine(
    "gs",
    [
      "-q",
      "-dSAFER",
      "-dNOPAUSE",
      "-dBATCH",
      "-sDEVICE=pdfwrite",
      "-dCompatibilityLevel=1.6",
      `-dPDFSETTINGS=${settings}`,
      "-dDetectDuplicateImages=true",
      "-dCompressFonts=true",
      "-dSubsetFonts=true",
      "-dDownsampleColorImages=true",
      "-dDownsampleGrayImages=true",
      `-dColorImageResolution=${dpi}`,
      `-dGrayImageResolution=${dpi}`,
      "-dMonoImageResolution=300",
      `-sOutputFile=${out}`,
      src,
    ],
    { cwd: dir },
  );
  if (r.code !== 0) throw new PdfEngineError("La compression a échoué (Ghostscript).");
}

async function compressOne(
  dir: string,
  f: InputFile,
  i: number,
  o: Opts,
): Promise<{ out: Produced | null; note: string; engines: string[] }> {
  const p = await preparePdf(dir, i, f);
  requirePdfPermission(p, "modify");
  const level = ["sans-perte", "equilibre", "maximal", "cible"].includes(o.niveau ?? "") ? o.niveau! : "equilibre";
  const before = p.info.size;
  const lossless = join(dir, `c${i}-sans-perte.pdf`);
  await qpdfOk(
    dir,
    [
      p.path,
      "--object-streams=generate",
      "--recompress-flate",
      "--compression-level=9",
      "--remove-unreferenced-resources=yes",
      lossless,
    ],
    "Compression",
  );
  const engines = ["qpdf"];
  let path = lossless;
  if (level === "equilibre" || level === "maximal") {
    const g = join(dir, `c${i}-gs.pdf`);
    await gsCompress(dir, p.path, g, GS_PRESET[level]!.dpi, GS_PRESET[level]!.settings);
    engines.push("Ghostscript");
    if ((await stat(g)).size < (await stat(path)).size) path = g;
  } else if (level === "cible") {
    const target = optNum(o, "cible", 2, 1, 100) * 1024 * 1024;
    const ladder = [200, 150, 110, 72].slice(0, TARGET_SIZE_MAX_ATTEMPTS - 1);
    if ((await stat(path)).size > target) {
      engines.push("Ghostscript");
      for (const dpi of ladder) {
        const g = join(dir, `c${i}-${dpi}.pdf`);
        await gsCompress(dir, p.path, g, dpi, dpi >= 150 ? "/ebook" : "/screen");
        if ((await stat(g)).size < (await stat(path)).size) path = g;
        if ((await stat(path)).size <= target) break;
      }
    }
  }
  const after = (await stat(path)).size;
  if (after >= before)
    return {
      out: null,
      note: `${p.name} : déjà optimisé (${frBytes(before)}), aucune version plus légère sans dégrader le document.`,
      engines,
    };
  const res = await pdfOut(dir, path, `${stem(p.name)}-compresse.pdf`, p, {
    pages: p.info.pages,
    sourceInk: await inkOf(dir, p),
  });
  res.checks.unshift({
    label: "Poids",
    status: "ok",
    detail: `${frBytes(before)} → ${frBytes(after)} (−${Math.round((1 - after / before) * 100)} %)`,
  });
  if (level === "cible") {
    const target = optNum(o, "cible", 2, 1, 100) * 1024 * 1024;
    if (after > target)
      res.checks.push({
        label: "Taille cible",
        status: "attention",
        detail: `Non atteinte : ${frBytes(after)} au mieux sans rendre le texte illisible.`,
      });
  }
  return { out: res, note: `${p.name} : ${frBytes(before)} → ${frBytes(after)}.`, engines };
}

async function compresser(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const outputs: Produced[] = [];
  const notes: string[] = [];
  const engines = new Set<string>();
  for (const [i, f] of inputs.entries()) {
    const r = await compressOne(dir, f, i, o);
    if (r.out) outputs.push(r.out);
    notes.push(r.note);
    r.engines.forEach((e) => engines.add(e));
  }
  return { outputs, notes, engines: [...engines] };
}

// ───────────────────────────── Comparer ─────────────────────────────

async function comparer(dir: string, inputs: InputFile[]): Promise<ToolRun> {
  const a = await preparePdf(dir, 0, inputs[0]!);
  const b = await preparePdf(dir, 1, inputs[1]!);
  requirePdfPermission(a, "copy");
  requirePdfPermission(b, "copy");
  const diff: DiffLine[] = lineDiff(a.textPages, b.textPages);
  const changed = diff.filter((d) => d.op !== "same");
  // Différence visuelle page par page (rendu basse définition, part de pixels qui changent).
  const visual: { page: number; ratio: number | null }[] = [];
  const n = Math.min(a.info.pages, b.info.pages, 60);
  for (let pg = 1; pg <= n; pg++) {
    const pa = join(dir, `va-${pg}`),
      pb = join(dir, `vb-${pg}`);
    await runEngine(
      "pdftoppm",
      ["-q", "-r", "40", "-png", "-f", String(pg), "-l", String(pg), "-singlefile", a.path, pa],
      { cwd: dir },
    );
    await runEngine(
      "pdftoppm",
      ["-q", "-r", "40", "-png", "-f", String(pg), "-l", String(pg), "-singlefile", b.path, pb],
      { cwd: dir },
    );
    try {
      const [ia, ib] = await Promise.all([
        loadImageSafe(await readFile(`${pa}.png`)),
        loadImageSafe(await readFile(`${pb}.png`)),
      ]);
      if (ia.width !== ib.width || ia.height !== ib.height) {
        visual.push({ page: pg, ratio: 1 });
        continue;
      }
      const { createCanvas } = await import("@napi-rs/canvas");
      const ca = createCanvas(ia.width, ia.height),
        cb = createCanvas(ib.width, ib.height);
      ca.getContext("2d").drawImage(ia, 0, 0);
      cb.getContext("2d").drawImage(ib, 0, 0);
      const da = ca.getContext("2d").getImageData(0, 0, ia.width, ia.height).data;
      const db = cb.getContext("2d").getImageData(0, 0, ib.width, ib.height).data;
      let diffPx = 0;
      for (let k = 0; k < da.length; k += 4)
        if (Math.abs(da[k]! - db[k]!) + Math.abs(da[k + 1]! - db[k + 1]!) + Math.abs(da[k + 2]! - db[k + 2]!) > 60)
          diffPx++;
      visual.push({ page: pg, ratio: diffPx / (da.length / 4) });
    } catch {
      visual.push({ page: pg, ratio: null });
    }
  }
  const money = changed.filter((d) => /\d+[.,]\d{2}/.test(d.text));
  const report = [
    `Comparaison : ${a.name} → ${b.name}`,
    `Pages : ${a.info.pages} → ${b.info.pages}`,
    `Lignes ajoutées : ${changed.filter((d) => d.op === "add").length}, retirées : ${changed.filter((d) => d.op === "del").length}`,
    "",
    ...changed.map((d) => `${d.op === "add" ? "+" : "−"} p.${d.page} ${d.text}`),
  ].join("\n");
  const out = join(dir, "differences.txt");
  await writeFile(out, report);
  return {
    outputs: [
      {
        name: "rapport-differences.txt",
        path: out,
        mime: "text/plain; charset=utf-8",
        checks: [{ label: "Rapport", status: "ok", detail: `${pluriel(changed.length, "ligne modifiée")}` }],
      },
    ],
    notes: [
      a.info.pages !== b.info.pages ? `Nombre de pages différent : ${a.info.pages} → ${b.info.pages}.` : "",
      a.info.textPages.length < a.info.pages || b.info.textPages.length < b.info.pages
        ? "Une partie des pages est scannée (sans texte) : seule la comparaison visuelle vaut pour elles."
        : "",
    ].filter(Boolean),
    data: {
      kind: "comparaison",
      diff: changed.slice(0, 2000),
      money: money.slice(0, 300),
      visual,
      pages: [a.info.pages, b.info.pages],
    },
    engines: ["Poppler"],
  };
}

export const TOOL_RUNNERS: Record<string, (dir: string, inputs: InputFile[], o: Opts) => Promise<ToolRun>> = {
  ...OFFICE_RUNNERS,
  fusionner,
  diviser,
  extraire,
  supprimer,
  organiser,
  pivoter,
  "pages-blanches": pagesBlanches,
  numeroter,
  filigrane,
  modifier,
  recadrer,
  "extraire-images": extraireImages,
  "extraire-pieces-jointes": extrairePiecesJointes,
  "pdf-vers-image": pdfVersImage,
  "images-vers-pdf": imagesVersPdf,
  "pdf-vers-texte": pdfVersTexte,
  "ocr-pdf": ocrPdf,
  "ocr-texte": ocrTexte,
  "verifier-facture": verifierFacture,
  analyser,
  proteger,
  deverrouiller,
  "changer-mot-de-passe": changerMotDePasse,
  assainir,
  metadonnees,
  caviarder,
  signatures,
  reparer,
  compresser,
  comparer,
};
