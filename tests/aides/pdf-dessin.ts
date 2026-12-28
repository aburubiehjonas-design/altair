import { decodePDFRawStream, PDFArray, PDFDocument, PDFRawStream, type PDFObject } from "pdf-lib";

/** Places au centième de point ; couleurs au dix-millième, pour voir une teinte voisine. */
const arrondi = (n: string, k: number) => String(Math.round(Number(n) * k) / k);

/**
 * Tout ce qu'un PDF dessine, page par page et dans l'ordre : textes, traits, aplats, couleurs, places au centième de point.
 * Ce que disent les textes est vérifié ailleurs (`lirePlaces`) : ici, c'est la mise en page. `depuis` : première page lue.
 */
export async function dessinDuPdf(octets: Uint8Array, depuis = 1): Promise<string> {
  const doc = await PDFDocument.load(octets, { updateMetadata: false });
  const lire = (o: PDFObject | undefined) =>
    o instanceof PDFRawStream ? Buffer.from(decodePDFRawStream(o).decode()).toString("latin1") : "";
  return doc
    .getPages()
    .slice(depuis - 1)
    .map((p, i) => {
      const c = p.node.Contents();
      const flux = c instanceof PDFArray ? c.asArray().map((o) => lire(doc.context.lookup(o))) : [lire(c)];
      const lignes = flux
        .join("\n")
        .split("\n")
        .map((l) => l.replace(/(?<![\w<-])-?\d+\.\d+(?![\w>])/g, (n) => arrondi(n, /rg$/i.test(l) ? 1e4 : 100)).trim())
        // Sans dessin : noms des polices, tirés au hasard à chaque fabrication, et repères de l'état graphique.
        .filter((l) => l && !/^(q|Q|BT|ET|T\*|0 w|\[\] 0 d|1 0 0 1 0 0 cm)$/.test(l))
        .map((l) => l.replace(/^\/[\w-]+ /, "/Nom "))
        .map((l) =>
          l.replace(/^<([0-9A-F]*)> Tj$/, (_, h: string) => `« ${Buffer.from(h, "hex").toString("latin1")} »`),
        );
      return [`--- page ${i + depuis} : ${p.getWidth()} × ${p.getHeight()}`, ...lignes].join("\n");
    })
    .join("\n");
}
