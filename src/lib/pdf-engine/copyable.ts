/**
 * PDF prêt à être découpé page par page. Une page copiée dans un autre fichier garde ses dessins, mais perd le formulaire dont
 * dépendent ses champs : un cachet, une signature ou un montant écrits dans un champ ne se voient plus dans Chrome (C02-294).
 */
import { PDFArray, PDFDict, PDFName, PDFNumber, type PDFDocument } from "pdf-lib";
import { openPdf } from "./open-pdf";
import { drawnForm } from "./print-copy";

const key = (name: string) => PDFName.of(name);
const HIDDEN = 2;

/** Champ qui montre quelque chose : un aspect dessiné, ou une réponse. Une signature invisible ou une case vide n'en montrent pas. */
function showsSomething(field: PDFDict): boolean {
  if (field.get(key("Subtype")) !== key("Widget")) return false;
  const flags = field.lookup(key("F"));
  if (flags instanceof PDFNumber && flags.asNumber() & HIDDEN) return false;
  const box = field.lookup(key("Rect"));
  const at = (i: number) => {
    const n = box instanceof PDFArray ? box.lookup(i) : null;
    return n instanceof PDFNumber ? n.asNumber() : 0;
  };
  if (at(0) === at(2) || at(1) === at(3)) return false;
  const look = field.lookup(key("AP"));
  if (look instanceof PDFDict && look.has(key("N"))) return true;
  const parent = field.lookup(key("Parent"));
  const own = (name: string) =>
    field.lookup(key(name)) ?? (parent instanceof PDFDict ? parent.lookup(key(name)) : null);
  return own("FT") !== key("Sig") && !!own("V");
}

const showsFields = (pdf: PDFDocument): boolean =>
  pdf.getPages().some((p) =>
    (p.node.Annots()?.asArray() ?? []).some((ref) => {
      const field = pdf.context.lookup(ref);
      return field instanceof PDFDict && showsSomething(field);
    }),
  );

/** Le même fichier si aucun champ ne se voit ; sinon ses champs dessinés dans la page ; null s'ils ne peuvent pas l'être tous. */
export async function copyablePdf(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (!showsFields(await openPdf(bytes, { updateMetadata: false }))) return bytes;
  const drawn = await drawnForm(bytes);
  return drawn && !showsFields(await openPdf(drawn, { updateMetadata: false })) ? drawn : null;
}
