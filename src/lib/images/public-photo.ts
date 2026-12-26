/**
 * Photo prête à être rendue publique (fiche et actualités Google, Instagram, Facebook) : le fichier d'origine n'est jamais
 * envoyé tel quel. Un JPEG garde ses pixels mais perd ce que le téléphone y cache (lieu et heure de la prise de vue,
 * appareil) ; une photo couchée, trop grande, WebP ou à fond transparent est redessinée sur fond blanc (sans ce fond, le
 * transparent devenait noir en JPEG).
 */
import { photoCoupee } from "@/lib/images/photo-coupee";
import { loadImageSafe } from "@/lib/images/safe-image";
import { jpegOrientation } from "@/lib/pdf-engine/geometry";
import { cleanJpeg } from "@/lib/pdf-engine/photo-metadata";
import { imageLooksWhole } from "@/lib/social/rules";

/** PNG dont des points peuvent être transparents (types 4 et 6, ou palette avec bloc tRNS avant l'image). Règle pure. */
export function pngTransparent(b: Uint8Array): boolean {
  if (b[25] === 4 || b[25] === 6) return true;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let i = 8; i + 12 <= b.length; i += 12 + v.getUint32(i)) {
    const type = String.fromCharCode(...b.subarray(i + 4, i + 8));
    if (type === "tRNS") return true;
    if (type === "IDAT") return false;
  }
  return false;
}

export interface PublicPhotoRules {
  maxBytes: number;
  maxWidth: number;
  maxHeight?: number;
  /** Plus petit côté accepté ; en dessous, null. */
  minSide?: number;
  quality: number;
  /** Largeur ÷ hauteur acceptée ; au-delà, la photo est recadrée au centre, au plus juste. */
  ratio?: { min: number; max: number };
  /** PNG opaque accepté tel quel (Google) ; sinon tout sort en JPEG (Instagram). */
  png: boolean;
}

/** null si la photo est illisible, incomplète ou trop petite. */
export async function publicPhoto(
  data: Buffer,
  mime: string,
  o: PublicPhotoRules,
): Promise<{ data: Buffer; mime: string } | null> {
  // Photo incomplète : elle paraîtrait avec le bas gris. Un JPEG suivi d'autres données (photo animée) est, lui, entier.
  if (mime === "image/jpeg" ? photoCoupee(data) : !imageLooksWhole(data)) return null;
  try {
    const img = await loadImageSafe(data);
    if (Math.min(img.width, img.height) < (o.minSide ?? 1)) return null;
    // Partie gardée : tout, sauf si la photo est trop haute ou trop large pour le réseau.
    const w = o.ratio ? Math.min(img.width, Math.floor(img.height * o.ratio.max)) : img.width;
    const h = o.ratio ? Math.min(img.height, Math.floor(img.width / o.ratio.min)) : img.height;
    const whole = w === img.width && h === img.height;
    const k = Math.min(1, o.maxWidth / w, (o.maxHeight ?? Infinity) / h);
    if (whole && k === 1 && mime === "image/jpeg" && jpegOrientation(data) === 1) {
      const clean = Buffer.from(cleanJpeg(data));
      if (clean.length <= o.maxBytes) return { data: clean, mime };
    }
    if (whole && k === 1 && o.png && mime === "image/png" && data.length <= o.maxBytes && !pngTransparent(data))
      return { data, mime };
    const { createCanvas } = await import("@napi-rs/canvas");
    const c = createCanvas(Math.round(w * k), Math.round(h * k));
    const g = c.getContext("2d");
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, (img.width - w) / 2, (img.height - h) / 2, w, h, 0, 0, c.width, c.height);
    return { data: Buffer.from(await c.encode("jpeg", o.quality)), mime: "image/jpeg" };
  } catch {
    return null;
  }
}
