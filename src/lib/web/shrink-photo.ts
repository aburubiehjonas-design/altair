/**
 * Réduit une photo dans le navigateur (JPEG, 1 600 px au plus) avant l'envoi : rapide en 4G,
 * assez net pour lire un lot, une DLC ou une plaque signalétique. En cas d'échec, le fichier d'origine est envoyé.
 */
const MAX_SIDE = 1600;

/**
 * Photo d'étiquette HACCP (traçabilité) : 1 200 px, qualité 70 %. Environ 3 fois plus légère (430 → 133 Ko mesurés) et
 * toujours lisible pour un lot ou une DLC. Ces photos sont gardées sans limite : avec 18 restaurants elles faisaient
 * grossir la base de 2,8 Go par mois (test de charge du 13/12/2026).
 */
export const LABEL_PHOTO = { maxSide: 1200, quality: 0.7 } as const;

export async function shrinkPhoto(file: File, opts: { maxSide?: number; quality?: number } = {}): Promise<Blob> {
  const maxSide = opts.maxSide ?? MAX_SIDE,
    quality = opts.quality ?? 0.82;
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * k);
    c.height = Math.round(bmp.height * k);
    c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    const blob = await new Promise<Blob | null>((res) => c.toBlob(res, "image/jpeg", quality));
    return blob ?? file;
  } catch {
    return file;
  }
}

/**
 * HACCP-13 : réduit sur place la photo choisie dans un champ fichier (réception, listes de contrôle), pour que le
 * formulaire envoie ~300 Ko au lieu de 3 à 5 Mo. En cas d'échec, la photo d'origine reste dans le champ.
 */
export async function shrinkInputPhoto(input: HTMLInputElement, opts: { maxSide?: number; quality?: number } = {}) {
  const f = input.files?.[0];
  if (!f || !f.type.startsWith("image/")) return;
  const blob = await shrinkPhoto(f, opts);
  if (blob === f || blob.size >= f.size) return;
  try {
    const dt = new DataTransfer();
    dt.items.add(new File([blob], `${f.name.replace(/\.[^.]*$/, "") || "photo"}.jpg`, { type: "image/jpeg" }));
    input.files = dt.files;
  } catch {
    // Navigateur sans DataTransfer : la photo d'origine part telle quelle (5 Mo au plus côté serveur).
  }
}
