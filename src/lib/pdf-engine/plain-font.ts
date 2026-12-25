/**
 * AltairPDF : police des textes ajoutés (texte libre, filigrane, champs remplis). Helvetica, que tout lecteur connaît, ne
 * sait écrire que les langues d'Europe de l'Ouest : « Łukasz », « Şahin » ou « Nguyễn » prennent alors une police du serveur,
 * rangée dans le fichier. Serveur seulement.
 */
import { readFile } from "node:fs/promises";
import fontkit from "@pdf-lib/fontkit";
import { StandardFonts, type PDFDocument, type PDFFont } from "pdf-lib";

const FILES = (bold: boolean) => [
  `/usr/share/fonts/truetype/liberation/LiberationSans-${bold ? "Bold" : "Regular"}.ttf`,
  `/usr/share/fonts/truetype/dejavu/DejaVuSans${bold ? "-Bold" : ""}.ttf`,
];
/** Écritures de droite à gauche ou aux lettres qui se lient : posées lettre après lettre, elles seraient illisibles. */
const JOINED =
  /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Tamil}\p{Script=Thai}]/u;

/** La police sait-elle écrire toutes ces lettres ? Sans ce contrôle, une lettre absente devient un carré vide. */
export function canWrite(font: PDFFont, text: string): boolean {
  const known = new Set(font.getCharacterSet());
  return [...text].every((c) => /\s/.test(c) || known.has(c.codePointAt(0)!));
}

/** Première police qui sait écrire un texte, gardée d'un appel à l'autre ; null si aucune ne sait. */
export function plainFonts(doc: PDFDocument, bold = false): (text: string) => Promise<PDFFont | null> {
  const ready: PDFFont[] = [];
  return async (text) => {
    for (let i = 0; i <= 2; i++) {
      if (i && JOINED.test(text)) return null;
      if (!ready[i]) {
        if (i) doc.registerFontkit(fontkit);
        const name = bold ? StandardFonts.HelveticaBold : StandardFonts.Helvetica;
        const file = i ? await readFile(FILES(bold)[i - 1]!).catch(() => null) : null;
        if (i && !file) continue;
        ready[i] = await doc.embedFont(file ?? name, file ? { subset: true } : undefined);
      }
      if (canWrite(ready[i]!, text)) return ready[i]!;
    }
    return null;
  };
}
