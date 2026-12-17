/**
 * Typographie d'impression partagée (polices gratuites, mesure des textes, fond perdu et traits de coupe), utilisée par
 * la carte d'avis Google (aperçu et PDF) et la charte du Studio. Reprise d'Affichage (v0.266), module retiré en v0.523 à la
 * demande du porteur. Les largeurs de texte sont mesurées avec les métriques des polices standard du PDF (Helvetica,
 * Times) ou des polices gratuites, identiques à l'aperçu et au PDF. Règles pures, sans base ni navigateur.
 */
import { Encodings, Font, FontNames } from "@pdf-lib/standard-fonts";
import { CUSTOM_FONTS, FONT_CHARS, type CustomFontCode } from "./fonts";

/* ──────────────── Impression : fond perdu et traits de coupe ──────────────── */

/** Fond perdu proposé (mm) : 3 mm est la norme des imprimeurs, 5 mm pour les grands formats. */
export const BLEEDS = [0, 3, 5] as const;
export type Bleed = (typeof BLEEDS)[number];
export const isBleed = (v: unknown): v is Bleed => (BLEEDS as readonly number[]).includes(Number(v));
/** Distance entre le bord du fond perdu et le début des traits de coupe, longueur des traits (mm). */
export const MARK_OFFSET = 3;
export const MARK_LENGTH = 6;
/** Marge tournante autour du fond perdu quand les traits de coupe sont demandés (mm). */
export const SLUG = MARK_OFFSET + MARK_LENGTH + 1;

/* ──────────────── Polices (métriques PDF standard) ──────────────── */

const STANDARD_FONTS = {
  moderne: {
    label: "Moderne",
    regular: FontNames.Helvetica,
    bold: FontNames.HelveticaBold,
    css: "Helvetica, Arial, 'Liberation Sans', sans-serif",
  },
  classique: {
    label: "Classique",
    regular: FontNames.TimesRoman,
    bold: FontNames.TimesRomanBold,
    css: "'Times New Roman', Times, 'Liberation Serif', serif",
  },
} as const;
export type PosterFont = keyof typeof STANDARD_FONTS | CustomFontCode;
/**
 * Polices proposées : les deux polices standard du PDF, puis les polices gratuites (v0.275) intégrées au PDF et chargées
 * dans le navigateur pour l'aperçu (`altair-<code>`).
 */
export const POSTER_FONTS: Record<PosterFont, { label: string; css: string }> = {
  moderne: { label: STANDARD_FONTS.moderne.label, css: STANDARD_FONTS.moderne.css },
  classique: { label: STANDARD_FONTS.classique.label, css: STANDARD_FONTS.classique.css },
  ...(Object.fromEntries(
    Object.entries(CUSTOM_FONTS).map(([code, f]) => [code, { label: f.label, css: `'altair-${code}', ${f.fallback}` }]),
  ) as Record<CustomFontCode, { label: string; css: string }>),
};
export const isPosterFont = (v: unknown): v is PosterFont => typeof v === "string" && v in POSTER_FONTS;
export type FontFace = { family: PosterFont; bold: boolean };
const isCustom = (f: PosterFont): f is CustomFontCode => f in CUSTOM_FONTS;
/** Fichier de la police gratuite (servi depuis `public/`), ou null pour une police standard du PDF. */
export function fontFile(face: FontFace): string | null {
  if (!isCustom(face.family)) return null;
  const f = CUSTOM_FONTS[face.family];
  return `/fonts/affichage/${(face.bold ? f.bold : f.regular).file}`;
}
/** Déclarations @font-face des polices gratuites (chargées par le navigateur seulement quand elles s'affichent). */
export const FONT_FACE_CSS = Object.entries(CUSTOM_FONTS)
  .map(([code, f]) =>
    [
      `@font-face{font-family:'altair-${code}';src:url(/fonts/affichage/${f.regular.file}) format('truetype');font-weight:400;font-display:swap}`,
      f.realBold
        ? `@font-face{font-family:'altair-${code}';src:url(/fonts/affichage/${f.bold.file}) format('truetype');font-weight:700;font-display:swap}`
        : "",
    ].join(""),
  )
  .join("");
/** Graisse CSS de l'aperçu : une police sans gras dessiné reste à 400 (pas de faux gras du navigateur, comme au PDF). */
export const cssWeight = (face: FontFace) =>
  face.bold && (!isCustom(face.family) || CUSTOM_FONTS[face.family].realBold) ? 700 : 400;

const CHAR_INDEX = new Map([...FONT_CHARS].map((c, i) => [c, i]));
const loaded = new Map<string, Font>();
function fontOf(f: { family: keyof typeof STANDARD_FONTS; bold: boolean }): Font {
  const name = f.bold ? STANDARD_FONTS[f.family].bold : STANDARD_FONTS[f.family].regular;
  let font = loaded.get(name);
  if (!font) {
    font = Font.load(name);
    loaded.set(name, font);
  }
  return font;
}

/**
 * Texte imprimable avec les polices standard du PDF (jeu WinAnsi : tout le français, €, œ, guillemets…).
 * Les caractères hors de ce jeu (émojis, étoiles) sont remplacés ou retirés, à l'aperçu comme au PDF.
 */
export function printable(s: string): string {
  let out = "";
  for (const ch of s.replace(/[★☆]/g, "*").replace(/[  ]/g, " ")) {
    const cp = ch.codePointAt(0)!;
    if (ch === "\n" || Encodings.WinAnsi.canEncodeUnicodeCodePoint(cp)) out += ch;
  }
  return out.replace(/[ \t]{2,}/g, " ");
}

/** Largeur d'un texte en mm pour une taille de police en mm. */
export function textWidth(text: string, size: number, face: FontFace): number {
  if (isCustom(face.family)) {
    const widths = (face.bold ? CUSTOM_FONTS[face.family].bold : CUSTOM_FONTS[face.family].regular).widths;
    let cw = 0;
    for (const ch of text) {
      const i = CHAR_INDEX.get(ch);
      if (i !== undefined) cw += widths[i] ?? 500;
    }
    return (cw / 1000) * size;
  }
  const font = fontOf(face as { family: keyof typeof STANDARD_FONTS; bold: boolean });
  let w = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (!Encodings.WinAnsi.canEncodeUnicodeCodePoint(cp)) continue;
    w += Number(font.getWidthOfGlyph(Encodings.WinAnsi.encodeUnicodeCodePoint(cp).name) ?? 500);
  }
  return (w / 1000) * size;
}

/** Coupe un texte en lignes d'au plus `maxW` mm (retours à la ligne saisis respectés). Un mot trop long reste seul sur sa ligne. */
export function wrap(text: string, size: number, face: FontFace, maxW: number): string[] {
  return wrapMeta(text, size, face, maxW).lines;
}

/** Comme `wrap`, avec pour chaque ligne `true` si elle termine un paragraphe (pour la justification : la dernière ligne ne s'étire pas). */
export function wrapMeta(
  text: string,
  size: number,
  face: FontFace,
  maxW: number,
): { lines: string[]; ends: boolean[] } {
  const lines: string[] = [],
    ends: boolean[] = [];
  for (const para of text.split("\n")) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (!words.length) {
      lines.push("");
      ends.push(true);
      continue;
    }
    let cur = words[0]!;
    for (const w of words.slice(1)) {
      const next = `${cur} ${w}`;
      if (textWidth(next, size, face) <= maxW) cur = next;
      else {
        lines.push(cur);
        ends.push(false);
        cur = w;
      }
    }
    lines.push(cur);
    ends.push(true);
  }
  return { lines, ends };
}

export const LINE_HEIGHT = 1.18;

/**
 * Plus grande taille (≤ `max`) pour que le texte tienne dans la boîte : largeur sans dépasser, hauteur, `maxLines`.
 * Recherche par dichotomie, au dixième de millimètre. Rend aussi les lignes coupées.
 */
export function fitText(
  text: string,
  face: FontFace,
  box: { w: number; h: number },
  max: number,
  maxLines = 99,
): { size: number; lines: string[]; ends: boolean[] } {
  const min = Math.min(max, 1.2);
  const ok = (s: number) => {
    const lines = wrap(text, s, face, box.w);
    return lines.length <= maxLines &&
      lines.length * s * LINE_HEIGHT <= box.h + 1e-6 &&
      lines.every((l) => textWidth(l, s, face) <= box.w + 1e-6)
      ? lines
      : null;
  };
  if (ok(max)) return { size: max, ...wrapMeta(text, max, face, box.w) };
  let lo = min,
    hi = max;
  for (let i = 0; i < 18 && hi - lo > 0.05; i++) {
    const mid = (lo + hi) / 2;
    if (ok(mid)) lo = mid;
    else hi = mid;
  }
  const size = Math.floor(lo * 10) / 10;
  return { size, ...wrapMeta(text, size, face, box.w) };
}

/* ──────────────── Couleurs ──────────────── */

const lum = (h: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
/** Couleur du texte posé sur la pastille d'offre. */
export const inkOn = (bg: string) => (lum(bg) > 0.5 ? "#111111" : "#ffffff");
