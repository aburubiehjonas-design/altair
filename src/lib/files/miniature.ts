import { makeThumbnail, thumbnailCache } from "@/lib/files/thumb";

/** Largeur des miniatures affichées dans les listes HACCP : nette jusqu'à 100 px sur un téléphone à écran fin. */
export const LARGEUR_MINIATURE = 320;
const gardees = thumbnailCache(300);

/**
 * `?taille=miniature` : image WebP de 320 px de large pour une liste ; sinon, et pour un PDF ou une image illisible, le
 * fichier entier. À appeler APRÈS le contrôle des droits : `cle` identifie le fichier (jamais modifié une fois enregistré).
 */
export async function photoOuMiniature(
  req: Request,
  cle: string,
  data: Uint8Array,
  mime: string,
): Promise<{ data: Uint8Array; mime: string }> {
  if (new URL(req.url).searchParams.get("taille") !== "miniature") return { data, mime };
  const gardee = gardees.get(cle);
  if (gardee) return { data: gardee, mime: "image/webp" };
  const petite = await makeThumbnail(data, mime, LARGEUR_MINIATURE);
  if (!petite || petite.length >= data.length) return { data, mime };
  gardees.set(cle, petite);
  return { data: petite, mime: "image/webp" };
}
