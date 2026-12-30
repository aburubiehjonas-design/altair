/** ALTAÏR PDF : fusionner, diviser, extraire, supprimer, organiser, pivoter, ajouter des pages blanches. */
import { isInvoice, lostArchive } from "./archive";
import { type Guide, carryGuide, emptyGuide, tagLayers, type Part, guideOf } from "./bookmarks";
import { pluriel } from "@/lib/format/pluriel";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { degrees, PDFArray, PDFDict, PDFName, type PDFPage } from "pdf-lib";
import { logged } from "@/lib/fallback";
import { PdfEngineError, reportStep } from "./exec";
import { pageView } from "./geometry";
import { qpdfOk, type ToolRun, stem, pdfOut, type Opts, mapLanes, withPdfLib } from "./helpers";
import { openFile } from "./open-pdf";
import { renderPages, isBlankScan } from "./page-raster";
import { plainDashes, pageRanges } from "./parse";
import { type PreparedPdf, type InputFile, preparePdf, requirePdfPermission } from "./prepare";
import { listFiles } from "./qc";
import {
  keepGuide,
  untaggedNote,
  optNum,
  withZip,
  SEPARATE_FILES_MAX,
  pagesOrThrow,
  inkOf,
  optBool,
} from "./tools-shared";

// ───────────────────────────── Organiser ─────────────────────────────

const range = (p: PreparedPdf) => Array.from({ length: p.info.pages }, (_, i) => i + 1);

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

export async function fusionner(dir: string, inputs: InputFile[]): Promise<ToolRun> {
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
  const output = await pdfOut(dir, out, `${stem(inputs[0]!.name)}-fusion.pdf`, null, {
    pages: total,
    sourceTextPages: text,
  });
  if (pdfs.some((p) => p.info.archive)) output.checks.push(lostArchive(pdfs.some((p) => isInvoice(p.info))));
  return {
    outputs: [output],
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

export async function diviser(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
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

export async function extraire(dir: string, inputs: InputFile[], o: Opts) {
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
    for (const [n, page] of seen) {
      await setImmediate();
      if (!p.seenText[n - 1]?.trim() && isBlankScan(page)) found.push(n);
    }
  }
  if (!found.length) return found;
  // Un champ à remplir ou une signature attendue ne se voit pas toujours : la page n'est pas vierge pour autant.
  const doc = await openFile(dir, p.path).catch(logged("altair-pdf-pages-blanches", null));
  const pages = doc?.getPages();
  return found.filter((n) => !pages?.[n - 1] || !hasField(pages[n - 1]!)).sort((a, b) => a - b);
}

/** La page porte-t-elle un champ de formulaire ? */
function hasField(page: PDFPage): boolean {
  const annots = page.node.lookup(PDFName.of("Annots"));
  if (!(annots instanceof PDFArray)) return false;
  for (let i = 0; i < Math.min(annots.size(), 2_000); i++) {
    const a = annots.lookup(i);
    if (a instanceof PDFDict && a.lookup(PDFName.of("Subtype")) === PDFName.of("Widget")) return true;
  }
  return false;
}

export async function supprimer(dir: string, inputs: InputFile[], o: Opts) {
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
        ? `Pages blanches retirées : ${pageRanges(blank)} du document d'origine.`
        : "Aucune page blanche trouvée.",
    );
  return r;
}

export async function organiser(dir: string, inputs: InputFile[], o: Opts) {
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

export async function pivoter(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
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

export async function pagesBlanches(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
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
