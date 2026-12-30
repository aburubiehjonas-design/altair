/** Ordre et pages des photothèques « Mes photos » (Google, Instagram, Facebook). Fonctions pures. */

/** Photos lues au plus par photothèque : des titres et des dates, jamais les images. */
export const PHOTO_LIBRARY_MAX = 2000;
/** Photos par page : 200 photos d'un coup faisaient défiler plus de 25 000 pixels sur un téléphone. */
export const PHOTOS_PER_PAGE = 24;
/** Photos proposées au choix d'une publication. */
export const PICKER_MAX = 200;
/** Places gardées aux photos déjà publiées : au-delà de 200 jamais publiées, aucune ne pouvait plus être reprise. */
const PICKER_USED = 48;

const newest = (a: { createdAt: Date }, b: { createdAt: Date }) => b.createdAt.getTime() - a.createdAt.getTime();

/** « Mes photos » : les trois prochaines que prendra ALTAIR, puis les plus récentes (une photo ajoutée se voit aussitôt). */
export function nextThenNewest<T extends { rank: number | null; createdAt: Date }>(photos: readonly T[]): T[] {
  const next = photos.filter((p) => p.rank !== null && p.rank <= 3).sort((a, b) => a.rank! - b.rank!);
  return [...next, ...photos.filter((p) => !next.includes(p)).sort(newest)];
}

/** Choix d'une photo à publier : jamais publiées d'abord (les plus récentes en tête), puis les plus anciennement publiées. */
export function newestUnusedFirst<T extends { lastUse: Date | null; prevue?: Date | null; createdAt: Date }>(
  photos: readonly T[],
): T[] {
  // Une photo déjà prévue compte comme prise : la reproposer en tête ferait deux publications pareilles.
  const at = (p: T) => (p.prevue ?? p.lastUse)?.getTime();
  const used = photos.filter((p) => at(p)).sort((a, b) => at(a)! - at(b)!);
  const fresh = photos.filter((p) => !at(p)).sort(newest);
  const kept = Math.min(used.length, PICKER_USED);
  return [...fresh.slice(0, PICKER_MAX - kept), ...used].slice(0, PICKER_MAX);
}

/** Page demandée dans l'adresse (`?p=2`) : 1 pour tout ce qui n'est pas un nombre. */
export const pageDemandee = (asked: string | string[] | undefined) =>
  typeof asked === "string" && /^\d{1,6}$/.test(asked) ? Number(asked) : 1;

/** Page demandée dans l'adresse (`?p=2`), ramenée entre 1 et la dernière. */
export function photoPage<T>(photos: readonly T[], asked: string | string[] | undefined) {
  const pages = Math.max(1, Math.ceil(photos.length / PHOTOS_PER_PAGE));
  const page = Math.min(pages, Math.max(1, pageDemandee(asked)));
  return { items: photos.slice((page - 1) * PHOTOS_PER_PAGE, page * PHOTOS_PER_PAGE), page, pages };
}
