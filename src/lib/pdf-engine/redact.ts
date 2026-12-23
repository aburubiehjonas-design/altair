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
 * Contre-audit (v0.917) : (6) toute page qui porte une image, un mot tracé ou une police illisible est lue à l'œil (OCR),
 * même si elle a aussi du texte ; (7) annotations cachées, calques éteints et contenus hors cadre sont lus et retirés ;
 * (8) une page qui n'a pas pu être lue est annoncée, et le contrôle ne se dit plus « introuvable dans tout le fichier ».
 */
import { pluriel } from "@/lib/format/pluriel";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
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
import { loadImageSafe } from "@/lib/images/safe-image";
import { PdfEngineError, reportStep, runEngine } from "./exec";
import { pageView } from "./geometry";
import { dropHiddenAppearances, exposeText } from "./hidden";
import {
  assertLang,
  ocrImageFile,
  pageForOcr,
  pdfOut,
  rewriteClean,
  stem,
  stripMetadata,
  uprightForOcr,
  withPdfLib,
  type Opts,
  type ToolRun,
} from "./helpers";
import { OCR_MAX_PAGES_PER_JOB } from "./limits";
import { normalizedWords } from "./parse";
import { preparePdf, requirePdfPermission, type InputFile, type PreparedPdf } from "./prepare";

type BboxWord = { x0: number; y0: number; x1: number; y1: number; text: string };

/** Mots (positions) d'une page, depuis `pdftotext -bbox`. Règle pure. */
export function parseBbox(html: string): { width: number; height: number; words: BboxWord[] }[] {
  const pages: { width: number; height: number; words: BboxWord[] }[] = [];
  const decode = (s: string) =>
    s
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, "&");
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
      text: decode(w[5]!),
    }));
    pages.push({ width: Number(pm[1]), height: Number(pm[2]), words });
  }
  return pages;
}

/** Forme comparable : sans accents, casse ni espaces ; un long numéro (téléphone, IBAN, SIRET) aussi sans séparateurs. */
const squash = (s: string, digits: boolean) => {
  const t = normalizedWords(s).join("");
  return digits ? t.replace(/[.,-]/g, "") : t;
};
/** Lettres et chiffres que l'OCR confond (l, I, 1 ; O, 0 ; rn, m) ramenés à une même forme. */
const ocrForm = (s: string) =>
  s
    .replace(/rn/g, "m")
    .replace(/[1l|!]/g, "i")
    .replace(/0/g, "o")
    .replace(/5/g, "s");
const isLongNumber = (term: string) => (term.match(/\d/g)?.length ?? 0) >= 8;

/**
 * Mots à masquer d'une page. Un terme de 4 lettres ou plus est aussi reconnu à l'intérieur d'un mot ; un terme écrit en
 * plusieurs morceaux dans le document (« FR76 1234 5678 », « 06 12 34 56 78 ») est reconnu quel que soit l'espacement.
 * `ocr` : les confusions courantes de lecture (l et 1, O et 0) ne font pas échapper un mot. Règle pure.
 */
export function redactionHits(words: { text: string }[], terms: string[], ocr = false): number[] {
  const form = (s: string, long: boolean) => (ocr ? ocrForm(squash(s, long)) : squash(s, long));
  const hits = new Set<number>();
  for (const term of terms) {
    const long = isLongNumber(term);
    const t = form(term, long);
    if (!t) continue;
    const parts = words.map((w) => form(w.text, long));
    for (let i = 0; i < parts.length; i++) {
      if (t.length >= 4 && parts[i]!.includes(t)) hits.add(i);
      if (!parts[i]) continue;
      let acc = "";
      for (let k = i; k < parts.length && acc.length < t.length; k++) {
        acc += parts[k];
        if (acc === t || (t.length >= 4 && acc.length > t.length && acc.startsWith(t) && k > i)) {
          for (let j = i; j <= k; j++) if (parts[j]) hits.add(j);
          break;
        }
        if (!t.startsWith(acc)) break;
      }
    }
  }
  return [...hits].sort((a, b) => a - b);
}

/** Le texte contient-il encore l'un des termes ? Même règle que le masquage. Règle pure. */
export const leftoverTerms = (text: string, terms: string[]): string[] => {
  const words = text.split(/\s+/).map((w) => ({ text: w }));
  return terms.filter((t) => redactionHits(words, [t]).length > 0);
};

/** Cadres à noircir d'une page, en fractions de la page affichée. */
type Target = { page: number; boxes: { x0: number; y0: number; x1: number; y1: number }[] };

const decodeStr = (o: PDFString | PDFHexString) => {
  try {
    return o.decodeText();
  } catch {
    return o.asString();
  }
};

/** Vide toute chaîne du document (signets, notes, champs, noms) qui contient un terme. Rend le nombre de chaînes vidées. */
export function scrubStrings(doc: PDFDocument, terms: string[]): number {
  let n = 0;
  const walk = (o: PDFObject, depth: number): PDFObject | null => {
    if (depth > 40) return null;
    if (o instanceof PDFString || o instanceof PDFHexString) {
      if (!leftoverTerms(decodeStr(o), terms).length) return null;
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
  const walk = (v: unknown) => {
    if (typeof v === "string") {
      if (v.startsWith("u:")) out.push(v.slice(2));
      else if (v.startsWith("b:")) out.push(Buffer.from(v.slice(2), "hex").toString("latin1"));
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(JSON.parse(j.stdout.toString("utf8")));
  return out.join("\n");
}

async function findTargets(dir: string, p: PreparedPdf, terms: string[]) {
  const targets: Target[] = [];
  const bb = await runEngine("pdftotext", ["-q", "-bbox", "-enc", "UTF-8", p.viewPath, "-"], {
    cwd: dir,
    maxOutputBytes: 256 * 1024 * 1024,
  });
  const view = await PDFDocument.load(await readFile(p.viewPath), { updateMetadata: false }).catch(() => null);
  for (const [i, pg] of parseBbox(bb.stdout.toString("utf8")).entries()) {
    const hits = redactionHits(pg.words, terms);
    if (!hits.length) continue;
    // Page tournée : Poppler donne la taille de la page droite mais les mots dans la page affichée.
    const shown = view ? pageView(view.getPage(i)).shown : { w: pg.width, h: pg.height };
    targets.push({
      page: i + 1,
      boxes: hits.map((h) => {
        const w = pg.words[h]!;
        return { x0: w.x0 / shown.w, y0: w.y0 / shown.h, x1: w.x1 / shown.w, y1: w.y1 / shown.h };
      }),
    });
  }
  // Mot présent sans être affiché (calque éteint, hors cadre, aspect de secours) : la page devient son image, sans rien à
  // noircir. Un calque éteint qui contient une image n'est pas lisible : retiré de la même façon.
  const all = await exposeText(dir, p.path);
  const flattened: number[] = [];
  for (const [i, text] of all.pages.entries()) {
    const at = all.looks[i]!;
    if (!(at.hiddenLayer && at.toRead) && !leftoverTerms(text, terms).length) continue;
    if (targets.some((t) => t.page === i + 1)) continue;
    targets.push({ page: i + 1, boxes: [] });
    flattened.push(i + 1);
  }
  const noText = (n: number) => !p.info.textPages.includes(n);
  // Caractères « privés » : la police ne dit pas quelles lettres elle dessine.
  const garbled = (i: number) => (all.pages[i]?.match(/[\uE000-\uF8FF\uFFFD]/g)?.length ?? 0) > 3;
  const toRead = Array.from({ length: p.info.pages }, (_, i) => i + 1)
    .filter((n) => noText(n) || all.looks[n - 1]?.toRead || garbled(n - 1))
    .sort((a, b) => Number(noText(b)) - Number(noText(a)) || a - b);
  return { targets, toRead, flattened, hiddenNote: leftoverTerms(all.hiddenAnnots, terms).length > 0 };
}

/**
 * Cadres des mots cherchés dans une image, en fractions de la page affichée (quart de tour de lecture annulé). Deux
 * lectures : par paragraphes, puis mot à mot, qui trouve les mots isolés d'un tampon ou d'une signature.
 */
async function readBoxes(
  dir: string,
  { path, turn }: { path: string; turn: 0 | 90 | 180 | 270 },
  page: number,
  terms: string[],
): Promise<Target["boxes"]> {
  const boxes: Target["boxes"] = [];
  let size: { width: number; height: number } | null = null;
  for (const mode of ["3", "11"] as const) {
    const { words } = await ocrImageFile(dir, path, "fra+eng", page, mode);
    const hits = redactionHits(words, terms, true);
    if (!hits.length) continue;
    size ??= await loadImageSafe(await readFile(path)).catch(() => {
      throw new PdfEngineError(`La page ${page} est trop grande pour être traitée.`);
    });
    const { width, height } = size;
    for (const h of hits) {
      const b = words[h]!.box;
      boxes.push(
        unturn({ x0: b.x / width, y0: b.y / height, x1: (b.x + b.w) / width, y1: (b.y + b.h) / height }, turn),
      );
    }
  }
  return boxes;
}

/** Cadre lu dans l'image tournée de `turn` (sens horaire) → cadre dans la page affichée. Règle pure. */
export function unturn(b: { x0: number; y0: number; x1: number; y1: number }, turn: 0 | 90 | 180 | 270) {
  if (turn === 90) return { x0: b.y0, y0: 1 - b.x1, x1: b.y1, y1: 1 - b.x0 };
  if (turn === 180) return { x0: 1 - b.x1, y0: 1 - b.y1, x1: 1 - b.x0, y1: 1 - b.y0 };
  if (turn === 270) return { x0: 1 - b.y1, y0: b.x0, x1: 1 - b.y0, y1: b.x1 };
  return b;
}

const DPI = 200;

/** Nombre de mots différents : un même mot trouvé par le texte et par l'OCR ne compte qu'une fois. Règle pure. */
export function distinct(boxes: Target["boxes"]): number {
  const kept: Target["boxes"] = [];
  for (const b of boxes) {
    const [x, y] = [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
    if (!kept.some((k) => x > k.x0 && x < k.x1 && y > k.y0 && y < k.y1)) kept.push(b);
  }
  return kept.length;
}

/** « page 3 », « pages 3, 5 et 9 », les douze premières au plus. Règle pure. */
export function pageList(pages: number[]): string {
  if (pages.length === 1) return `page ${pages[0]}`;
  const shown = pages.slice(0, 12);
  if (pages.length > shown.length) return `pages ${shown.join(", ")}…`;
  return `pages ${shown.slice(0, -1).join(", ")} et ${shown.at(-1)}`;
}

export async function caviarder(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const p = await preparePdf(dir, 0, inputs[0]!);
  requirePdfPermission(p, "modify");
  const terms = (o.termes ?? "")
    .split(";")
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && normalizedWords(t).length)
    .slice(0, 40);
  if (!terms.length) throw new PdfEngineError("Indiquez au moins un mot ou un nombre à masquer.");
  const found = await findTargets(dir, p, terms);
  const { targets } = found;
  const toRead = found.toRead.slice(0, OCR_MAX_PAGES_PER_JOB);
  const unread = found.toRead.slice(OCR_MAX_PAGES_PER_JOB).sort((a, b) => a - b);
  if (toRead.length) await assertLang(dir, "fra+eng");
  for (const [i, n] of toRead.entries()) {
    reportStep(`Lecture des images, page ${i + 1} sur ${toRead.length}`);
    const boxes = await readBoxes(dir, await pageForOcr(dir, p, n), n, terms);
    if (!boxes.length) continue;
    const same = targets.find((x) => x.page === n);
    if (same) same.boxes.push(...boxes);
    else targets.push({ page: n, boxes });
  }
  targets.sort((a, b) => a.page - b.page);

  const { createCanvas } = await import("@napi-rs/canvas");
  let scrubbed = 0;
  let attached = false;
  let masked = 0;
  const edited = await withPdfLib(dir, p, async (doc) => {
    ownResources(doc);
    for (const [k, t] of targets.entries()) {
      reportStep(`Masquage de la page ${k + 1} sur ${targets.length}`);
      const prefix = join(dir, `cav-${t.page}`);
      await runEngine(
        "pdftoppm",
        [
          ...["-q", "-r", String(DPI), "-png", "-f", String(t.page), "-l", String(t.page)],
          ...["-singlefile", p.viewPath, prefix],
        ],
        { cwd: dir },
      );
      const img = await loadImageSafe(await readFile(`${prefix}.png`)).catch(() => {
        throw new PdfEngineError(`La page ${t.page} est trop grande pour être traitée.`);
      });
      const c = createCanvas(img.width, img.height);
      const ctx = c.getContext("2d");
      ctx.drawImage(img, 0, 0);
      ctx.fillStyle = "#000";
      const black = (boxes: Target["boxes"]) => {
        for (const b of boxes)
          ctx.fillRect(
            b.x0 * img.width - 3,
            b.y0 * img.height - 3,
            (b.x1 - b.x0) * img.width + 6,
            (b.y1 - b.y0) * img.height + 6,
          );
      };
      black(t.boxes);
      masked += distinct(t.boxes);
      let bytes = await c.encode("png");
      // L'image qui sera livrée est relue : un mot encore lisible est noirci à son tour, sinon rien n'est livré.
      for (let pass = 0; toRead.includes(t.page); pass++) {
        const check = join(dir, `cav-relu-${t.page}-${pass}.png`);
        await writeFile(check, bytes);
        const left = await readBoxes(dir, await uprightForOcr(dir, check), t.page, terms);
        if (!left.length) break;
        if (pass === 3)
          throw new PdfEngineError(
            `Page ${t.page} : un mot reste lisible après masquage. Aucun fichier n'a été produit.`,
          );
        black(left);
        bytes = await c.encode("png");
      }
      const png = await doc.embedPng(bytes);
      replaceByImage(doc, doc.getPage(t.page - 1), png.ref);
    }
    if (targets.length) pruneFields(doc);
    attached = dropHidden(doc);
    dropHiddenAppearances(doc);
    stripMetadata(doc);
    scrubbed = scrubStrings(doc, terms);
  });
  const unreadNote = unread.length
    ? `${pluriel(unread.length, "page avec image non lue", "pages avec image non lues")} (${OCR_MAX_PAGES_PER_JOB} au plus par document) : ${pageList(unread)}. Divisez le document pour les vérifier.`
    : null;
  if (!targets.length && !scrubbed && !found.hiddenNote)
    return {
      outputs: [],
      notes: [
        "Aucun de ces mots n'a été trouvé dans le document. Vérifiez l'orthographe ; sur un scan flou, un mot peut échapper à la lecture.",
        ...(unreadNote ? [unreadNote] : []),
      ],
      engines: ["Poppler"],
    };
  const out = await rewriteClean(dir, edited);
  const res = await pdfOut(dir, out, `${stem(p.name)}-caviarde.pdf`, p, { pages: p.info.pages, textMayChange: true });
  // Relecture du fichier produit, tout ce qui pourrait être caché étant rallumé, et de toutes ses chaînes.
  const after = await exposeText(dir, out);
  const leftover = leftoverTerms([...after.pages, after.hiddenAnnots, await allStrings(dir, out)].join("\n\n"), terms);
  res.checks.push({
    label: unread.length ? "Mots introuvables dans ce qui a pu être lu" : "Mots introuvables dans le fichier produit",
    status: leftover.length ? "echec" : unread.length ? "attention" : "ok",
    detail: leftover.length
      ? `Encore présents : ${leftover.join(", ")}`
      : (unreadNote ?? (masked ? pluriel(masked, "mot masqué", "mots masqués") : "Mentions cachées retirées")),
  });
  if (toRead.length)
    res.checks.push({
      label: "Pages scannées ou avec image",
      status: "attention",
      detail: `${pluriel(toRead.length, "page lue", "pages lues")} par OCR : relisez le résultat, un mot manuscrit, flou ou penché peut échapper à la lecture.`,
    });
  const many = targets.length > 1;
  return {
    outputs: [res],
    notes: [
      ...(targets.length
        ? [
            `${pageList(targets.map((t) => t.page)).replace(/^p/, "P")} : ${many ? "transformées" : "transformée"} en image avec les mots noircis. Leur texte n'est plus sélectionnable : c'est ce qui rend le masquage définitif.`,
          ]
        : []),
      ...(found.flattened.length
        ? [`Contenu caché retiré (calque éteint ou hors du cadre) : ${pageList(found.flattened)}.`]
        : []),
      `Retirés aussi : titre, auteur et autres informations cachées${attached ? ", pièces jointes" : ""}${scrubbed ? `, ${pluriel(scrubbed, "mention")} dans les signets, notes ou champs` : ""}.`,
    ],
    engines: ["Poppler", "pdf-lib", "qpdf", ...(toRead.length ? ["Tesseract"] : [])],
  };
}
