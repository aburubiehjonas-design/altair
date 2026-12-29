/**
 * AltairPDF : texte en biais d'une page par ailleurs droite (filigrane « CONFIDENTIEL », tampon), lu à part (chantier 20,
 * tour 113). Ses lettres se glissaient dans les lignes du tableau : « 7,50 EL » n'était plus un montant. Serveur seulement.
 */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PDFDict, PDFName, type PDFPage, type PDFStream } from "pdf-lib";
import { enregistrerPdf } from "@/lib/documents/enregistrer-pdf";
import { pushTo } from "@/lib/cache/memo";
import { logged } from "@/lib/fallback";
import { compteur, type Morceaux, parMorceaux } from "@/lib/files/par-morceaux";
import { runEngine } from "./exec";
import { openFile } from "./open-pdf";
import { blockContent, isType, MAX_GLYPHS, pageContentBytes, setContent } from "./page-objects";
import { type Matrix, mul, numbers, operators } from "./page-operators";
import { pageList } from "./parse";
import type { PreparedPdf } from "./prepare";
import { CONTENT_MAX_BYTES } from "./stream-bytes";
import { keepsSigns, pageText, straightPdf, turnPage } from "./tilt";

/** Pages traitées, pentes suivies dans chacune, blocs l'un dans l'autre, au plus. */
const [MOST_PAGES, MOST_SLOPES, MOST_DEPTH] = [200, 3, 4];
/** Pour tout le document : blocs réutilisables ouverts, octets lus et textes retenus. Au-delà, les pages restent comme elles sont. */
const roomFor = () => ({ blocks: 2000, bytes: CONTENT_MAX_BYTES, shows: MAX_GLYPHS });
type Room = ReturnType<typeof roomFor>;
/** Au-delà, ce texte n'est plus une mention : le retirer d'un document Word ou Excel en perdrait le contenu. */
const MOST_SAID = 200;
/** En deçà, en degrés, Poppler lit la ligne comme une ligne droite. */
const LEVEL = 5;

const [SUBS, RES, MATRIX] = ["XObject", "Resources", "Matrix"].map((k) => PDFName.of(k)) as [PDFName, PDFName, PDFName];
const START: Matrix = [1, 0, 0, 1, 0, 0];
const SHOWS = new Set(["Tj", "TJ", "'", '"']);

/** Pente d'une écriture au centième de degré (un grand mot tourné d'un degré de trop se lit encore haché), ramenée à 0 si elle est droite ou couchée. */
const slopeOf = (m: Matrix) => {
  const a = Math.round((Math.atan2(m[1], m[0]) * 18_000) / Math.PI) / 100;
  return Math.abs(a - Math.round(a / 90) * 90) < LEVEL ? 0 : a;
};

/** Un texte, ou un bloc qui n'écrit que dans un sens ; `slope` null : un bloc qui mêle les deux, ou porte une image. */
interface Piece {
  start: number;
  end: number;
  leave: string;
  slope: number | null;
}

/** Textes d'un contenu et leur pente, blocs réutilisables compris. */
function* pieces(
  b: Uint8Array,
  res: PDFDict | undefined,
  base: Matrix,
  room: Room,
  depth = 0,
): Morceaux<{ list: Piece[]; image: boolean }> {
  if ((room.bytes -= b.length) < 0) return { list: [{ start: 0, end: 0, leave: "", slope: null }], image: true };
  const subs = res?.lookupMaybe(SUBS, PDFDict);
  const tired = compteur();
  const list: Piece[] = [];
  const stack: Matrix[] = [];
  let [ctm, line, image] = [base, START, false];
  for (const o of operators(b)) {
    if (tired(1)) yield;
    if (room.shows < 0) break;
    if (o.name === "q") stack.push(ctm);
    else if (o.name === "Q") ctm = stack.pop() ?? ctm;
    else if (o.name === "cm") ctm = mul((numbers(o, 6) as Matrix | null) ?? START, ctm);
    else if (o.name === "BT") line = START;
    else if (o.name === "Tm") line = (numbers(o, 6) as Matrix | null) ?? line;
    else if (SHOWS.has(o.name)) {
      room.shows--;
      const spaced = o.name === '"' && o.args.length === 3 ? `${o.args[0]!.s} Tw ${o.args[1]!.s} Tc ` : "";
      const leave = o.name === "'" || o.name === '"' ? `${spaced}T*` : "";
      list.push({ start: o.start, end: o.end, leave, slope: slopeOf(mul(line, ctm)) });
    } else if (o.name === "BI") image = true;
    else if (o.name === "Do") {
      const block = subs?.lookup(PDFName.of(o.args.at(-1)?.s.slice(1) ?? ""));
      if (!isType(block, "Form")) image ||= isType(block, "Image");
      else if (depth >= MOST_DEPTH || room.blocks-- <= 0)
        list.push({ start: o.start, end: o.end, leave: "", slope: null });
      else {
        const inside = yield* pieces(
          blockContent(block),
          block.dict.lookupMaybe(RES, PDFDict) ?? res,
          mul(matrixOf(block), ctm),
          room,
          depth + 1,
        );
        image ||= inside.image;
        const slopes = new Set(inside.list.map((p) => p.slope));
        const slope = slopes.size === 1 && !inside.image ? [...slopes][0]! : null;
        // Un bloc sans texte en biais reste entier, avec ses images.
        const level = [...slopes].every((s) => s === 0);
        if (slopes.size) list.push({ start: o.start, end: o.end, leave: "", slope: level ? 0 : slope });
      }
    }
  }
  if (room.shows < 0) list.push({ start: 0, end: 0, leave: "", slope: null });
  return { list, image };
}
function matrixOf(block: PDFStream): Matrix {
  const raw = block.dict.lookup(MATRIX);
  const v =
    raw
      ?.toString()
      .match(/-?[\d.]+/g)
      ?.map(Number) ?? [];
  return v.length === 6 && v.every(Number.isFinite) ? (v as Matrix) : START;
}

/** Retire d'une page les textes que `gone` désigne. */
const without = (page: PDFPage, list: Piece[], gone: (p: Piece) => boolean) =>
  setContent(
    page,
    pageContentBytes(page),
    list.filter(gone).map(({ start, end, leave }) => ({ start, end, text: ` ${leave} ` })),
  );

const signs = (text: string) => text.replace(/\s/g, "").length;

/** Pages où Poppler lit moins de texte quand il écarte les lignes en biais. */
async function slantedPages(dir: string, pdf: string, texts: string[], skip: ReadonlySet<number>): Promise<number[]> {
  const args = ["-q", "-layout", "-nodiag", "-enc", "UTF-8", pdf, "-"];
  const r = await runEngine("pdftotext", args, { cwd: dir, maxOutputBytes: 128 * 1024 * 1024 });
  if (r.code !== 0) return [];
  const level = r.stdout.toString("utf8").split("\f");
  return texts
    .flatMap((t, i) => (signs(level[i] ?? "") < signs(t) && !skip.has(i + 1) ? [i + 1] : []))
    .slice(0, MOST_PAGES);
}

interface Aside {
  /** Copie du PDF sans ces textes. */
  path: string;
  /** Texte droit de la page, puis texte en biais, une ligne par pente. */
  pages: Map<number, { level: string; slanted: string }>;
}

/**
 * Texte en biais de chaque page, lu à part ; null s'il n'y en a pas. Une page n'est reprise que si chacun de ses signes se
 * retrouve dans l'une des deux lectures. `most` : longueur au-delà de laquelle la page reste comme elle est ; `layout` : `texts` est rangé comme sur la page.
 */
export async function readAside(
  dir: string,
  pdf: string,
  texts: string[],
  {
    skip = new Set(),
    most = Infinity,
    layout = false,
  }: { skip?: ReadonlySet<number>; most?: number; layout?: boolean } = {},
): Promise<Aside | null> {
  const suspects = await slantedPages(dir, pdf, texts, skip);
  if (!suspects.length) return null;
  const doc = await openFile(dir, pdf);
  const found = new Map<number, { list: Piece[]; slopes: number[] }>();
  const room = roomFor();
  for (const n of suspects) {
    const page = doc.getPage(n - 1);
    const { list } = await parMorceaux(pieces(pageContentBytes(page), page.node.Resources(), START, room));
    const slopes = [...new Set(list.map((p) => p.slope))].filter((s) => s !== 0);
    if (slopes.length && slopes.length <= MOST_SLOPES && !slopes.includes(null))
      found.set(n, { list, slopes: slopes as number[] });
  }
  if (!found.size) return null;
  const save = async (d: typeof doc, name: string) => {
    const path = join(dir, name);
    await writeFile(path, await enregistrerPdf(d, { updateFieldAppearances: false }));
    return path;
  };
  const slanted = new Map<number, string[]>();
  for (let k = 0; k < MOST_SLOPES; k++) {
    const own = [...found].filter(([, f]) => k < f.slopes.length);
    if (!own.length) break;
    const copy = await openFile(dir, pdf);
    for (const [n, f] of own) {
      const page = copy.getPage(n - 1);
      without(page, f.list, (p) => p.slope !== f.slopes[k]);
      page.node.delete(PDFName.of("Annots"));
      turnPage(page, f.slopes[k]!);
    }
    const path = await save(copy, `biais-${k}.pdf`);
    for (const [n] of own) {
      const text = ((await pageText(dir, path, n)) ?? "")
        .trim()
        .replace(/[^\S\n]+/g, " ")
        .replace(/\n\s*/g, "\n");
      if (text) pushTo(slanted, n, text);
    }
  }
  /** Copie sans les textes en biais des pages `list`. */
  const levelCopy = async (list: Iterable<number>) => {
    const copy = await openFile(dir, pdf);
    for (const n of list) without(copy.getPage(n - 1), found.get(n)!.list, (p) => p.slope !== 0);
    return save(copy, "sans-biais.pdf");
  };
  let path = await levelCopy(found.keys());
  const pages: Aside["pages"] = new Map();
  for (const n of found.keys()) {
    const [level, side] = [await pageText(dir, path, n, layout), slanted.get(n)?.join("\n") ?? ""];
    if (level !== null && side && side.length <= most && keepsSigns(texts[n - 1]!, level + side))
      pages.set(n, { level, slanted: side });
  }
  if (!pages.size) return null;
  if (pages.size < found.size) path = await levelCopy(pages.keys());
  return { path, pages };
}

/** Texte de chaque page, son texte en biais à la fin. */
export async function textsAside(
  dir: string,
  pdf: string,
  texts: string[],
): Promise<{ path: string; texts: string[] }> {
  const aside = await readAside(dir, pdf, texts).catch(logged("altair-pdf.biais", null));
  if (!aside) return { path: pdf, texts };
  const whole = (t: string, i: number) => {
    const own = aside.pages.get(i + 1);
    return own ? `${own.level.trimEnd()}\n${own.slanted}\n` : t;
  };
  return { path: aside.path, texts: texts.map(whole) };
}

/** Ce qui a été mis à part, une fois par texte : « CONFIDENTIEL » (pages 1 à 3). */
export function asideNote(pages: Aside["pages"], where: string): string {
  const by = new Map<string, number[]>();
  for (const [n, { slanted }] of pages) {
    const text = slanted.replace(/\s+/g, " ").slice(0, MOST_SAID);
    pushTo(by, text, n);
  }
  const said = [...by].slice(0, 5).map(([text, list]) => `« ${text} » (${pageList(list)})`);
  return `Texte en biais (filigrane, tampon), ${where} : ${said.join(", ")}${by.size > 5 ? "…" : ""}.`;
}

/** Le PDF à convertir en Word ou en Excel : pages penchées redressées, filigranes mis à part, et les phrases qui le disent. */
export async function levelPdf(dir: string, received: PreparedPdf): Promise<{ p: PreparedPdf; notes: string[] }> {
  const { p, notes, mixed } = await straightPdf(dir, received);
  const skip = new Set(mixed);
  const aside = await readAside(dir, p.viewPath, p.seenText, { skip, most: MOST_SAID }).catch(
    logged("altair-pdf.biais", null),
  );
  if (!aside) return { p, notes };
  const seenText = p.seenText.map((t, i) => aside.pages.get(i + 1)?.level ?? t);
  const said = asideNote(aside.pages, "non repris dans le document");
  return { p: { ...p, path: aside.path, viewPath: aside.path, seenText }, notes: [...notes, said] };
}
