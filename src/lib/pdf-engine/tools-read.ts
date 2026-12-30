/** ALTAÏR PDF : texte du document, reconnaissance des pages scannées, vérification d'une facture. */
import { pushTo } from "@/lib/cache/memo";
import { toRows } from "./rows";
import { pluriel } from "@/lib/format/pluriel";
import { writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { type Found, settleLayer } from "./ocr-layer";
import { openPdf } from "./open-pdf";
import { parMorceaux } from "@/lib/files/par-morceaux";
import { type FinanceReport, INVOICE_MAX_TEXT, financeTries, checkFinancialText } from "./finance-check";
import { runEngine, PdfEngineError, reportStep } from "./exec";
import { pageView, fullPagePlacement } from "./geometry";
import {
  type ToolRun,
  stem,
  type OcrWord,
  assertLang,
  photoPages,
  uprightForOcr,
  imageForOcr,
  ocrImageFile,
  pageForOcr,
  eraseImages,
  type Opts,
  uprightCanvas,
  readyForOcr,
  type UprightImage,
  pageImage,
  parseTesseractTsv,
  merit,
  forgottenFigures,
  unbend,
  qpdfOk,
  withPdfLib,
  pdfOut,
} from "./helpers";
import { parseBbox } from "./redact";
import { OCR_MAX_PAGES_PER_JOB } from "./limits";
import { bareText, pageList, splitPages } from "./parse";
import { type InputFile, preparePdf, requirePdfPermission, prepareFile, type PreparedPdf } from "./prepare";
import { type QcCheck } from "./qc";
import { EINVOICE_MAX_BYTES, checkEInvoice } from "./finance-einvoice";
import { joinedFiles, joinedContent } from "./attachments";
import { logged } from "@/lib/fallback";
import { loadImageSafe, readImageHeader } from "@/lib/images/safe-image";
import { type Box, unreadAfter, unreadCheck } from "./ocr-unread";
import { type Bend, flattenFile } from "./flatten";
import { footOf, seated } from "./scan-words";
import { inkOf } from "./tools-shared";
import { asideNote, readAside, textsAside } from "./aside";
import { straightNote, straightTexts } from "./tilt";

export async function pdfVersTexte(dir: string, inputs: InputFile[]): Promise<ToolRun> {
  const p = await preparePdf(dir, 0, inputs[0]!);
  requirePdfPermission(p, "copy");
  const r = await runEngine("pdftotext", ["-q", "-layout", "-enc", "UTF-8", p.viewPath, "-"], {
    cwd: dir,
    maxOutputBytes: 128 * 1024 * 1024,
  });
  const pages = r.stdout.toString("utf8").split("\f");
  const straight = await straightTexts(dir, p.viewPath, pages).catch(logged("altair-pdf.texte-penche", null));
  const skip = new Set(straight?.found.keys());
  const aside = await readAside(dir, p.viewPath, pages, { skip, layout: true }).catch(logged("altair-pdf.biais", null));
  const lines = pages.map((t, i) => {
    const own = aside?.pages.get(i + 1);
    return own ? `${own.level.trimEnd()}\n\n${own.slanted}\n` : (straight?.found.get(i + 1) ?? t);
  });
  const text = bareText(lines.join("\f"));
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
    notes: [
      ...(straight?.found.size ? [straightNote(straight.found, straight.more)] : []),
      ...(aside ? [asideNote(aside.pages, "placé à la fin de sa page")] : []),
    ],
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
      const { path } = await readyForOcr(dir, await imageForOcr(dir, m, i), 0);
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
  // Un filigrane glissait ses lettres dans les lignes : une facture juste paraissait mal calculée.
  const native = await textsAside(dir, p.viewPath, p.seenText);
  const texts: string[] = [];
  const words: OcrWord[] = [];
  const unread = new Map<number, Box[]>();
  for (let pg = 1; pg <= p.info.pages; pg++) {
    if (!toOcr.includes(pg)) {
      texts.push(native.texts[pg - 1] ?? "");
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
    pdf: { path: native.path, pages: texts, source: p.path, attachments: p.info.attachments },
  };
}

const mean = (w: OcrWord[]) =>
  w.length ? Math.round(w.reduce((s, x) => s + Math.max(0, x.conf), 0) / w.length) : null;
export const LOW_CONFIDENCE = 70;

export async function ocrTexte(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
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

export async function ocrPdf(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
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

/**
 * Lignes et totaux compris dans une facture : de deux lectures du même document, la plus complète est gardée ; à égalité, celle
 * dont tous les calculs tombent juste, ce qui n'arrive pas par hasard.
 */
const understood = ({ lines, totals, verdict }: FinanceReport) =>
  lines.length + [totals.ht, totals.tva, totals.ttc].filter(Boolean).length + (verdict === "ok" ? 0.5 : 0);

/** Pente d'un scan posé un peu de travers, d'après les lignes de texte (hauteur gagnée par point avancé). Règle pure. */
function tiltOf(words: OcrWord[]): number {
  const lines = new Map<number, OcrWord[]>();
  for (const w of words) pushTo(lines, w.line, w);
  const slopes = [...lines.values()].flatMap((l) => {
    const [a, b] = [l[0]!, l.at(-1)!];
    const far = b.box.x - a.box.x;
    // Trop court, un mot de travers fausserait tout.
    return far > 12 * a.box.h ? [(footOf(b) - footOf(a)) / far] : [];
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
    const level = words.map((w) => ({ ...w, box: { ...w.box, y: w.box.y - tilt * (w.box.x + w.box.w / 2) } }));
    // Même lecture que « PDF en Excel » : un mot sans jambage reste sur sa ligne, « 1 » et « 590,94 » font un nombre.
    return toRows(seated(level))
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

export async function verifierFacture(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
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
