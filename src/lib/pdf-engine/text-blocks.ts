/**
 * AltairPDF, « Modifier le texte » (chantier 20, tour 96) : ce qui n'est pas écrit dans la page elle-même. Une page peut
 * n'être qu'un bloc posé dessus (page reprise d'un autre document, papier à en-tête, tampon) : l'ancien texte y était recouvert
 * au lieu d'être retiré. Le bloc est d'abord déplié dans la page. Les tampons, notes et champs, eux, se dessinent au-dessus de
 * la page : leur texte ne se corrige pas en réécrivant celle-ci, il n'est donc plus proposé.
 */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { PDFArray, PDFDict, PDFName, PDFStream, type PDFPage } from "pdf-lib";
import { enregistrerPdf } from "@/lib/documents/enregistrer-pdf";
import { logged } from "@/lib/fallback";
import { pageView } from "./geometry";
import { withPdfLib } from "./helpers";
import { openFile } from "./open-pdf";
import {
  blockContent,
  isType,
  op,
  pageContentBytes,
  replaceParts,
  scanPlacements,
  setContent,
  toShownPoint,
  type Placement,
} from "./page-objects";
import { framed, mul, operators, overlap, type Matrix } from "./page-operators";
import { COMPARE_DPI, pageChange, renderPage } from "./page-raster";
import { visibleCopy, type PreparedPdf } from "./prepare";
import type { Rewrite } from "./text-flow";

type FracBox = { x: number; y: number; w: number; h: number };

const N = PDFName.of;
/** Blocs dépliés sur une page, au plus, l'un dans l'autre compris ; octets de contenu ajoutés, au plus. */
const [MOST_BLOCKS, MOST_LEVELS, MOST_BYTES] = [60, 4, 8 * 1024 * 1024];

/** Instruction → liste de ressources où se trouve le nom qu'elle cite. */
const LISTS: Record<string, string> = {
  Tf: "Font",
  Do: "XObject",
  gs: "ExtGState",
  cs: "ColorSpace",
  CS: "ColorSpace",
  scn: "Pattern",
  SCN: "Pattern",
  sh: "Shading",
  BDC: "Properties",
  DP: "Properties",
};
const SHOWS = new Set(["Tj", "TJ", "'", '"']);

/** Sauvegardes laissées ouvertes par un bloc ; null s'il en referme une qui n'est pas à lui. */
function closes(ops: { name: string }[]): number | null {
  let depth = 0;
  for (const o of ops) {
    if (o.name === "q") depth++;
    else if (o.name === "Q" && --depth < 0) return null;
  }
  return depth;
}

const numbersOf = (d: PDFDict, key: string, count: number): number[] | null => {
  const v = d.lookupMaybe(N(key), PDFArray)?.asArray();
  const all = v?.map((x) => Number(String(d.context.lookup(x)))) ?? [];
  return all.length === count && all.every(Number.isFinite) ? all : null;
};

/** Ressources propres à la page : les listes complétées ici sont souvent partagées avec d'autres pages. */
function ownLists(page: PDFPage) {
  const res = page.node.Resources()?.clone() ?? page.doc.context.obj({});
  page.node.set(N("Resources"), res);
  const lists = new Map<string, PDFDict>();
  let count = 0;
  return {
    list(kind: string): PDFDict {
      let own = lists.get(kind);
      if (!own) {
        own = res.lookupMaybe(N(kind), PDFDict)?.clone() ?? page.doc.context.obj({});
        res.set(N(kind), own);
        lists.set(kind, own);
      }
      return own;
    },
    /** Range une ressource du bloc dans la page, sous un nom libre. */
    add(kind: string, from: PDFDict, name: PDFName): string {
      const own = this.list(kind);
      let free = N(`AltB${count++}`);
      while (own.has(free)) free = N(`AltB${count++}`);
      own.set(free, from.get(name)!);
      return free.asString();
    },
  };
}

/** Contenu d'un bloc, prêt à prendre la place de sa pose ; null si le déplier changerait la page. Sans `res`, il se sert dans la page. */
function unfolded(o: PDFStream, res: PDFDict | undefined, lists: ReturnType<typeof ownLists>, room: number) {
  const bytes = blockContent(o);
  if (bytes.length > room) return null;
  const ops = [...operators(bytes)];
  const open = closes(ops);
  if (open === null) return null;
  const colors = res?.lookupMaybe(N("ColorSpace"), PDFDict);
  if (["DefaultRGB", "DefaultGray", "DefaultCMYK"].some((k) => colors?.has(N(k)))) return null;
  // Image écrite sur place, aux couleurs prises dans la liste du bloc.
  const lends = (a: { s: string }) => a.s.startsWith("/") && !!colors?.has(N(a.s.slice(1)));
  if (ops.some((v) => v.name === "ID" && v.args.some(lends))) return null;
  const inner = res?.lookupMaybe(N("XObject"), PDFDict);
  const named = new Map<string, string>();
  const cuts: { start: number; end: number; text: string }[] = [];
  for (const v of ops) {
    const kind = LISTS[v.name];
    const arg = kind && v.args.findLast((a) => a.s.startsWith("/") && (v.name !== "Tf" || a === v.args.at(-2)));
    if (!kind || !arg) continue;
    const name = N(arg.s.slice(1));
    const from = res?.lookupMaybe(N(kind), PDFDict);
    if (!from?.has(name)) continue;
    // Un bloc intérieur sans liste à lui se sert dans celle-ci : ses noms ne diraient plus rien, une fois dans la page.
    if (kind === "XObject") {
      const deeper = inner?.lookup(name);
      if (isType(deeper, "Form") && !deeper.dict.has(N("Resources"))) return null;
    }
    const key = `${kind} ${arg.s}`;
    if (!named.has(key)) named.set(key, lists.add(kind, from, name));
    cuts.push({ start: arg.at, end: arg.at + arg.s.length, text: named.get(key)! });
  }
  const body = replaceParts(bytes, cuts).toString("latin1");
  const matrix = numbersOf(o.dict, "Matrix", 6);
  const [x0, y0, x1, y1] = numbersOf(o.dict, "BBox", 4)!;
  const frame = `${x0} ${y0} ${x1! - x0!} ${y1! - y0!} re W n`;
  // Isolé de ce qui l'entoure : beaucoup de PDF écrivent « q/Fm1 Do Q » sans espace.
  return `\nq ${matrix ? op(matrix as Matrix) : ""} ${frame}\n${body}\n${"Q ".repeat(open + 1)}\n`;
}

/** Du texte est-il écrit dans ce bloc, ou dans un bloc qu'il contient ? */
function writes(o: PDFStream, up: PDFDict | undefined, budget: { left: number }, level = 0): boolean {
  if (budget.left-- <= 0) return false;
  const bytes = blockContent(o);
  if (bytes.length > MOST_BYTES) return false;
  for (const v of operators(bytes)) if (SHOWS.has(v.name)) return true;
  if (level >= MOST_LEVELS) return false;
  const x = (o.dict.lookupMaybe(N("Resources"), PDFDict) ?? up)?.lookupMaybe(N("XObject"), PDFDict);
  return (x?.keys() ?? []).some((k) => {
    if (budget.left <= 0) return false;
    const deeper = x!.lookup(k);
    return (
      isType(deeper, "Form") && writes(deeper, o.dict.lookupMaybe(N("Resources"), PDFDict) ?? up, budget, level + 1)
    );
  });
}

/** Déplie dans la page les blocs de texte qui passent sous un de ces cadres. Renvoie leur nombre. */
export function unfoldBlocks(page: PDFPage, boxes: FracBox[]): number {
  const { box, rot } = pageView(page);
  const under = (p: Placement, o: PDFStream) => {
    const b = numbersOf(o.dict, "BBox", 4);
    if (!b) return false;
    const m = numbersOf(o.dict, "Matrix", 6);
    const at = framed(m ? mul(m as Matrix, p.ctm) : p.ctm, b[0], b[1], b[2], b[3]);
    const [a, c] = [toShownPoint(at.x, at.y, box, rot), toShownPoint(at.x + at.w, at.y + at.h, box, rot)];
    const seen = {
      x: Math.min(a[0], c[0]),
      y: Math.min(a[1], c[1]),
      w: Math.abs(a[0] - c[0]),
      h: Math.abs(a[1] - c[1]),
    };
    return boxes.some((l) => {
      const both = overlap(l, seen);
      return both.w > 0 && both.h > 0;
    });
  };
  let lists: ReturnType<typeof ownLists> | null = null;
  let [done, room] = [0, MOST_BYTES];
  const known = new Map<PDFStream, boolean>();
  const budget = { left: 4 * MOST_BLOCKS };
  for (let level = 0; level < MOST_LEVELS; level++) {
    const bytes = pageContentBytes(page);
    const x = page.node.Resources()?.lookupMaybe(N("XObject"), PDFDict);
    const cuts: { start: number; end: number; text: string }[] = [];
    for (const p of x ? scanPlacements(bytes).items : []) {
      const o = x!.lookup(N(p.name));
      if (!isType(o, "Form") || done >= MOST_BLOCKS || !under(p, o)) continue;
      const own = o.dict.lookupMaybe(N("Resources"), PDFDict);
      // Calque, contenu repris d'un autre fichier, repères de lecture à part : le bloc reste tel quel.
      if (["OC", "Ref", "StructParents", "StructParent"].some((k) => o.dict.has(N(k)))) continue;
      if (!known.has(o)) known.set(o, writes(o, page.node.Resources(), budget));
      if (!known.get(o)) continue;
      // Ses passages numérotés se confondraient avec ceux de la page, dans les repères de lecture.
      if (page.node.has(N("StructParents")) && Buffer.from(blockContent(o)).includes("/MCID")) continue;
      lists ??= ownLists(page);
      const text = unfolded(o, own, lists, room);
      if (text === null) continue;
      room -= text.length;
      done++;
      cuts.push({ start: p.start, end: p.end, text });
    }
    if (!cuts.length) break;
    setContent(page, bytes, cuts);
  }
  return done;
}

/** Document dont les blocs sous les lignes à réécrire sont dépliés, quand la page se voit exactement pareille ensuite. */
export async function openBlocks(dir: string, p: PreparedPdf, replaced: Rewrite[]): Promise<PreparedPdf> {
  const doc = replaced.length ? await openFile(dir, p.path).catch(logged("altair-pdf.blocs", null)) : null;
  if (!doc) return p;
  let path = p.path;
  for (const n of new Set(replaced.map((e) => e.p))) {
    await setImmediate();
    const own = replaced.filter((e) => e.p === n);
    if (!unfoldBlocks(doc.getPage(n - 1), own)) continue;
    const next = await withPdfLib(dir, { ...p, path }, (d) => {
      unfoldBlocks(d.getPage(n - 1), own);
    });
    const [a, b] = [
      await renderPage(dir, path, n, COMPARE_DPI, false),
      await renderPage(dir, next, n, COMPARE_DPI, false),
    ];
    if ((await pageChange(a ?? undefined, b ?? undefined))?.changed === false) path = next;
  }
  return path === p.path ? p : { ...p, path, viewPath: await visibleCopy(dir, 2, path, p.info.pages) };
}

/** Des tampons, notes ou champs sont dessinés sur la page. Un lien ne dessine rien. */
export function drawnNotes(page: PDFPage): { notes: boolean; any: boolean } {
  const kinds = (page.node.Annots()?.asArray() ?? []).flatMap((v) => {
    const a = page.doc.context.lookup(v);
    // Un champ sans dessin à lui reçoit celui que le lecteur lui fait.
    const kind = a instanceof PDFDict ? a.get(N("Subtype")) : undefined;
    return a instanceof PDFDict && (a.has(N("AP")) || kind === N("Widget")) ? [kind] : [];
  });
  return { notes: kinds.some((k) => k !== N("Link") && k !== N("Widget")), any: kinds.some((k) => k !== N("Link")) };
}

/** Copie à lire, sans les tampons, notes et champs dessinés sur ces pages ; `path` si elle ne peut pas être faite. */
export async function withoutNotes(dir: string, path: string, pages: number[]): Promise<string> {
  const copy = pages.length ? await openFile(dir, path).catch(logged("altair-pdf.notes", null)) : null;
  if (!copy) return path;
  for (const n of pages) copy.getPage(n - 1).node.delete(N("Annots"));
  const out = join(dir, "sans-notes.pdf");
  await writeFile(out, await enregistrerPdf(copy, { useObjectStreams: true, updateFieldAppearances: false }));
  return out;
}
