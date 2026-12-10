/**
 * Ma carte (v0.305) : polices d'origine de la carte, extraites du PDF déposé (demande du porteur : « quand je modifie ma
 * carte, il ne garde pas la police de base »). Serveur seulement.
 *
 * Le PDF embarque chaque police utilisée (souvent réduite aux caractères de la carte : « sous-ensemble ») :
 * TrueType (FontFile2) ou OpenType (FontFile3 /OpenType). Un texte modifié reprend sa police d'origine si elle contient
 * tous ses caractères, sinon une autre police de la même famille dans le PDF qui les contient (Canva coupe une même
 * police en plusieurs morceaux), sinon la police standard la plus proche (K-391). L'espace, souvent absent des
 * sous-ensembles, est rendu en séparant les mots.
 */
import fontkit from "@pdf-lib/fontkit";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef, decodePDFRawStream } from "pdf-lib";

export type PdfFont = { ref: string; family: string; bytes: Uint8Array; chars: Set<number> };

/** « BAAAAA+Alice-Regular » / « CAGenerated » (famille « Alice-Regular ») → « alice ». */
export const familyKey = (s: string) => s.replace(/^[A-Z]{6}\+/, "").toLowerCase().replace(/[-_ ]?(regular|roman|book|normal)$/, "").replace(/[^a-z0-9]/g, "");

function streamBytes(doc: PDFDocument, v: unknown): Uint8Array | null {
  const o = v instanceof PDFRef ? doc.context.lookup(v) : v;
  if (!(o instanceof PDFRawStream)) return null;
  try { return decodePDFRawStream(o).decode(); } catch { return null; }
}

/** Fichier de police d'une police PDF (Type0 → police descendante ; TrueType / Type1 avec FontFile2 ou FontFile3 OpenType). */
function fontFile(doc: PDFDocument, font: PDFDict): Uint8Array | null {
  let desc = font;
  if (font.get(PDFName.of("Subtype"))?.toString() === "/Type0") {
    const arr = font.lookup(PDFName.of("DescendantFonts"));
    const d = arr instanceof PDFArray ? arr.lookup(0) : null;
    if (!(d instanceof PDFDict)) return null;
    desc = d;
  }
  const fd = desc.lookup(PDFName.of("FontDescriptor"));
  if (!(fd instanceof PDFDict)) return null;
  const ff2 = fd.get(PDFName.of("FontFile2"));
  if (ff2) return streamBytes(doc, ff2);
  const ff3 = fd.get(PDFName.of("FontFile3"));
  const s3 = ff3 instanceof PDFRef ? doc.context.lookup(ff3) : ff3;
  if (s3 instanceof PDFRawStream && s3.dict.get(PDFName.of("Subtype"))?.toString() === "/OpenType") return streamBytes(doc, s3);
  return null; // CFF nu (Type1C) ou Type1 : non réutilisable ici.
}

/** Toutes les polices embarquées du PDF, par nom (BaseFont sans « / »). Une police illisible est ignorée. */
export async function extractPdfFonts(src: PDFDocument | Uint8Array): Promise<Map<string, PdfFont>> {
  const doc = src instanceof PDFDocument ? src : await PDFDocument.load(src, { ignoreEncryption: true, updateMetadata: false });
  const out = new Map<string, PdfFont>();
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFDict) || obj.get(PDFName.of("Type"))?.toString() !== "/Font") continue;
    const base = obj.get(PDFName.of("BaseFont"))?.toString().replace(/^\//, "");
    if (!base || out.has(base)) continue;
    const bytes = fontFile(doc, obj);
    if (!bytes || bytes.length > 5_000_000) continue;
    try {
      const f = fontkit.create(Buffer.from(bytes)) as unknown as { characterSet: number[]; familyName?: string; postscriptName?: string };
      out.set(base, { ref: base, family: familyKey(f.familyName || f.postscriptName || base), bytes, chars: new Set(f.characterSet ?? []) });
    } catch { /* police illisible : texte en police standard */ }
  }
  return out;
}

const bare = (s: string) => s.replace(/^[A-Z]{6}\+/, "");
/** Police du PDF d'après le nom retenu au dépôt (pdf.js donne parfois le nom sans le préfixe de sous-ensemble « ABCDEF+ »). */
export function findFont(fonts: Map<string, PdfFont>, ref: string): PdfFont | undefined {
  const exact = fonts.get(ref);
  if (exact) return exact;
  const b = bare(ref);
  for (const f of fonts.values()) if (bare(f.ref) === b) return f;
  return undefined;
}

/** La police à utiliser pour ce texte : celle d'origine si elle a tous les caractères (hors espaces), sinon une de même famille. */
export function pickFont(fonts: Map<string, PdfFont>, ref: string | undefined, text: string): PdfFont | null {
  if (!ref) return null;
  const own = findFont(fonts, ref);
  const needed = [...text].filter((c) => !/\s/.test(c)).map((c) => c.codePointAt(0)!);
  const covers = (f: PdfFont) => needed.every((cp) => f.chars.has(cp));
  if (own && covers(own)) return own;
  const fam = own?.family ?? familyKey(ref);
  for (const f of fonts.values()) if (f !== own && f.family === fam && covers(f)) return f;
  return null;
}
