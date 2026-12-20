import { imageLooksWhole } from "@/lib/social/rules";
import { loadImageSafe } from "@/lib/images/safe-image";

/** Miniature WebP d'une image (`width` px de large au plus) ; null pour un PDF ou une image illisible. */
export async function makeThumbnail(data: Uint8Array, mime: string, width: number): Promise<Buffer | null> {
  if (!mime.startsWith("image/") || !imageLooksWhole(data)) return null;
  try {
    const { createCanvas } = await import("@napi-rs/canvas");
    const img = await loadImageSafe(data);
    const k = Math.min(1, width / img.width);
    const c = createCanvas(Math.max(1, Math.round(img.width * k)), Math.max(1, Math.round(img.height * k)));
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return Buffer.from(await c.encode("webp", 75));
  } catch {
    return null;
  }
}

/** Petite mémoire des dernières miniatures (la plus ancienne sort en premier). */
export function thumbnailCache(max: number) {
  const m = new Map<string, Buffer>();
  return {
    get(k: string) {
      const v = m.get(k);
      if (v) {
        m.delete(k);
        m.set(k, v);
      }
      return v;
    },
    set(k: string, v: Buffer) {
      m.set(k, v);
      while (m.size > max) m.delete(m.keys().next().value!);
    },
  };
}
