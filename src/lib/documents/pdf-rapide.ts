/**
 * Réglages communs des PDF fabriqués par ALTAIR (audit 360°, chantier 10, tour 20).
 *
 * pdf-lib ajoute deux entrées de police à la page pour chaque texte écrit (une pour la police demandée, une pour revenir à
 * la précédente), et relit toute la liste à chaque ajout : une page de tableau en portait des centaines, toutes vers les
 * deux mêmes polices. Le fichier grossissait et le serveur passait un tiers de son temps à les gérer. Chaque police n'est
 * maintenant déclarée qu'une fois par page. Le dessin ne change pas.
 *
 * Largeur des textes (tour 80, C10-116) : pour couper une ligne, la phrase entière est remesurée à chaque mot, et pdf-lib
 * recherchait chaque fois la même lettre et le même couple de lettres. Leur largeur est gardée par police : mêmes additions,
 * dans le même ordre, donc exactement le même nombre et le même dessin.
 *
 * Tracé des textes (tour 182, C10-164) : chaque texte écrit créait une vingtaine d'objets, relus un par un à l'enregistrement.
 * Un texte simple (une ligne, une police standard, une couleur) devient un seul morceau, avec les mêmes instructions à la
 * lettre près. Tout autre texte (incliné, transparent, sur plusieurs lignes, autre écriture) passe par pdf-lib comme avant.
 *
 * À importer dans tout fichier qui écrit du texte avec pdf-lib : `import "@/lib/documents/pdf-rapide";`
 */
import {
  PDFDict,
  PDFName,
  PDFPage,
  StandardFontEmbedder,
  type PDFContentStream,
  type PDFFont,
  type PDFOperator,
  type PDFPageDrawTextOptions,
  type PDFRef,
} from "pdf-lib";

type PageInterne = { font?: PDFFont; fontKey?: PDFName };
const MARQUE = Symbol.for("altair.pdf.polices");

/** La clé retenue désigne-t-elle encore cette police dans la page (elle peut avoir été nettoyée ou remplacée) ? */
function toujoursLa(page: PDFPage, key: PDFName, ref: PDFRef): boolean {
  const fonts = page.node.normalizedEntries().Font;
  return fonts instanceof PDFDict && fonts.get(key) === ref;
}

const parPage = new WeakMap<PDFPage, Map<PDFFont, PDFName>>();
/** La clé de cette police dans la page, si elle y est déjà déclarée. */
function cleConnue(page: PDFPage, font: PDFFont): PDFName | null {
  const cle = parPage.get(page)?.get(font);
  return cle && toujoursLa(page, cle, font.ref) ? cle : null;
}

const proto = PDFPage.prototype as PDFPage & { [MARQUE]?: true };
if (!proto[MARQUE]) {
  const dOrigine = proto.setFont;
  proto.setFont = function (this: PDFPage, font: PDFFont) {
    const interne = this as unknown as PageInterne;
    const connue = cleConnue(this, font);
    if (connue) {
      interne.font = font;
      interne.fontKey = connue;
      return;
    }
    dOrigine.call(this, font);
    let cles = parPage.get(this);
    if (!cles) parPage.set(this, (cles = new Map()));
    if (interne.fontKey) cles.set(font, interne.fontKey);
  };
  proto[MARQUE] = true;
}

type Glyphe = { code: number; name: string };
type EmbedderInterne = {
  font: { getXAxisKerningForPair(a: string, b?: string): number | undefined };
  encoding: { encodeUnicodeCodePoint(codePoint: number): Glyphe };
  widthOfGlyph(name: string): number;
};
const LARGEURS = Symbol.for("altair.pdf.largeurs");
/** Au-delà de tout code de caractère : « lettre × DECALAGE + lettre suivante » désigne un couple sans confusion. */
const DECALAGE = 0x200000;

const INCONNU = -32768;

/** Place prise par une lettre avant la suivante. Une lettre inconnue de la police lève ici la même erreur que pdf-lib. */
function lireAvance(interne: EmbedderInterne, lettre: number, suivante: number | undefined): number {
  const a = interne.encoding.encodeUnicodeCodePoint(lettre).name;
  const b = suivante === undefined ? undefined : interne.encoding.encodeUnicodeCodePoint(suivante).name;
  return interne.widthOfGlyph(a) + (interne.font.getXAxisKerningForPair(a, b) || 0);
}

const embedder = StandardFontEmbedder.prototype as StandardFontEmbedder & { [LARGEURS]?: true };
if (!embedder[LARGEURS]) {
  // Une entrée par police standard (14 au plus) ; seuls les couples de lettres que la police sait écrire y entrent.
  const parPolice = new WeakMap<object, Map<number, number>>();
  // Alphabet latin (codes sous 256) : une case par couple, 128 Ko par police. Largeurs et rapprochements sont des entiers.
  const latins = new WeakMap<object, Int16Array>();
  const largeurLatine = (interne: EmbedderInterne, text: string): number | null => {
    let cases = latins.get(interne.font);
    if (!cases) latins.set(interne.font, (cases = new Int16Array(65536).fill(INCONNU)));
    let total = 0;
    for (let i = 0; i < text.length; i++) {
      const a = text.charCodeAt(i);
      // 0 en seconde place : dernière lettre. Le caractère nul n'est dans aucune police, il ne s'y confond pas.
      const b = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
      if (a > 255 || b > 255 || a === 0) return null;
      const avance = cases[a * 256 + b]!;
      if (avance !== INCONNU) {
        total += avance;
        continue;
      }
      const lu = lireAvance(interne, a, i + 1 < text.length ? b : undefined);
      if (!Number.isInteger(lu)) return null;
      cases[a * 256 + b] = lu;
      total += lu;
    }
    return total;
  };
  embedder.widthOfTextAtSize = function (this: StandardFontEmbedder, text: string, size: number) {
    const interne = this as unknown as EmbedderInterne;
    const latin = largeurLatine(interne, text);
    if (latin !== null) return latin * (size / 1000);
    let couples = parPolice.get(interne.font);
    if (!couples) parPolice.set(interne.font, (couples = new Map()));
    const codes = Array.from(text, (c) => c.codePointAt(0)!);
    let total = 0;
    for (let i = 0; i < codes.length; i++) {
      const suivante = codes[i + 1];
      // 0 en seconde place : dernière lettre du texte, sans rapprochement.
      const cle = codes[i]! * DECALAGE + (suivante === undefined ? 0 : suivante + 1);
      let avance = couples.get(cle);
      if (avance === undefined) {
        avance = lireAvance(interne, codes[i]!, suivante);
        couples.set(cle, avance);
      }
      total += avance;
    }
    return total * (size / 1000);
  };
  embedder[LARGEURS] = true;
}

/** Instructions déjà écrites, à la place des objets de pdf-lib : seuls des caractères simples (un octet chacun) y entrent. */
class Trace {
  constructor(private readonly texte: string) {}
  clone() {
    return this;
  }
  toString() {
    return this.texte;
  }
  sizeInBytes() {
    return this.texte.length;
  }
  copyBytesInto(buffer: Uint8Array, offset: number) {
    return Buffer.from(buffer.buffer, buffer.byteOffset, buffer.byteLength).write(this.texte, offset, "latin1");
  }
}

type PageTexte = {
  lineHeight: number;
  fontColor: PDFPageDrawTextOptions["color"];
  setOrEmbedFont(font: PDFFont): { oldFont?: PDFFont; newFontKey: PDFName };
  resetFont(): void;
  getContentStream(): PDFContentStream;
};
/** Ce que sait faire le tracé court ; une option de plus, et pdf-lib garde la main. */
const SIMPLES = new Set(["x", "y", "size", "font", "color"]);
/** Tabulations, retours à la ligne et autres signes que pdf-lib remplace ou coupe avant d'écrire. */
const A_PREPARER = /[\u0000-\u001f\u0085\u2028\u2029]/;
const TEXTES = Symbol.for("altair.pdf.textes");

/** L'écriture d'un nombre par pdf-lib, ou `null` s'il en faut une autre que celle de JavaScript (1e-7). */
function nombre(n: number | undefined): string | null {
  if (typeof n !== "number" || !Number.isFinite(n)) return null;
  const t = String(n);
  return t.includes("e") ? null : t;
}

const lettres = new WeakMap<object, Map<number, string>>();
/** Le texte en codes de la police, comme `encodeText` ; une lettre inconnue lève la même erreur que pdf-lib. */
function coder(e: EmbedderInterne, text: string): string {
  let codes = lettres.get(e.encoding);
  if (!codes) lettres.set(e.encoding, (codes = new Map()));
  let out = "";
  for (const c of text) {
    const point = c.codePointAt(0)!;
    let code = codes.get(point);
    if (code === undefined) {
      code = e.encoding.encodeUnicodeCodePoint(point).code.toString(16).toUpperCase().padStart(2, "0");
      codes.set(point, code);
    }
    out += code;
  }
  return out;
}

const pages = PDFPage.prototype as PDFPage & { [TEXTES]?: true };
if (!pages[TEXTES]) {
  const dOrigine = pages.drawText;
  pages.drawText = function (this: PDFPage, text: string, options: PDFPageDrawTextOptions = {}) {
    const page = this as unknown as PageTexte;
    const { font, color = page.fontColor } = options;
    const e = (font as unknown as { embedder?: unknown } | undefined)?.embedder;
    const place = [options.size, options.x, options.y, page.lineHeight].map(nombre);
    const teinte = color?.type === "RGB" ? [color.red, color.green, color.blue].map(nombre) : [null];
    if (
      typeof text !== "string" ||
      !font ||
      !(e instanceof StandardFontEmbedder) ||
      !options.size ||
      place.includes(null) ||
      teinte.includes(null) ||
      A_PREPARER.test(text) ||
      Object.keys(options).some((k) => !SIMPLES.has(k))
    )
      return dOrigine.call(this, text, options);
    const code = coder(e as unknown as EmbedderInterne, text);
    let cle = cleConnue(this, font);
    if (!cle) {
      const { oldFont, newFontKey } = page.setOrEmbedFont(font);
      cle = newFontKey;
      if (oldFont) this.setFont(oldFont);
      else page.resetFont();
    }
    // Comme `encodeText` : la police est à ranger dans le fichier au prochain enregistrement.
    (font as unknown as { modified: boolean }).modified = true;
    const [size, x, y, interligne] = place;
    page
      .getContentStream()
      .push(
        new Trace(
          `q\nBT\n${teinte.join(" ")} rg\n${cle.toString()} ${size} Tf\n${interligne} TL\n1 0 0 1 ${x} ${y} Tm\n<${code}> Tj\nT*\nET\nQ`,
        ) as unknown as PDFOperator,
      );
  };
  pages[TEXTES] = true;
}
