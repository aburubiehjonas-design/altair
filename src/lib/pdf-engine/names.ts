/** AltairPDF : nom des fichiers produits, tiré de celui du fichier reçu (chantier 20, tour 120). */
import { basename } from "node:path";

/** Signes, puis octets, gardés du nom d'origine : au-delà de 255 octets, un téléphone Android refuse le fichier. */
const [NAME_MAX, NAME_MAX_BYTES] = [80, 180];

/**
 * Nom sans extension, coupé entre deux signes et jamais au milieu d'un émoji : la moitié restante empêchait le
 * téléchargement. Les accents écrits en deux signes par un Mac n'en font plus qu'un ; les signes invisibles partent.
 */
export function stem(name: string): string {
  const plain = basename(name.slice(-1000))
    .replace(/\.[^.]+$/, "")
    .normalize("NFC")
    .replace(/[\p{Cf}\p{Cs}]/gu, "")
    .replace(/\p{Cc}/gu, " ")
    .replace(/^[.\s]+/, "");
  let [kept, bytes] = ["", 0];
  for (const { segment } of new Intl.Segmenter("fr", { granularity: "grapheme" }).segment(plain.slice(0, 400))) {
    bytes += Buffer.byteLength(segment);
    if (kept.length + segment.length > NAME_MAX || bytes > NAME_MAX_BYTES) break;
    kept += segment;
  }
  return kept.trimEnd() || "document";
}
