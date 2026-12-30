import { run } from "@/lib/haccp/burst-photos";

/**
 * Photos d'un nettoyage ou d'une liste de contrôle validés sans réseau (appli HACCP, tour 251). Elles étaient perdues, et une
 * liste avec photo de preuve ne pouvait pas être gardée. Elles attendent sur l'appareil (IndexedDB) sous l'identifiant de la
 * saisie, partent avec elle, puis s'effacent. Comme la file elle-même, elles restent après une déconnexion : jamais affichées.
 */
export const PHOTOS_EN_ATTENTE_DB = "altair-haccp-photos-en-attente";
export type PhotoEnAttente = { champ: string; photo: Blob };
type Lot = { cle: string; photos: PhotoEnAttente[] };

/** Un stockage qui ne répond pas ne bloque ni le bouton ni l'envoi. */
const DELAI_MS = 5000;
const borne = <T>(p: Promise<T>) =>
  Promise.race([p, new Promise<never>((_, ko) => setTimeout(() => ko(new Error("stockage muet")), DELAI_MS))]);

/** Photos prises dans un formulaire : champs « p:… » non vides. */
export function photosDuFormulaire(f: FormData): PhotoEnAttente[] {
  return [...f.entries()].flatMap(([champ, v]) =>
    champ.startsWith("p:") && typeof v !== "string" && v.size > 0 ? [{ champ, photo: v }] : [],
  );
}

/** Formulaire à joindre à la saisie envoyée. */
export function formulaireDesPhotos(photos: readonly PhotoEnAttente[]): FormData {
  const f = new FormData();
  for (const p of photos) f.append(p.champ, new File([p.photo], "photo.jpg", { type: p.photo.type || "image/jpeg" }));
  return f;
}

/** false : stockage plein ou refusé, les photos ne sont pas gardées. */
export const garderPhotos = (cle: string, photos: PhotoEnAttente[]): Promise<boolean> =>
  borne(run("readwrite", (s) => s.put({ cle, photos } satisfies Lot), PHOTOS_EN_ATTENTE_DB)).then(
    () => true,
    () => false,
  );

/** Photos d'une saisie ; liste vide si l'appareil les a effacées, `null` si le stockage ne répond pas (à réessayer). */
export const lirePhotos = (cle: string): Promise<PhotoEnAttente[] | null> =>
  borne(run<Lot | undefined>("readonly", (s) => s.get(cle), PHOTOS_EN_ATTENTE_DB)).then(
    (l) => l?.photos ?? [],
    () => null,
  );

export const retirerPhotos = (cle: string): Promise<void> =>
  borne(run("readwrite", (s) => s.delete(cle), PHOTOS_EN_ATTENTE_DB)).then(
    () => undefined,
    () => undefined,
  );

/** Efface les photos dont la saisie n'est plus sur l'appareil (appli fermée entre les deux enregistrements). */
export async function retirerOrphelines(encoreGardees: () => string[]): Promise<void> {
  try {
    const cles = (await borne(run("readonly", (s) => s.getAllKeys(), PHOTOS_EN_ATTENTE_DB))).map(String);
    const file = new Set(encoreGardees());
    for (const c of cles) if (!file.has(c)) await retirerPhotos(c);
  } catch {
    /* stockage indisponible */
  }
}

/** Saisies légères d'abord : une photo qui passe mal sur une 4G faible ne retient plus les autres. */
export const legeresDabord = <T extends { photos?: number }>(q: readonly T[]): T[] => [
  ...q.filter((a) => !a.photos),
  ...q.filter((a) => a.photos),
];
