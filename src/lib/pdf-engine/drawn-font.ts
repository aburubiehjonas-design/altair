/**
 * AltairPDF, « Modifier » : lettres dessinées (Type 3). Chrome range les lettres d'une même police en paquets de 256, chacun
 * sa police : une ligne puise dans plusieurs, et aucune ne sait l'écrire seule. Leurs dessins sont réunis ici dans une seule.
 */
import { PDFArray, PDFDict, PDFName, PDFNumber, PDFRef, type PDFContext } from "pdf-lib";
import type { DocFont } from "./text-edit";

const N = PDFName.of;
const number = (v: unknown) => (v instanceof PDFNumber ? v.asNumber() : 0);

/** Nom du dessin de chaque code demandé, lu dans /Encoding /Differences. */
function drawingNames(font: PDFDict, wanted: Set<number>): Map<number, PDFName> {
  const out = new Map<number, PDFName>();
  const enc = font.lookup(N("Encoding"));
  const diff = enc instanceof PDFDict ? enc.lookup(N("Differences")) : undefined;
  if (!(diff instanceof PDFArray)) return out;
  let code = 0;
  for (let i = 0; i < Math.min(diff.size(), 1024); i++) {
    const v = diff.lookup(i);
    if (v instanceof PDFNumber) code = v.asNumber();
    else if (v instanceof PDFName) {
      if (wanted.has(code)) out.set(code, v);
      code++;
    }
  }
  return out;
}

/** Table Unicode de la police réunie : le nouveau texte se relit et se copie. */
function unicodeTable(letters: string[]): string {
  const hex = (n: number, size: number) => n.toString(16).padStart(size, "0");
  const wide = (ch: string) => [...Array(ch.length).keys()].map((i) => hex(ch.charCodeAt(i), 4)).join("");
  const blocks: string[] = [];
  for (let i = 0; i < letters.length; i += 100) {
    const part = letters.slice(i, i + 100);
    blocks.push(
      `${part.length} beginbfchar`,
      ...part.map((ch, k) => `<${hex(i + k + 1, 2)}> <${wide(ch)}>`),
      "endbfchar",
    );
  }
  return [
    "/CIDInit /ProcSet findresource begin 12 dict begin begincmap",
    "/CMapName /Altair-UCS def /CMapType 2 def",
    "1 begincodespacerange <00> <ff> endcodespacerange",
    ...blocks,
    "endcmap end end",
  ].join("\n");
}

/** Les paquets d'une même police réunis en une ; null s'ils ne sont pas à la même échelle ou s'appuient sur d'autres objets. */
function joined(context: PDFContext, parts: DocFont[]): DocFont | null {
  const dicts = parts.map((p) => context.lookup(p.ref));
  const matrix = String((dicts[0] as PDFDict).lookup(N("FontMatrix")));
  const plain = dicts.every(
    (d): d is PDFDict =>
      d instanceof PDFDict &&
      String(d.lookup(N("FontMatrix"))) === matrix &&
      (d.lookup(N("Resources")) === undefined || !(d.lookup(N("Resources")) as PDFDict).keys?.().length),
  );
  if (!plain) return null;
  const letters: string[] = [];
  const seen = new Set<string>();
  const procs = context.obj({});
  const names: PDFName[] = [];
  const raw: number[] = [];
  const box = [0, 0, 0, 0];
  for (const [i, part] of parts.entries()) {
    const font = dicts[i] as PDFDict;
    const drawings = font.lookup(N("CharProcs"));
    const widths = font.lookup(N("Widths"));
    if (!(drawings instanceof PDFDict) || !(widths instanceof PDFArray)) return null;
    const bounds = font.lookup(N("FontBBox"));
    if (bounds instanceof PDFArray)
      box.forEach((v, k) => (box[k] = (k < 2 ? Math.min : Math.max)(v, number(bounds.lookup(k)))));
    const first = number(font.lookup(N("FirstChar")));
    const codes = [...part.codes.map].map(([ch, hex]) => [ch, parseInt(hex, 16)] as const);
    const drawn = drawingNames(font, new Set(codes.map(([, c]) => c)));
    for (const [ch, code] of codes) {
      const proc = drawn.has(code) ? drawings.get(drawn.get(code)!) : undefined;
      if (!(proc instanceof PDFRef) || seen.has(ch) || ch < " ") continue;
      if (letters.length === 255) return null;
      seen.add(ch);
      letters.push(ch);
      const name = N(`a${letters.length}`);
      procs.set(name, proc);
      names.push(name);
      raw.push(number(widths.lookup(code - first)));
    }
  }
  if (!letters.length) return null;
  const font = context.obj({ Type: "Font", Subtype: "Type3", FirstChar: 1, LastChar: letters.length });
  font.set(N("FontBBox"), context.obj(box));
  font.set(N("FontMatrix"), (dicts[0] as PDFDict).lookup(N("FontMatrix"))!);
  font.set(N("CharProcs"), procs);
  font.set(N("Encoding"), context.obj({ Type: "Encoding", Differences: [1, ...names] }));
  font.set(N("Widths"), context.obj(raw));
  font.set(N("Resources"), context.obj({}));
  font.set(N("ToUnicode"), context.register(context.flateStream(unicodeTable(letters))));
  const about = (dicts[0] as PDFDict).get(N("FontDescriptor"));
  if (about) font.set(N("FontDescriptor"), about);
  const unit = number((font.lookup(N("FontMatrix")) as PDFArray).lookup(0)) * 1000;
  return {
    ...parts[0]!,
    ref: context.register(font),
    codes: {
      bytes: 1,
      map: new Map(letters.map((ch, i) => [ch, (i + 1).toString(16).padStart(2, "0").toUpperCase()])),
    },
    widths: { map: new Map(raw.map((w, i) => [i + 1, w * unit])), dflt: 0 },
  };
}

/** Polices dessinées réunies, une par nom rangé en plusieurs paquets. */
export function joinedDrawnFonts(context: PDFContext, fonts: DocFont[]): DocFont[] {
  const byName = new Map<string, DocFont[]>();
  for (const f of fonts) if (f.drawn) byName.set(f.name, [...(byName.get(f.name) ?? []), f]);
  return [...byName.values()].flatMap((parts) => {
    const one = parts.length > 1 && parts.length <= 64 ? joined(context, parts) : null;
    return one ? [one] : [];
  });
}
