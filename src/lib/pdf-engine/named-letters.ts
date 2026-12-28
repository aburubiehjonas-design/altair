/**
 * AltairPDF : lettres nommées dans un PDF réécrit par Ghostscript (chantier 20, tour 101). Serveur seulement.
 *
 * Un PDF fait avec Word dit de ses polices « codes Windows » (WinAnsiEncoding), sans table Unicode. Ghostscript garde les
 * mêmes codes mais retire cette phrase : l'affichage reste bon, mais Chrome et Edge devinent, et « Médical » s'y copie et
 * s'y cherche « MÈdical ». La table Unicode que l'original sous-entendait est écrite dans la copie.
 */
import { writeFile } from "node:fs/promises";
import { PDFDict, PDFName, type PDFRef } from "pdf-lib";
import { enregistrerPdf } from "@/lib/documents/enregistrer-pdf";
import { runEngine } from "./exec";
import { openFile } from "./open-pdf";
import { macRoman, winAnsi } from "./text-edit";

const N = PDFName.of;
const LETTERS: Record<string, (code: number) => string> = { WinAnsi: winAnsi, MacRoman: macRoman };

/** Nom d'une police sans l'étiquette de sous-ensemble (« ABCDEE+Calibri »). */
const plainName = (name: string) => name.replace(/^[A-Z]{6}\+/, "");

/** Polices TrueType simples sans table Unicode, d'après `pdffonts` : nom, codage. Règle pure. */
export function unnamedFonts(listing: string): { name: string; encoding: string }[] {
  const out: { name: string; encoding: string }[] = [];
  for (const line of listing.split("\n")) {
    const words = line.trim().split(/\s+/);
    // Nom, « TrueType », codage, incorporée, sous-ensemble, Unicode, objet, génération.
    if (words.length === 8 && words[1] === "TrueType" && words[5] === "no")
      out.push({ name: plainName(words[0]!), encoding: words[2]! });
  }
  return out;
}

/** Table Unicode d'un codage à un octet. Règle pure. */
export function unicodeOf(letter: (code: number) => string): string {
  const hex = (n: number, size: number) => n.toString(16).padStart(size, "0");
  const pairs: string[] = [];
  for (let c = 32; c < 256; c++) {
    const u = letter(c).charCodeAt(0);
    // Codes sans lettre : 0x7F à 0x9F non attribués.
    if (u < 0x7f || u > 0x9f) pairs.push(`<${hex(c, 2)}> <${hex(u, 4)}>`);
  }
  const blocks: string[] = [];
  for (let i = 0; i < pairs.length; i += 100) {
    const part = pairs.slice(i, i + 100);
    blocks.push(`${part.length} beginbfchar`, ...part, "endbfchar");
  }
  return [
    "/CIDInit /ProcSet findresource begin 12 dict begin begincmap",
    "/CMapName /Altair-UCS def /CMapType 2 def",
    "1 begincodespacerange <00> <ff> endcodespacerange",
    ...blocks,
    "endcmap end end",
  ].join("\n");
}

/** Copie de `out` où les lettres sont nommées comme dans `src` ; null s'il n'y a rien à nommer. */
export async function nameLetters(dir: string, src: string, out: string): Promise<string | null> {
  const fonts = async (path: string) => {
    const r = await runEngine("pdffonts", [path], { cwd: dir });
    return r.code === 0 ? unnamedFonts(r.stdout.toString("utf8")) : [];
  };
  const wanted = new Set((await fonts(out)).map((f) => f.name));
  if (!wanted.size) return null;
  const encodings = new Map<string, string>();
  for (const { name, encoding } of await fonts(src))
    if (wanted.has(name))
      // Deux codages pour un même nom : impossible de savoir lequel la copie a repris.
      encodings.set(name, (encodings.get(name) ?? encoding) === encoding ? encoding : "");
  if (![...encodings.values()].some((e) => LETTERS[e])) return null;
  const doc = await openFile(dir, out);
  const tables = new Map<string, PDFRef>();
  let named = 0;
  for (const [, o] of doc.context.enumerateIndirectObjects()) {
    if (!(o instanceof PDFDict) || o.get(N("Subtype")) !== N("TrueType")) continue;
    if (o.has(N("ToUnicode")) || o.has(N("Encoding"))) continue;
    const name = o.lookup(N("BaseFont"));
    const encoding = name instanceof PDFName ? encodings.get(plainName(name.decodeText())) : undefined;
    const letter = encoding ? LETTERS[encoding] : undefined;
    if (!encoding || !letter) continue;
    const table = tables.get(encoding) ?? doc.context.register(doc.context.flateStream(unicodeOf(letter)));
    tables.set(encoding, table);
    o.set(N("ToUnicode"), table);
    named++;
  }
  if (!named) return null;
  const path = `${out}.lettres`;
  await writeFile(path, await enregistrerPdf(doc, { useObjectStreams: true, updateFieldAppearances: false }));
  return path;
}
