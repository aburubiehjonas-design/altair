/**
 * AltairPDF : textes transparents (filigrane) dans PowerPoint et Word « Même mise en page » (chantier 20, tour 114). LibreOffice
 * reprend leur couleur sans la transparence : « CONFIDENTIEL » devenait opaque et cachait des montants. Ces textes reçoivent
 * une couleur repère avant la conversion, remplacée ensuite par la vraie couleur et sa transparence. Serveur seulement.
 */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { strFromU8, strToU8, zipSync } from "fflate";
import { PDFDict, PDFName, PDFNumber, PDFRawStream, type PDFPage } from "pdf-lib";
import { enregistrerPdf } from "@/lib/documents/enregistrer-pdf";
import { compteur, type Morceaux, parMorceaux } from "@/lib/files/par-morceaux";
import { openZip } from "@/lib/files/unzip";
import { openFile } from "./open-pdf";
import { blockContent, isType, MAX_GLYPHS, pageContentBytes, replaceParts, setContent } from "./page-objects";
import { numbers, operators } from "./page-operators";
import { CONTENT_MAX_BYTES } from "./stream-bytes";

/** Couleurs transparentes différentes, blocs ouverts et blocs l'un dans l'autre, au plus. */
const [MOST_LOOKS, MOST_BLOCKS, MOST_DEPTH] = [200, 2000, 4];
/** Au-dessus, l'œil ne voit pas la transparence. */
const SOLID = 0.95;

/** Couleur repère (« 01f2 » et un rang) → couleur et opacité du PDF. */
export type Faint = Map<string, { rgb: string; alpha: number }>;

const K = Object.fromEntries(
  ["ExtGState", "XObject", "Resources", "ca", "Contents"].map((k) => [k, PDFName.of(k)]),
) as Record<string, PDFName>;
const SHOWS = new Set(["Tj", "TJ", "'", '"']);
const hex = (v: number) =>
  Math.round(Math.min(1, Math.max(0, v)) * 255)
    .toString(16)
    .padStart(2, "0");

/** Couleur de remplissage d'après ses composantes : gris, RVB ou CMJN ; null pour un motif. */
function rgbOf(v: number[] | null): string | null {
  if (v?.length === 1) return hex(v[0]!).repeat(3);
  if (v?.length === 3) return v.map(hex).join("");
  if (v?.length === 4) return [0, 1, 2].map((i) => hex((1 - v[i]!) * (1 - v[3]!))).join("");
  return null;
}

interface State {
  faint: Faint;
  blocks: number;
  bytes: number;
  shows: number;
  /** Blocs déjà réécrits, avec l'opacité reçue : un bloc partagé ne l'est qu'une fois. */
  done: Set<unknown>;
}

/** Coupes à faire dans un contenu pour marquer ses textes transparents ; les blocs réutilisables sont réécrits sur place. */
function* marked(
  b: Uint8Array,
  res: PDFDict | undefined,
  outer: number,
  st: State,
  depth = 0,
): Morceaux<{ start: number; end: number; text: string }[]> {
  if ((st.bytes -= b.length) < 0) return [];
  const states = res?.lookupMaybe(K.ExtGState!, PDFDict);
  const subs = res?.lookupMaybe(K.XObject!, PDFDict);
  const cuts: { start: number; end: number; text: string }[] = [];
  const tired = compteur();
  let g = { alpha: outer, rgb: "000000" as string | null, paint: "0 g", space: "", hidden: false };
  const stack: (typeof g)[] = [];
  const raw = (o: { start: number; end: number }) => Buffer.from(b.subarray(o.start, o.end)).toString("latin1");
  for (const o of operators(b)) {
    if (tired(1)) yield;
    if (st.shows < 0) break;
    const name = o.args.at(-1)?.s.slice(1) ?? "";
    if (o.name === "q") stack.push({ ...g });
    else if (o.name === "Q") g = stack.pop() ?? g;
    else if (o.name === "gs") {
      const ca = states?.lookupMaybe(PDFName.of(name), PDFDict)?.lookup(K.ca!);
      if (ca instanceof PDFNumber) g.alpha = outer * ca.asNumber();
    } else if (o.name === "Tr") g.hidden = (numbers(o, 1)?.[0] ?? 0) % 4 !== 0;
    else if (o.name === "cs") Object.assign(g, { space: raw(o), rgb: "000000", paint: "" });
    else if (["g", "rg", "k"].includes(o.name))
      Object.assign(g, { space: "", rgb: rgbOf(numbers(o, o.args.length)), paint: raw(o) });
    else if (o.name === "sc" || o.name === "scn")
      Object.assign(g, { rgb: rgbOf(numbers(o, o.args.length)), paint: raw(o) });
    else if (SHOWS.has(o.name)) {
      st.shows--;
      if (g.alpha >= SOLID || g.hidden || !g.rgb) continue;
      const mark = markFor(st.faint, g.rgb, g.alpha);
      if (!mark) continue;
      const color = [0, 2, 4].map((i) => (parseInt(mark.slice(i, i + 2), 16) / 255).toFixed(4)).join(" ");
      cuts.push({ start: o.start, end: o.end, text: ` ${color} rg ${raw(o)} ${g.space} ${g.paint} ` });
    } else if (o.name === "Do" && depth < MOST_DEPTH) {
      const block = subs?.lookup(PDFName.of(name));
      if (!isType(block, "Form") || st.done.has(block) || st.blocks-- <= 0) continue;
      st.done.add(block);
      const bytes = blockContent(block);
      const inside = yield* marked(bytes, block.dict.lookupMaybe(K.Resources!, PDFDict) ?? res, g.alpha, st, depth + 1);
      if (inside.length && res) rewrite(block, replaceParts(bytes, inside), res);
    }
  }
  return cuts;
}

/** Remplace le contenu d'un bloc, sans changer sa place dans le fichier. */
function rewrite(block: { dict: PDFDict }, body: Uint8Array, res: PDFDict) {
  const c = res.context;
  const ref = c.getObjectRef(block as never);
  if (!ref) return;
  const next = c.flateStream(body);
  for (const [k, v] of block.dict.entries())
    if (!["Length", "Filter", "DecodeParms"].includes(k.decodeText())) next.dict.set(k, v);
  c.assign(ref, PDFRawStream.of(next.dict, next.contents));
}

function markFor(faint: Faint, rgb: string, alpha: number): string | null {
  const near = Math.round(alpha * 100) / 100;
  for (const [mark, look] of faint) if (look.rgb === rgb && look.alpha === near) return mark;
  if (faint.size >= MOST_LOOKS) return null;
  const mark = `01f2${hex((faint.size + 1) / 255)}`;
  faint.set(mark, { rgb, alpha: near });
  return mark;
}

/** Copie du PDF aux textes transparents marqués ; null s'il n'y en a pas. */
export async function markFaint(dir: string, pdf: string): Promise<{ path: string; faint: Faint } | null> {
  const doc = await openFile(dir, pdf);
  const st: State = {
    faint: new Map(),
    blocks: MOST_BLOCKS,
    bytes: CONTENT_MAX_BYTES,
    shows: MAX_GLYPHS,
    done: new Set(),
  };
  for (const page of doc.getPages()) await parMorceaux(markPage(page, st));
  if (!st.faint.size) return null;
  const path = join(dir, "textes-transparents.pdf");
  await writeFile(path, await enregistrerPdf(doc, { updateFieldAppearances: false }));
  return { path, faint: st.faint };
}
function* markPage(page: PDFPage, st: State): Morceaux<void> {
  const b = pageContentBytes(page);
  const cuts = yield* marked(b, page.node.Resources(), 1, st);
  if (cuts.length) setContent(page, b, cuts);
}

/** Couleur vue sur le papier, pour un logiciel qui ne connaît pas la transparence du texte. */
export const onPaper = ({ rgb, alpha }: { rgb: string; alpha: number }) =>
  [0, 2, 4].map((i) => hex(1 - alpha * (1 - parseInt(rgb.slice(i, i + 2), 16) / 255))).join("");

/** Remet la vraie couleur, et sa transparence, dans le fichier produit. */
export function restoreFaint(file: Uint8Array, faint: Faint): Uint8Array {
  const files = openZip(file);
  for (const name of Object.keys(files)) {
    if (!/^(?:ppt\/slides\/slide\d+|word\/document)\.xml$/.test(name)) continue;
    files[name] = strToU8(faintXml(strFromU8(files[name]!), faint));
  }
  return zipSync(files);
}

/** Règle pure de `restoreFaint`, pour une partie du fichier. */
export function faintXml(xml: string, faint: Faint): string {
  const thin = xml.replace(/<a:srgbClr val="(\w{6})"\/>/g, (all, c: string) => {
    const look = faint.get(c.toLowerCase());
    return look ? `<a:srgbClr val="${look.rgb}"><a:alpha val="${Math.round(look.alpha * 100_000)}"/></a:srgbClr>` : all;
  });
  // Word : la transparence s'écrit en fin de mise en forme, la couleur ordinaire reste pour les autres logiciels.
  const modern = xml.includes("xmlns:w14=");
  return thin
    .split("</w:rPr>")
    .map((part) => {
      let fill = "";
      const seen = part.replace(/<w:color w:val="(\w{6})"\/>/g, (all, c: string) => {
        const look = faint.get(c.toLowerCase());
        if (!look) return all;
        if (modern)
          fill = `<w14:textFill><w14:solidFill><w14:srgbClr w14:val="${look.rgb}"><w14:alpha w14:val="${Math.round((1 - look.alpha) * 100_000)}"/></w14:srgbClr></w14:solidFill></w14:textFill>`;
        return `<w:color w:val="${onPaper(look)}"/>`;
      });
      return seen + fill;
    })
    .join("</w:rPr>");
}
