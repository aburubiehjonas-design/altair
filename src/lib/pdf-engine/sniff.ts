/**
 * ALTAÏR PDF : format réel d'un fichier d'après ses premiers octets (jamais d'après son nom). Règle pure.
 * Un fichier dont le contenu ne correspond à aucun format pris en charge est refusé avant tout traitement.
 */

export type RealFormat = "pdf" | "jpeg" | "png" | "webp" | "gif" | "tiff" | "bmp" | "avif" | "heic" | "zip" | "unknown";

const startsWith = (b: Uint8Array, sig: number[], at = 0) => sig.every((v, i) => b[at + i] === v);
const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));

export function sniffFormat(b: Uint8Array): RealFormat {
  if (b.length < 8) return "unknown";
  // %PDF- peut être précédé de quelques octets parasites (tolérance des lecteurs : 1024 premiers octets).
  const head = ascii(b, 0, Math.min(b.length, 1024));
  if (head.includes("%PDF-")) return "pdf";
  if (startsWith(b, [0xff, 0xd8, 0xff])) return "jpeg";
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
  if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP") return "webp";
  if (ascii(b, 0, 6) === "GIF87a" || ascii(b, 0, 6) === "GIF89a") return "gif";
  if (startsWith(b, [0x49, 0x49, 0x2a, 0x00]) || startsWith(b, [0x4d, 0x4d, 0x00, 0x2a])) return "tiff";
  if (ascii(b, 0, 2) === "BM") return "bmp";
  if (ascii(b, 4, 8) === "ftyp") {
    const brand = ascii(b, 8, 12);
    if (brand === "avif" || brand === "avis") return "avif";
    if (["heic", "heix", "hevc", "heim", "heis", "mif1", "msf1"].includes(brand)) return "heic";
  }
  if (startsWith(b, [0x50, 0x4b, 0x03, 0x04])) return "zip";
  return "unknown";
}

const MIME_OF: Record<Exclude<RealFormat, "unknown">, string> = {
  pdf: "application/pdf",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  tiff: "image/tiff",
  bmp: "image/bmp",
  avif: "image/avif",
  heic: "image/heic",
  zip: "application/zip",
};

export const isImageFormat = (f: RealFormat) =>
  ["jpeg", "png", "webp", "gif", "tiff", "bmp", "avif", "heic"].includes(f);
