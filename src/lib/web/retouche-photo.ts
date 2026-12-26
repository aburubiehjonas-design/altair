/**
 * Retouche naturelle dans le navigateur (v0.405) : la photo est retouchée avant l'envoi (`src/lib/images/retouche.ts`),
 * 3 000 px au plus, en JPEG de qualité. Une photo PNG transparente (logo) ou illisible est envoyée telle quelle.
 */
import { retouche } from "@/lib/images/retouche";
import { decodePhoto } from "@/lib/web/shrink-photo";

const MAX_SIDE = 3000;

export async function retouchePhoto(file: Blob, name = "photo"): Promise<File> {
  const keep = file instanceof File ? file : new File([file], `${name}.jpg`, { type: file.type || "image/jpeg" });
  try {
    if (file.type === "image/png" && file.size < 400_000) return keep;
    const bmp = await decodePhoto(file);
    const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * k);
    c.height = Math.round(bmp.height * k);
    const ctx = c.getContext("2d", { willReadFrequently: true });
    if (!ctx) return keep;
    // Le JPEG n'a pas de transparence : sans ce fond, un grand PNG détouré arrivait sur fond noir.
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(bmp.image, 0, 0, c.width, c.height);
    bmp.free();
    const img = ctx.getImageData(0, 0, c.width, c.height);
    img.data.set(retouche(img.data, c.width, c.height).data);
    ctx.putImageData(img, 0, 0);
    const blob = await new Promise<Blob | null>((res) => c.toBlob(res, "image/jpeg", 0.9));
    if (!blob) return keep;
    const base = (keep.name || name).replace(/\.[a-z0-9]+$/i, "");
    return new File([blob], `${base}.jpg`, { type: "image/jpeg" });
  } catch {
    return keep;
  }
}
