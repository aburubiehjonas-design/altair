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

/** `turn` : photo à redresser, en degrés dans le sens des aiguilles d'une montre. */
export async function shrinkPhoto(
  file: File,
  opts: { maxSide?: number; quality?: number; turn?: 90 | 180 | 270 } = {},
): Promise<Blob> {
  const maxSide = opts.maxSide ?? MAX_SIDE,
    quality = opts.quality ?? 0.82;
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    const w = Math.round(bmp.width * k),
      h = Math.round(bmp.height * k),
      turn = opts.turn ?? 0,
      lying = turn === 90 || turn === 270;
    c.width = lying ? h : w;
    c.height = lying ? w : h;
    const g = c.getContext("2d")!;
    if (turn) {
      g.translate(c.width / 2, c.height / 2);
      g.rotate((turn * Math.PI) / 180);
      g.translate(-w / 2, -h / 2);
    }
    g.drawImage(bmp, 0, 0, w, h);
    bmp.close();
    const blob = await new Promise<Blob | null>((res) => c.toBlob(res, "image/jpeg", quality));
    return blob ?? file;
  } catch {
    return file;
  }
}

/**
 * Photo réduite à joindre à un envoi, avec la date de la photo choisie. Un `Blob` ajouté tel quel est daté de l'instant de
 * l'envoi : la clé d'envoi changeait à chaque essai, et la même photo renvoyée après une coupure était enregistrée deux fois
 * (appli HACCP, tour 8).
 */
export const photoFile = (blob: Blob, name: string, lastModified: number): File =>
  new File([blob], name, { type: blob.type || "image/jpeg", lastModified });

/**
 * HACCP-13 : réduit sur place la photo choisie dans un champ fichier (réception, listes de contrôle), pour que le
 * formulaire envoie ~300 Ko au lieu de 3 à 5 Mo. En cas d'échec, la photo d'origine reste dans le champ.
 */
export async function shrinkInputPhoto(input: HTMLInputElement, opts: { maxSide?: number; quality?: number } = {}) {
  const f = input.files?.[0];
  if (!f || !f.type.startsWith("image/")) return;
  // La page s'en occupe avec sa propre taille : la réduction générale (`preparePhotos`) n'y touche pas.
  input.dataset.photoReduite = "1";
  const blob = await shrinkPhoto(f, opts);
  // Autre photo choisie entre-temps : on ne la remplace pas par la précédente.
  // Une photo d'appareil est remplacée même si la copie pèse autant : l'originale contient la position GPS.
  if (blob === f || (blob.size >= f.size && !isCameraPhoto(f)) || input.files?.[0] !== f) return;
  try {
    const dt = new DataTransfer();
    dt.items.add(new File([blob], `${f.name.replace(/\.[^.]*$/, "") || "photo"}.jpg`, { type: "image/jpeg" }));
    input.files = dt.files;
  } catch {
    // Navigateur sans DataTransfer : la photo d'origine part telle quelle (5 Mo au plus côté serveur).
  }
}

/** Photo d'appareil (JPEG, ou HEIC de l'iPhone) ; un PNG ou un WebP peut être un logo transparent, laissé tel quel. */
export const isCameraPhoto = (f: { name: string; type: string }) =>
  /^image\/(jpe?g|heic|heif)$/i.test(f.type) || (!f.type && /\.(jpe?g|heic|heif)$/i.test(f.name));

/** Assez net pour lire une facture ou un certificat, environ 1 Mo. */
const DOCUMENT_PHOTO = { maxSide: 2200, quality: 0.85 };

/**
 * Tous les formulaires (audit du 23/12, tour 27) : la photo choisie est redessinée avant l'envoi. Une photo de 12 Mo passe
 * sous la limite d'envoi au lieu d'être refusée, une photo HEIC devient lisible partout, et ce que le téléphone cache dedans
 * (position GPS du domicile, modèle, heure) ne part plus. Si l'appareil ne sait pas la lire, le fichier reste d'origine.
 */
export async function preparePhotos(input: HTMLInputElement): Promise<void> {
  const chosen = Array.from(input.files ?? []);
  if (!chosen.some(isCameraPhoto)) return;
  const ready: File[] = [];
  // Une par une : dix photos décodées ensemble rempliraient la mémoire d'un téléphone.
  for (const f of chosen) {
    const blob = isCameraPhoto(f) ? await shrinkPhoto(f, DOCUMENT_PHOTO) : f;
    ready.push(
      blob === f
        ? f
        : new File([blob], `${f.name.replace(/\.[^.]*$/, "") || "photo"}.jpg`, {
            type: "image/jpeg",
            lastModified: f.lastModified,
          }),
    );
  }
  const now = Array.from(input.files ?? []);
  if (now.length !== chosen.length || now.some((f, i) => f !== chosen[i])) return;
  try {
    const dt = new DataTransfer();
    for (const f of ready) dt.items.add(f);
    input.files = dt.files;
  } catch {
    /* navigateur sans DataTransfer : fichiers d'origine */
  }
}
