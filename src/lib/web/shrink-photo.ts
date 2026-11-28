/**
 * Réduit une photo dans le navigateur (JPEG, 1 600 px au plus) avant l'envoi : rapide en 4G,
 * assez net pour lire un lot, une DLC ou une plaque signalétique. En cas d'échec, le fichier d'origine est envoyé.
 */
const MAX_SIDE = 1600;

export async function shrinkPhoto(file: File): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    const blob = await new Promise<Blob | null>((res) => c.toBlob(res, "image/jpeg", 0.82));
    return blob ?? file;
  } catch { return file; }
}
