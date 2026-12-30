/**
 * Photos d'étiquettes prises en rafale et pas encore enregistrées (appli HACCP, tour 8 du 23/12). Ouvrir l'appareil photo
 * peut vider la mémoire d'un téléphone modeste, et un onglet touché par erreur suffisait : la série entière était à refaire.
 * Les photos sont gardées sur l'appareil (IndexedDB, trop lourdes pour localStorage), par établissement, 3 heures au plus ;
 * chacune s'efface dès qu'elle est enregistrée ou retirée. Stockage refusé : tout marche comme avant, sans la reprise.
 */
/** `usage` : moment choisi pour la série (réception, ouverture…), rendu à la reprise. */
export type BurstPhoto = { cle: string; establishmentId: string; at: number; blob: Blob; usage?: string };
export const BURST_PHOTOS_MAX_AGE_MS = 3 * 60 * 60_000;
export const BURST_PHOTOS_DB = "altair-haccp-photos";
const STORE = "photos";

/**
 * C01-090 : heure de la photo d'après son âge à l'envoi. Une série envoyée après le service était datée de l'envoi. Moins
 * d'une minute, âge illisible ou de plus de 12 h : l'heure du serveur, comme avant.
 */
export function photoTakenAt(age: unknown, now: Date): Date | undefined {
  const ms = typeof age === "string" && /^\d{1,9}$/.test(age) ? Number(age) : 0;
  return ms >= 60_000 && ms <= 12 * 3_600_000 ? new Date(now.getTime() - ms) : undefined;
}

/** Photos encore valables de l'établissement, dans l'ordre de la prise. */
export function usableBurstPhotos(all: BurstPhoto[], establishmentId: string, now: number): BurstPhoto[] {
  return all
    .filter((p) => p.establishmentId === establishmentId && !expiredBurstPhoto(p, now) && p.blob?.size > 0)
    .sort((a, b) => a.at - b.at);
}
export const expiredBurstPhoto = (p: Pick<BurstPhoto, "at">, now: number) =>
  now - p.at > BURST_PHOTOS_MAX_AGE_MS || p.at - now > 60_000;

function open(nom: string): Promise<IDBDatabase> {
  return new Promise((ok, ko) => {
    const r = indexedDB.open(nom, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: "cle" });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => ko(r.error);
    r.onblocked = () => ko(new Error("stockage occupé"));
  });
}

/** Une opération, puis la base est refermée : la déconnexion peut toujours l'effacer. */
export async function run<T>(
  mode: IDBTransactionMode,
  op: (s: IDBObjectStore) => IDBRequest<T>,
  nom = BURST_PHOTOS_DB,
): Promise<T> {
  const base = await open(nom);
  try {
    return await new Promise<T>((ok, ko) => {
      const t = base.transaction(STORE, mode);
      const r = op(t.objectStore(STORE));
      t.oncomplete = () => ok(r.result);
      t.onerror = t.onabort = () => ko(t.error);
    });
  } finally {
    base.close();
  }
}

/** false : la photo n'a pas pu être gardée (stockage plein ou refusé), il faut prévenir avant de quitter la page. */
export const keepBurstPhoto = (p: BurstPhoto): Promise<boolean> =>
  run("readwrite", (s) => s.put(p)).then(
    () => true,
    () => false,
  );

export const dropBurstPhoto = (cle: string): Promise<void> =>
  run("readwrite", (s) => s.delete(cle)).then(
    () => undefined,
    () => undefined,
  );

/** Photos à reprendre ; celles de plus de 3 heures sont effacées au passage. */
export async function readBurstPhotos(establishmentId: string, now = Date.now()): Promise<BurstPhoto[]> {
  try {
    const all = await run<BurstPhoto[]>("readonly", (s) => s.getAll());
    for (const p of all) if (expiredBurstPhoto(p, now)) void dropBurstPhoto(p.cle);
    return usableBurstPhotos(all, establishmentId, now);
  } catch {
    return [];
  }
}

/** Déconnexion : les photos ne se montrent pas à la personne suivante. */
export function clearBurstPhotos(): void {
  try {
    indexedDB.deleteDatabase(BURST_PHOTOS_DB);
  } catch {
    /* stockage indisponible */
  }
}
