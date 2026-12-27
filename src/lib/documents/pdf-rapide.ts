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
 * À importer dans tout fichier qui écrit du texte avec pdf-lib : `import "@/lib/documents/pdf-rapide";`
 */
import { PDFDict, PDFName, PDFPage, StandardFontEmbedder, type PDFFont, type PDFRef } from "pdf-lib";

type PageInterne = { font?: PDFFont; fontKey?: PDFName };
const MARQUE = Symbol.for("altair.pdf.polices");

/** La clé retenue désigne-t-elle encore cette police dans la page (elle peut avoir été nettoyée ou remplacée) ? */
function toujoursLa(page: PDFPage, key: PDFName, ref: PDFRef): boolean {
  const fonts = page.node.normalizedEntries().Font;
  return fonts instanceof PDFDict && fonts.get(key) === ref;
}

const proto = PDFPage.prototype as PDFPage & { [MARQUE]?: true };
if (!proto[MARQUE]) {
  const dOrigine = proto.setFont;
  const parPage = new WeakMap<PDFPage, Map<PDFFont, PDFName>>();
  proto.setFont = function (this: PDFPage, font: PDFFont) {
    const interne = this as unknown as PageInterne;
    let cles = parPage.get(this);
    if (!cles) parPage.set(this, (cles = new Map()));
    const connue = cles.get(font);
    if (connue && toujoursLa(this, connue, font.ref)) {
      interne.font = font;
      interne.fontKey = connue;
      return;
    }
    dOrigine.call(this, font);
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

const embedder = StandardFontEmbedder.prototype as StandardFontEmbedder & { [LARGEURS]?: true };
if (!embedder[LARGEURS]) {
  // Une entrée par police standard (14 au plus) ; seuls les couples de lettres que la police sait écrire y entrent.
  const parPolice = new WeakMap<object, Map<number, number>>();
  embedder.widthOfTextAtSize = function (this: StandardFontEmbedder, text: string, size: number) {
    const interne = this as unknown as EmbedderInterne;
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
        // Une lettre inconnue de la police lève ici la même erreur que pdf-lib.
        const a = interne.encoding.encodeUnicodeCodePoint(codes[i]!).name;
        const b = suivante === undefined ? undefined : interne.encoding.encodeUnicodeCodePoint(suivante).name;
        avance = interne.widthOfGlyph(a) + (interne.font.getXAxisKerningForPair(a, b) || 0);
        couples.set(cle, avance);
      }
      total += avance;
    }
    return total * (size / 1000);
  };
  embedder[LARGEURS] = true;
}
