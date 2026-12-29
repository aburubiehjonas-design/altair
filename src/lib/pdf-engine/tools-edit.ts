/** ALTAÏR PDF : modifier le texte et les objets d'une page, avec son aperçu. */
import { pushTo } from "@/lib/cache/memo";
import { setImmediate } from "node:timers/promises";
import { pluriel } from "@/lib/format/pluriel";
import { writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  PDFDocument,
  type PDFFont,
  StandardFonts,
  pushGraphicsState,
  rectangle,
  clip,
  endPath,
  rgb,
  degrees,
  popGraphicsState,
  PDFName,
  setFillingRgbColor,
  beginText,
  setFontAndSize,
  setCharacterSpacing,
  setTextMatrix,
  PDFOperator,
  PDFOperatorNames,
  endText,
  setCharacterSqueeze,
  LineCapStyle,
} from "pdf-lib";
import { isInvoice } from "./archive";
import { openFile, openPdf } from "./open-pdf";
import { parseEdits, type Edit, toPdfPoint, shownSize, EDIT_COLORS } from "./annotate";
import { type FontVerdict, textFreeCopy, alignShift, spacedText } from "./text-edit";
import { PdfEngineError, runEngine, oneJobAtATime, withWorkDir } from "./exec";
import {
  type ImageChange,
  changeImages,
  dropImages,
  type DrawnLook,
  type CodeUse,
  drawnLooks,
  usedCodes,
  namedWords,
  addNote,
} from "./page-objects";
import { fillFields, hideAnswered } from "./form-fields";
import { hideMasked, countUnder } from "./over-annots";
import { pageView } from "./geometry";
import { insidePage } from "./inside-page";
import { renderPage } from "./page-raster";
import { exactFontkit } from "@/lib/documents/pdf-scripts";
import { plainFonts, type Written } from "./plain-font";
import { drawnNotes, withoutNotes, openBlocks } from "./text-blocks";
import { type Rewrite, sentences, linePen } from "./text-flow";
import {
  type Opts,
  type ToolRun,
  pdfOut,
  stem,
  withPdfLib,
  type EmbeddedImage,
  photoPages,
  embedImage,
  rewriteClean,
  qpdfOk,
} from "./helpers";
import { pageList, splitPages, normalizedWords } from "./parse";
import { type InputFile, preparePdf, requirePdfPermission, type PreparedPdf, visibleCopy } from "./prepare";
import { logged } from "@/lib/fallback";
import { removeLines, pushLines } from "./text-remove";
import { enregistrerPdf } from "@/lib/documents/enregistrer-pdf";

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
export async function modifier(dir: string, inputs: InputFile[], o: Opts): Promise<ToolRun> {
  const p = await preparePdf(dir, 0, inputs[0]!);
  requirePdfPermission(p, "modify");
  const edits = parseEdits(o.modifs ?? "", p.info.pages);
  const masks = edits.filter((e) => e.t === "masquer").length;
  const replaced = edits.filter((e) => e.t === "remplacer").length;
  const { out, fontNotes, removed, tight, kept, before, under, crowded, oversized } = await applyEdits(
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
  if (isInvoice(p.info))
    output.checks.push({
      label: "Facture électronique",
      status: "attention",
      detail:
        "Seule la page a changé : les données jointes, celles que lit le logiciel qui reçoit la facture, gardent les anciens montants et textes. Pour corriger une facture, passez par votre logiciel de facturation.",
    });
  // Un ajout couvert par un champ ne se voit pas non plus : c'est dit plus bas, avec le bon conseil.
  const unseen = under ? [] : await unseenDrawings(dir, p.path, out, edits);
  if (unseen.length)
    output.checks.push({
      label: "Ajouts affichés",
      status: "attention",
      detail: `Peut ne pas se voir dans tous les lecteurs : ${pageList(unseen)}, écrite de façon abîmée. Passez le document dans « Réparer », puis recommencez.`,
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
  if (oversized.length)
    output.checks.push({
      label: "Textes ajoutés",
      status: "attention",
      detail: `plus grand que la page, une partie ne se voit pas : ${oversized
        .slice(0, 5)
        .map((e) => `« ${e.v.slice(0, 40)}${e.v.length > 40 ? "…" : ""} »`)
        .join(", ")}. Réduisez la taille, ou écrivez sur plusieurs lignes.`,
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
  /** Textes ajoutés plus grands que la page entière. */
  oversized: Extract<Edit, { t: "texte" }>[];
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
  const oversized: Extract<Edit, { t: "texte" }>[] = [];
  const moved = new Map<Edit, Edit>();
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
        const w = Math.max(...lines.map((line) => line!.width(e.s))) / shown.w;
        const h = (rows.length * e.s * 1.2) / shown.h;
        const placed = { ...e, x: insidePage(e.x, w), y: insidePage(e.y, h) };
        if (w > 1 || h > 1) oversized.push(e);
        moved.set(e, placed);
        lines.forEach((line, i) => {
          if (!rows[i]) return;
          const base = at(placed.x, placed.y + (e.s * 0.8 + i * e.s * 1.2) / shown.h);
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
      under += countUnder(
        pages[n - 1]!,
        own.map((e) => moved.get(e) ?? e),
        shownSize(box, rot),
      );
    }
  });
  // Réécriture : l'ancien contenu des pages, remplacé, ne reste pas dans le fichier.
  const done = removed.size ? await rewriteClean(dir, out) : out;
  await textIsThere(
    dir,
    done,
    edits.filter((e) => !oversized.some((c) => c === e)),
  );
  return { out: done, fontNotes, removed: [...removed], tight, kept, before, under, crowded, oversized };
}

/** Pages contrôlées ainsi, au plus, et leur résolution. */
const [DRAWN_PAGES, DRAWN_DPI] = [30, 72];
const DRAWN = new Set<Edit["t"]>(["image", "forme", "dessin", "surligner"]);

/** Pages où un dessin a été ajouté sans que rien ne change à l'affichage : leur écriture s'arrête avant l'ajout. */
async function unseenDrawings(dir: string, before: string, after: string, edits: Edit[]): Promise<number[]> {
  const pages = [...new Set(edits.filter((e) => DRAWN.has(e.t)).map((e) => e.p))].slice(0, DRAWN_PAGES);
  const same: number[] = [];
  for (const n of pages) {
    const [a, b] = [
      await renderPage(dir, before, n, DRAWN_DPI, false),
      await renderPage(dir, after, n, DRAWN_DPI, false),
    ];
    if (a && b && Buffer.compare(a.data, b.data) === 0) same.push(n);
  }
  return same;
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
