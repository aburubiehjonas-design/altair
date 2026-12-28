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
import { pushTo } from "@/lib/cache/memo";
import { setImmediate } from "node:timers/promises";
import { deNom } from "@/lib/format/lieu";
import { toRows } from "./rows";
import { shrinkImages } from "./shrink-images";
import { readSettings, writeSettings } from "./document-settings";
import { carryGuide, emptyGuide, guideOf, tagLayers, type Guide, type Part } from "./bookmarks";
import { pluriel } from "@/lib/format/pluriel";
import { createHash, randomBytes } from "node:crypto";
import { open, readFile, writeFile, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { Zip, ZipDeflate, ZipPassThrough } from "fflate";
import {
  LineCapStyle,
  PDFDocument,
  beginText,
  clip,
  endPath,
  endText,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  setCharacterSpacing,
  setCharacterSqueeze,
  setFillingRgbColor,
  setFontAndSize,
  setTextMatrix,
  PDFOperator,
  PDFOperatorNames,
  PDFName,
  PDFDict,
  PDFArray,
  PDFHexString,
  PDFString,
  StandardFonts,
  degrees,
  rgb,
  drawImage,
  type PDFFont,
  type PDFObject,
} from "pdf-lib";
import { settleLayer, type Found } from "./ocr-layer";
import { openFile, openPdf } from "./open-pdf";
import { EDIT_COLORS, parseEdits, shownSize, toPdfPoint, type Edit } from "./annotate";
import { alignShift, spacedText, textFreeCopy, type FontVerdict } from "./text-edit";
import { parMorceaux } from "@/lib/files/par-morceaux";
import { checkFinancialText, financeTries, INVOICE_MAX_TEXT, type FinanceReport } from "./finance-check";
import { PdfEngineError, engineFailed, oneJobAtATime, qpdfJobFile, reportStep, runEngine, withWorkDir } from "./exec";
import {
  addNote,
  changeImages,
  dropImages,
  drawnLooks,
  usedCodes,
  type CodeUse,
  type DrawnLook,
  namedWords,
  type ImageChange,
} from "./page-objects";
import { fillFields, hideAnswered } from "./form-fields";
import { countUnder, hideMasked } from "./over-annots";
import { fullPagePlacement, pageView } from "./geometry";
import { exactFontkit } from "@/lib/documents/pdf-scripts";
import { pdfwrite } from "./pdfwrite";
import { plainFonts, type Written } from "./plain-font";
import { drawnNotes, openBlocks, withoutNotes } from "./text-blocks";
import { linePen, sentences, type Rewrite } from "./text-flow";
import { withFoundTable } from "./xref-rescue";
import {
  PDF_MIME,
  assertLang,
  innerDicts,
  embedImage,
  imageForOcr,
  eraseImages,
  forgottenFigures,
  mapLanes,
  type EmbeddedImage,
  ocrImageFile,
  merit,
  unbend,
  pageForOcr,
  pageImage,
  parseTesseractTsv,
  pdfOut,
  qpdfOk,
  rewriteClean,
  stem,
  stripMetadata,
  photoPages,
  uprightCanvas,
  uprightForOcr,
  type UprightImage,
  withPdfLib,
  type OcrWord,
  type Opts,
  type Produced,
  type ToolRun,
} from "./helpers";
import { hasPhotoTraces } from "./photo-metadata";
import { caviarder, parseBbox } from "./redact";
import { inspectPdf, passwordArgs, type PdfInspection } from "./inspect";
import {
  IMAGES_MAX_TOTAL_BYTES,
  IMAGE_MAX_PIXELS,
  OCR_MAX_PAGES_PER_JOB,
  RENDER_MAX_PAGES,
  TARGET_SIZE_MAX_ATTEMPTS,
  frBytes,
} from "./limits";
import {
  COMPARE_DPI,
  SCAN_COMPARE_DPI,
  hasInk,
  isBlankScan,
  pageChange,
  rasterRgba,
  renderPage,
  renderPages,
  withDpi,
} from "./page-raster";
import {
  hasActiveContent,
  newPassword,
  normalizedWords,
  pageList,
  parsePageRanges,
  parseSetting,
  plainDashes,
  splitPages,
  bareText,
} from "./parse";
import {
  isOwnerPassword,
  passwordError,
  passwordRoles,
  prepareFile,
  preparePdf,
  requirePdfPermission,
  visibleCopy,
  type InputFile,
  type PreparedPdf,
} from "./prepare";
import { checkImage, checkPdf, listFiles, pageInk, pageRuns, qcVerdict, type QcCheck } from "./qc";
import { layersOff } from "./hidden";
import { checkEInvoice, EINVOICE_MAX_BYTES } from "./finance-einvoice";
import { joinedContent, joinedFiles } from "./attachments";
import { onPages } from "./signature-verdict";
import { compareWithSigned } from "./signed-changes";
import { verifySignatures, type SignatureReport } from "./signatures";
import { lineDiff, pairPages, splitMoved } from "./diff";
import { OFFICE_RUNNERS } from "./office";
import { pdfVersExcel } from "./excel";
import { logged } from "@/lib/fallback";
import { loadImageSafe, readImageHeader } from "@/lib/images/safe-image";
import { unreadAfter, unreadCheck, type Box } from "./ocr-unread";
import { type RealFormat } from "./sniff";
import { pushLines, removeLines } from "./text-remove";
import { flattenFile, type Bend } from "./flatten";
import { enregistrerPdf } from "@/lib/documents/enregistrer-pdf";

const optBool = (o: Opts, k: string, d: boolean) => (o[k] === undefined ? d : o[k] === "1" || o[k] === "true");
/** Réglage chiffré : un nombre refusé est dit, jamais remplacé en silence par un autre. */
const optNum = (o: Opts, k: string, d: number, min: number, max: number, label: string, whole = true) => {
  const r = parseSetting(o[k], d, min, max, whole);
  if (r === null)
    throw new PdfEngineError(
      `${label} : indiquez un nombre${whole ? " entier" : ""} entre ${String(min).replace(".", ",")} et ${max}.`,
    );
  return r;
};

function pagesOrThrow(input: string | undefined, total: number, emptyMeansAll = true): number[] {
  if (!input?.trim() && !emptyMeansAll) throw new PdfEngineError("Indiquez les pages (exemple : 1-3, 5).");
  const r = parsePageRanges(input ?? "", total);
  if ("error" in r) throw new PdfEngineError(r.error);
  return r.pages;
}

/** Encre des pages de la source, mesurée par le contrôle seulement pour les pages sorties blanches. */
const inkOf = (dir: string, p: PreparedPdf) => (pages: number[]) => pageInk(dir, p.path, pages);

/** Fichiers déjà compressés : les recompresser bloquait tout le serveur plusieurs secondes sans rien gagner. */
const PACKED = /\.(pdf|png|jpe?g|webp|tiff?|gif|jp2|zip|docx|xlsx|pptx)$/i;

/** Archive écrite au fil de l'eau : un seul fichier en mémoire à la fois. */
async function zipOut(
  dir: string,
  files: { name: string; read: () => Promise<Uint8Array> }[],
  name: string,
): Promise<Produced> {
  const path = join(dir, `sortie-${Date.now()}.zip`);
  const file = await open(path, "w");
  const used = new Set<string>();
  let failed: Error | null = null;
  let parts: Uint8Array[] = [];
  const zip = new Zip((err, part) => {
    if (err) failed = err;
    else parts.push(part);
  });
  const flush = async () => {
    if (failed) throw new PdfEngineError("L'archive n'a pas pu être écrite.");
    const ready = parts;
    parts = [];
    for (const p of ready) await file.write(p);
  };
  try {
    for (const f of files) {
      let n = f.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(0, 120) || "fichier";
      while (used.has(n)) n = `1-${n}`;
      used.add(n);
      const entry = PACKED.test(n) ? new ZipPassThrough(n) : new ZipDeflate(n, { level: 6 });
      zip.add(entry);
      entry.push(await f.read(), true);
      await flush();
    }
    zip.end();
    await flush();
  } finally {
    await file.close();
  }
  return {
    name,
    path,
    mime: "application/zip",
    checks: [
      {
        label: "Archive",
        status: files.length ? "ok" : "echec",
        detail: `${files.length} fichier${files.length > 1 ? "s" : ""}`,
      },
    ],
  };
}

/** Fichiers proposés un par un au plus ; au-delà, seulement l'archive (une liste de 1 000 liens ne sert à personne). */
const SEPARATE_FILES_MAX = 100;

/**
 * Ajoute l'archive de tous les fichiers. Un fichier refusé par le contrôle n'y entre jamais : il reste dans la liste,
 * avec son problème expliqué, et l'archive dit qu'il manque.
 */
async function withZip(dir: string, outputs: Produced[], name: string): Promise<Produced[]> {
  if (outputs.length < 2) return outputs;
  const failed = outputs.filter((x) => qcVerdict(x.checks) === "echec");
  const good = outputs.filter((x) => !failed.includes(x));
  if (good.length < 2) return outputs;
  const zip = await zipOut(
    dir,
    good.map((x) => ({ name: x.name, read: () => readFile(x.path) })),
    name,
  );
  const warned = good.filter((x) => qcVerdict(x.checks) === "attention");
  if (failed.length || warned.length)
    zip.checks.push({
      label: "Contrôle des fichiers",
      status: "attention",
      detail: [
        failed.length ? `${pluriel(failed.length, "fichier")} en échec, absents de l'archive` : "",
        warned.length
          ? `à relire : ${warned
              .slice(0, 5)
              .map((x) => x.name)
              .join(", ")}`
          : "",
      ]
        .filter(Boolean)
        .join(" ; "),
    });
  return outputs.length > SEPARATE_FILES_MAX ? [...failed, zip] : [...outputs, zip];
}

// ───────────────────────────── Organiser ─────────────────────────────

const range = (p: PreparedPdf) => Array.from({ length: p.info.pages }, (_, i) => i + 1);

/** Signets et liens du document `p` remis dans un fichier fait de ses pages `pages`. */
async function keepGuide(guide: Guide | null, file: string, pages: number[], layers = false) {
  if (guide) await carryGuide(file, [{ guide, pages }], layers);
}

/** Les pages `pages` de `p`, dans cet ordre. Des pages retirées, il ne reste rien, pas même ce que le document disait d'elles. */
async function onlyPages(dir: string, p: PreparedPdf, guide: Guide | null, pages: number[], out: string, step: string) {
  const list = ["--pages", ".", pages.join(","), "--", out];
  await qpdfOk(dir, [p.path, ...list], step);
  const removed = new Set(pages).size < p.info.pages;
  if (!removed) return keepGuide(guide, out, pages);
  if (await carryGuide(out, [{ guide: guide ?? emptyGuide(), pages }], false, true)) return;
  // Trop lourd pour être relu : les pages partent dans un fichier neuf, sans sommaire ni réglages.
  await qpdfOk(dir, ["--empty", "--pages", p.path, pages.join(","), "--", out], step);
}

/** Un fichier fait de zéro ne reprend pas les repères de lecture (titres, tableaux, description des images) : c'est dit. */
async function untaggedNote(dir: string, pdfs: PreparedPdf[]): Promise<string[]> {
  for (const p of pdfs)
    if ((await readSettings(dir, p.path)).tagged)
      return [
        "Les repères pour lecteurs d'écran (titres, tableaux, description des images) ne sont pas repris : gardez l'original pour une personne malvoyante.",
      ];
  return [];
}

async function fusionner(dir: string, inputs: InputFile[]): Promise<ToolRun> {
  const pdfs: PreparedPdf[] = [];
  for (const [i, f] of inputs.entries()) {
    const p = await preparePdf(dir, i, f);
    requirePdfPermission(p, "assemble");
    pdfs.push(p);
  }
  const out = join(dir, "fusion.pdf");
  // qpdf ne garde pas le réglage des calques : un calque éteint par l'auteur réapparaîtrait dans la fusion.
  const files: string[] = [];
  for (const [i, p] of pdfs.entries()) files.push(await tagLayers(p.path, join(dir, `calques-${i}.pdf`)));
  // Fichiers joints (XML d'une Factur-X) repris eux aussi ; un préfixe départage deux noms identiques.
  const joined = pdfs.flatMap((p, i) =>
    p.info.attachments.length ? ["--copy-attachments-from", p.path, `--prefix=${i + 1}-`, "--"] : [],
  );
  await qpdfOk(dir, ["--empty", "--pages", ...files, "--", ...joined, out], "Fusion");
  const total = pdfs.reduce((s, p) => s + p.info.pages, 0);
  // Un signet par document, et dessous ceux qu'il avait déjà.
  const parts: Part[] = [];
  for (const p of pdfs) parts.push({ guide: (await guideOf(p)) ?? emptyGuide(), pages: range(p), title: stem(p.name) });
  const marked = await carryGuide(out, parts, true);
  const text = pdfs.flatMap((p) => p.textPages);
  return {
    outputs: [
      await pdfOut(dir, out, `${stem(inputs[0]!.name)}-fusion.pdf`, null, { pages: total, sourceTextPages: text }),
    ],
    notes: [
      `${pdfs.length} documents, ${total} pages, dans l'ordre choisi.`,
      marked
        ? "Un signet mène au début de chaque document ; leurs propres signets sont gardés."
        : "Document trop lourd pour y remettre les signets.",
      ...(await untaggedNote(dir, pdfs)),
    ],
    engines: ["qpdf"],
  };
}

/** Découpe régulière : qpdf ne recopie pas les fichiers joints ; un morceau choisi, lui, les garde tous. */
function leftBehind(p: PreparedPdf, kept = false): string[] {
  const n = p.info.attachments.length;
  if (!n) return [];
  return kept
    ? [`${pluriel(n, "fichier joint gardé", "fichiers joints gardés")} dans chaque morceau.`]
    : [`${pluriel(n, "fichier joint reste", "fichiers joints restent")} dans l'original seulement.`];
}

async function diviser(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const p = await preparePdf(dir, 0, inputs[0]!);
  requirePdfPermission(p, "assemble");
  if (o.decoupe === "plages") return diviserPlages(dir, p, o.plages ?? "");
  const size = optNum(o, "taille", 1, 1, 1000, "Pages par fichier");
  if (p.info.pages <= size)
    throw new PdfEngineError(`Le document n'a que ${pluriel(p.info.pages, "page")} : rien à diviser.`);
  // Un calque éteint le reste dans chaque morceau, un dessin prévu pour « calque éteint » ne s'ajoute pas au calque allumé.
  const source = await tagLayers(p.path, join(dir, "calques.pdf"), true);
  await qpdfOk(dir, [source, `--split-pages=${size}`, join(dir, "part-%d.pdf")], "Découpe");
  const parts = await listFiles(dir, "part-");
  const guide = (await guideOf(p)) ?? (source === p.path ? null : emptyGuide());
  const outputs = await mapLanes(parts, async (path, i) => {
    const from = i * size + 1;
    const to = Math.min(p.info.pages, from + size - 1);
    reportStep(`Contrôle du fichier ${i + 1} sur ${parts.length}`);
    const map = Array.from({ length: to - from + 1 }, (_, k) => from + k);
    await keepGuide(guide, path, map, true);
    return pdfOut(dir, path, `${stem(p.name)}-p${from}${to > from ? `-${to}` : ""}.pdf`, p, {
      pages: map.length,
      pageMap: map,
    });
  });
  return {
    outputs: await withZip(dir, outputs, `${stem(p.name)}-pages.zip`),
    notes: [
      `${parts.length} fichiers de ${size} page${size > 1 ? "s" : ""} au plus.`,
      ...leftBehind(p),
      ...(await untaggedNote(dir, [p])),
    ],
    engines: ["qpdf"],
  };
}

/** Découpe en morceaux choisis : « 1-3 ; 4-8 ; 9-fin » donne trois fichiers. */
async function diviserPlages(dir: string, p: PreparedPdf, plages: string): Promise<ToolRun> {
  const parts = plainDashes(plages)
    .split(/[;\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (!parts.length)
    throw new PdfEngineError("Indiquez les morceaux, séparés par un point-virgule : 1-3 ; 4-8 ; 9-fin.");
  if (parts.length > SEPARATE_FILES_MAX) throw new PdfEngineError(`${SEPARATE_FILES_MAX} morceaux au plus.`);
  const used = new Set<number>();
  const names = new Set<string>();
  const guide = await guideOf(p);
  const outputs = await mapLanes(parts, async (part, i) => {
    reportStep(`Morceau ${i + 1} sur ${parts.length}`);
    const pages = pagesOrThrow(part, p.info.pages);
    pages.forEach((n) => used.add(n));
    const label = part.replace(/\s+/g, "").replace(/[^\w,-]/g, "_");
    let name = `${stem(p.name)}-p${label}`;
    if (names.has(name)) name += `-morceau${i + 1}`;
    names.add(name);
    const out = join(dir, `morceau-${i + 1}.pdf`);
    await onlyPages(dir, p, guide, pages, out, "Découpe");
    return pdfOut(dir, out, `${name}.pdf`, p, { pages: pages.length, pageMap: pages });
  });
  const left = p.info.pages - used.size;
  return {
    outputs: await withZip(dir, outputs, `${stem(p.name)}-morceaux.zip`),
    notes: [
      `${pluriel(parts.length, "fichier")}.`,
      ...(parts.length === 1 && parts[0]!.includes(",")
        ? ["La virgule réunit des pages dans un même fichier ; pour plusieurs fichiers, séparez par un point-virgule."]
        : []),
      ...(left ? [`${pluriel(left, "page")} du document ${left > 1 ? "ne sont" : "n'est"} dans aucun morceau.`] : []),
      ...leftBehind(p, true),
    ],
    engines: ["qpdf"],
  };
}

async function reorder(dir: string, p: PreparedPdf, pages: number[], name: string, note: string): Promise<ToolRun> {
  requirePdfPermission(p, "assemble");
  const out = join(dir, "pages.pdf");
  await onlyPages(dir, p, await guideOf(p), pages, out, "Pages");
  return {
    outputs: [await pdfOut(dir, out, name, p, { pages: pages.length, pageMap: pages, sourceInk: inkOf(dir, p) })],
    notes: [note],
    engines: ["qpdf"],
  };
}

async function extraire(dir: string, inputs: InputFile[], o: Opts) {
  const p = await preparePdf(dir, 0, inputs[0]!);
  const pages = pagesOrThrow(o.pages, p.info.pages, false);
  return reorder(dir, p, pages, `${stem(p.name)}-extrait.pdf`, `${pluriel(pages.length, "page gardée")}.`);
}

/** Rendu où se cherchent les pages blanches : le grain d'un scan s'y fond, un mot seul y reste visible. */
const BLANK_DPI = 72;

/** Pages sans rien de visible ni texte : dos vierges d'un scan recto verso. */
async function blankPages(dir: string, p: PreparedPdf): Promise<number[]> {
  const found: number[] = [];
  for (let from = 1; from <= p.info.pages; from += 20) {
    const to = Math.min(p.info.pages, from + 19);
    reportStep(`Recherche des pages blanches, page ${from} sur ${p.info.pages}`);
    const seen = await renderPages(dir, p.viewPath, [[from, to]], BLANK_DPI, true);
    for (const [n, page] of seen) if (!p.seenText[n - 1]?.trim() && isBlankScan(page)) found.push(n);
  }
  return found.sort((a, b) => a - b);
}

async function supprimer(dir: string, inputs: InputFile[], o: Opts) {
  const p = await preparePdf(dir, 0, inputs[0]!);
  const search = optBool(o, "blanches", false);
  const asked = search && !o.pages?.trim() ? [] : pagesOrThrow(o.pages, p.info.pages, false);
  const blank = search ? await blankPages(dir, p) : [];
  const drop = new Set([...asked, ...blank]);
  if (!drop.size) throw new PdfEngineError("Aucune page blanche trouvée : le document est resté tel quel.");
  const keep = Array.from({ length: p.info.pages }, (_, i) => i + 1).filter((n) => !drop.has(n));
  if (!keep.length) throw new PdfEngineError("Toutes les pages seraient retirées : gardez au moins une page.");
  const r = await reorder(
    dir,
    p,
    keep,
    `${stem(p.name)}-sans-pages.pdf`,
    `${pluriel(drop.size, "page retirée")}, ${pluriel(keep.length, "gardée")}.`,
  );
  if (search)
    r.notes.push(
      blank.length
        ? `Pages blanches retirées : ${pageList(blank)} du document d'origine.`
        : "Aucune page blanche trouvée.",
    );
  return r;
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

/** Mêmes mots que le choix à l'écran. */
const TURN: Record<string, string> = {
  "90": "d'un quart de tour à droite",
  "180": "d'un demi-tour",
  "270": "d'un quart de tour à gauche",
};

async function pivoter(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const p = await preparePdf(dir, 0, inputs[0]!);
  requirePdfPermission(p, "assemble");
  const angle = ["90", "180", "270"].includes(o.angle ?? "") ? o.angle! : "90";
  const pages = [...new Set(pagesOrThrow(o.pages, p.info.pages))];
  const out = join(dir, "pivot.pdf");
  await qpdfOk(dir, [p.path, `--rotate=+${angle}:${pages.join(",")}`, out], "Rotation");
  // Poppler coupe autrement les mots d'une page couchée : le texte se vérifie sur la même page remise droite.
  const back = join(dir, "pivot-relu.pdf");
  await qpdfOk(dir, [out, `--rotate=-${angle}:${pages.join(",")}`, back], "Relecture");
  return {
    outputs: [await pdfOut(dir, out, `${stem(p.name)}-pivote.pdf`, p, { pages: p.info.pages, readBack: back })],
    notes: [`${pluriel(pages.length, "page tournée")} ${TURN[angle]}.`],
    engines: ["qpdf"],
  };
}

async function pagesBlanches(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const p = await preparePdf(dir, 0, inputs[0]!);
  requirePdfPermission(p, "assemble");
  const after = [...new Set(pagesOrThrow(o.pages, p.info.pages, false))].sort((a, b) => b - a);
  const out = await withPdfLib(dir, p, (doc) => {
    for (const a of after) {
      const ref = doc.getPage(a - 1);
      const v = pageView(ref);
      doc.insertPage(a, [v.box.width, v.box.height]).setRotation(degrees(v.rot));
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

/** Agrandissement d'une écriture posée sur un plan (A2, A0…), où la taille d'une page A4 serait illisible. */
const planScale = (v: { w: number; h: number }, from: number) => Math.max(1, Math.min(v.w, v.h) / from);

async function numeroter(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const p = await preparePdf(dir, 0, inputs[0]!);
  requirePdfPermission(p, "modify");
  const pos = o.position ?? "bas-centre";
  const fmt = o.format ?? "n/t";
  const first = optNum(o, "premier", 1, 1, 9999, "Premier numéro");
  // Couverture ou annexe laissée sans numéro : le compte ne porte que sur les pages choisies.
  const chosen = [...new Set(pagesOrThrow(o.pages, p.info.pages))].sort((a, b) => a - b);
  const last = first + chosen.length - 1;
  const covered: number[] = [];
  const out = await withPdfLib(dir, p, async (doc) => {
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const spots = chosen.map((n, i) => {
      const label =
        fmt === "n" ? `${first + i}` : fmt === "page" ? `Page ${first + i} sur ${last}` : `${first + i} / ${last}`;
      const v = pageView(doc.getPage(n - 1));
      const k = planScale(v.shown, 842);
      const size = 9 * k;
      const w = font.widthOfTextAtSize(label, size);
      const x = pos === "bas-centre" ? (v.shown.w - w) / 2 : pos === "bas-gauche" ? 28 * k : v.shown.w - w - 28 * k;
      return { n, label, v, x, w, size, y: pos === "haut-droite" ? v.shown.h - 24 * k : 18 * k };
    });
    // Place déjà prise par un pied de page : dit à l'utilisateur, qui choisit un autre endroit.
    for (let from = 0; from < spots.length; from += 20) {
      const part = spots.slice(from, from + 20);
      const seen = await renderPages(dir, p.viewPath, pageRuns(part.map((s) => s.n)), 48, true);
      for (const { n, v, x, y, w, size } of part) {
        const page = seen.get(n);
        const top = v.shown.h - y - size;
        if (page && hasInk(page, 48 / 72, { x0: x, y0: top, x1: x + w, y1: top + size * 1.2 })) covered.push(n);
      }
    }
    for (const { n, label, v, x, y, size } of spots) {
      const at = v.at(x, y);
      doc.getPage(n - 1).drawText(label, {
        x: at.x,
        y: at.y,
        size,
        font,
        color: rgb(0.25, 0.25, 0.3),
        rotate: degrees(v.rot),
      });
    }
  });
  const output = await pdfOut(dir, out, `${stem(p.name)}-numerote.pdf`, p, { pages: p.info.pages });
  output.checks.push(...(await unseenOn(dir, p.path, out, chosen, "Numéros")));
  return {
    outputs: [output],
    notes: [
      chosen.length === p.info.pages
        ? "Numéros ajoutés par-dessus le contenu, sans rien déplacer."
        : `${pluriel(chosen.length, "page numérotée", "pages numérotées")} sur ${p.info.pages}, sans rien déplacer.`,
      ...(covered.length
        ? [
            `Le numéro touche un texte ou un dessin déjà présent ${covered.length > 1 ? `sur ${covered.length} pages (à partir de la page ${covered[0]})` : `à la page ${covered[0]}`} : choisissez une autre position.`,
          ]
        : []),
    ],
    engines: ["pdf-lib", "Poppler"],
  };
}
/** Page abîmée où rien de ce qui a été ajouté ne s'affiche : dite, car le document sort quand même. */
async function unseenOn(
  dir: string,
  before: string,
  after: string,
  chosen: number[],
  label: string,
): Promise<QcCheck[]> {
  const lettersOf = async (file: string) => {
    const r = await runEngine("pdftotext", ["-q", "-raw", "-enc", "UTF-8", file, "-"], {
      cwd: dir,
      maxOutputBytes: 128 * 1024 * 1024,
      timeoutMs: 120_000,
    });
    return r.code === 0
      ? r.stdout
          .toString("utf8")
          .split("\f")
          .map((t) => t.replace(/\s/g, "").length)
      : null;
  };
  const [old, now] = [await lettersOf(before), await lettersOf(after)];
  const unseen = old && now ? chosen.filter((n) => (now[n - 1] ?? 0) <= (old[n - 1] ?? 0)) : [];
  if (!unseen.length) return [];
  return [
    {
      label,
      status: "attention",
      detail: `Peut ne pas se voir : ${pageList(unseen)}, écrite de façon abîmée. Passez le document dans « Réparer », puis recommencez.`,
    },
  ];
}

async function filigrane(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const p = await preparePdf(dir, 0, inputs[0]!);
  requirePdfPermission(p, "modify");
  const text = (o.texte ?? "COPIE").trim().slice(0, 60) || "COPIE";
  const opacity = optNum(o, "opacite", 15, 5, 60, "Opacité") / 100;
  const chosen = [...new Set(pagesOrThrow(o.pages, p.info.pages))];
  const out = await withPdfLib(dir, p, async (doc) => {
    const line = await plainFonts(doc, true)(text);
    if (!line)
      throw new PdfEngineError("Ce texte contient des caractères que la police du filigrane ne sait pas écrire.");
    for (const n of chosen) {
      const page = doc.getPage(n - 1);
      const v = pageView(page);
      const { w: width, h: height } = v.shown;
      const size = Math.min(
        96 * planScale(v.shown, 595),
        (Math.hypot(width, height) * 0.7) / Math.max(4, text.length * 0.6),
        // Un signe chinois est deux fois plus large qu'une lettre.
        (Math.hypot(width, height) * 0.8) / line.width(1),
      );
      const w = line.width(size);
      const ang = Math.atan2(height, width);
      const at = v.at(
        width / 2 - (w / 2) * Math.cos(ang) + (size / 3) * Math.sin(ang),
        height / 2 - (w / 2) * Math.sin(ang) - (size / 3) * Math.cos(ang),
      );
      line.draw(page, {
        x: at.x,
        y: at.y,
        size,
        color: rgb(0.55, 0.1, 0.12),
        opacity,
        angle: (ang * 180) / Math.PI + v.rot,
      });
    }
  });
  const output = await pdfOut(dir, out, `${stem(p.name)}-filigrane.pdf`, p, {
    pages: p.info.pages,
    minRetention: 0.95,
  });
  output.checks.push(...(await unseenOn(dir, p.path, out, chosen, "Filigrane")));
  return {
    outputs: [output],
    notes: [
      `« ${text} » à ${Math.round(opacity * 100)} % d'opacité sur ${chosen.length === p.info.pages ? "chaque page" : pluriel(chosen.length, "page")}.`,
    ],
    engines: ["pdf-lib"],
  };
}

/** Police des champs remplis, si Helvetica ne sait pas écrire leur texte. */
async function fieldFont(doc: PDFDocument, fields: { v: string }[]): Promise<PDFFont | undefined> {
  const font = (await plainFonts(doc)(fields.map((f) => f.v).join("\n")))?.font;
  return font && !Object.values<string>(StandardFonts).includes(font.name) ? font : undefined;
}

/** Première ligne qu'aucune police ne sait écrire. */
async function firstUnwritable(rows: string[], fontFor: (t: string) => Promise<Written | null>): Promise<string> {
  for (const row of rows) if (!(await fontFor(row))) return row;
  return rows[0]!;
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
  const { out, fontNotes, removed, tight, kept, before, under, crowded } = await applyEdits(
    dir,
    p,
    edits,
    inputs.slice(1),
  );
  const covered = replaced - removed.length;
  const gone = edits.filter((e) => e.t === "image-doc" && (e.d || e.i !== undefined)).length;
  const count = (t: string) => edits.filter((e) => e.t === t).length;
  const parts = [
    ["texte", "texte", "textes"],
    ["surligner", "surlignage", "surlignages"],
    ["dessin", "dessin ou signature", "dessins ou signatures"],
    ["forme", "forme", "formes"],
    ["masquer", "masque", "masques"],
    ["remplacer", "ligne de texte réécrite", "lignes de texte réécrites"],
    ["note", "note", "notes"],
    ["image", "image ajoutée", "images ajoutées"],
    ["image-doc", "image du document changée", "images du document changées"],
    ["champ", "champ rempli", "champs remplis"],
  ]
    .map(([t, one, many]) => (count(t!) ? pluriel(count(t!), one!, many) : ""))
    .filter(Boolean)
    .join(", ");
  const output = await pdfOut(dir, out, `${stem(p.name)}-modifie.pdf`, p, {
    pages: p.info.pages,
    minRetention: 0.95,
    addedOver: count("texte") + replaced > 0,
    ...(before ? { sourceTextPages: before } : {}),
    removedLines: removed.map((e) => ({ p: e.p, text: e.o })),
  });
  if (under)
    output.checks.push({
      label: "Ajouts visibles",
      status: "attention",
      detail: `${pluriel(under, "ajout passe", "ajouts passent")} en partie sous un champ, un tampon ou une note du document, toujours dessinés par-dessus la page. Déplacez l'ajout, ou couvrez l'élément entier avec « Masquer ».`,
    });
  if (crowded.length)
    output.checks.push({
      label: "Longueur des lignes",
      status: "attention",
      detail: `texte trop long pour sa place, il touche le texte suivant ou sort de la page : ${crowded
        .slice(0, 5)
        .map((e) => `« ${e.v.slice(0, 40)}${e.v.length > 40 ? "…" : ""} »`)
        .join(", ")}. Raccourcissez-le.`,
    });
  if (tight.length)
    output.checks.push({
      label: "Champs du formulaire",
      status: "attention",
      detail: `texte plus grand que son cadre, une partie ne se voit pas : ${tight
        .slice(0, 5)
        .map((n) => `« ${n} »`)
        .join(", ")}`,
    });
  return {
    outputs: [output],
    notes: [
      `Modifications : ${parts}.`,
      ...(gone && !kept ? ["Les images retirées ou remplacées ont quitté le fichier."] : []),
      ...(kept
        ? [
            `${pluriel(kept, "image retirée ou remplacée reste", "images retirées ou remplacées restent")} dans le fichier, car une autre partie du document s'en sert.`,
          ]
        : []),
      ...fontNotes,
      ...(replaced > covered ? ["L'ancien texte des lignes réécrites a quitté le fichier."] : []),
      ...(covered
        ? [
            `${pluriel(covered, "ligne réécrite recouvre", "lignes réécrites recouvrent")} l'ancien texte, qui reste dessous, invisible (« Caviarder » le supprime vraiment).`,
          ]
        : []),
      ...(masks
        ? [
            "Le masque blanc cache le contenu à l'écran et à l'impression, mais le texte reste dessous : pour le supprimer vraiment, utilisez « Caviarder ».",
          ]
        : []),
    ],
    engines: covered ? ["pdf-lib", "Ghostscript", "Poppler", "qpdf"] : ["pdf-lib", "qpdf"],
  };
}

/**
 * Ce qui change le contenu du document lui-même : images et champs de formulaire. Fait en premier, pour que le fond des
 * lignes réécrites et les ajouts reposent sur la page déjà modifiée.
 */
async function applyContentEdits(
  dir: string,
  p: PreparedPdf,
  edits: Edit[],
  images: InputFile[],
): Promise<{ p: PreparedPdf; tight: string[]; kept: number; before?: string[] }> {
  const pics = edits.filter(
    (e): e is Extract<Edit, { t: "image" | "image-doc" }> => e.t === "image" || e.t === "image-doc",
  );
  const fields = edits.filter((e): e is Extract<Edit, { t: "champ" }> => e.t === "champ");
  let tight: string[] = [];
  let kept = 0;
  let before: string[] | undefined;
  if (!pics.length && !fields.length) return { p, tight, kept };
  const edited = await withPdfLib(dir, p, async (doc) => {
    before = await textWithoutAnswers(
      dir,
      doc,
      fields.map((e) => e.n),
    );
    if (fields.length) tight = await fillFields(doc, fields, await fieldFont(doc, fields));
    const embedded = new Map<number, EmbeddedImage>();
    const pageOf = new Map<number, ImageChange[]>();
    for (const e of pics) {
      let image: EmbeddedImage | undefined;
      if (e.i !== undefined) {
        const f = images[e.i];
        if (!f) throw new PdfEngineError("Une image manque : choisissez-la à nouveau.");
        image = embedded.get(e.i);
        if (!image) {
          const [photo] = await photoPages(dir, 1100 + e.i, f);
          const read = await embedImage(doc, dir, photo!, 100 + e.i, true);
          if (read.cut) throw new PdfEngineError(`${f.name} : image reçue incomplète. Choisissez-la à nouveau.`);
          image = read.image;
        }
        embedded.set(e.i, image);
      }
      const change = { x: e.x, y: e.y, w: e.w, h: e.h, k: e.t === "image" ? null : e.k, image };
      pushTo(pageOf, e.p, { ...change, remove: e.t === "image-doc" && !!e.d });
    }
    const gone = [...pageOf].flatMap(([n, changes]) => changeImages(doc.getPage(n - 1), changes));
    kept = dropImages(doc, gone);
  });
  // Réécriture : les images retirées ne restent pas dans le fichier.
  const path = await rewriteClean(dir, edited);
  const viewPath = await visibleCopy(dir, 1, path, p.info.pages);
  return { p: { ...p, path, viewPath }, tight, kept, before };
}

/** Texte des pages sans les réponses que l'on remplace, à comparer au résultat ; rien si aucun champ n'était déjà rempli. */
async function textWithoutAnswers(dir: string, doc: PDFDocument, names: string[]): Promise<string[] | undefined> {
  const restore = names.length ? hideAnswered(doc, names) : null;
  if (!restore) return undefined;
  const text = await textOf(dir, doc);
  restore();
  return text;
}

/** Texte des pages du document tel qu'il est en ce moment, avant de l'enregistrer pour de bon. */
async function textOf(dir: string, doc: PDFDocument): Promise<string[] | undefined> {
  const copy = join(dir, "avant-ajouts.pdf");
  await writeFile(copy, await enregistrerPdf(doc, { useObjectStreams: true, updateFieldAppearances: false }));
  const r = await runEngine("pdftotext", ["-q", "-enc", "UTF-8", copy, "-"], {
    cwd: dir,
    maxOutputBytes: 128 * 1024 * 1024,
  });
  return r.code === 0 ? splitPages(r.stdout.toString("utf8"), doc.getPageCount()) : undefined;
}

/** Cadre en points d'une zone donnée en fractions de la page affichée. */
const rectOn =
  (box: Parameters<typeof toPdfPoint>[2], rot: number) => (b: { x: number; y: number; w: number; h: number }) => {
    const [a, c] = [toPdfPoint(b.x, b.y, box, rot), toPdfPoint(b.x + b.w, b.y + b.h, box, rot)];
    return {
      x: Math.min(a.x, c.x),
      y: Math.min(a.y, c.y),
      width: Math.abs(c.x - a.x),
      height: Math.abs(c.y - a.y),
    };
  };

/** Suite d'une phrase dont un morceau change de largeur : à reposer, avec la nouvelle place de chaque morceau. */
async function placesOf(
  dir: string,
  p: PreparedPdf,
  replaced: Rewrite[],
): Promise<Awaited<ReturnType<typeof sentences>> & { drawn: Map<Rewrite, DrawnLook>; used: Map<Rewrite, CodeUse> }> {
  const drawn = new Map<Rewrite, DrawnLook>();
  const used = new Map<Rewrite, CodeUse>();
  if (!replaced.some((e) => e.v)) return { pushes: [], places: new Map(), crowded: [], drawn, used };
  // Document que l'éditeur n'ouvre pas : la suite le dira avec les bons mots.
  const doc = await openFile(dir, p.path).catch(logged("altair-pdf.phrases", null));
  if (!doc) return { pushes: [], places: new Map(), crowded: [], drawn, used };
  // Taille écrite dans la page, tant que l'ancien texte y est encore.
  for (const n of new Set(replaced.map((e) => e.p))) {
    // Relire une page chargée prend du temps : le site répond aux autres entre deux pages.
    await setImmediate();
    const own = replaced.filter((e) => e.p === n);
    drawnLooks(doc.getPage(n - 1), own).forEach((look, i) => look && drawn.set(own[i]!, look));
    usedCodes(doc.getPage(n - 1), own).forEach((use, i) => used.set(own[i]!, use));
  }
  const measure = linePen(dir, doc, drawn, used);
  const pageOf = (n: number) => {
    const { box, rot } = pageView(doc.getPage(n - 1));
    return shownSize(box, rot);
  };
  const widthOf = async (e: Rewrite) => (await measure(e, pageOf(e.p))).width;
  // Page recadrée : les lignes se lisent sur la zone visible, comme dans l'éditeur.
  const noted = [...new Set(replaced.map((e) => e.p))].filter((n) => drawnNotes(doc.getPage(n - 1)).any);
  const read = await withoutNotes(dir, p.viewPath, noted);
  const laid = await sentences(dir, read, replaced, pageOf, widthOf, (n) => namedWords(doc.getPage(n - 1)));
  return { ...laid, drawn, used };
}

/**
 * Pose les ajouts dans une copie du PDF (commun à l'outil et à l'aperçu exact) ; renvoie le fichier, les polices de
 * remplacement, les champs trop pleins (`tight`) et le nombre d'images retirées qui restent dans le fichier (`kept`).
 */
export async function applyEdits(
  dir: string,
  p: PreparedPdf,
  edits: Edit[],
  images: InputFile[] = [],
): Promise<{
  out: string;
  fontNotes: string[];
  removed: Extract<Edit, { t: "remplacer" }>[];
  tight: string[];
  kept: number;
  /** Lignes réécrites trop longues pour leur place. */
  crowded: Rewrite[];
  /** Ajouts passés sous un champ, un tampon ou une note de la page. */
  under: number;
  /** Texte des pages sans les anciennes réponses des champs remplis. */
  before?: string[];
}> {
  const content = await applyContentEdits(dir, p, edits, images);
  const { tight, kept } = content;
  p = content.p;
  const replaced = edits.filter((e): e is Extract<Edit, { t: "remplacer" }> => e.t === "remplacer");
  p = await openBlocks(dir, p, replaced);
  const { pushes, places, crowded, drawn, used } = await placesOf(dir, p, replaced);
  const { path: cut, removed } = await removeLines(dir, p, replaced);
  // Une ligne seulement recouverte cacherait la suite de la phrase, si elle venait vers elle.
  const held = pushes.filter((l) => l.dx < 0 && replaced.some((e) => e.p === l.p && !removed.has(e))).map((l) => l.by);
  const free = pushes.filter((l) => !held.includes(l.by));
  const { path, done: pushed } = await pushLines(dir, p, cut, free);
  // Phrase dont la suite n'a pas pu avancer : la ligne garde sa place, et le résultat dit qu'elle touche le texte suivant.
  const stuck = new Set(pushes.filter((l) => !pushed.has(l)).map((l) => l.by));
  for (const [e, { by }] of places) if (stuck.has(by)) places.delete(e);
  for (const e of stuck) if (!crowded.includes(e)) crowded.push(e);
  p = { ...p, path };
  const covered = replaced.length - removed.size;
  // Fond exact des pages, sans aucun texte : posé sous chaque ligne qui n'a pas pu être retirée (du blanc seulement où la
  // page ne peint rien).
  const background = covered ? await openPdf(await textFreeCopy(dir, p.path)) : null;
  const fontNotes: string[] = [];
  let under = 0;
  let before = content.before;
  const byPage = new Map<number, Edit[]>();
  for (const e of edits) pushTo(byPage, e.p, e);
  const out = await withPdfLib(dir, p, async (doc) => {
    doc.registerFontkit(exactFontkit);
    const fontFor = plainFonts(doc);
    const pages = doc.getPages();
    const hidden = [...byPage].map(([n, own]) => hideMasked(pages[n - 1]!, own)).some((k) => k > 0);
    if (hidden) before = (await textOf(dir, doc)) ?? before;
    const measure = replaced.length ? linePen(dir, doc, drawn, used) : null;
    const bgPages = new Map<number, Awaited<ReturnType<typeof doc.embedPage>>>();
    let fontKey = 0;
    // Les anciennes lignes restées dans la page sont toutes recouvertes d'abord : le fond d'une ligne cacherait sinon la fin
    // de la ligne voisine, déjà réécrite.
    for (const e of replaced) {
      if (removed.has(e)) continue;
      const page = pages[e.p - 1]!;
      const { box, rot } = pageView(page);
      const rect = rectOn(box, rot);
      // Par le fond exact de la page (copie sans texte), découpé au cadre de la ligne.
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
      // La plupart des PDF ne peignent pas leur fond : le papier, blanc, est alors transparent et ne couvrirait rien.
      page.drawRectangle({ x: r.x - 0.6, y: r.y, width: r.width + 1.2, height: r.height, color: rgb(1, 1, 1) });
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
    }
    for (const e of edits) {
      const page = pages[e.p - 1]!;
      const { box, rot } = pageView(page);
      const at = (fx: number, fy: number) => toPdfPoint(fx, fy, box, rot);
      const rect = rectOn(box, rot);
      if (e.t === "remplacer") {
        if (!e.v) continue;
        // La nouvelle ligne, sur la même ligne de base, dans la police du PDF si toutes ses lettres y sont.
        const shown = shownSize(box, rot);
        const { verdict, docFont, size, span, coded, line, kept, squeeze, width: newW } = await measure!(e, shown);
        const oldW = e.w * shown.w;
        const place = places.get(e)?.x;
        const left = Math.min(
          Math.max(0, place !== undefined ? place / shown.w : e.x + alignShift(e.a, oldW, newW) / shown.w),
          Math.max(0, 1 - newW / shown.w),
        );
        const base = at(
          e.a === "g" && place === undefined ? e.x : left,
          Math.min(
            1,
            drawn.get(e)?.base ??
              (docFont && span > 0.5 ? e.y + (e.h * docFont.ascent) / span : e.y + (e.s * 0.8) / shown.h),
          ),
        );
        const [cr, cg, cb] = [1, 3, 5].map((i) => parseInt(e.k.slice(i, i + 2), 16) / 255) as [number, number, number];
        if (coded && docFont) {
          const key = `AltT${fontKey++}`;
          page.node.setFontDictionary(PDFName.of(key), docFont.ref);
          const a = (rot * Math.PI) / 180;
          const [cos, sin] = [Math.round(Math.cos(a)), Math.round(Math.sin(a))];
          page.pushOperators(
            pushGraphicsState(),
            setFillingRgbColor(cr, cg, cb),
            beginText(),
            setFontAndSize(key, size),
            setCharacterSpacing(kept.letter),
            setTextMatrix(cos, sin, -sin, cos, base.x, base.y),
            PDFOperator.of(PDFOperatorNames.ShowTextAdjusted, [spacedText(docFont.codes, e.v, kept.word / size)]),
            endText(),
            popGraphicsState(),
          );
        } else {
          page.pushOperators(pushGraphicsState(), setCharacterSqueeze(squeeze * 100));
          line!.draw(page, { x: base.x, y: base.y, size, color: rgb(cr, cg, cb), angle: rot });
          page.pushOperators(popGraphicsState());
          fontNotes.push(fontNote(e.v, verdict));
        }
      } else if (e.t === "texte") {
        const color = rgb(...EDIT_COLORS[e.c]);
        const shown = shownSize(box, rot);
        const rows = e.v.split("\n");
        const lines = await Promise.all(rows.map(fontFor));
        if (lines.some((l) => !l)) {
          const first = await firstUnwritable(rows, fontFor);
          throw new PdfEngineError(`« ${first.slice(0, 30)} » contient un caractère que la police ne sait pas écrire.`);
        }
        lines.forEach((line, i) => {
          if (!rows[i]) return;
          const base = at(e.x, Math.min(1, e.y + (e.s * 0.8 + i * e.s * 1.2) / shown.h));
          line!.draw(page, { x: base.x, y: base.y, size: e.s, color, angle: rot });
        });
      } else if (e.t === "note") {
        addNote(page, e, EDIT_COLORS[e.c], e.v);
      } else if (e.t === "image" || e.t === "image-doc" || e.t === "champ") {
        continue; // déjà fait par applyContentEdits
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
    for (const [n, own] of byPage) {
      const { box, rot } = pageView(pages[n - 1]!);
      under += countUnder(pages[n - 1]!, own, shownSize(box, rot));
    }
  });
  // Réécriture : l'ancien contenu des pages, remplacé, ne reste pas dans le fichier.
  const done = removed.size ? await rewriteClean(dir, out) : out;
  await textIsThere(dir, done, edits);
  return { out: done, fontNotes, removed: [...removed], tight, kept, before, under, crowded };
}

/**
 * Chaque texte ajouté ou réécrit se relit bien dans le résultat. Sur une page dont l'écriture est abîmée, ce qui vient après
 * l'endroit abîmé ne s'affiche pas : l'ancien texte partait sans que le nouveau apparaisse.
 */
async function textIsThere(dir: string, out: string, edits: Edit[]) {
  const written = edits.flatMap((e) => ((e.t === "remplacer" || e.t === "texte") && e.v ? [{ p: e.p, v: e.v }] : []));
  const lostIn = async (n: number, order: string[]) => {
    const pg = ["-f", String(n), "-l", String(n)];
    const r = await runEngine("pdftotext", ["-q", ...order, ...pg, "-enc", "UTF-8", out, "-"], { cwd: dir });
    if (r.code !== 0) return false;
    const there = r.stdout.toString("utf8");
    const words = new Set(normalizedWords(there));
    const tight = there.replace(/\s/g, "");
    return written.some(({ p, v }) => {
      const own = p === n ? normalizedWords(v).filter((w) => /[a-z0-9]{2}/.test(w)) : [];
      return own.length > 0 && !own.some((w) => words.has(w)) && !tight.includes(v.replace(/\s/g, ""));
    });
  };
  for (const n of new Set(written.map((e) => e.p))) {
    // Posé sur un autre texte, l'ajout se lit mêlé à lui : relu dans l'ordre d'écriture avant de conclure.
    const lost = (await lostIn(n, [])) && (await lostIn(n, ["-raw"]));
    if (lost)
      throw new PdfEngineError(
        `La page ${n} est écrite de façon abîmée : le texte modifié ne s'y afficherait pas. Passez le document dans « Réparer », puis recommencez.`,
      );
  }
}

/**
 * Aperçu exact de « Modifier le texte » : la page seule, avec ses lignes corrigées posées par le même code que
 * l'enregistrement, rendue par Poppler à 100 ppp (même taille que la page affichée). Rien n'est gardé.
 */
export async function previewTextEdits(
  f: InputFile,
  page: number,
  modifs: string,
  images: InputFile[] = [],
): Promise<string> {
  return oneJobAtATime(
    () =>
      withWorkDir(async (dir) => {
        const src = await preparePdf(dir, 0, f);
        requirePdfPermission(src, "modify");
        const n = Math.min(Math.max(1, Math.floor(page) || 1), src.info.pages);
        const edits = parseEdits(modifs, src.info.pages).filter(
          (e) => (e.t === "remplacer" || e.t === "image-doc") && e.p === n,
        );
        if (!edits.length) throw new PdfEngineError("Rien à montrer sur cette page.");
        const single = join(dir, "page-seule.pdf");
        await qpdfOk(dir, [src.path, "--pages", ".", String(n), "--", single], "Aperçu");
        const p = await preparePdf(dir, 1, { name: src.name, bytes: await readFile(single) });
        const { out } = await applyEdits(
          dir,
          p,
          edits.map((e) => ({ ...e, p: 1 })),
          images,
        );
        const r = await runEngine(
          "pdftoppm",
          ["-q", "-r", "100", "-singlefile", "-cropbox", "-jpeg", "-jpegopt", "quality=80", out, join(dir, "apercu")],
          { cwd: dir },
        );
        if (r.code !== 0) throw new PdfEngineError("L'aperçu n'a pas pu être affiché.");
        return `data:image/jpeg;base64,${(await readFile(join(dir, "apercu.jpg"))).toString("base64")}`;
      }),
    "court",
  );
}

async function recadrer(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const p = await preparePdf(dir, 0, inputs[0]!);
  requirePdfPermission(p, "modify");
  const mm = optNum(o, "marge", 10, 1, 80, "Marge à rogner", false);
  const pts = (mm * 72) / 25.4;
  const pages = new Set(pagesOrThrow(o.pages, p.info.pages));
  const out = await withPdfLib(dir, p, (doc) => {
    doc.getPages().forEach((page, i) => {
      if (!pages.has(i + 1)) return;
      const { box } = pageView(page);
      if (box.width <= pts * 2 + 36 || box.height <= pts * 2 + 36)
        throw new PdfEngineError(`Page ${i + 1} trop petite pour rogner ${mm} mm de chaque côté.`);
      page.setCropBox(box.x + pts, box.y + pts, box.width - 2 * pts, box.height - 2 * pts);
    });
  });
  return {
    outputs: [await pdfOut(dir, out, `${stem(p.name)}-recadre.pdf`, p, { pages: p.info.pages, minRetention: 0.6 })],
    notes: [
      `${String(mm).replace(".", ",")} mm rognés de chaque côté sur ${pluriel(pages.size, "page")}. Le contenu hors cadre reste dans le fichier (masqué) : pour l'effacer vraiment, passez par « PDF en images » puis « Images en PDF ».`,
    ],
    engines: ["pdf-lib"],
  };
}

/** Au-delà, l'image et son masque restent deux fichiers : les réunir demanderait trop de mémoire. */
const ALPHA_MAX_PIXELS = 12_000_000;

/** Lignes de `pdfimages -list` : page, numéro, type, largeur, hauteur… */
async function imageRows(dir: string, pdf: string): Promise<string[][]> {
  const list = await runEngine("pdfimages", ["-list", pdf], { cwd: dir, maxOutputBytes: 32 * 1024 * 1024 });
  return list.stdout
    .toString("utf8")
    .split("\n")
    .slice(2)
    .map((l) => l.trim().split(/\s+/))
    .filter((r) => r.length > 5);
}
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

async function extraireImages(dir: string, inputs: InputFile[]): Promise<ToolRun> {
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

async function extrairePiecesJointes(dir: string, inputs: InputFile[]): Promise<ToolRun> {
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

async function pdfVersImage(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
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

async function imagesVersPdf(dir: string, files: InputFile[], o: Opts): Promise<ToolRun> {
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

async function pdfVersTexte(dir: string, inputs: InputFile[]): Promise<ToolRun> {
  const p = await preparePdf(dir, 0, inputs[0]!);
  requirePdfPermission(p, "copy");
  const r = await runEngine("pdftotext", ["-q", "-layout", "-enc", "UTF-8", p.viewPath, "-"], {
    cwd: dir,
    maxOutputBytes: 128 * 1024 * 1024,
  });
  const text = bareText(r.stdout.toString("utf8"));
  const out = join(dir, "texte.txt");
  await writeFile(out, text);
  const garbled = p.info.garbledPages.length;
  const empty = p.info.pages - p.info.textPages.length - garbled;
  const signs = text.replace(/\s/g, "").length;
  const checks: QcCheck[] = [
    {
      label: "Texte extrait",
      status: signs ? "ok" : "echec",
      detail: signs
        ? pluriel(signs, "caractère")
        : "Aucune lettre lisible dans ce PDF : utilisez « Lire le texte » (OCR), qui les lit dans l'image.",
    },
  ];
  if (empty)
    checks.push({
      label: "Pages sans texte",
      status: "attention",
      detail: `${pluriel(empty, "page scannée ou vide", "pages scannées ou vides")} : utilisez « Lire le texte » (OCR).`,
    });
  if (p.info.oddPages.length)
    checks.push({
      label: "Passages illisibles",
      status: "attention",
      detail: `Quelques passages ressortent en signes sans sens (${pageList(p.info.oddPages)}) : recopiez-les depuis l'original.`,
    });
  if (garbled)
    checks.push({
      label: "Texte illisible",
      status: "attention",
      detail: `Sur ${pluriel(garbled, "page", "pages")}, ce PDF ne dit pas quelles lettres il montre : utilisez « Lire le texte » (OCR), qui les lit dans l'image.`,
    });
  return {
    outputs: [{ name: `${stem(p.name)}.txt`, path: out, mime: "text/plain; charset=utf-8", checks }],
    notes: [],
    engines: ["Poppler"],
  };
}

// ───────────────────────────── OCR ─────────────────────────────

interface ReadResult {
  text: string;
  words: OcrWord[];
  nativePages: number[];
  ocrPages: number[];
  meanConf: number | null;
  /** Passages que l'OCR n'a pas su lire, par page. */
  unread: Map<number, Box[]>;
  /** Texte de chaque page (natif, ou lu par OCR), et le PDF d'où il vient. */
  pdf?: { path: string; pages: string[]; source: string; attachments: string[] };
}

/** Texte d'un PDF ou d'une image : texte natif quand il existe, OCR seulement sur les pages qui n'en ont pas. */
async function readDocument(dir: string, f: InputFile, lang: string): Promise<ReadResult> {
  const head = await prepareFile(dir, 99, f);
  if (head.format !== "pdf") {
    await assertLang(dir, lang);
    const images = await photoPages(dir, 1000, f);
    if (images.length > OCR_MAX_PAGES_PER_JOB)
      throw new PdfEngineError(`${images.length} pages à lire par OCR, ${OCR_MAX_PAGES_PER_JOB} au plus en une fois.`);
    const read = [];
    const unread = new Map<number, Box[]>();
    for (const [i, m] of images.entries()) {
      if (images.length > 1) reportStep(`Lecture de la page ${i + 1} sur ${images.length}`);
      const { path } = await uprightForOcr(dir, await imageForOcr(dir, m, i));
      const r = await ocrImageFile(dir, path, lang, i + 1);
      unread.set(i + 1, await unreadAfter(path, r.words));
      read.push(r);
    }
    const words = read.flatMap((r) => r.words);
    return {
      text: read.map((r) => r.text).join("\n\f"),
      words,
      nativePages: [],
      ocrPages: read.map((_, i) => i + 1),
      meanConf: mean(words),
      unread,
    };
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
  const unread = new Map<number, Box[]>();
  for (let pg = 1; pg <= p.info.pages; pg++) {
    if (!toOcr.includes(pg)) {
      texts.push(p.seenText[pg - 1] ?? "");
      continue;
    }
    reportStep(`Lecture de la page ${toOcr.indexOf(pg) + 1} sur ${toOcr.length}`);
    const image = await pageForOcr(dir, p, pg);
    const r = await ocrImageFile(dir, image.path, lang, pg);
    unread.set(pg, await unreadAfter(image.path, r.words));
    await eraseImages(dir, `ocr-${pg}`);
    texts.push(r.text);
    words.push(...r.words);
  }
  return {
    text: texts.join("\n\f"),
    words,
    nativePages: p.info.textPages,
    ocrPages: toOcr,
    meanConf: mean(words),
    unread,
    pdf: { path: p.viewPath, pages: texts, source: p.path, attachments: p.info.attachments },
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
      detail: r.text.trim() ? pluriel(r.text.length, "caractère") : "Aucun texte reconnu dans ce document.",
    },
  ];
  if (r.ocrPages.length)
    checks.push({
      label: "Confiance de la lecture",
      status: (r.meanConf ?? 0) >= 85 && doubtful.length / Math.max(1, r.words.length) < 0.05 ? "ok" : "attention",
      detail: `${r.meanConf ?? 0} % en moyenne, ${pluriel(doubtful.length, "mot")} douteux à relire`,
    });
  checks.push(...unreadCheck(r.unread));
  return {
    outputs: [{ name: `${stem(inputs[0]!.name)}-texte.txt`, path: out, mime: "text/plain; charset=utf-8", checks }],
    notes: [
      r.nativePages.length ? `${pluriel(r.nativePages.length, "page")} avec texte natif, sans OCR.` : "",
      r.ocrPages.length ? `${pluriel(r.ocrPages.length, "page lue", "pages lues")} par OCR (Tesseract, ${lang}).` : "",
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

/**
 * Scan qui porte déjà un peu de vrai texte (numéro de page, tampon numérique) : ces mots sont effacés de l'image à lire,
 * sinon ils seraient écrits deux fois l'un sur l'autre et le texte du document en serait abîmé.
 */
async function hideOwnText(dir: string, p: PreparedPdf, page: number, image: string): Promise<string> {
  // Texte aux signes sans sens : ses mots ne sont pas dans le fichier, c'est l'image qui les donne.
  if (!p.info.textChars[page - 1] || p.info.garbledPages.includes(page)) return image;
  const n = String(page);
  const r = await runEngine("pdftotext", ["-q", "-bbox", "-enc", "UTF-8", "-f", n, "-l", n, p.viewPath, "-"], {
    cwd: dir,
  });
  const words = parseBbox(r.stdout.toString("utf8"))[0]?.words ?? [];
  const size = pageView((await openPdf(await readFile(p.viewPath), { updateMetadata: false })).getPage(page - 1));
  const img = await loadImageSafe(await readFile(image));
  const c = await uprightCanvas(img, 1);
  const g = c.getContext("2d");
  const [kx, ky] = [img.width / size.shown.w, img.height / size.shown.h];
  for (const w of words) g.fillRect(w.x0 * kx - 2, w.y0 * ky - 2, (w.x1 - w.x0) * kx + 4, (w.y1 - w.y0) * ky + 4);
  await writeFile(image, await c.encode("png"));
  return image;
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
  const turns: UprightImage[] = [];
  const bends: (Bend | null)[] = [];
  const added: (Found | null)[] = [];
  const unread = new Map<number, Box[]>();
  for (const [i, pg] of toOcr.entries()) {
    reportStep(`Lecture de la page ${i + 1} sur ${toOcr.length}`);
    const prefix = join(dir, `ocr-${pg}`);
    const img = await uprightForOcr(dir, await hideOwnText(dir, p, pg, await pageImage(dir, p, pg)));
    turns.push(img);
    const read = async (path: string, to: string) => {
      const args = [path, to, "-l", lang, "--psm", "3", "-c", "textonly_pdf=1", "pdf", "tsv"];
      const r = await runEngine("tesseract", args, { cwd: dir });
      if (r.code !== 0) throw new PdfEngineError(`La lecture de la page ${pg} a échoué.`);
      // TSV absent : la confiance n'est pas affichée pour cette page.
      const tsv = await readFile(`${to}.tsv`, "utf8").catch(() => null);
      return { layer: `${to}.pdf`, words: tsv === null ? null : parseTesseractTsv(tsv, pg).words };
    };
    let best = await read(img.path, `${prefix}-texte`);
    let bend = await flattenFile(img.path, `${prefix}-plat.png`).catch(logged("altair-pdf-plat", null));
    if (bend) {
      const flat = await read(`${prefix}-plat.png`, `${prefix}-texte-plat`);
      if (merit(flat.words ?? []) > merit(best.words ?? [])) best = flat;
      else bend = null;
    }
    const { width, height } = readImageHeader(await readFile(img.path))!;
    // Quantité seule dans sa case : oubliée par la lecture, elle serait introuvable dans le document rendu.
    const found = best.words ? await forgottenFigures(dir, bend ? `${prefix}-plat.png` : img.path, pg, best.words) : [];
    added.push(found.length ? { words: found, w: width, h: height } : null);
    const seen =
      best.words &&
      [...best.words, ...found].map((w) => (bend ? { ...w, box: unbend(w.box, bend, width, height) } : w));
    bends.push(bend);
    layers.push(best.layer);
    if (seen) {
      words.push(...seen);
      unread.set(pg, await unreadAfter(img.path, seen));
    }
    await eraseImages(dir, `ocr-${pg}`);
  }
  const layer = join(dir, "couche-texte.pdf");
  await qpdfOk(dir, ["--empty", "--pages", ...layers, "--", layer], "OCR");
  // La couche est mise à l'échelle de chaque page d'origine (pages de tailles différentes) par pdf-lib.
  const out = await withPdfLib(dir, p, async (doc) => {
    const src = await openPdf(await readFile(layer));
    turns.forEach(({ tilt }, i) => (tilt || bends[i] || added[i]) && settleLayer(src, i, tilt, bends[i], added[i]));
    const embedded = await doc.embedPdf(src, src.getPageIndices());
    toOcr.forEach((pg, i) => {
      const page = doc.getPage(pg - 1);
      page.drawPage(embedded[i]!, fullPagePlacement(page, turns[i]!.turn));
    });
  });
  const res = await pdfOut(dir, out, `${stem(p.name)}-cherchable.pdf`, p, {
    pages: p.info.pages,
    // Des signes sans sens, mêlés à la couche posée dessus, ne se comparent pas.
    sourceTextPages: p.textPages.map((t, i) => (p.info.garbledPages.includes(i + 1) ? "" : t)),
    sourceInk: inkOf(dir, p),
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
  res.checks.push(...unreadCheck(unread));
  return {
    outputs: [res],
    notes: [
      `${pluriel(toOcr.length, "page lue")} par OCR (${lang}) ; l'aspect des pages est inchangé, seul un texte invisible est ajouté.`,
    ],
    data: { kind: "ocr-pdf", ocrPages: toOcr, meanConf: m },
    engines: ["Poppler", "Tesseract", "qpdf", "pdf-lib"],
  };
}

/** Lignes et totaux compris dans une facture : de deux lectures, la plus complète est gardée. */
const understood = ({ lines, totals }: FinanceReport) =>
  lines.length + [totals.ht, totals.tva, totals.ttc].filter(Boolean).length;

/** Pente d'un scan posé un peu de travers, d'après les lignes de texte (hauteur gagnée par point avancé). Règle pure. */
function tiltOf(words: OcrWord[]): number {
  const lines = new Map<number, OcrWord[]>();
  for (const w of words) pushTo(lines, w.line, w);
  const slopes = [...lines.values()].flatMap((l) => {
    const [a, b] = [l[0]!.box, l.at(-1)!.box];
    const far = b.x - a.x;
    // Bas des mots : « g » et « A » n'ont pas le même milieu. Trop court, un mot de travers fausserait tout.
    return far > 12 * a.h ? [(b.y + b.h - a.y - a.h) / far] : [];
  });
  slopes.sort((a, b) => a - b);
  const mid = slopes[slopes.length >> 1] ?? 0;
  return Math.abs(mid) < 0.1 ? mid : 0;
}

/**
 * Le même document lu rangée par rangée : le texte ordinaire et l'OCR donnent souvent les cases d'un tableau quadrillé l'une
 * sous l'autre, et plus aucune ligne de facture ne s'y reconnaît.
 */
async function textByRows(dir: string, r: ReadResult): Promise<string> {
  const read = (page: number) => {
    // Un trait de tableau se lit souvent « | ».
    const words = r.words.filter((w) => w.page === page && !/^[|[\]_—]+$/.test(w.text));
    const tilt = tiltOf(words);
    return toRows(
      words.map(({ text, box: b }) => {
        const y0 = b.y - tilt * (b.x + b.w / 2);
        return { text, x0: b.x, y0, x1: b.x + b.w, y1: y0 + b.h };
      }),
    )
      .map((row) => row.cells.map((c) => c.text).join("   "))
      .join("\n");
  };
  if (!r.pdf || !r.nativePages.length) return r.ocrPages.map(read).join("\n");
  const t = await runEngine("pdftotext", ["-q", "-layout", "-enc", "UTF-8", r.pdf.path, "-"], {
    cwd: dir,
    maxOutputBytes: 128 * 1024 * 1024,
  });
  const rows = t.stdout.toString("utf8").split("\f");
  return r.pdf.pages.map((page, i) => (r.ocrPages.includes(i + 1) ? read(i + 1) : (rows[i] ?? page))).join("\n");
}

function refuseTooLong(text: string): void {
  if (text.length > INVOICE_MAX_TEXT)
    throw new PdfEngineError(
      "Ce document contient trop de texte pour une facture : gardez seulement ses pages, puis réessayez.",
    );
}

/** Facture électronique (Factur-X) : ses données jointes au PDF donnent les montants exacts. */
async function electronicInvoice(dir: string, pdf: ReadResult["pdf"], printed: string): Promise<FinanceReport | null> {
  if (!pdf?.attachments.some((name) => /\.xml$/i.test(name))) return null;
  const joined = (await joinedFiles(dir, pdf.source)).filter((f) => f.page === null && /\.xml$/i.test(f.name));
  for (const f of joined.slice(0, 3)) {
    const data = await joinedContent(dir, pdf.source, f);
    if (!data || data.length > EINVOICE_MAX_BYTES) continue;
    const report = await parMorceaux(checkEInvoice(new TextDecoder().decode(data), printed));
    if (report) return report;
  }
  return null;
}

async function verifierFacture(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const r = await readDocument(dir, inputs[0]!, o.lang || "fra+eng");
  let text = r.text.replace(/\f/g, "");
  refuseTooLong(text);
  // Les deux lectures se partagent les mêmes essais : c'est un seul document (C13-170).
  const left = financeTries();
  let report: FinanceReport = checkFinancialText(text, left);
  // Lu rangée par rangée, un petit PDF rend jusqu'à 128 Mo, surtout des espaces de mise en page.
  const byRows = (await textByRows(dir, r)).replace(/ {4,}/g, "   ");
  refuseTooLong(byRows);
  const other = byRows ? checkFinancialText(byRows, left) : report;
  if (understood(other) > understood(report)) [text, report] = [byRows, other];
  const exact = await electronicInvoice(dir, r.pdf, text);
  if (exact) report = exact;
  const doubtful = r.words.filter((w) => w.conf < LOW_CONFIDENCE && /\d/.test(w.text));
  return {
    outputs: [],
    notes: [
      ...(exact
        ? ["Facture électronique : montants exacts lus dans les données jointes au PDF, puis cherchés sur la page."]
        : []),
      report.verdict === "ok"
        ? "Calculs cohérents sur ce qui a été lu."
        : report.verdict === "incoherent"
          ? "Au moins un calcul ne tombe pas juste : vérifiez avant de payer ou de saisir."
          : report.lines.length || report.totals.ht || report.totals.tva || report.totals.ttc
            ? "Des passages demandent une vérification humaine."
            : "Aucune ligne ni aucun total de facture n'a été reconnu dans ce document : rien n'a pu être vérifié.",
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

/** Une signature laissée de côté est toujours dite : sinon le document paraît entièrement vérifié. */
const uncheckedNote = (r: SignatureReport) =>
  r.unchecked
    ? [
        `${pluriel(r.unchecked, "autre signature")} dans ce PDF : seules les ${r.signatures.length} premières sont vérifiées.`,
      ]
    : [];

async function checkedSignatures(dir: string, path: string, password?: string | null): Promise<SignatureReport> {
  const bytes = await readFile(path);
  const report = await verifySignatures(bytes);
  await compareWithSigned(dir, bytes, report, password);
  return report;
}

async function analyser(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const f = { ...inputs[0]!, password: o.password || inputs[0]!.password };
  const file = await prepareFile(dir, 0, f);
  if (file.format !== "pdf") throw new PdfEngineError(`${f.name} n'est pas un PDF.`);
  const info: PdfInspection = await inspectPdf(dir, file.path, { password: f.password, size: file.size });
  // Images rangées dans un dessin de la page ou écrites dans la page : qpdf ne compte que les autres.
  if (!info.locked) {
    const rows = (await imageRows(dir, file.path)).filter((r) => r[2] !== "smask" && r[2] !== "mask");
    info.imagesCount = Math.max(info.imagesCount, rows.length);
  }
  const sigs = info.locked || !info.active.signatures ? null : await checkedSignatures(dir, file.path, f.password);
  return {
    outputs: [],
    notes: sigs ? uncheckedNote(sigs) : [],
    data: { kind: "analyse", info, signatures: sigs },
    engines: ["qpdf", "Poppler"],
  };
}

/** Mot de passe tel qu'il sera posé : refusé s'il est trop court, ou si un autre lecteur ne le comprendrait pas pareil. */
function strongEnough(typed: string, label: string): string {
  const { password, refused } = newPassword(typed);
  if (refused) throw new PdfEngineError(`${label} : ${refused}`);
  return password;
}

async function encryptTo(dir: string, src: string, out: string, user: string, owner: string, o: Opts) {
  const print = optBool(o, "impression", true) ? "full" : "none";
  const extract = optBool(o, "copie", false) ? "y" : "n";
  const modify = optBool(o, "modification", false) ? "all" : "none";
  const job = await qpdfJobFile(dir, {
    inputFile: src,
    outputFile: out,
    encrypt: { userPassword: user, ownerPassword: owner, "256bit": { print, extract, modify } },
  });
  await qpdfOk(dir, [job], "Protection");
}

async function proteger(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const p = await preparePdf(dir, 0, inputs[0]!);
  if (p.info.encryption && !p.ownerMatched)
    throw new PdfEngineError(
      "Ce PDF est déjà protégé : utilisez « Changer le mot de passe » avec son mot de passe propriétaire.",
    );
  const user = strongEnough(o.ouverture ?? "", "Mot de passe d'ouverture");
  const owner = o.proprietaire
    ? strongEnough(o.proprietaire, "Mot de passe propriétaire")
    : randomBytes(24).toString("base64url");
  if (owner === user)
    throw new PdfEngineError(
      "Choisissez deux mots de passe différents : avec le même, toute personne qui ouvre le document pourrait lever ses restrictions.",
    );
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
      "Chiffrement AES-256. ALTAIR ne garde aucun mot de passe : notez-le, il ne pourra pas être retrouvé.",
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
  const user = strongEnough(o.ouverture ?? "", "Nouveau mot de passe");
  if (user === f.password) throw new PdfEngineError("Choisissez un nouveau mot de passe différent de l'actuel.");
  // Document à un seul mot de passe : gardé comme propriétaire, l'ancien continuerait à ouvrir le document.
  const single = (await passwordRoles(dir, p.originalPath, f.password)).opens;
  const out = join(dir, "nouveau.pdf");
  const perms = {
    impression: p.info.permissions.print ? "1" : "0",
    copie: p.info.permissions.copy ? "1" : "0",
    modification: p.info.permissions.modify ? "1" : "0",
  };
  await encryptTo(dir, p.path, out, user, single ? user : f.password, perms);
  return {
    outputs: [
      await pdfOut(dir, out, `${stem(p.name)}-nouveau-mot-de-passe.pdf`, p, {
        pages: p.info.pages,
        openPassword: user,
        mustBeEncrypted: true,
      }),
    ],
    notes: [
      single
        ? "L'ancien mot de passe n'ouvre plus cette copie. Le document d'origine, lui, s'ouvre toujours avec l'ancien."
        : "Mêmes droits qu'avant ; le mot de passe propriétaire ne change pas et ouvre toujours le document.",
    ],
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

const ACTIVE_ANNOTATIONS = new Set(["/RichMedia", "/Screen", "/Movie", "/Sound", "/3D"]);

/** Retire scripts, actions automatiques, contenus multimédias et (au choix) pièces jointes. Rend le nombre d'éléments retirés. */
function stripActive(doc: PDFDocument, removeAttachments: boolean): number {
  let n = 0;
  const { context: ctx, catalog: cat } = doc;
  const drop = (d: PDFDict | undefined, ...keys: string[]) => {
    for (const k of keys) if (d?.delete(PDFName.of(k))) n++;
  };
  drop(cat, "OpenAction");
  drop(cat.lookupMaybe(PDFName.of("Names"), PDFDict), "JavaScript", ...(removeAttachments ? ["EmbeddedFiles"] : []));
  drop(cat.lookupMaybe(PDFName.of("AcroForm"), PDFDict), "XFA");

  const isActive = (o: PDFObject | undefined) => {
    const a = ctx.lookup(o);
    return a instanceof PDFDict && ACTIVE_ACTIONS.has(String(ctx.lookup(a.get(PDFName.of("S")))));
  };
  for (const [, o] of ctx.enumerateIndirectObjects())
    for (const d of innerDicts(o)) {
      drop(d, "AA");
      // Fichiers associés (PDF 2.0, /AF) : autre chemin vers les pièces jointes.
      if (removeAttachments) drop(d, "AF", "EF");
      // Lien, bouton, signet : son action, et celles qui s'enchaînent après elle.
      if (isActive(d.get(PDFName.of("A")))) drop(d, "A");
      const next = ctx.lookup(d.get(PDFName.of("Next")));
      if (d.has(PDFName.of("S")) && (isActive(next) || (next instanceof PDFArray && next.asArray().some(isActive))))
        drop(d, "Next");
    }
  for (const page of doc.getPages()) {
    const annots = page.node.lookupMaybe(PDFName.of("Annots"), PDFArray);
    if (!annots) continue;
    const refused = (a: PDFObject | undefined) => {
      const sub = a instanceof PDFDict ? String(ctx.lookup(a.get(PDFName.of("Subtype")))) : "";
      return ACTIVE_ANNOTATIONS.has(sub) || (removeAttachments && sub === "/FileAttachment");
    };
    const keep = annots.asArray().filter((ref) => {
      const a = ctx.lookup(ref);
      // La bulle d'une note retirée part avec elle : par elle, la note et son fichier restaient dans le document.
      return a instanceof PDFDict && !refused(a) && !refused(ctx.lookup(a.get(PDFName.of("Parent"))));
    });
    n += annots.size() - keep.length;
    page.node.set(PDFName.of("Annots"), ctx.obj(keep));
  }
  return n;
}

async function verifyClean(dir: string, path: string, size: number) {
  const info = await inspectPdf(dir, path, { size });
  return info;
}

/** Commentaires encore dans le document : gardés, mais dits, car un avis interne part sinon avec le contrat. */
function commentsNote(doc: PDFDocument): string {
  const text = (v: unknown) => (v instanceof PDFString || v instanceof PDFHexString ? v.decodeText().trim() : "");
  let count = 0;
  const pages = doc.getPages().flatMap((page, i) => {
    const annots = doc.context.lookup(page.node.get(PDFName.of("Annots")));
    const here = (annots instanceof PDFArray ? annots.asArray() : []).filter((raw) => {
      const a = doc.context.lookup(raw);
      if (!(a instanceof PDFDict)) return false;
      const kind = String(doc.context.lookup(a.get(PDFName.of("Subtype"))));
      // Un texte posé sur la page se voit : seuls comptent ceux qui s'ouvrent au clic.
      if (["/Widget", "/Link", "/Popup", "/FreeText"].includes(kind)) return false;
      return text(doc.context.lookup(a.get(PDFName.of("Contents")))) !== "";
    }).length;
    count += here;
    return here ? [i + 1] : [];
  });
  if (!count) return "";
  return `Attention : ${pluriel(count, "commentaire reste lisible", "commentaires restent lisibles")} dans le fichier (${onPages(pages)}), sans le nom de leur auteur. Relisez-les avant l'envoi.`;
}

async function assainir(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const p = await preparePdf(dir, 0, inputs[0]!);
  requirePdfPermission(p, "modify");
  const removeAtt = optBool(o, "pieces", true);
  let removed = 0;
  let layers = 0;
  let comments = "";
  const out = await rewriteClean(
    dir,
    await withPdfLib(dir, p, (doc) => {
      comments = commentsNote(doc);
      layers = layersOff(doc).size;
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
      p.info.formFields && p.info.active.javascript
        ? "Un champ calculé garde sa valeur, mais ne se recalcule plus tout seul."
        : "",
      layers || p.viewPath !== p.path
        ? `Attention : ${[layers ? "un calque masqué" : "", p.viewPath !== p.path ? "ce qui a été rogné" : ""].filter(Boolean).join(" et ")} reste dans le fichier sans se voir. Pour l'effacer vraiment, passez par « PDF en images » puis « Images en PDF ».`
        : "",
      comments,
    ].filter(Boolean),
    engines: ["pdf-lib", "qpdf"],
  };
}

/** Entrées du dictionnaire d'informations (auteur, logiciel, dates) d'un fichier. */
async function infoKeys(dir: string, path: string): Promise<Set<string>> {
  const show = async (what: string) => {
    const r = await runEngine("qpdf", [`--show-object=${what}`, path], { cwd: dir });
    return r.stdout.toString("latin1");
  };
  const trailer = await show("trailer");
  const ref = /\/Info (\d+) (\d+) R/.exec(trailer);
  const text = ref ? await show(`${ref[1]},${ref[2]}`) : (/\/Info <<.*?>>/s.exec(trailer)?.[0] ?? "");
  return new Set(text.match(/\/[A-Za-z]+/g));
}

async function metadataCheck(dir: string, path: string): Promise<QcCheck> {
  const j = await runEngine("qpdf", ["--json=2", "--json-key=qpdf", path], {
    cwd: dir,
    maxOutputBytes: 256 * 1024 * 1024,
  });
  const s = j.stdout.toString("utf8");
  // Seul le dictionnaire d'informations compte : un signet porte lui aussi un « /Title », un fichier joint ses dates.
  const info = await infoKeys(dir, path);
  const left = [
    "/Author",
    "/Creator",
    "/Producer",
    "/CreationDate",
    "/ModDate",
    "/Title",
    "/Subject",
    "/Keywords",
  ].filter((k) => info.has(k));
  if (s.includes('"/Type": "/Metadata"')) left.push("XMP");
  if (/"\/(?:Producer|PTEX\.InfoDict|PTEX\.FileName)":/.test(s)) left.push("fiche d'un document inséré");
  if (hasPhotoTraces(await readFile(path))) left.push("informations d'une photo");
  return {
    label: "Métadonnées effacées",
    status: left.length ? "echec" : "ok",
    detail: left.length ? `Restent : ${left.join(", ")}` : "Auteur, logiciel, dates, XMP, informations des photos",
  };
}

async function metadonnees(dir: string, inputs: InputFile[]): Promise<ToolRun> {
  const p = await preparePdf(dir, 0, inputs[0]!);
  requirePdfPermission(p, "modify");
  let comments = "";
  const edited = await withPdfLib(dir, p, (doc) => {
    comments = commentsNote(doc);
    stripMetadata(doc);
  });
  const out = await rewriteClean(dir, edited);
  const res = await pdfOut(dir, out, `${stem(p.name)}-sans-metadonnees.pdf`, p, { pages: p.info.pages });
  res.checks.push(await metadataCheck(dir, out));
  return { outputs: [res], notes: comments ? [comments] : [], engines: ["pdf-lib", "qpdf"] };
}

async function signatures(dir: string, inputs: InputFile[]): Promise<ToolRun> {
  const file = await prepareFile(dir, 0, inputs[0]!);
  if (file.format !== "pdf") throw new PdfEngineError("Ce fichier n'est pas un PDF.");
  const rep = await checkedSignatures(dir, file.path, inputs[0]!.password);
  if (!rep.signatures.length) {
    // « Aucune signature » ne se dit que d'un document réellement lu.
    const info = await inspectPdf(dir, file.path, { password: inputs[0]!.password, size: file.size });
    if (info.locked) throw passwordError(file.name, inputs[0]!.password);
  }
  return {
    outputs: [],
    notes: rep.signatures.length
      ? [
          ...uncheckedNote(rep),
          "Intégrité vérifiée par calcul (empreinte et signature). La confiance dans l'émetteur (liste de confiance européenne) n'est pas encore contrôlée.",
        ]
      : ["Aucune signature numérique dans ce PDF. Une image de signature n'est pas une signature numérique."],
    data: { kind: "signatures", report: rep },
    engines: ["node-forge", "Poppler"],
  };
}

// ───────────────────────────── Réparer et alléger ─────────────────────────────

/** Sans quoi Ghostscript jette ce qui se voit à l'écran sans être marqué pour l'impression (cachet, logo en annotation). */
const PRINTED = ["-dPrinted=false"];

/** Aucune encre sur aucune page (au-delà de 50 pages, le document est tenu pour retrouvé). */
async function onlyBlank(dir: string, path: string, pages: number): Promise<boolean> {
  if (pages > 50) return false;
  const ink = await pageInk(
    dir,
    path,
    Array.from({ length: pages }, (_, i) => i + 1),
  );
  return ink.every((v) => v === 0);
}

async function staysProtected(dir: string, file: { path: string; size: number }, password?: string | null) {
  if (!(await readFile(file.path)).includes("/Encrypt")) return false;
  const info = await inspectPdf(dir, file.path, { password, size: file.size }).catch(() => null);
  if (info && !info.locked && Object.values(info.permissions).every(Boolean)) return false;
  return !(await isOwnerPassword(dir, file.path, password));
}

/** Nombre de pages lu par qpdf, null si le fichier ne s'ouvre pas. */
async function pagesOf(dir: string, path: string, pw: string[]): Promise<number | null> {
  const r = await runEngine("qpdf", [...pw, "--show-npages", path], { cwd: dir });
  return Number(r.stdout.toString("utf8").trim()) || null;
}

/** Copie que qpdf sait ouvrir grâce à sa table des objets retrouvée ; à défaut, le fichier reçu. */
async function openable(dir: string, file: { path: string; size: number }, pw: string[]) {
  const best = { path: file.path, size: file.size, pages: await pagesOf(dir, file.path, pw) };
  if (best.pages) return best;
  for (const [i, copy] of withFoundTable(await readFile(file.path)).entries()) {
    const path = join(dir, `table-${i}.pdf`);
    await writeFile(path, copy);
    const pages = await pagesOf(dir, path, pw);
    if (pages && pages > (best.pages ?? 0)) Object.assign(best, { path, size: copy.length, pages });
  }
  return best;
}

async function reparer(dir: string, inputs: InputFile[]): Promise<ToolRun> {
  const file = await prepareFile(dir, 0, inputs[0]!);
  if (file.format !== "pdf")
    throw new PdfEngineError("Ce fichier ne commence pas comme un PDF : il ne peut pas être réparé.");
  const pw = await passwordArgs(dir, inputs[0]!.password);
  const source = await openable(dir, file, pw);
  const declared = source.pages;
  const attempts: { engine: string; path: string }[] = [];
  // Un PDF aux droits limités reste protégé une fois réparé : le reconstruire ne doit pas lever ses restrictions.
  const keep = await staysProtected(dir, source, inputs[0]!.password);
  const q = join(dir, "repare-qpdf.pdf");
  const r1 = await runEngine(
    "qpdf",
    [...pw, ...(keep ? [] : ["--decrypt"]), "--object-streams=generate", source.path, q],
    { cwd: dir },
  );
  if (r1.code === 0 || r1.code === 3) attempts.push({ engine: "qpdf", path: q });
  const g = join(dir, "repare-gs.pdf");
  if (!inputs[0]!.password && !keep) {
    const r2 = await pdfwrite(dir, PRINTED, file.path, g).catch(() => null);
    if (r2 && r2.code === 0) attempts.push({ engine: "Ghostscript", path: g });
  }
  let best: { engine: string; path: string; checks: QcCheck[]; pages: number } | null = null;
  for (const a of attempts) {
    const checks = await checkPdf(dir, a.path, { pages: null, openPassword: keep ? inputs[0]!.password : null });
    const pages = (await pagesOf(dir, a.path, keep ? pw : [])) ?? 0;
    const v = qcVerdict(checks);
    const score = (v === "ok" ? 2 : v === "attention" ? 1 : 0) * 100000 + pages;
    const bestScore = best
      ? (qcVerdict(best.checks) === "ok" ? 2 : qcVerdict(best.checks) === "attention" ? 1 : 0) * 100000 + best.pages
      : -1;
    if (score > bestScore) best = { ...a, checks, pages };
  }
  if (!best || qcVerdict(best.checks) === "echec") {
    // Fermé par un mot de passe, le document n'est pas perdu : c'est la clé qui manque.
    const info = await inspectPdf(dir, file.path, { password: inputs[0]!.password, size: file.size }).catch(() => null);
    if (info?.locked) throw passwordError(file.name, inputs[0]!.password);
    throw new PdfEngineError(
      "Réparation impossible : aucune page lisible n'a pu être retrouvée. Le contenu est probablement perdu : redemandez le fichier à la personne qui l'a envoyé.",
    );
  }
  // Ghostscript rend une page blanche même d'octets pris au hasard : ce n'est pas un document retrouvé.
  if (!declared && (await onlyBlank(dir, best.path, best.pages)))
    throw new PdfEngineError(
      "Réparation impossible : aucun contenu n'a pu être retrouvé dans ce fichier. Il est vide ou n'a pas été reçu en entier ; demandez-le à nouveau.",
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
      ...(keep ? ["Ses restrictions (impression, copie, modification) sont conservées."] : []),
    ],
    engines: attempts.map((a) => a.engine),
  };
}

const GS_PRESET: Record<string, { settings: string; dpi: number }> = {
  equilibre: { settings: "/ebook", dpi: 150 },
  maximal: { settings: "/screen", dpi: 96 },
};

async function gsCompress(dir: string, src: string, out: string, dpi: number, settings: string) {
  const r = await pdfwrite(
    dir,
    [
      ...PRINTED,
      "-dCompatibilityLevel=1.6",
      `-dPDFSETTINGS=${settings}`,
      // Couleurs d'imprimeur (CMJN) laissées telles quelles, sauf au réglage le plus fort : les convertir les change à l'œil.
      ...(settings === "/ebook" ? ["-dColorConversionStrategy=/LeaveColorUnchanged"] : []),
      "-dDetectDuplicateImages=true",
      "-dCompressFonts=true",
      "-dSubsetFonts=true",
      "-dDownsampleColorImages=true",
      "-dDownsampleGrayImages=true",
      `-dColorImageResolution=${dpi}`,
      `-dGrayImageResolution=${dpi}`,
      "-dMonoImageResolution=300",
    ],
    src,
    out,
  );
  if (r.code !== 0)
    throw engineFailed(
      "Ghostscript",
      r.code,
      "La compression a échoué. Votre document est intact : réessayez avec un autre niveau.",
    );
  return r.changed.signs;
}

/** Part du poids de départ qu'on accepte de ne pas gagner pour garder les repères des lecteurs d'écran. */
const TAGS_WORTH = 0.1;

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
  // Champs à remplir, fichiers joints : Ghostscript les perdrait. Seules les images sont alors allégées.
  let fragile = p.info.formFields > 0 || p.info.attachments.length > 0;
  /** Signes qui ne se copient plus tels quels, pour chaque version écrite par Ghostscript. */
  const changed = new Map<string, string[]>();
  const own = await readSettings(dir, p.path);
  const onlyImages = async (out: string, dpi: number) => {
    const draft = `${out}.images`;
    const done = await shrinkImages(dir, lossless, draft, dpi);
    await qpdfOk(dir, [done ? draft : lossless, "--object-streams=generate", out], "Compression");
  };
  const lighten = async (out: string, dpi: number, settings: string) => {
    changed.delete(out);
    if (fragile) return onlyImages(out, dpi);
    if (!engines.includes("Ghostscript")) engines.push("Ghostscript");
    changed.set(out, await gsCompress(dir, p.path, out, dpi, settings));
    await writeSettings(dir, out, own.kept);
  };
  const lightest = async () => {
    let path = lossless;
    if (level === "equilibre" || level === "maximal") {
      const g = join(dir, `c${i}-gs.pdf`);
      await lighten(g, GS_PRESET[level]!.dpi, GS_PRESET[level]!.settings);
      if ((await stat(g)).size < (await stat(path)).size) path = g;
      // Repères pour lecteurs d'écran : gardés quand alléger les seules images donne presque le même poids.
      if (own.tagged && path === g && !fragile) {
        const whole = join(dir, `c${i}-reperes.pdf`);
        await onlyImages(whole, GS_PRESET[level]!.dpi);
        if ((await stat(whole)).size <= (await stat(g)).size + before * TAGS_WORTH) path = whole;
      }
    } else if (level === "cible") {
      const target = Math.round(optNum(o, "cible", 2, 0.1, 100, "Taille cible", false) * 1024 * 1024);
      const ladder = [200, 150, 110, 72].slice(0, TARGET_SIZE_MAX_ATTEMPTS - 1);
      if ((await stat(path)).size > target) {
        for (const dpi of ladder) {
          const g = join(dir, `c${i}-${dpi}.pdf`);
          await lighten(g, dpi, dpi >= 150 ? "/ebook" : "/screen");
          if ((await stat(g)).size < (await stat(path)).size) path = g;
          if ((await stat(path)).size <= target) break;
        }
      }
    }
    return path;
  };
  let path = await lightest();
  const check = () =>
    pdfOut(dir, path, `${stem(p.name)}-compresse.pdf`, p, { pages: p.info.pages, sourceInk: inkOf(dir, p) });
  let res = (await stat(path)).size < before ? await check() : null;
  // Certaines polices sortent illisibles de Ghostscript (texte qu'on ne peut plus chercher ni copier) : on garde alors le
  // texte tel quel, et seules les images sont allégées.
  if (res && path !== lossless && !fragile && res.checks.some((c) => c.status === "echec")) {
    fragile = true;
    engines.length = 1;
    path = await lightest();
    res = (await stat(path)).size < before ? await check() : null;
  }
  const signs = (res && changed.get(path)) || [];
  if (res && signs.length) {
    // Les lettres de formules (« 𝐸 ») sont comptées comme de simples lettres : les citer induirait en erreur.
    const special = signs.filter((c) => !/[a-z0-9]/i.test(c)).slice(0, 12);
    res.checks.push({
      label: "Texte à copier",
      status: "attention",
      detail: `L'affichage est le même, mais quelques signes rares ne se copient et ne se cherchent plus tels quels${special.length ? ` (${special.join(" ")})` : ""}. Pour les garder, choisissez « Sans perte ».`,
    });
  }
  const after = (await stat(path)).size;
  if (!res)
    return {
      out: null,
      note: `${p.name} : déjà optimisé (${frBytes(before)}), aucune version plus légère sans dégrader le document.`,
      engines,
    };
  res.checks.unshift({
    label: "Poids",
    status: "ok",
    detail: `${frBytes(before)} → ${frBytes(after)} (−${Math.round((1 - after / before) * 100)} %)`,
  });
  if (level === "cible") {
    const target = Math.round(optNum(o, "cible", 2, 0.1, 100, "Taille cible", false) * 1024 * 1024);
    if (after > target)
      res.checks.push({
        label: "Taille cible",
        status: "attention",
        detail: `Non atteinte : ${frBytes(after)} au mieux sans rendre le texte illisible.`,
      });
  }
  // Seules les versions écrites par Ghostscript perdent ces deux qualités.
  const lost = changed.has(path)
    ? [
        own.tagged ? "les repères de lecture pour lecteurs d'écran" : "",
        own.archive ? "la marque d'archivage PDF/A" : "",
      ].filter(Boolean)
    : [];
  const kept = [
    p.info.formFields ? "champs à remplir" : "",
    p.info.attachments.length ? pluriel(p.info.attachments.length, "fichier joint", "fichiers joints") : "",
  ].filter(Boolean);
  return {
    out: res,
    note: `${p.name} : ${frBytes(before)} → ${frBytes(after)}.${kept.length ? ` Gardés : ${kept.join(" et ")}.` : ""}${lost.length ? ` Non repris dans la copie : ${lost.join(" et ")}. Gardez l'original si vous en avez besoin.` : ""}`,
    engines,
  };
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
  // Pages scannées : leur texte est lu, sinon un prix changé d'un scan à l'autre ne se verrait pas.
  const bare = [a, b].map((p) =>
    p.seenText.flatMap((t, i) => (t.trim() && !p.info.garbledPages.includes(i + 1) ? [] : [i + 1])),
  );
  const count = bare.flat().length;
  const tooMany = count > OCR_MAX_PAGES_PER_JOB;
  if (count && !tooMany) await assertLang(dir, "fra+eng");
  const texts = [a.seenText, b.seenText].map((t) => [...t]);
  // Page restée la même d'une version à l'autre : lue une seule fois, et jamais de deux façons.
  const known = new Map<string, string>();
  // Même scan réenregistré : ses points ont un peu bougé, ses chiffres non. Relu, il montrerait des différences de lecture.
  const resaved = async (n: number) => {
    if (!bare[0]!.includes(n)) return false;
    const [pa, pb] = [
      await renderPage(dir, a.viewPath, n, SCAN_COMPARE_DPI, true),
      await renderPage(dir, b.viewPath, n, SCAN_COMPARE_DPI, true),
    ];
    const seen = pa && pb ? await pageChange(pa, pb) : null;
    return seen !== null && !seen.changed;
  };
  const readScan = async (p: PreparedPdf, n: number) => {
    reportStep(`Lecture de la page scannée ${n} ${deNom(p.name)}`);
    const image = await pageImage(dir, p, n);
    const same = createHash("sha256")
      .update(await readFile(image))
      .digest("hex");
    let text = known.get(same);
    if (text === undefined) {
      text = (await ocrImageFile(dir, (await uprightForOcr(dir, image)).path, "fra+eng", n)).text;
      known.set(same, text);
    }
    await eraseImages(dir, `ocr-${n}`);
    return text;
  };
  for (const [i, p] of [a, b].entries())
    for (const n of tooMany ? [] : bare[i]!)
      texts[i]![n - 1] = i && (await resaved(n)) ? texts[0]![n - 1]! : await readScan(p, n);
  // Scan annoté dans une seule version : son peu de texte ne dit rien de la page. Elle est lue comme l'autre, sinon tout le
  // scan passerait pour retiré ou ajouté.
  const amount = (t: string) => t.replace(/\s/g, "").length;
  let left = OCR_MAX_PAGES_PER_JOB - count;
  for (const [i, p] of [b, a].entries())
    for (const n of tooMany ? [] : bare[i]!) {
      const other = texts[1 - i]!;
      const written = amount(other[n - 1] ?? "");
      if (bare[1 - i]!.includes(n) || n > other.length || amount(texts[i]![n - 1]!) < 2 * written || left-- <= 0)
        continue;
      const text = await readScan(p, n);
      if (amount(text) <= 1.5 * written) continue;
      // Ligne écrite que la lecture n'a pas vue : elle est exacte, elle reste.
      const read = new Set(text.split(/\s+/));
      const missed = other[n - 1]!.split("\n").filter((l) =>
        l
          .trim()
          .split(/\s+/)
          .some((w) => w && !read.has(w)),
      );
      other[n - 1] = [text.trimEnd(), ...missed].join("\n");
    }
  const [ta, tb] = [texts[0]!, texts[1]!];
  const scans = !tooMany && texts.some((t, i) => bare[i]!.some((n) => t[n - 1]!.trim()));
  const pairs = await pairPages(ta, tb);
  const { changed, moved } = splitMoved(
    (await lineDiff(ta, tb, pairs)).filter((d) => d.op !== "same"),
    pairs,
  );
  // Différence visuelle, pages mises face à face.
  const facing = pairs.flatMap((x) => (x.a !== null && x.b !== null ? [{ a: x.a, b: x.b }] : []));
  const seen = facing.slice(0, RENDER_MAX_PAGES);
  const added = pairs.flatMap((x) => (x.a === null ? [x.b!] : []));
  const removed = pairs.flatMap((x) => (x.b === null ? [x.a!] : []));
  const visual: { page: number; changed: boolean; where: string }[] = [];
  const BATCH = 20;
  for (let at = 0; at < seen.length; at += BATCH) {
    const part = seen.slice(at, at + BATCH);
    reportStep(`Comparaison des pages ${at + 1} à ${at + part.length} sur ${seen.length}`);
    const both = async (list: typeof part, dpi: number) =>
      [
        await renderPages(dir, a.viewPath, pageRuns(list.map((x) => x.a)), dpi),
        await renderPages(dir, b.viewPath, pageRuns(list.map((x) => x.b)), dpi),
      ] as const;
    const [ia, ib] = await both(part, COMPARE_DPI);
    for (const x of part) {
      let [pa, pb] = [ia.get(x.a), ib.get(x.b)];
      // Page immense : comparée plus petite plutôt que pas du tout.
      if (!pa || !pb) {
        const [sa, sb] = await both([x], COMPARE_DPI / 2);
        [pa, pb] = [sa.get(x.a), sb.get(x.b)];
      }
      visual.push({ page: x.b, ...((await pageChange(pa, pb)) ?? { changed: true, where: "" }) });
    }
  }
  const money = changed.filter((d) => /\d[.,]\d{2}/.test(d.text));
  // Image, trait ou couleur changés sans toucher au texte : le rapport doit le dire aussi.
  const looks = visual.filter((v) => v.changed);
  const places = looks.map((v) => `page ${v.page}${v.where ? ` (${v.where})` : ""}`);
  const report = [
    `Comparaison : ${a.name} → ${b.name}`,
    `Pages : ${a.info.pages} → ${b.info.pages}`,
    ...(added.length ? [`Pages ajoutées : ${added.join(", ")}`] : []),
    ...(removed.length ? [`Pages retirées : ${removed.join(", ")}`] : []),
    `Lignes ajoutées : ${changed.filter((d) => d.op === "add").length}, retirées : ${changed.filter((d) => d.op === "del").length}`,
    ...(looks.length ? [`Aspect modifié dans la seconde version : ${places.join(", ")}`] : []),
    ...(moved.length ? [`Lignes déplacées dans la page, texte inchangé : ${moved.length}`] : []),
    ...(!looks.length && !changed.length && !moved.length && !added.length && !removed.length
      ? ["Aucune différence trouvée"]
      : []),
    "",
    ...changed.map((d) => `${d.op === "add" ? "+" : "−"} p.${d.page} ${d.text}`),
    ...(moved.length ? ["", "Lignes déplacées :", ...moved.map((d) => `↕ p.${d.page} ${d.text}`)] : []),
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
      added.length ? `Ajoutées : ${pageList(added)}.` : "",
      removed.length ? `Retirées de la première version : ${pageList(removed)}.` : "",
      seen.length < facing.length
        ? `L'aspect est comparé sur les ${RENDER_MAX_PAGES} premières pages seulement ; le texte, sur toutes.`
        : "",
      tooMany
        ? `Trop de pages scannées pour lire leur texte (${count}, ${OCR_MAX_PAGES_PER_JOB} au plus) : seule la comparaison visuelle vaut pour elles.`
        : "",
      scans
        ? "Des pages scannées ont été lues par OCR : une différence peut venir de la lecture, vérifiez-la à l'œil."
        : "",
    ].filter(Boolean),
    data: {
      kind: "comparaison",
      diff: changed.slice(0, 2000),
      moved: moved.length,
      money: money.slice(0, 300),
      visual,
      pages: [a.info.pages, b.info.pages],
    },
    engines: scans ? ["Poppler", "Tesseract"] : ["Poppler"],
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
  "pdf-vers-excel": pdfVersExcel,
};
