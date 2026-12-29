/**
 * AltairPDF : police des textes ajoutés (texte libre, filigrane, champs remplis). Helvetica, que tout lecteur connaît, ne
 * sait écrire que les langues d'Europe de l'Ouest : « Łukasz », « 副本 » ou « نسخة » prennent alors une police du serveur,
 * rangée dans le fichier. Serveur seulement.
 */
import { readFile } from "node:fs/promises";
import { degrees, StandardFonts, type PDFDocument, type PDFFont, type PDFPage, type RGB } from "pdf-lib";
import { isArchive } from "./archive";
import { exactFontkit, visualOrder } from "@/lib/documents/pdf-scripts";

const FONTS = "/usr/share/fonts/truetype";
const LATIN = (bold: boolean) => [
  `${FONTS}/liberation/LiberationSans-${bold ? "Bold" : "Regular"}.ttf`,
  `${FONTS}/dejavu/DejaVuSans${bold ? "-Bold" : ""}.ttf`,
];
const KOREAN = (bold: boolean) => `${FONTS}/nanum/NanumGothic${bold ? "Bold" : ""}.ttf`;
const THAI = (bold: boolean) => `${FONTS}/tlwg/Garuda${bold ? "-Bold" : ""}.ttf`;
const CHINESE = `${FONTS}/droid/DroidSansFallbackFull.ttf`;

/** Lettres qui changent de forme ou de place selon leurs voisines : aucune police du serveur ne les pose justes. */
const JOINED = /[\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Tamil}]/u;
const RTL = /[\p{Script=Arabic}\p{Script=Hebrew}]/u;

/** Arabe, hébreu et thaï : relus d'un PDF, leurs lettres peuvent arriver dans l'ordre où elles se voient. */
export const isJoined = (text: string) => RTL.test(text) || /\p{Script=Thai}/u.test(text);

/** Fichiers de police à essayer pour ce texte, dans l'ordre : chacun pèse, seuls les utiles sont ouverts. */
const filesFor = (text: string, bold: boolean) => [
  ...LATIN(bold),
  ...(/\p{Script=Hangul}/u.test(text) ? [KOREAN(bold)] : []),
  ...(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3000-\u303F\uFF00-\uFFEF]/u.test(text) ? [CHINESE] : []),
  ...(/\p{Script=Thai}/u.test(text) ? [THAI(bold)] : []),
];

const letters = new WeakMap<PDFFont, Set<number>>();
/** La police sait-elle écrire toutes ces lettres ? Sans ce contrôle, une lettre absente devient un carré vide. */
export function canWrite(font: PDFFont, text: string): boolean {
  let known = letters.get(font);
  if (!known) letters.set(font, (known = new Set(font.getCharacterSet())));
  return [...text].every((c) => /\s/.test(c) || known.has(c.codePointAt(0)!));
}

/** Une ligne prête à poser : ses morceaux, chacun dans une police qui sait l'écrire. */
export interface Written {
  /** Une seule police pour toute la ligne, si elle existe. */
  font: PDFFont | null;
  width(size: number): number;
  draw(page: PDFPage, o: { x: number; y: number; size: number; color: RGB; opacity?: number; angle?: number }): void;
}

export function writtenWith(pieces: { text: string; font: PDFFont }[]): Written {
  const width = (size: number) => pieces.reduce((s, p) => s + p.font.widthOfTextAtSize(p.text, size), 0);
  return {
    font: pieces.length === 1 ? pieces[0]!.font : null,
    width,
    draw(page, { angle = 0, x, y, ...o }) {
      const a = (angle * Math.PI) / 180;
      for (const { text, font } of pieces) {
        page.drawText(text, { ...o, x, y, font, rotate: degrees(angle) });
        const w = font.widthOfTextAtSize(text, o.size);
        x += w * Math.cos(a);
        y += w * Math.sin(a);
      }
    },
  };
}

/** Polices qui savent écrire une ligne, gardées d'un appel à l'autre ; null si une lettre n'est dans aucune. */
export function plainFonts(doc: PDFDocument, bold = false): (line: string) => Promise<Written | null> {
  const ready = new Map<string, Promise<PDFFont | null>>();
  const open = (file: string | null) => {
    const key = file ?? "";
    let font = ready.get(key);
    if (!font) {
      const load = async () => {
        if (!file) return doc.embedFont(bold ? StandardFonts.HelveticaBold : StandardFonts.Helvetica);
        doc.registerFontkit(exactFontkit);
        const bytes = await readFile(file).catch(() => null);
        return bytes && doc.embedFont(bytes, { subset: true });
      };
      ready.set(key, (font = load()));
    }
    return font;
  };
  return async (line) => {
    if (JOINED.test(line)) return null;
    const fonts: PDFFont[] = [];
    const runs = visualOrder(line);
    // Fichier d'archivage (PDF/A, Factur-X) : Helvetica n'y est pas rangée, il ne serait plus conforme.
    for (const file of [...(isArchive(doc) ? [] : [null]), ...filesFor(line, bold)]) {
      const font = await open(file);
      if (!font) continue;
      if (canWrite(font, line)) return writtenWith(runs.map((text) => ({ text, font })));
      fonts.push(font);
    }
    // Deux écritures sur la même ligne (« 副本 COPIE ») : chaque lettre prend la première police qui la connaît.
    const pieces: { text: string; font: PDFFont }[] = [];
    for (const run of runs) {
      let last: { text: string; font: PDFFont } | null = null;
      for (const c of run) {
        if (last && canWrite(last.font, c)) last.text += c;
        else {
          const font = fonts.find((f) => canWrite(f, c));
          if (!font) return null;
          pieces.push((last = { text: c, font }));
        }
      }
    }
    return writtenWith(pieces);
  };
}
