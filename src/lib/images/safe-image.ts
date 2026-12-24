/**
 * Images décodées sur le serveur (audit cyber du 20/12/2026, CX-05) : une image minuscule sur le disque peut demander
 * des gigaoctets une fois décodée. Mesuré sur la copie locale : un PNG de 246 Ko (45 000 × 45 000 pixels noirs) fait
 * monter le serveur à 2,1 Go, au-dessus des 2 Go du conteneur de l'application, qui est alors arrêté pour tous les
 * restaurants. Avant chaque décodage (@napi-rs/canvas `loadImage`), la taille est lue dans l'en-tête du fichier, sans
 * rien décoder : PNG, JPEG et WebP seulement, 50 millions de pixels et 16 384 pixels de côté au plus (une photo de
 * téléphone de 48 Mpx passe). Règle pure, sans dépendance.
 */
import type { PDFDocument, PDFImage } from "pdf-lib";

export const MAX_IMAGE_PIXELS = 50_000_000;
export const MAX_IMAGE_SIDE = 16_384;

export type ImageHeader = {
  mime: "image/png" | "image/jpeg" | "image/webp" | "image/gif" | "image/bmp" | "image/avif";
  width: number;
  height: number;
};

/** Format et taille lus dans l'en-tête (PNG IHDR, JPEG SOFn, WebP VP8/VP8L/VP8X, GIF, BMP, AVIF ispe), sinon null. */
export function readImageHeader(b: Uint8Array): ImageHeader | null {
  const u16be = (i: number) => (b[i]! << 8) | b[i + 1]!;
  const u32be = (i: number) => ((b[i]! << 24) >>> 0) + (b[i + 1]! << 16) + (b[i + 2]! << 8) + b[i + 3]!;
  const ascii = (i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));
  if (b.length >= 24 && b[0] === 0x89 && ascii(1, 3) === "PNG" && ascii(12, 4) === "IHDR")
    return { mime: "image/png", width: u32be(16), height: u32be(20) };
  if (b.length >= 30 && ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") {
    const chunk = ascii(12, 4);
    if (chunk === "VP8X")
      return {
        mime: "image/webp",
        width: 1 + (b[24]! | (b[25]! << 8) | (b[26]! << 16)),
        height: 1 + (b[27]! | (b[28]! << 8) | (b[29]! << 16)),
      };
    if (chunk === "VP8L") {
      const v = (b[21]! | (b[22]! << 8) | (b[23]! << 16) | (b[24]! << 24)) >>> 0;
      return { mime: "image/webp", width: (v & 0x3fff) + 1, height: ((v >>> 14) & 0x3fff) + 1 };
    }
    if (chunk === "VP8 ")
      return {
        mime: "image/webp",
        width: (b[26]! | (b[27]! << 8)) & 0x3fff,
        height: (b[28]! | (b[29]! << 8)) & 0x3fff,
      };
    return null;
  }
  if (b.length >= 10 && (ascii(0, 6) === "GIF87a" || ascii(0, 6) === "GIF89a"))
    return { mime: "image/gif", width: b[6]! | (b[7]! << 8), height: b[8]! | (b[9]! << 8) };
  if (b.length >= 26 && ascii(0, 2) === "BM") {
    const i32 = (i: number) => b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16) | (b[i + 3]! << 24);
    return { mime: "image/bmp", width: Math.abs(i32(18)), height: Math.abs(i32(22)) };
  }
  if (b.length >= 12 && ascii(4, 4) === "ftyp" && /avi[fs]/.test(ascii(8, Math.min(32, b.length - 8)))) {
    // Plus grande taille annoncée par les boîtes « ispe » (image entière, vignettes, tuiles d'une grille).
    let width = 0,
      height = 0;
    const end = Math.min(b.length - 16, 65_536);
    for (let i = 4; i < end; i++)
      if (b[i] === 0x69 && ascii(i, 4) === "ispe") {
        width = Math.max(width, u32be(i + 8));
        height = Math.max(height, u32be(i + 12));
      }
    return width && height ? { mime: "image/avif", width, height } : null;
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const marker = b[i + 1]!;
      // Octets de remplissage (0xFF répétés) entre deux segments.
      if (marker === 0xff) {
        i += 1;
        continue;
      }
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
        return { mime: "image/jpeg", width: u16be(i + 7), height: u16be(i + 5) };
      i += 2 + u16be(i + 2);
    }
    return null;
  }
  return null;
}

/** Vrai si l'image peut être décodée sans risque : format reconnu, taille lue et sous les plafonds. */
export function safeToDecode(b: Uint8Array): boolean {
  const h = readImageHeader(b);
  if (!h || h.width < 1 || h.height < 1) return false;
  return h.width <= MAX_IMAGE_SIDE && h.height <= MAX_IMAGE_SIDE && h.width * h.height <= MAX_IMAGE_PIXELS;
}

export class UnsafeImageError extends Error {
  constructor() {
    super("Image trop grande ou illisible : 50 millions de pixels au plus (PNG, JPEG, WebP, GIF, BMP ou AVIF).");
  }
}

/** `loadImage` de @napi-rs/canvas, seulement pour une image sûre ; sinon UnsafeImageError (rien n'est décodé). */
export async function loadImageSafe(b: Uint8Array) {
  if (!safeToDecode(b)) throw new UnsafeImageError();
  const { loadImage } = await import("@napi-rs/canvas");
  return loadImage(Buffer.from(b.buffer, b.byteOffset, b.byteLength));
}

/**
 * PDF (pdf-lib `embedPng`) : le PNG est entièrement décodé en JavaScript, sur le fil principal du serveur. Mesuré : un PNG
 * de 109 Ko (30 000 × 30 000) bloque le serveur 107 s. Logos, tampons et signatures restent bien en dessous de
 * 12 millions de pixels ; au-delà, l'image est refusée sans être décodée (le document se fait sans elle).
 */
export const MAX_PDF_PNG_PIXELS = 12_000_000;

/** Vrai si ce PNG peut être intégré à un PDF sans risque (PNG reconnu, 12 Mpx et 16 384 px de côté au plus). */
export function safePngForPdf(b: Uint8Array): boolean {
  const h = readImageHeader(b);
  return (
    !!h &&
    h.mime === "image/png" &&
    h.width >= 1 &&
    h.height >= 1 &&
    h.width <= MAX_IMAGE_SIDE &&
    h.height <= MAX_IMAGE_SIDE &&
    h.width * h.height <= MAX_PDF_PNG_PIXELS
  );
}

const DRAWN_CHUNKS = new Set(["IHDR", "PLTE", "tRNS", "IDAT"]);

/**
 * PNG réduit à ce qui se dessine, si son image se déplie jusqu'au bout ; null s'il est coupé ou abîmé. Le décodeur de
 * pdf-lib tourne sans fin sur un PNG incomplet (envoi interrompu) : le serveur entier ne répondait plus.
 */
export async function completePng(b: Uint8Array): Promise<Uint8Array | null> {
  const head = readImageHeader(b);
  if (head?.mime !== "image/png") return null;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const parts: Uint8Array[] = [b.subarray(0, 8)];
  const packed: Uint8Array[] = [];
  for (let at = 8; ;) {
    if (at + 12 > b.length) return null;
    const end = at + 12 + view.getUint32(at);
    if (end > b.length) return null;
    const type = String.fromCharCode(...b.subarray(at + 4, at + 8));
    if (DRAWN_CHUNKS.has(type) || type === "IEND") parts.push(b.subarray(at, end));
    if (type === "IDAT") packed.push(b.subarray(at + 8, end - 4));
    if (type === "IEND") break;
    at = end;
  }
  const [{ inflate }, { promisify }] = await Promise.all([import("node:zlib"), import("node:util")]);
  // Au plus 8 octets par point ; le double laisse la place aux images entrelacées.
  const maxOutputLength = (head.width * 8 + 1) * head.height * 2 + 1024;
  const whole = await promisify(inflate)(Buffer.concat(packed), { maxOutputLength }).catch(() => null);
  return whole ? Buffer.concat(parts) : null;
}

/** `doc.embedPng(bytes)` seulement pour un PNG sûr et complet ; sinon UnsafeImageError (rien n'est décodé). */
export async function embedPngSafe(doc: PDFDocument, b: Uint8Array): Promise<PDFImage> {
  const png = safePngForPdf(b) ? await completePng(b) : null;
  if (!png) throw new UnsafeImageError();
  return doc.embedPng(png);
}
