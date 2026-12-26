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

interface Redraw {
  maxSide?: number;
  quality?: number;
  /** Photo à redresser, en degrés dans le sens des aiguilles d'une montre. */
  turn?: 90 | 180 | 270;
}

export async function shrinkPhoto(file: File, opts: Redraw = {}): Promise<Blob> {
  return (await redrawPhoto(file, opts)) ?? file;
}

/** Photo redessinée en JPEG, ou `null` si l'appareil ne sait pas la lire (HEIC sur Android, fichier abîmé ou vide). */
async function redrawPhoto(file: File, opts: Redraw): Promise<Blob | null> {
  const maxSide = opts.maxSide ?? MAX_SIDE,
    quality = opts.quality ?? 0.82;
  try {
    const { image, width, height, free } = await decodePhoto(file);
    try {
      const k = Math.min(1, maxSide / Math.max(width, height));
      const c = document.createElement("canvas");
      const w = Math.max(1, Math.round(width * k)),
        h = Math.max(1, Math.round(height * k)),
        turn = opts.turn ?? 0,
        lying = turn === 90 || turn === 270;
      c.width = lying ? h : w;
      c.height = lying ? w : h;
      const g = c.getContext("2d")!;
      // Une capture d'écran à fond transparent devenait noire en JPEG.
      if (!isCameraPhoto(file)) {
        g.fillStyle = "#fff";
        g.fillRect(0, 0, c.width, c.height);
      }
      if (turn) {
        g.translate(c.width / 2, c.height / 2);
        g.rotate((turn * Math.PI) / 180);
        g.translate(-w / 2, -h / 2);
      }
      g.drawImage(image, 0, 0, w, h);
      return await new Promise<Blob | null>((res) => c.toBlob(res, "image/jpeg", quality));
    } finally {
      free();
    }
  } catch {
    return null;
  }
}

/**
 * Image prête à dessiner, à l'endroit. `createImageBitmap` manque de mémoire sur une photo de 50 ou 100 Mpx, et d'anciens
 * Safari n'acceptent pas l'orientation demandée : la balise image prend alors le relais (appli HACCP, tour 16).
 */
export async function decodePhoto(
  file: Blob,
): Promise<{ image: CanvasImageSource; width: number; height: number; free: () => void }> {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    return { image: bmp, width: bmp.width, height: bmp.height, free: () => bmp.close() };
  } catch {
    const url = URL.createObjectURL(file);
    const free = () => URL.revokeObjectURL(url);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      if (!img.naturalWidth) throw new Error("image vide");
      return { image: img, width: img.naturalWidth, height: img.naturalHeight, free };
    } catch (e) {
      free();
      throw e;
    }
  }
}

/** Le serveur la lira même si cet appareil n'a pas pu la redessiner (mémoire pleine). */
const lisibleParLeServeur = (f: File) =>
  f.size > 0 && f.size <= 5 * 1024 * 1024 && /^image\/(jpe?g|png|webp)$/i.test(f.type);

/**
 * Photos choisies pour un envoi (appli HACCP, tour 16). Une par une : dix photos décodées ensemble remplissaient la mémoire
 * du téléphone. Une photo illisible est écartée tout de suite au lieu de bloquer l'enregistrement des autres, et rien n'est
 * laissé de côté en silence : `probleme` le dit.
 */
export async function preparerPhotos(
  files: Iterable<File> | null,
  o: {
    taille?: { maxSide?: number; quality?: number };
    /** Places restantes. */
    places?: number;
    prete: (blob: Blob, f: File) => void | Promise<void>;
  },
): Promise<string | null> {
  const list = Array.from(files ?? []);
  let places = o.places ?? Infinity,
    enTrop = 0;
  const illisibles: string[] = [];
  for (const f of list) {
    if (places <= 0) {
      enTrop++;
      continue;
    }
    const blob = (await redrawPhoto(f, o.taille ?? {})) ?? (lisibleParLeServeur(f) ? f : null);
    if (!blob) {
      illisibles.push(f.name);
      continue;
    }
    places--;
    await o.prete(blob, f);
  }
  return photosEcartees(illisibles, enTrop);
}

/** Message pour les photos qui ne partiront pas, `null` si toutes sont prêtes. */
export function photosEcartees(illisibles: readonly string[], enTrop: number): string | null {
  const parts: string[] = [];
  if (illisibles.length === 1)
    parts.push(
      `« ${illisibles[0]} » n'est pas lisible sur cet appareil et n'est pas gardée. Reprenez-la avec l'appareil photo.`,
    );
  else if (illisibles.length)
    parts.push(
      `${illisibles.length} photos ne sont pas lisibles sur cet appareil et ne sont pas gardées. Reprenez-les avec l'appareil photo.`,
    );
  if (enTrop)
    parts.push(
      enTrop === 1
        ? "1 photo en trop n'a pas été prise : ajoutez-la après cet envoi."
        : `${enTrop} photos en trop n'ont pas été prises : ajoutez-les après cet envoi.`,
    );
  return parts.join(" ") || null;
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
export function shrinkInputPhoto(
  input: HTMLInputElement,
  opts: { maxSide?: number; quality?: number } = {},
): Promise<void> {
  const f = input.files?.[0];
  if (!f || !f.type.startsWith("image/")) return Promise.resolve();
  // La page s'en occupe avec sa propre taille : la réduction générale (`preparePhotos`) n'y touche pas, elle l'attend.
  input.dataset.photoReduite = "1";
  const fini = replaceInputPhoto(input, f, opts);
  enReduction.set(input, fini);
  return fini;
}

/**
 * Réduction lancée par la page sur ce champ. « Enregistrer » touché juste après la photo attend sa fin : l'originale partait
 * (12 Mo refusés, ou position GPS envoyée).
 */
const enReduction = new WeakMap<HTMLInputElement, Promise<void>>();
export const reductionEnCours = (input: HTMLInputElement): Promise<void> => enReduction.get(input) ?? Promise.resolve();

async function replaceInputPhoto(
  input: HTMLInputElement,
  f: File,
  opts: { maxSide?: number; quality?: number },
): Promise<void> {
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
