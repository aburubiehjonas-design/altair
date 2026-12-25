/**
 * Réglages communs des PDF fabriqués par ALTAIR (audit 360°, chantier 10, tour 20).
 *
 * pdf-lib ajoute deux entrées de police à la page pour chaque texte écrit (une pour la police demandée, une pour revenir à
 * la précédente), et relit toute la liste à chaque ajout : une page de tableau en portait des centaines, toutes vers les
 * deux mêmes polices. Le fichier grossissait et le serveur passait un tiers de son temps à les gérer. Chaque police n'est
 * maintenant déclarée qu'une fois par page. Le dessin ne change pas.
 *
 * À importer dans tout fichier qui écrit du texte avec pdf-lib : `import "@/lib/documents/pdf-rapide";`
 */
import { PDFDict, PDFName, PDFPage, type PDFFont, type PDFRef } from "pdf-lib";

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
